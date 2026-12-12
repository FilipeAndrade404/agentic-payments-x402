import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { AGENT_RUNTIME_ARN, LOCAL_CALLBACK, buildBuyerStack } from './helpers.js';

describe('BuyerStack', () => {
  const template = Template.fromStack(buildBuyerStack().stack);

  it('lets only an admin create users: public sign-up is disabled', () => {
    template.hasResourceProperties('AWS::Cognito::UserPool', {
      AdminCreateUserConfig: Match.objectLike({ AllowAdminCreateUserOnly: true }),
      Policies: {
        PasswordPolicy: Match.objectLike({
          MinimumLength: 12,
          RequireLowercase: true,
          RequireUppercase: true,
          RequireNumbers: true,
          RequireSymbols: true,
        }),
      },
    });
  });

  it('signs in only through Cognito managed login: code + PKCE, no password flow on the client', () => {
    template.hasResourceProperties('AWS::Cognito::UserPoolClient', {
      GenerateSecret: false,
      AllowedOAuthFlows: ['code'],
      AllowedOAuthFlowsUserPoolClient: true,
      AllowedOAuthScopes: ['openid', 'email'],
      SupportedIdentityProviders: ['COGNITO'],
      ExplicitAuthFlows: ['ALLOW_REFRESH_TOKEN_AUTH'],
      PreventUserExistenceErrors: 'ENABLED',
      AccessTokenValidity: 60,
      CallbackURLs: [
        {
          'Fn::Join': [
            '',
            [
              'https://',
              { 'Fn::GetAtt': [Match.stringLikeRegexp('^FrontendDistribution'), 'DomainName'] },
              '/',
            ],
          ],
        },
        LOCAL_CALLBACK,
      ],
    });
    template.resourceCountIs('AWS::Cognito::UserPoolDomain', 1);
  });

  it('validates Cognito JWTs from this pool, for this client, from the Authorization header', () => {
    template.hasResourceProperties('AWS::ApiGatewayV2::Authorizer', {
      AuthorizerType: 'JWT',
      IdentitySource: ['$request.header.Authorization'],
      JwtConfiguration: {
        Audience: [{ Ref: Match.stringLikeRegexp('^BuyerUserPoolWebClient') }],
        Issuer: {
          'Fn::Join': ['', Match.arrayWith([Match.stringLikeRegexp('cognito-idp')])],
        },
      },
    });
  });

  it('protects every route with the JWT authorizer', () => {
    const routes = Object.values(template.findResources('AWS::ApiGatewayV2::Route')) as {
      Properties: { RouteKey: string; AuthorizationType: string; AuthorizerId?: unknown };
    }[];
    expect(routes.map((route) => route.Properties.RouteKey).sort()).toEqual([
      'GET /tarefas/{id}',
      'POST /tarefas',
    ]);
    for (const route of routes) {
      expect(route.Properties.AuthorizationType).toBe('JWT');
      expect(route.Properties.AuthorizerId).toBeDefined();
    }
  });

  function policyOf(rolePrefix: string) {
    const policies = Object.values(template.findResources('AWS::IAM::Policy')) as {
      Properties: {
        Roles: { Ref: string }[];
        PolicyDocument: { Statement: Record<string, unknown>[] };
      };
    }[];
    const policy = policies.find((p) =>
      p.Properties.Roles.some((role) => role.Ref.startsWith(rolePrefix)),
    );
    if (!policy) throw new Error(`no policy for ${rolePrefix}`);
    return policy.Properties.PolicyDocument.Statement;
  }

  it('lets the API create and read tasks and start the runner, but never change a ceiling', () => {
    const statements = policyOf('BuyerApiRole');
    expect(statements.map((statement) => statement.Action)).toEqual([
      ['dynamodb:GetItem', 'dynamodb:PutItem'],
      ['logs:CreateLogStream', 'logs:PutLogEvents'],
      'lambda:InvokeFunction',
    ]);
    expect(statements[2]).toMatchObject({
      Sid: 'StartTaskRunner',
      Resource: { 'Fn::GetAtt': [expect.stringMatching(/^TaskRunnerFunction/), 'Arn'] },
    });
    expect(JSON.stringify(statements)).not.toMatch(/UpdateItem|kms:|bedrock/);
  });

  it('lets the runner update a task only without touching ceiling, balances, owner or question', () => {
    const statements = policyOf('TaskRunnerRole');
    expect(statements[0]).toMatchObject({
      Sid: 'UpdateTaskStatusOnly',
      Action: 'dynamodb:UpdateItem',
      Condition: {
        'ForAllValues:StringNotEquals': {
          'dynamodb:Attributes': [
            'ceiling',
            'available',
            'reserved',
            'confirmed',
            'owner',
            'question',
          ],
        },
      },
    });
    expect(JSON.stringify(statements[0]?.Resource)).toMatch(/BudgetLedger/);
    expect(statements[1]).toMatchObject({
      Sid: 'InvokeBuyerAgent',
      Action: 'bedrock-agentcore:InvokeAgentRuntime',
      Resource: [AGENT_RUNTIME_ARN, `${AGENT_RUNTIME_ARN}/runtime-endpoint/DEFAULT`],
    });
    expect(JSON.stringify(statements)).not.toMatch(/PutItem|DeleteItem|kms:|lambda:InvokeFunction/);
  });

  it('runs the agent once per event: no async retries, events expire', () => {
    template.hasResourceProperties('AWS::Lambda::EventInvokeConfig', {
      MaximumRetryAttempts: 0,
      MaximumEventAgeInSeconds: 600,
    });
    template.hasResourceProperties('AWS::Lambda::Function', {
      Handler: 'runner-lambda.handler',
      Timeout: 300,
      Environment: { Variables: Match.objectLike({ AGENT_RUNTIME_ARN }) },
    });
  });

  it('passes the ledger table and the client id to the Lambda, and no secret', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      Runtime: 'nodejs26.x',
      Architectures: ['arm64'],
      Environment: {
        Variables: {
          LEDGER_TABLE: { 'Fn::ImportValue': Match.stringLikeRegexp('BudgetLedger') },
          COGNITO_CLIENT_ID: { Ref: Match.stringLikeRegexp('^BuyerUserPoolWebClient') },
          RUNNER_FUNCTION_NAME: { Ref: Match.stringLikeRegexp('^TaskRunnerFunction') },
        },
      },
    });
  });

  it('needs no CORS: the frontend and the API share the CloudFront origin', () => {
    const apis = JSON.stringify(template.findResources('AWS::ApiGatewayV2::Api'));
    expect(apis).not.toContain('CorsConfiguration');
  });

  it('serves the site from a private bucket and forwards /tarefas to the API without caching', () => {
    template.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: Match.objectLike({
        DefaultRootObject: 'index.html',
        DefaultCacheBehavior: Match.objectLike({ ViewerProtocolPolicy: 'redirect-to-https' }),
        CacheBehaviors: Match.arrayWith([
          Match.objectLike({
            PathPattern: '/tarefas/*',
            ViewerProtocolPolicy: 'https-only',
            // Managed CachingDisabled and AllViewerExceptHostHeader policies.
            CachePolicyId: '4135ea2d-6df8-44a3-9df3-4b5a84be39ad',
            OriginRequestPolicyId: 'b689b0a8-53d0-40ab-baf2-68738e2966ac',
            AllowedMethods: Match.arrayWith(['POST']),
          }),
        ]),
        Logging: Match.objectLike({ Prefix: 'cloudfront/' }),
      }),
    });
    template.hasResourceProperties('AWS::CloudFront::OriginAccessControl', {
      OriginAccessControlConfig: Match.objectLike({ SigningBehavior: 'always' }),
    });
    template.hasResourceProperties('AWS::S3::Bucket', {
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      },
      LoggingConfiguration: Match.objectLike({ LogFilePrefix: 's3/' }),
    });
  });

  it('sends a strict Content-Security-Policy and the usual security headers', () => {
    const policies = Object.values(
      template.findResources('AWS::CloudFront::ResponseHeadersPolicy'),
    ) as {
      Properties: {
        ResponseHeadersPolicyConfig: {
          SecurityHeadersConfig: { ContentSecurityPolicy: { ContentSecurityPolicy: unknown } };
        };
      };
    }[];
    const csp = JSON.stringify(
      policies[0]?.Properties.ResponseHeadersPolicyConfig.SecurityHeadersConfig
        .ContentSecurityPolicy,
    );
    for (const directive of ["default-src 'none'", "script-src 'self'", "frame-ancestors 'none'"]) {
      expect(csp).toContain(directive);
    }
    expect(csp).not.toMatch(/unsafe-inline|unsafe-eval/);
  });

  it('gives the deployment role the exact calls it makes: no wildcard actions, no "*" resource', () => {
    const statements = policyOf('FrontendPublishRole');
    expect(statements.map((statement) => statement.Action)).toEqual([
      's3:GetObject',
      ['s3:ListBucket', 's3:GetBucketTagging'],
      ['s3:PutObject', 's3:DeleteObject', 's3:AbortMultipartUpload'],
      ['cloudfront:CreateInvalidation', 'cloudfront:GetInvalidation'],
      ['logs:CreateLogStream', 'logs:PutLogEvents'],
    ]);
    const text = JSON.stringify(statements);
    expect(text).not.toMatch(/"Resource":"\*"|s3:\w+\*/);
  });

  it('throttles the stage and keeps access logs', () => {
    template.hasResourceProperties('AWS::ApiGatewayV2::Stage', {
      StageName: '$default',
      DefaultRouteSettings: { ThrottlingRateLimit: 5, ThrottlingBurstLimit: 10 },
      AccessLogSettings: Match.objectLike({ DestinationArn: Match.anyValue() }),
    });
  });
});
