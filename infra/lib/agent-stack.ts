import { ArnFormat, CfnOutput, Stack, type StackProps, Token, Validations } from 'aws-cdk-lib';
import { CfnRuntime } from 'aws-cdk-lib/aws-bedrockagentcore';
import * as iam from 'aws-cdk-lib/aws-iam';
import type * as lambda from 'aws-cdk-lib/aws-lambda';
import { Asset } from 'aws-cdk-lib/aws-s3-assets';
import type { Construct } from 'constructs';

export interface AgentStackProps extends StackProps {
  /** Prefix for names, so resources never collide in a shared account. */
  readonly projectName: string;
  /** The agent package: `agent/dist/agent.zip`, built by `uv run python build.py`. */
  readonly codePath: string;
  /** Bedrock model, e.g. `anthropic.claude-haiku-4-5-20251001-v1:0` (used through its US profile). */
  readonly modelId: string;
  /** Regions the US cross-region inference profile may route to. */
  readonly inferenceRegions: string[];
  /** The buyer wallet Lambda: the only way the agent can pay. */
  readonly walletFunction: lambda.IFunction;
}

/**
 * The buyer agent on Bedrock AgentCore Runtime (Python 3.13 code, arm64).
 *
 * Its role can call the model and invoke the wallet Lambda, and nothing else: no KMS, no access to
 * the budget table. Every purchase goes through the wallet, which checks the 402, reserves the
 * amount against the task's ceiling and only then signs.
 */
export class AgentStack extends Stack {
  public readonly runtime: CfnRuntime;
  public readonly role: iam.Role;

  constructor(scope: Construct, id: string, props: AgentStackProps) {
    super(scope, id, props);

    const name = `${props.projectName.replaceAll('-', '_')}_buyer`;
    const code = new Asset(this, 'AgentCode', { path: props.codePath });

    const runtimeArns = this.formatArn({
      service: 'bedrock-agentcore',
      resource: 'runtime',
      resourceName: `${name}-*`,
      arnFormat: ArnFormat.SLASH_RESOURCE_NAME,
    });
    const profileId = `us.${props.modelId}`;
    const profileArn = this.formatArn({
      service: 'bedrock',
      resource: 'inference-profile',
      resourceName: profileId,
      arnFormat: ArnFormat.SLASH_RESOURCE_NAME,
    });
    const logGroups = `/aws/bedrock-agentcore/runtimes/${name}-*`;
    const logsArn = (resourceName: string) =>
      this.formatArn({
        service: 'logs',
        resource: 'log-group',
        resourceName,
        arnFormat: ArnFormat.COLON_RESOURCE_NAME,
      });

    this.role = new iam.Role(this, 'AgentRuntimeRole', {
      description: 'Buyer agent on AgentCore: calls the model and the wallet Lambda, nothing else',
      assumedBy: new iam.ServicePrincipal('bedrock-agentcore.amazonaws.com', {
        conditions: {
          StringEquals: { 'aws:SourceAccount': this.account },
          ArnLike: { 'aws:SourceArn': runtimeArns },
        },
      }),
    });

    this.role.addToPolicy(
      new iam.PolicyStatement({
        sid: 'ReadAgentCode',
        actions: ['s3:GetObject'],
        resources: [code.bucket.arnForObjects(code.s3ObjectKey)],
      }),
    );
    this.role.addToPolicy(
      new iam.PolicyStatement({
        sid: 'InvokeModelProfile',
        actions: ['bedrock:InvokeModelWithResponseStream'],
        resources: [profileArn],
      }),
    );
    // The US profile routes each call to one of these Regions; only through that profile.
    this.role.addToPolicy(
      new iam.PolicyStatement({
        sid: 'InvokeModelThroughProfile',
        actions: ['bedrock:InvokeModelWithResponseStream'],
        resources: props.inferenceRegions.map((region) =>
          this.formatArn({
            service: 'bedrock',
            region,
            account: '',
            resource: 'foundation-model',
            resourceName: props.modelId,
            arnFormat: ArnFormat.SLASH_RESOURCE_NAME,
          }),
        ),
        conditions: { StringEquals: { 'bedrock:InferenceProfileArn': profileArn } },
      }),
    );
    this.role.addToPolicy(
      new iam.PolicyStatement({
        sid: 'PayThroughWallet',
        actions: ['lambda:InvokeFunction'],
        resources: [props.walletFunction.functionArn],
      }),
    );
    this.role.addToPolicy(
      new iam.PolicyStatement({
        sid: 'CreateRuntimeLogs',
        actions: ['logs:CreateLogGroup', 'logs:DescribeLogStreams'],
        resources: [logsArn(logGroups)],
      }),
    );
    this.role.addToPolicy(
      new iam.PolicyStatement({
        sid: 'WriteRuntimeLogs',
        actions: ['logs:CreateLogStream', 'logs:PutLogEvents'],
        resources: [logsArn(`${logGroups}:log-stream:*`)],
      }),
    );

    // AgentCore names the runtime's log group after an id it generates at creation, so the role
    // (which must exist first) can only point at the project's prefix.
    const region = Token.isUnresolved(this.region) ? '<AWS::Region>' : this.region;
    const account = Token.isUnresolved(this.account) ? '<AWS::AccountId>' : this.account;
    const partition = Token.isUnresolved(this.partition) ? '<AWS::Partition>' : this.partition;
    const logPrefix = `arn:${partition}:logs:${region}:${account}:log-group:${logGroups}`;
    const reason =
      'AgentCore creates the log group with a generated runtime id, unknown before the runtime ' +
      'exists; the wildcard is limited to this project runtime log groups and their streams.';
    Validations.of(this.role).acknowledge(
      { id: `AwsSolutions-IAM5[Resource::${logPrefix}]`, reason },
      { id: `AwsSolutions-IAM5[Resource::${logPrefix}:log-stream:*]`, reason },
    );

    this.runtime = new CfnRuntime(this, 'BuyerAgentRuntime', {
      agentRuntimeName: name,
      description: 'Buyer agent: decides when x402 seller data is worth buying',
      roleArn: this.role.roleArn,
      protocolConfiguration: 'HTTP',
      networkConfiguration: { networkMode: 'PUBLIC' },
      lifecycleConfiguration: { idleRuntimeSessionTimeout: 300, maxLifetime: 900 },
      agentRuntimeArtifact: {
        codeConfiguration: {
          runtime: 'PYTHON_3_13',
          entryPoint: ['app.py'],
          code: { s3: { bucket: code.s3BucketName, prefix: code.s3ObjectKey } },
        },
      },
      environmentVariables: {
        BEDROCK_MODEL_ID: profileId,
        WALLET_FUNCTION_NAME: props.walletFunction.functionName,
      },
    });
    // The role's policy must exist before AgentCore validates the runtime.
    this.runtime.node.addDependency(this.role);

    new CfnOutput(this, 'AgentRuntimeArn', { value: this.runtime.attrAgentRuntimeArn });
  }
}
