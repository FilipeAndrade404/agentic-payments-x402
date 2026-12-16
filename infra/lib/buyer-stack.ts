import {
  CfnOutput,
  Duration,
  RemovalPolicy,
  Stack,
  type StackProps,
  Validations,
} from 'aws-cdk-lib';
import { AccessLogFormat } from 'aws-cdk-lib/aws-apigateway';
import {
  HttpApi,
  HttpMethod,
  HttpStage,
  LogGroupLogDestination,
} from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpJwtAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import type * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import type { Construct } from 'constructs';

/** Task attributes that only the API (at creation) and the wallet (amounts) may write. */
export const PROTECTED_TASK_ATTRIBUTES = [
  'ceiling',
  'available',
  'reserved',
  'confirmed',
  'owner',
  'question',
];

export interface BuyerStackProps extends StackProps {
  /** Prefix for names, so resources never collide in a shared account. */
  readonly projectName: string;
  /** Folder with the bundled buyer API Lambda (`api/dist`, built by `npm run build`). */
  readonly codePath: string;
  /** Budget ledger from the wallet stack: the API creates each task there, with its ceiling. */
  readonly ledger: dynamodb.Table;
  /** Site Lambda with the built page (`frontend/dist-lambda`, built by `npm run build`). */
  readonly frontendPath: string;
  /** Extra sign-in callbacks for local use: the Vite dev server and the CLI. */
  readonly localCallbackUrls: string[];
  /** ARN of the buyer agent on AgentCore, which the runner calls for each task. */
  readonly agentRuntimeArn: string;
}

/**
 * Buyer access: a Cognito user pool where nobody can sign up (users are invited by an admin) and
 * one HTTP API that serves the page and the buyer API under the same https origin. Every /tarefas
 * route requires a Cognito access token: API Gateway's JWT authorizer rejects a request without a
 * valid token before the Lambda runs, so nothing is created. Only the page's static files are
 * public. (The organization's SCP blocks CloudFront, so the page is not on S3 + CloudFront.)
 *
 * The API is the only code that creates tasks, which is where the per-task ceiling is set.
 */
export class BuyerStack extends Stack {
  public readonly userPool: cognito.UserPool;
  public readonly client: cognito.UserPoolClient;
  public readonly loginDomain: cognito.UserPoolDomain;
  /** The app: page, /config.json and /tarefas, all on the API's https endpoint. */
  public readonly appUrl: string;
  public readonly api: HttpApi;
  public readonly role: iam.Role;
  public readonly runnerRole: iam.Role;

  constructor(scope: Construct, id: string, props: BuyerStackProps) {
    super(scope, id, props);

    // The API comes first: it is also the page's origin, which the invitation e-mail links to and
    // the login client needs as its callback URL. Routes and the authorizer are added further down.
    this.api = new HttpApi(this, 'BuyerApi', {
      apiName: `${props.projectName}-buyer`,
      description:
        'Buyer app: public page files and /tarefas, which requires a Cognito access token',
      createDefaultStage: false,
    });
    this.appUrl = this.api.apiEndpoint;

    this.userPool = new cognito.UserPool(this, 'BuyerUserPool', {
      userPoolName: `${props.projectName}-buyers`,
      selfSignUpEnabled: false,
      signInAliases: { email: true },
      signInCaseSensitive: false,
      autoVerify: { email: true },
      standardAttributes: { email: { required: true } },
      passwordPolicy: {
        minLength: 12,
        requireLowercase: true,
        requireUppercase: true,
        requireDigits: true,
        requireSymbols: true,
        tempPasswordValidity: Duration.days(7),
      },
      accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,
      featurePlan: cognito.FeaturePlan.ESSENTIALS,
      userInvitation: {
        emailSubject: 'Desafio 2 · Filipe Andrade Martins: seu acesso ao agente de compras x402',
        emailBody:
          'Olá,<br><br>Este é o seu login para o <b>Desafio 2 (Agentic Payments com x402) de ' +
          'Filipe Andrade Martins</b>: um agente de compras que paga por informação com x402, ' +
          'com dados fictícios e USDC de teste na Base Sepolia.<br><br>' +
          `Acesse: <a href="${this.appUrl}/">${this.appUrl}/</a><br>` +
          'Usuário: <b>{username}</b><br>Senha temporária: <b>{####}</b><br><br>' +
          'No primeiro acesso, defina uma nova senha (mínimo de 12 caracteres, com maiúscula, ' +
          'minúscula, número e símbolo). A senha temporária vale por 7 dias.',
      },
      removalPolicy: RemovalPolicy.DESTROY,
    });

    Validations.of(this.userPool).acknowledge(
      {
        id: 'AwsSolutions-COG2',
        reason:
          'Test project with fake data and test USDC, reachable only by invited users; MFA would ' +
          'add a second factor to every evaluator login without protecting real money.',
      },
      {
        id: 'AwsSolutions-COG8',
        reason:
          'Threat protection needs the Cognito Plus plan, a paid feature this invite-only test pool ' +
          'does not justify; self sign-up is disabled and the password policy is strict instead.',
      },
    );

    // Cognito managed login: the app redirects there and never handles the password. Invited users
    // set their own password on first sign-in.
    this.loginDomain = this.userPool.addDomain('LoginDomain', {
      cognitoDomain: { domainPrefix: `${props.projectName}-${this.account}` },
    });

    const callbackUrls = [`${this.appUrl}/`, ...props.localCallbackUrls];
    this.client = this.userPool.addClient('WebClient', {
      userPoolClientName: `${props.projectName}-web`,
      generateSecret: false,
      oAuth: {
        flows: { authorizationCodeGrant: true },
        scopes: [cognito.OAuthScope.OPENID, cognito.OAuthScope.EMAIL],
        callbackUrls,
        logoutUrls: callbackUrls,
      },
      supportedIdentityProviders: [cognito.UserPoolClientIdentityProvider.COGNITO],
      preventUserExistenceErrors: true,
      enableTokenRevocation: true,
      accessTokenValidity: Duration.hours(1),
      idTokenValidity: Duration.hours(1),
      refreshTokenValidity: Duration.days(1),
    });

    // No password flow on the client: sign-in happens only on Cognito's page (code + PKCE). Left
    // empty, Cognito would default to SRP and custom auth, so only refresh is listed explicitly.
    (this.client.node.defaultChild as cognito.CfnUserPoolClient).explicitAuthFlows = [
      'ALLOW_REFRESH_TOKEN_AUTH',
    ];

    const functionLogs = new logs.LogGroup(this, 'BuyerApiFunctionLogs', {
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    this.role = new iam.Role(this, 'BuyerApiRole', {
      description: 'Buyer API Lambda: creates and reads tasks, then starts the runner',
      assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com'),
    });
    // PutItem creates a task (and its ceiling) once; GetItem shows it to its owner.
    props.ledger.grant(this.role, 'dynamodb:GetItem', 'dynamodb:PutItem');
    functionLogs.grantWrite(this.role);

    // The runner calls the agent for one task in the background and writes its answer. It may move
    // the task's status and answer, never its ceiling or balances: the IAM condition below rejects
    // any update that names one of those attributes, whatever the code sends.
    const runnerLogs = new logs.LogGroup(this, 'TaskRunnerLogs', {
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    this.runnerRole = new iam.Role(this, 'TaskRunnerRole', {
      description: 'Task runner: starts the buyer agent and stores its answer',
      assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com'),
    });
    this.runnerRole.addToPolicy(
      new iam.PolicyStatement({
        sid: 'UpdateTaskStatusOnly',
        actions: ['dynamodb:UpdateItem'],
        resources: [props.ledger.tableArn],
        conditions: {
          'ForAllValues:StringNotEquals': {
            'dynamodb:Attributes': PROTECTED_TASK_ATTRIBUTES,
          },
        },
      }),
    );
    this.runnerRole.addToPolicy(
      new iam.PolicyStatement({
        sid: 'InvokeBuyerAgent',
        actions: ['bedrock-agentcore:InvokeAgentRuntime'],
        resources: [props.agentRuntimeArn, `${props.agentRuntimeArn}/runtime-endpoint/DEFAULT`],
      }),
    );
    runnerLogs.grantWrite(this.runnerRole);

    const runner = new lambda.Function(this, 'TaskRunnerFunction', {
      description: 'Runs the buyer agent for one task (invoked asynchronously by the buyer API)',
      runtime: lambda.Runtime.NODEJS_26_X,
      architecture: lambda.Architecture.ARM_64,
      handler: 'runner-lambda.handler',
      code: lambda.Code.fromAsset(props.codePath),
      role: this.runnerRole,
      logGroup: runnerLogs,
      memorySize: 256,
      timeout: Duration.minutes(5),
      // A retried event could start a second run; the conditional start also guards against it.
      retryAttempts: 0,
      maxEventAge: Duration.minutes(10),
      environment: {
        LEDGER_TABLE: props.ledger.tableName,
        AGENT_RUNTIME_ARN: props.agentRuntimeArn,
      },
    });
    // Only the API (after the access-token check) can start a run. The unqualified ARN only:
    // `grantInvoke` would also allow every version (`:*`), which this function does not use.
    this.role.addToPolicy(
      new iam.PolicyStatement({
        sid: 'StartTaskRunner',
        actions: ['lambda:InvokeFunction'],
        resources: [runner.functionArn],
      }),
    );

    const handler = new lambda.Function(this, 'BuyerApiFunction', {
      description: 'Buyer API: creates tasks with their ceiling (Cognito access token required)',
      runtime: lambda.Runtime.NODEJS_26_X,
      architecture: lambda.Architecture.ARM_64,
      handler: 'lambda.handler',
      code: lambda.Code.fromAsset(props.codePath),
      role: this.role,
      logGroup: functionLogs,
      memorySize: 256,
      timeout: Duration.seconds(10),
      environment: {
        LEDGER_TABLE: props.ledger.tableName,
        COGNITO_CLIENT_ID: this.client.userPoolClientId,
        RUNNER_FUNCTION_NAME: runner.functionName,
      },
    });

    const authorizer = new HttpJwtAuthorizer(
      'AccessTokenAuthorizer',
      `https://cognito-idp.${this.region}.amazonaws.com/${this.userPool.userPoolId}`,
      // For access tokens, API Gateway matches this against the `client_id` claim.
      { jwtAudience: [this.client.userPoolClientId] },
    );

    const integration = new HttpLambdaIntegration('BuyerApiIntegration', handler);
    this.api.addRoutes({ path: '/tarefas', methods: [HttpMethod.POST], integration, authorizer });
    this.api.addRoutes({
      path: '/tarefas/{id}',
      methods: [HttpMethod.GET],
      integration,
      authorizer,
    });

    // The page: index.html, /assets/* (hashed by Vite) and /config.json, served by a small Lambda
    // with the same security headers (strict CSP) CloudFront would add. No data, no secret.
    const siteLogs = new logs.LogGroup(this, 'SiteFunctionLogs', {
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    const siteRole = new iam.Role(this, 'SiteRole', {
      description: 'Buyer page Lambda: writes its own logs, nothing else',
      assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com'),
    });
    siteLogs.grantWrite(siteRole);
    const site = new lambda.Function(this, 'SiteFunction', {
      description: 'Serves the buyer page (index.html, assets, config.json)',
      runtime: lambda.Runtime.NODEJS_26_X,
      architecture: lambda.Architecture.ARM_64,
      handler: 'index.handler',
      code: lambda.Code.fromAsset(props.frontendPath),
      role: siteRole,
      logGroup: siteLogs,
      memorySize: 128,
      timeout: Duration.seconds(5),
      environment: {
        AUTH_DOMAIN: this.loginDomain.baseUrl(),
        USER_POOL_CLIENT_ID: this.client.userPoolClientId,
      },
    });
    const siteIntegration = new HttpLambdaIntegration('SiteIntegration', site);
    for (const path of ['/', '/config.json', '/assets/{file+}']) {
      for (const route of this.api.addRoutes({
        path,
        methods: [HttpMethod.GET],
        integration: siteIntegration,
      })) {
        Validations.of(route).acknowledge({
          id: 'AwsSolutions-APIG4',
          reason:
            'Static page files (HTML, JS, CSS, public login config): the login page must load ' +
            'before there is a token. Every /tarefas route keeps the JWT authorizer.',
        });
      }
    }

    const accessLogs = new logs.LogGroup(this, 'BuyerApiAccessLogs', {
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    new HttpStage(this, 'BuyerApiStage', {
      httpApi: this.api,
      stageName: '$default',
      autoDeploy: true,
      // A page load is ~4 requests (page, script, style, config), plus polling while a task runs.
      throttle: { rateLimit: 10, burstLimit: 20 },
      accessLogSettings: {
        destination: new LogGroupLogDestination(accessLogs),
        format: AccessLogFormat.jsonWithStandardFields(),
      },
    });

    new CfnOutput(this, 'FrontendUrl', { value: `${this.appUrl}/` });
    new CfnOutput(this, 'LoginDomainUrl', { value: this.loginDomain.baseUrl() });
    new CfnOutput(this, 'BuyerApiUrl', { value: this.api.apiEndpoint });
    new CfnOutput(this, 'UserPoolId', { value: this.userPool.userPoolId });
    new CfnOutput(this, 'UserPoolClientId', { value: this.client.userPoolClientId });
  }
}
