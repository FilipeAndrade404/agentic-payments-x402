import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { FACILITATOR_URL, PROJECT_NAME, buildSellerStack } from './helpers.js';

describe('SellerStack', () => {
  const template = Template.fromStack(buildSellerStack().stack);

  it('receives USDC on a secp256k1 KMS key of its own', () => {
    template.hasResourceProperties('AWS::KMS::Key', {
      KeySpec: 'ECC_SECG_P256K1',
      KeyUsage: 'SIGN_VERIFY',
    });
    template.hasResourceProperties('AWS::KMS::Alias', {
      AliasName: `alias/${PROJECT_NAME}/seller-wallet`,
    });
  });

  it('lets the seller only read its public key: it can never sign', () => {
    const policies = JSON.stringify(template.findResources('AWS::IAM::Policy'));
    expect(policies).toContain('kms:GetPublicKey');
    expect(policies).not.toContain('kms:Sign');
    expect(policies).not.toMatch(/"Resource":"\*"/);
  });

  it('runs on arm64 with the key id and facilitator, never a private key', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      Architectures: ['arm64'],
      Handler: 'lambda.handler',
      Environment: {
        Variables: {
          SELLER_WALLET_KEY_ID: { Ref: Match.stringLikeRegexp('^SellerWalletKey') },
          X402_FACILITATOR_URL: FACILITATOR_URL,
        },
      },
    });
  });

  it('exposes the routes without a Cognito authorizer: x402 payment is the access control', () => {
    template.resourceCountIs('AWS::ApiGatewayV2::Authorizer', 0);
    template.hasResourceProperties('AWS::ApiGatewayV2::Route', {
      RouteKey: '$default',
      AuthorizationType: 'NONE',
    });
  });

  it('throttles the API and keeps access logs', () => {
    template.hasResourceProperties('AWS::ApiGatewayV2::Stage', {
      StageName: '$default',
      AutoDeploy: true,
      DefaultRouteSettings: { ThrottlingRateLimit: 10, ThrottlingBurstLimit: 20 },
      AccessLogSettings: { DestinationArn: Match.anyValue(), Format: Match.anyValue() },
    });
  });

  it('keeps logs for a bounded period', () => {
    const groups = Object.values(template.findResources('AWS::Logs::LogGroup'));
    expect(groups).toHaveLength(2);
    for (const group of groups) {
      expect(group).toMatchObject({ Properties: { RetentionInDays: 30 } });
    }
  });
});
