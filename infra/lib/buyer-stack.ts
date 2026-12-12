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
  CorsHttpMethod,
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

export interface BuyerStackProps extends StackProps {
  /** Prefix for names, so resources never collide in a shared account. */
  readonly projectName: string;
  /** Folder with the bundled buyer API Lambda (`api/dist`, built by `npm run build`). */
  readonly codePath: string;
  /** Budget ledger from the wallet stack: the API creates each task there, with its ceiling. */
  readonly ledger: dynamodb.Table;
  /** Browser origins allowed to call the API (the frontend). */
  readonly allowedOrigins: string[];
}

/**
 * Buyer access: a Cognito user pool where nobody can sign up (users are invited by an admin) and
 * the buyer API, where every route requires a Cognito access token. API Gateway's JWT authorizer
 * rejects a request without a valid token before the Lambda runs, so nothing is created.
 *
 * The API is the only code that creates tasks, which is where the per-task ceiling is set.
 */
export class BuyerStack extends Stack {
  public readonly userPool: cognito.UserPool;
  public readonly client: cognito.UserPoolClient;
  public readonly api: HttpApi;
  public readonly role: iam.Role;

  constructor(scope: Construct, id: string, props: BuyerStackProps) {
    super(scope, id, props);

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
        emailSubject: 'Convite: agente de pagamentos x402 (projeto de teste)',
        emailBody:
          'Você foi convidado para o agente de pagamentos x402, um projeto de teste com USDC de ' +
          'teste na Base Sepolia.<br><br>Usuário: <b>{username}</b><br>Senha temporária: ' +
          '<b>{####}</b><br><br>Defina uma nova senha no primeiro acesso.',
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

    this.client = this.userPool.addClient('WebClient', {
      userPoolClientName: `${props.projectName}-web`,
      generateSecret: false,
      authFlows: { userSrp: true },
      preventUserExistenceErrors: true,
      enableTokenRevocation: true,
      accessTokenValidity: Duration.hours(1),
      idTokenValidity: Duration.hours(1),
      refreshTokenValidity: Duration.days(1),
    });

    const functionLogs = new logs.LogGroup(this, 'BuyerApiFunctionLogs', {
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    this.role = new iam.Role(this, 'BuyerApiRole', {
      description: 'Buyer API Lambda: creates and reads tasks in the budget ledger',
      assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com'),
    });
    // PutItem creates a task (and its ceiling) once; GetItem shows it to its owner.
    props.ledger.grant(this.role, 'dynamodb:GetItem', 'dynamodb:PutItem');
    functionLogs.grantWrite(this.role);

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
      },
    });

    const authorizer = new HttpJwtAuthorizer(
      'AccessTokenAuthorizer',
      `https://cognito-idp.${this.region}.amazonaws.com/${this.userPool.userPoolId}`,
      // For access tokens, API Gateway matches this against the `client_id` claim.
      { jwtAudience: [this.client.userPoolClientId] },
    );

    this.api = new HttpApi(this, 'BuyerApi', {
      apiName: `${props.projectName}-buyer`,
      description: 'Buyer API: every route requires a Cognito access token',
      createDefaultStage: false,
      corsPreflight: {
        allowOrigins: props.allowedOrigins,
        allowMethods: [CorsHttpMethod.GET, CorsHttpMethod.POST],
        allowHeaders: ['authorization', 'content-type'],
        maxAge: Duration.hours(1),
      },
    });

    const integration = new HttpLambdaIntegration('BuyerApiIntegration', handler);
    this.api.addRoutes({ path: '/tarefas', methods: [HttpMethod.POST], integration, authorizer });
    this.api.addRoutes({
      path: '/tarefas/{id}',
      methods: [HttpMethod.GET],
      integration,
      authorizer,
    });

    const accessLogs = new logs.LogGroup(this, 'BuyerApiAccessLogs', {
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    new HttpStage(this, 'BuyerApiStage', {
      httpApi: this.api,
      stageName: '$default',
      autoDeploy: true,
      throttle: { rateLimit: 5, burstLimit: 10 },
      accessLogSettings: {
        destination: new LogGroupLogDestination(accessLogs),
        format: AccessLogFormat.jsonWithStandardFields(),
      },
    });

    new CfnOutput(this, 'BuyerApiUrl', { value: this.api.apiEndpoint });
    new CfnOutput(this, 'UserPoolId', { value: this.userPool.userPoolId });
    new CfnOutput(this, 'UserPoolClientId', { value: this.client.userPoolClientId });
  }
}
