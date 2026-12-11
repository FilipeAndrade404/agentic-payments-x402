import { CfnOutput, Duration, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as kms from 'aws-cdk-lib/aws-kms';
import type { Construct } from 'constructs';

export interface WalletStackProps extends StackProps {
  /** Prefix for names and aliases, so resources never collide in a shared account. */
  readonly projectName: string;
}

/**
 * Buyer wallet for x402 payments on Base Sepolia.
 *
 * The private key is an AWS KMS key on the secp256k1 curve (ECC_SECG_P256K1, the curve used by
 * Ethereum and Base). It never leaves KMS: the payment code asks KMS to sign and gets back only the
 * signature. Only the payment role can sign, enforced twice: by the role's IAM policy and by an
 * explicit deny in the key policy for every other principal.
 *
 * The seller API, the buyer agent and the payment Lambda come in later PRs.
 */
export class WalletStack extends Stack {
  public readonly walletKey: kms.Key;
  public readonly paymentRole: iam.Role;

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
    // nosemgrep: cdk-iam-wildcard-resource
    const onlyPaymentRoleSigns = new iam.PolicyStatement({
      sid: 'OnlyPaymentRoleSigns',
      effect: iam.Effect.DENY,
      principals: [new iam.AnyPrincipal()],
      actions: ['kms:Sign'],
      resources: ['*'],
      conditions: { ArnNotEquals: { 'aws:PrincipalArn': this.paymentRole.roleArn } },
    });
    this.walletKey.addToResourcePolicy(onlyPaymentRoleSigns);

    new CfnOutput(this, 'WalletKeyArn', { value: this.walletKey.keyArn });
    new CfnOutput(this, 'PaymentRoleArn', { value: this.paymentRole.roleArn });
  }
}
