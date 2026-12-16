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

  it('sends an invitation that names the challenge, links the page and carries the temporary password', () => {
    const pools = template.findResources('AWS::Cognito::UserPool');
    const pool = Object.values(pools)[0] as {
      Properties: {
        AdminCreateUserConfig: {
          InviteMessageTemplate: { EmailSubject: string; EmailMessage: unknown };
        };
      };
    };
    const invite = pool.Properties.AdminCreateUserConfig.InviteMessageTemplate;
    expect(invite.EmailSubject).toContain('Desafio 2');
    expect(invite.EmailSubject).toContain('Filipe Andrade Martins');
    const body = JSON.stringify(invite.EmailMessage);
    expect(body).toContain('{username}');
    expect(body).toContain('{####}');
    expect(body).toMatch(/BuyerApi[A-Za-z0-9]*","ApiEndpoint/);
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
            [{ 'Fn::GetAtt': [Match.stringLikeRegexp('^BuyerApi'), 'ApiEndpoint'] }, '/'],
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

  function routes() {
    return Object.values(template.findResources('AWS::ApiGatewayV2::Route')) as {
      Properties: { RouteKey: string; AuthorizationType: string; AuthorizerId?: unknown };
    }[];
  }

  it('protects every /tarefas route with the JWT authorizer', () => {
    const tarefas = routes().filter((route) => route.Properties.RouteKey.includes('/tarefas'));
    expect(tarefas.map((route) => route.Properties.RouteKey).sort()).toEqual([
      'GET /tarefas/{id}',
      'POST /tarefas',
    ]);
    for (const route of tarefas) {
      expect(route.Properties.AuthorizationType).toBe('JWT');
      expect(route.Properties.AuthorizerId).toBeDefined();
    }
  });

  it('leaves public only the page files: GET on /, /config.json and /assets/*', () => {
    const open = routes().filter((route) => route.Properties.AuthorizationType !== 'JWT');
    expect(open.map((route) => route.Properties.RouteKey).sort()).toEqual([
      'GET /',
      'GET /assets/{file+}',
      'GET /config.json',
    ]);
  });

  it('serves the page from a Lambda that can only write its logs, with the login config', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      Handler: 'index.handler',
      Runtime: 'nodejs26.x',
      MemorySize: 128,
      Environment: {
        Variables: {
          AUTH_DOMAIN: Match.anyValue(),
          USER_POOL_CLIENT_ID: { Ref: Match.stringLikeRegexp('^BuyerUserPoolWebClient') },
        },
      },
    });
    expect(policyOf('SiteRole').map((statement) => statement.Action)).toEqual([
      ['logs:CreateLogStream', 'logs:PutLogEvents'],
    ]);
  });

  it('uses no CloudFront or S3 (blocked by the organization SCP) and needs no CORS', () => {
    template.resourceCountIs('AWS::CloudFront::Distribution', 0);
    template.resourceCountIs('AWS::S3::Bucket', 0);
    expect(JSON.stringify(template.findResources('AWS::ApiGatewayV2::Api'))).not.toContain(
      'CorsConfiguration',
    );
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

  it('throttles the stage and keeps access logs', () => {
    template.hasResourceProperties('AWS::ApiGatewayV2::Stage', {
      StageName: '$default',
      DefaultRouteSettings: { ThrottlingRateLimit: 10, ThrottlingBurstLimit: 20 },
      AccessLogSettings: Match.objectLike({ DestinationArn: Match.anyValue() }),
    });
  });
});
