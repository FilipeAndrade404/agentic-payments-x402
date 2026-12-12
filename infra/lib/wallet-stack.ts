import { CfnOutput, Duration, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as kms from 'aws-cdk-lib/aws-kms';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import type { Construct } from 'constructs';

export interface WalletStackProps extends StackProps {
  /** Prefix for names and aliases, so resources never collide in a shared account. */
  readonly projectName: string;
  /** Folder with the bundled payment Lambda (`wallet/dist`, built by `npm run build`). */
  readonly codePath: string;
  /** Seller receiving key: the wallet derives the only recipient it pays from its public key. */
  readonly sellerWalletKeyArn: string;
  /** Seller API base URL: the only origin the wallet calls. */
  readonly sellerApiUrl: string;
}

/**
 * Buyer wallet for x402 payments on Base Sepolia.
 *
 * The private key is an AWS KMS key on the secp256k1 curve (ECC_SECG_P256K1, the curve used by
 * Ethereum and Base). It never leaves KMS: the payment code asks KMS to sign and gets back only the
 * signature. Only the payment role can sign, enforced twice: by the role's IAM policy and by an
 * explicit deny in the key policy for every other principal.
 *
 * The payment Lambda runs with that role. It checks each 402 against this configuration, reserves
 * the amount in the task budget (DynamoDB) and only then signs. The agent comes in a later PR and
 * will only be allowed to invoke the Lambda: it never reaches KMS or the budget table.
 */
export class WalletStack extends Stack {
  public readonly walletKey: kms.Key;
  public readonly paymentRole: iam.Role;
  public readonly ledger: dynamodb.Table;
  public readonly paymentFunction: lambda.Function;

  constructor(scope: Construct, id: string, props: WalletStackProps) {
    super(scope, id, props);

    this.paymentRole = new iam.Role(this, 'PaymentSignerRole', {
      description: 'Execution role of the payment Lambda: the only principal allowed to sign',
      assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com'),
    });

    this.walletKey = new kms.Key(this, 'BuyerWalletKey', {
      description: 'Buyer wallet (secp256k1) that signs x402 payments on Base Sepolia',
      keySpec: kms.KeySpec.ECC_SECG_P256K1,
      keyUsage: kms.KeyUsage.SIGN_VERIFY,
      alias: `alias/${props.projectName}/buyer-wallet`,
      // Test wallet: `cdk destroy` schedules deletion after the shortest window KMS allows.
      pendingWindow: Duration.days(7),
      removalPolicy: RemovalPolicy.DESTROY,
    });

    // kms:GetPublicKey derives the wallet address; kms:Sign signs the x402 payment payload.
    this.walletKey.grant(this.paymentRole, 'kms:Sign', 'kms:GetPublicKey');

    // In a key policy, resources "*" means "this key", never other resources.
    const onlyPaymentRoleSigns = new iam.PolicyStatement({
      sid: 'OnlyPaymentRoleSigns',
      effect: iam.Effect.DENY,
      principals: [new iam.AnyPrincipal()],
      actions: ['kms:Sign'],
      resources: ['*'],
      conditions: { ArnNotEquals: { 'aws:PrincipalArn': this.paymentRole.roleArn } },
    });
    this.walletKey.addToResourcePolicy(onlyPaymentRoleSigns);

    // Ceiling, reservations and confirmed spend per task. The ceiling is written by the backend
    // API (Cognito-protected, later PR); the payment Lambda only moves amounts with conditional
    // transactions.
    this.ledger = new dynamodb.Table(this, 'BudgetLedger', {
      partitionKey: { name: 'pk', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'sk', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
      removalPolicy: RemovalPolicy.DESTROY,
    });
    // GetItem reads the balance; PutItem and UpdateItem are what TransactWriteItems needs for the
    // reservation, confirmation and release. No Scan, Query, DeleteItem or table admin.
    this.ledger.grant(
      this.paymentRole,
      'dynamodb:GetItem',
      'dynamodb:PutItem',
      'dynamodb:UpdateItem',
    );

    // The payment Lambda reads the seller's address; it cannot sign with the seller key.
    this.paymentRole.addToPolicy(
      new iam.PolicyStatement({
        sid: 'ReadSellerAddress',
        actions: ['kms:GetPublicKey'],
        resources: [props.sellerWalletKeyArn],
      }),
    );

    const functionLogs = new logs.LogGroup(this, 'PaymentFunctionLogs', {
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    functionLogs.grantWrite(this.paymentRole);

    this.paymentFunction = new lambda.Function(this, 'PaymentFunction', {
      description: 'Buyer wallet: checks the 402, reserves budget, signs in KMS',
      runtime: lambda.Runtime.NODEJS_26_X,
      architecture: lambda.Architecture.ARM_64,
      handler: 'lambda.handler',
      code: lambda.Code.fromAsset(props.codePath),
      role: this.paymentRole,
      logGroup: functionLogs,
      memorySize: 256,
      timeout: Duration.seconds(30),
      environment: {
        WALLET_KEY_ID: this.walletKey.keyId,
        SELLER_WALLET_KEY_ID: props.sellerWalletKeyArn,
        SELLER_API_URL: props.sellerApiUrl,
        LEDGER_TABLE: this.ledger.tableName,
      },
    });

    new CfnOutput(this, 'WalletKeyArn', { value: this.walletKey.keyArn });
    new CfnOutput(this, 'PaymentRoleArn', { value: this.paymentRole.roleArn });
    new CfnOutput(this, 'PaymentFunctionName', { value: this.paymentFunction.functionName });
    new CfnOutput(this, 'LedgerTableName', { value: this.ledger.tableName });
  }
}
