import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { PROJECT_NAME, buildStack } from './helpers.js';

describe('WalletStack', () => {
  const template = Template.fromStack(buildStack().stack);

  it('creates a secp256k1 signing key, the curve used by Base', () => {
    template.hasResourceProperties('AWS::KMS::Key', {
      KeySpec: 'ECC_SECG_P256K1',
      KeyUsage: 'SIGN_VERIFY',
    });
  });

  it('names the key with the project prefix', () => {
    template.hasResourceProperties('AWS::KMS::Alias', {
      AliasName: `alias/${PROJECT_NAME}/buyer-wallet`,
    });
  });

  it('lets the payment role only sign and read the public key, on this key alone', () => {
    template.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: {
        Statement: [
          {
            Effect: 'Allow',
            Action: ['kms:Sign', 'kms:GetPublicKey'],
            Resource: { 'Fn::GetAtt': [Match.stringLikeRegexp('^BuyerWalletKey'), 'Arn'] },
          },
        ],
      },
    });
  });

  it('denies kms:Sign in the key policy to every principal except the payment role', () => {
    template.hasResourceProperties('AWS::KMS::Key', {
      KeyPolicy: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Sid: 'OnlyPaymentRoleSigns',
            Effect: 'Deny',
            Principal: { AWS: '*' },
            Action: 'kms:Sign',
            Condition: {
              ArnNotEquals: {
                'aws:PrincipalArn': {
                  'Fn::GetAtt': [Match.stringLikeRegexp('^PaymentSignerRole'), 'Arn'],
                },
              },
            },
          }),
        ]),
      },
    });
  });

  it('lets only Lambda assume the payment role', () => {
    template.hasResourceProperties('AWS::IAM::Role', {
      AssumeRolePolicyDocument: {
        Statement: [
          Match.objectLike({
            Action: 'sts:AssumeRole',
            Principal: { Service: 'lambda.amazonaws.com' },
          }),
        ],
      },
    });
  });

  it('never grants a bare "*" resource in an IAM policy', () => {
    const policies = template.findResources('AWS::IAM::Policy');
    expect(JSON.stringify(policies)).not.toMatch(/"Resource":"\*"/);
  });
});
