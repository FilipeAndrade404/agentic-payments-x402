import {
  CfnOutput,
  Duration,
  RemovalPolicy,
  Stack,
  type StackProps,
  Validations,
} from 'aws-cdk-lib';
import { AccessLogFormat } from 'aws-cdk-lib/aws-apigateway';
import { HttpApi, HttpStage, LogGroupLogDestination } from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as kms from 'aws-cdk-lib/aws-kms';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import type { Construct } from 'constructs';

export interface SellerStackProps extends StackProps {
  /** Prefix for names and aliases, so resources never collide in a shared account. */
  readonly projectName: string;
  /** Folder with the bundled seller Lambda (`seller/dist`, built by `npm run build`). */
  readonly codePath: string;
  /** x402 facilitator that verifies and settles payments on Base Sepolia. */
  readonly facilitatorUrl: string;
}

/**
 * Seller API of the Compras track: three routes paid through x402 v2 on Base Sepolia, plus the
 * free offer list and shelf prices. The routes are public on purpose: x402 clients pay per call
 * without a Cognito login, as the challenge requires.
 *
 * USDC lands on the address of a second secp256k1 KMS key. The seller only reads its public key
 * (`kms:GetPublicKey`) to publish the address; it has no permission to sign.
 */
export class SellerStack extends Stack {
  public readonly walletKey: kms.Key;
  public readonly role: iam.Role;
  public readonly api: HttpApi;

  constructor(scope: Construct, id: string, props: SellerStackProps) {
    super(scope, id, props);

    this.walletKey = new kms.Key(this, 'SellerWalletKey', {
      description: 'Seller receiving wallet (secp256k1); the API only reads its address',
      keySpec: kms.KeySpec.ECC_SECG_P256K1,
      keyUsage: kms.KeyUsage.SIGN_VERIFY,
      alias: `alias/${props.projectName}/seller-wallet`,
      pendingWindow: Duration.days(7),
      removalPolicy: RemovalPolicy.DESTROY,
    });

    const functionLogs = new logs.LogGroup(this, 'SellerFunctionLogs', {
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    this.role = new iam.Role(this, 'SellerRole', {
      description: 'Seller Lambda: reads its receiving address and writes its own logs',
      assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com'),
    });
    this.walletKey.grant(this.role, 'kms:GetPublicKey');
    functionLogs.grantWrite(this.role);

    const handler = new lambda.Function(this, 'SellerFunction', {
      description: 'x402 seller API (Compras track, Base Sepolia)',
      runtime: lambda.Runtime.NODEJS_26_X,
      architecture: lambda.Architecture.ARM_64,
      handler: 'lambda.handler',
      code: lambda.Code.fromAsset(props.codePath),
      role: this.role,
      logGroup: functionLogs,
      memorySize: 256,
      timeout: Duration.seconds(15),
      environment: {
        SELLER_WALLET_KEY_ID: this.walletKey.keyId,
        X402_FACILITATOR_URL: props.facilitatorUrl,
      },
    });

    this.api = new HttpApi(this, 'SellerApi', {
      apiName: `${props.projectName}-seller`,
      description: 'x402 seller API: paid routes answer HTTP 402 until paid',
      defaultIntegration: new HttpLambdaIntegration('SellerIntegration', handler),
      createDefaultStage: false,
    });

    // The paid routes must stay reachable without a login: an x402 client proves it may read the
    // resource by paying for it, and the free routes are public by definition.
    Validations.of(this.api).acknowledge({
      id: 'AwsSolutions-APIG4',
      reason:
        'Seller routes are public by design: x402 payment is the access control and the ' +
        'challenge requires x402 clients to pay without a Cognito login.',
    });

    const accessLogs = new logs.LogGroup(this, 'SellerApiAccessLogs', {
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    new HttpStage(this, 'SellerApiStage', {
      httpApi: this.api,
      stageName: '$default',
      autoDeploy: true,
      // A small ceiling keeps a runaway client from spending the AWS budget.
      throttle: { rateLimit: 10, burstLimit: 20 },
      accessLogSettings: {
        destination: new LogGroupLogDestination(accessLogs),
        format: AccessLogFormat.jsonWithStandardFields(),
      },
    });

    new CfnOutput(this, 'SellerApiUrl', { value: this.api.apiEndpoint });
    new CfnOutput(this, 'SellerWalletKeyId', { value: this.walletKey.keyId });
  }
}
