import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { FRONTEND_ORIGIN, buildBuyerStack } from './helpers.js';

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

  it('lets the API create and read tasks, but never change a ceiling afterwards', () => {
    template.hasResourceProperties('AWS::IAM::Policy', {
      Roles: [{ Ref: Match.stringLikeRegexp('^BuyerApiRole') }],
      PolicyDocument: {
        Statement: [
          {
            Effect: 'Allow',
            Action: ['dynamodb:GetItem', 'dynamodb:PutItem'],
            Resource: [{ 'Fn::ImportValue': Match.stringLikeRegexp('BudgetLedger') }],
          },
          Match.objectLike({ Action: ['logs:CreateLogStream', 'logs:PutLogEvents'] }),
        ],
      },
    });
    const policies = JSON.stringify(template.findResources('AWS::IAM::Policy'));
    expect(policies).not.toMatch(/dynamodb:UpdateItem|kms:|lambda:InvokeFunction/);
  });

  it('passes the ledger table and the client id to the Lambda, and no secret', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      Runtime: 'nodejs26.x',
      Architectures: ['arm64'],
      Environment: {
        Variables: {
          LEDGER_TABLE: { 'Fn::ImportValue': Match.stringLikeRegexp('BudgetLedger') },
          COGNITO_CLIENT_ID: { Ref: Match.stringLikeRegexp('^BuyerUserPoolWebClient') },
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
