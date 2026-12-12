import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { MODEL_ID, buildAgentStack } from './helpers.js';

describe('AgentStack', () => {
  const template = Template.fromStack(buildAgentStack().stack);

  it('runs the agent code on AgentCore with Python 3.13', () => {
    template.hasResourceProperties('AWS::BedrockAgentCore::Runtime', {
      AgentRuntimeName: 'agentic_payments_x402_buyer',
      NetworkConfiguration: { NetworkMode: 'PUBLIC' },
      AgentRuntimeArtifact: {
        CodeConfiguration: Match.objectLike({ Runtime: 'PYTHON_3_13', EntryPoint: ['app.py'] }),
      },
      EnvironmentVariables: {
        BEDROCK_MODEL_ID: `us.${MODEL_ID}`,
        WALLET_FUNCTION_NAME: { 'Fn::ImportValue': Match.stringLikeRegexp('PaymentFunction') },
      },
    });
  });

  it('lets only AgentCore runtimes of this project, in this account, assume the role', () => {
    const roles = JSON.stringify(template.findResources('AWS::IAM::Role'));
    expect(roles).toContain('runtime/agentic_payments_x402_buyer-*');
    template.hasResourceProperties('AWS::IAM::Role', {
      AssumeRolePolicyDocument: {
        Statement: [
          Match.objectLike({
            Principal: { Service: 'bedrock-agentcore.amazonaws.com' },
            Condition: {
              StringEquals: { 'aws:SourceAccount': '123456789012' },
              ArnLike: {
                'aws:SourceArn': Match.anyValue(),
              },
            },
          }),
        ],
      },
    });
  });

  it('gives the agent the model, the wallet Lambda and its logs, and nothing else', () => {
    const [policy] = Object.values(template.findResources('AWS::IAM::Policy')) as {
      Properties: {
        PolicyDocument: { Statement: { Sid: string; Action: unknown; Resource: unknown }[] };
      };
    }[];
    const statements = policy?.Properties.PolicyDocument.Statement ?? [];
    expect(statements.map((statement) => [statement.Sid, statement.Action])).toEqual([
      ['ReadAgentCode', 's3:GetObject'],
      ['InvokeModelProfile', 'bedrock:InvokeModelWithResponseStream'],
      ['InvokeModelThroughProfile', 'bedrock:InvokeModelWithResponseStream'],
      ['PayThroughWallet', 'lambda:InvokeFunction'],
      ['CreateRuntimeLogs', ['logs:CreateLogGroup', 'logs:DescribeLogStreams']],
      ['WriteRuntimeLogs', ['logs:CreateLogStream', 'logs:PutLogEvents']],
    ]);
    const text = JSON.stringify(statements);
    expect(text).not.toMatch(/kms:|dynamodb:|secretsmanager:/);
    expect(text).not.toMatch(/"Resource":"\*"/);
  });

  it('allows the foundation model only through the US inference profile', () => {
    template.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Sid: 'InvokeModelThroughProfile',
            Condition: {
              StringEquals: { 'bedrock:InferenceProfileArn': Match.anyValue() },
            },
          }),
        ]),
      },
    });
  });
});
