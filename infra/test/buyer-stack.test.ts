import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { AGENT_RUNTIME_ARN, FRONTEND_ORIGIN, buildBuyerStack } from './helpers.js';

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

  it('uses a public web client with SRP sign-in and short-lived tokens', () => {
    template.hasResourceProperties('AWS::Cognito::UserPoolClient', {
      GenerateSecret: false,
      ExplicitAuthFlows: ['ALLOW_USER_SRP_AUTH', 'ALLOW_REFRESH_TOKEN_AUTH'],
      PreventUserExistenceErrors: 'ENABLED',
      AccessTokenValidity: 60,
    });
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

  it('allows browser calls from the frontend origin only', () => {
    template.hasResourceProperties('AWS::ApiGatewayV2::Api', {
      CorsConfiguration: Match.objectLike({
        AllowOrigins: [FRONTEND_ORIGIN],
        AllowHeaders: ['authorization', 'content-type'],
      }),
    });
  });

  it('throttles the stage and keeps access logs', () => {
    template.hasResourceProperties('AWS::ApiGatewayV2::Stage', {
      StageName: '$default',
      DefaultRouteSettings: { ThrottlingRateLimit: 5, ThrottlingBurstLimit: 10 },
      AccessLogSettings: Match.objectLike({ DestinationArn: Match.anyValue() }),
    });
  });
});
