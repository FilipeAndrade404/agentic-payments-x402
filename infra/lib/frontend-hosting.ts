import { ArnFormat, Aspects, Duration, Fn, RemovalPolicy, Stack, Validations } from 'aws-cdk-lib';
import type { HttpApi } from 'aws-cdk-lib/aws-apigatewayv2';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import { HttpOrigin, S3BucketOrigin } from 'aws-cdk-lib/aws-cloudfront-origins';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as s3 from 'aws-cdk-lib/aws-s3';
import { BucketDeployment, type ISource, Source } from 'aws-cdk-lib/aws-s3-deployment';
import { Construct } from 'constructs';

export interface FrontendHostingProps {
  /** Built frontend (`frontend/dist`, built by `npm run build`). */
  readonly sitePath: string;
  /** Buyer API: served under the same origin at /tarefas, so the browser needs no CORS. */
  readonly api: HttpApi;
  /** Cognito managed login base URL, the only other origin the page may call. */
  readonly authDomainUrl: string;
}

/**
 * The buyer frontend on S3 + CloudFront. The bucket is private (CloudFront reads it through Origin
 * Access Control) and CloudFront also forwards /tarefas to the buyer API, so the app and the API
 * share one origin. A strict Content-Security-Policy keeps the page to its own scripts.
 */
export class FrontendHosting extends Construct {
  public readonly bucket: s3.Bucket;
  public readonly distribution: cloudfront.Distribution;
  public readonly url: string;
  private readonly sitePath: string;

  constructor(scope: Construct, id: string, props: FrontendHostingProps) {
    super(scope, id);
    this.sitePath = props.sitePath;

    const accessLogs = new s3.Bucket(this, 'AccessLogs', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      // CloudFront standard logs are delivered with ACLs.
      objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_PREFERRED,
      lifecycleRules: [{ expiration: Duration.days(30) }],
      removalPolicy: RemovalPolicy.DESTROY,
      autoDeleteObjects: false,
    });
    // With `exactOptionalPropertyTypes`, a concrete Bucket does not type-check as IBucket (its
    // optional `isWebsite`); both are the same object.
    const logBucket = accessLogs as unknown as s3.IBucket;
    Validations.of(accessLogs).acknowledge({
      id: 'AwsSolutions-S1',
      reason: 'This bucket is the access-log destination; logging it into itself would loop.',
    });

    this.bucket = new s3.Bucket(this, 'Site', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      serverAccessLogsBucket: logBucket,
      serverAccessLogsPrefix: 's3/',
      removalPolicy: RemovalPolicy.DESTROY,
    });

    const securityHeaders = new cloudfront.ResponseHeadersPolicy(this, 'SecurityHeaders', {
      securityHeadersBehavior: {
        contentSecurityPolicy: {
          override: true,
          contentSecurityPolicy: [
            "default-src 'none'",
            "script-src 'self'",
            "style-src 'self'",
            `connect-src 'self' ${props.authDomainUrl}`,
            "img-src 'self'",
            "base-uri 'none'",
            "form-action 'self'",
            "frame-ancestors 'none'",
          ].join('; '),
        },
        contentTypeOptions: { override: true },
        frameOptions: { frameOption: cloudfront.HeadersFrameOption.DENY, override: true },
        referrerPolicy: {
          referrerPolicy: cloudfront.HeadersReferrerPolicy.NO_REFERRER,
          override: true,
        },
        strictTransportSecurity: {
          accessControlMaxAge: Duration.days(365),
          includeSubdomains: true,
          override: true,
        },
      },
    });

    const site = S3BucketOrigin.withOriginAccessControl(this.bucket as unknown as s3.IBucket);
    // `https://<id>.execute-api.<region>.amazonaws.com` -> host name only.
    const apiHost = Fn.select(2, Fn.split('/', props.api.apiEndpoint));
    const apiBehavior: cloudfront.BehaviorOptions = {
      origin: new HttpOrigin(apiHost, {
        protocolPolicy: cloudfront.OriginProtocolPolicy.HTTPS_ONLY,
      }),
      viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.HTTPS_ONLY,
      allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
      // Never cache API answers; forward every viewer header (Authorization included) but Host.
      cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
      originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
      responseHeadersPolicy: securityHeaders,
    };

    this.distribution = new cloudfront.Distribution(this, 'Distribution', {
      comment: 'Buyer frontend and API',
      defaultRootObject: 'index.html',
      enableLogging: true,
      logBucket,
      logFilePrefix: 'cloudfront/',
      defaultBehavior: {
        origin: site,
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        responseHeadersPolicy: securityHeaders,
      },
      additionalBehaviors: {
        '/config.json': {
          origin: site,
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.HTTPS_ONLY,
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
          responseHeadersPolicy: securityHeaders,
        },
        '/tarefas': apiBehavior,
        '/tarefas/*': apiBehavior,
      },
    });
    Validations.of(this.distribution).acknowledge(
      {
        id: 'AwsSolutions-CFR1',
        reason: 'Invite-only test app; evaluators may sign in from any country.',
      },
      {
        id: 'AwsSolutions-CFR2',
        reason:
          'AWS WAF costs a monthly fee per web ACL; the API behind it already requires a Cognito ' +
          'access token on every route and has throttling.',
      },
      {
        id: 'AwsSolutions-CFR4',
        reason:
          'Uses the default *.cloudfront.net certificate (no custom domain), where CloudFront picks ' +
          'the TLS policy; a minimum version can only be set with a custom certificate.',
      },
    );

    this.url = `https://${this.distribution.distributionDomainName}`;
  }

  /** Uploads the built site and the deploy-time config.json, then invalidates the cache. */
  publish(config: { authDomain: string; userPoolClientId: string }): void {
    const stack = Stack.of(this);
    const logGroup = new logs.LogGroup(this, 'PublishLogs', {
      retention: logs.RetentionDays.ONE_WEEK,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    const role = new iam.Role(this, 'PublishRole', {
      description: 'Uploads the buyer frontend to its bucket during cdk deploy',
      assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com'),
    });

    // Record the exact asset objects BucketDeployment reads, to grant those and nothing else.
    const assetObjects: string[] = [];
    const sources = [Source.asset(this.sitePath), Source.jsonData('config.json', config)].map(
      (source): ISource => ({
        bind(scope, context) {
          const asset = source.bind(scope, context);
          assetObjects.push(asset.bucket.arnForObjects(asset.zipObjectKey));
          return asset;
        },
      }),
    );

    new BucketDeployment(this, 'Publish', {
      sources,
      destinationBucket: this.bucket as unknown as s3.IBucket,
      distribution: this.distribution,
      distributionPaths: ['/*'],
      role,
      logGroup,
      memoryLimit: 256,
    });

    // BucketDeployment grants s3:*Object* wildcards and cloudfront invalidations on "*". This role
    // runs only during `cdk deploy`; its policy is replaced with the calls the handler makes.
    const distributionArn = stack.formatArn({
      service: 'cloudfront',
      region: '',
      resource: 'distribution',
      resourceName: this.distribution.distributionId,
      arnFormat: ArnFormat.SLASH_RESOURCE_NAME,
    });
    const scoped = new iam.PolicyDocument({
      statements: [
        new iam.PolicyStatement({ actions: ['s3:GetObject'], resources: assetObjects }),
        new iam.PolicyStatement({
          actions: ['s3:ListBucket', 's3:GetBucketTagging'],
          resources: [this.bucket.bucketArn],
        }),
        new iam.PolicyStatement({
          actions: ['s3:PutObject', 's3:DeleteObject', 's3:AbortMultipartUpload'],
          resources: [this.bucket.arnForObjects('*')],
        }),
        new iam.PolicyStatement({
          actions: ['cloudfront:CreateInvalidation', 'cloudfront:GetInvalidation'],
          resources: [distributionArn],
        }),
        new iam.PolicyStatement({
          actions: ['logs:CreateLogStream', 'logs:PutLogEvents'],
          resources: [logGroup.logGroupArn],
        }),
      ],
    });
    Aspects.of(role).add({
      visit(node) {
        if (node instanceof iam.CfnPolicy) node.policyDocument = scoped;
      },
    });
    Validations.of(role).acknowledge({
      id: `AwsSolutions-IAM5[Resource::<${stack.getLogicalId(this.bucket.node.defaultChild as s3.CfnBucket)}.Arn>/*]`,
      reason:
        'The deployment writes and deletes the site files, whose names change on every build.',
    });

    // BucketDeployment's handler is a CDK-managed singleton; its runtime moves with aws-cdk-lib.
    for (const handler of stack.node.children) {
      if (
        handler instanceof lambda.Function &&
        handler.node.id.startsWith('Custom::CDKBucketDeployment')
      ) {
        Validations.of(handler).acknowledge({
          id: 'AwsSolutions-L1',
          reason:
            'Runtime of the CDK-managed BucketDeployment handler, pinned by aws-cdk-lib and ' +
            'updated with it (Dependabot); it runs only during cdk deploy.',
        });
      }
    }
  }
}
