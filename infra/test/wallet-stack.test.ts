import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { PROJECT_NAME, SELLER_API_URL, SELLER_KEY_ARN, buildStack } from './helpers.js';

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

  it('gives the payment role exactly what a purchase needs, each on one resource', () => {
    template.hasResourceProperties('AWS::IAM::Policy', {
      Roles: [{ Ref: Match.stringLikeRegexp('^PaymentSignerRole') }],
      PolicyDocument: {
        Statement: [
          {
            Effect: 'Allow',
            Action: ['kms:Sign', 'kms:GetPublicKey'],
            Resource: { 'Fn::GetAtt': [Match.stringLikeRegexp('^BuyerWalletKey'), 'Arn'] },
          },
          {
            Effect: 'Allow',
            Action: ['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:UpdateItem'],
            Resource: [{ 'Fn::GetAtt': [Match.stringLikeRegexp('^BudgetLedger'), 'Arn'] }],
          },
          {
            Sid: 'ReadSellerAddress',
            Effect: 'Allow',
            Action: 'kms:GetPublicKey',
            Resource: SELLER_KEY_ARN,
          },
          {
            Effect: 'Allow',
            Action: ['logs:CreateLogStream', 'logs:PutLogEvents'],
            Resource: { 'Fn::GetAtt': [Match.stringLikeRegexp('^PaymentFunctionLogs'), 'Arn'] },
          },
        ],
      },
    });
  });

  it('never lets the payment role sign with the seller key or scan the budget table', () => {
    const policies = JSON.stringify(template.findResources('AWS::IAM::Policy'));
    expect(policies).not.toMatch(/dynamodb:(Scan|Query|DeleteItem|\*)/);
    const sellerStatements = Object.values(template.findResources('AWS::IAM::Policy'))
      .flatMap(
        (policy) =>
          (
            policy as {
              Properties: {
                PolicyDocument: { Statement: { Resource: unknown; Action: unknown }[] };
              };
            }
          ).Properties.PolicyDocument.Statement,
      )
      .filter((statement) => statement.Resource === SELLER_KEY_ARN);
    expect(sellerStatements).toEqual([expect.objectContaining({ Action: 'kms:GetPublicKey' })]);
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

  it('keeps the budget ledger on demand, keyed by task, with point-in-time recovery', () => {
    template.hasResourceProperties('AWS::DynamoDB::Table', {
      KeySchema: [
        { AttributeName: 'pk', KeyType: 'HASH' },
        { AttributeName: 'sk', KeyType: 'RANGE' },
      ],
      BillingMode: 'PAY_PER_REQUEST',
      PointInTimeRecoverySpecification: { PointInTimeRecoveryEnabled: true },
    });
  });

  it('runs the payment Lambda with the signing role and only non-secret configuration', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      Runtime: 'nodejs26.x',
      Architectures: ['arm64'],
      Role: { 'Fn::GetAtt': [Match.stringLikeRegexp('^PaymentSignerRole'), 'Arn'] },
      Environment: {
        Variables: {
          WALLET_KEY_ID: { Ref: Match.stringLikeRegexp('^BuyerWalletKey') },
          SELLER_WALLET_KEY_ID: SELLER_KEY_ARN,
          SELLER_API_URL,
          LEDGER_TABLE: { Ref: Match.stringLikeRegexp('^BudgetLedger') },
        },
      },
    });
    const functions = JSON.stringify(template.findResources('AWS::Lambda::Function'));
    expect(functions).not.toMatch(/PRIVATE|MNEMONIC|SEED|SECRET/i);
  });

  it('does not expose the payment Lambda to the internet', () => {
    template.resourceCountIs('AWS::Lambda::Url', 0);
    template.resourceCountIs('AWS::ApiGatewayV2::Api', 0);
    template.resourceCountIs('AWS::Lambda::Permission', 0);
  });

  it('keeps payment logs for 30 days', () => {
    template.hasResourceProperties('AWS::Logs::LogGroup', { RetentionInDays: 30 });
  });
});
