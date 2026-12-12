import * as iam from 'aws-cdk-lib/aws-iam';
import { describe, expect, it } from 'vitest';
import { buildSellerStack, buildStack, withNag } from './helpers.js';

describe('cdk-nag AwsSolutions', () => {
  it.each([
    ['wallet, concrete account/region', () => buildStack()],
    ['wallet, environment-agnostic', () => buildStack({ envAgnostic: true })],
    ['seller, concrete account/region', () => buildSellerStack()],
    ['seller, environment-agnostic', () => buildSellerStack({ envAgnostic: true })],
  ])('synthesizes with no unacknowledged findings: %s', (_label, build) => {
    const { app } = build();
    expect(() => withNag(app).synth()).not.toThrow();
  });

  // Proves the gate is actually armed: a new wildcard without a reason breaks the synth.
  it('blocks a wildcard permission that has no acknowledgment', () => {
    const { app, stack } = buildStack();
    stack.paymentRole.addToPolicy(
      new iam.PolicyStatement({ actions: ['s3:GetObject'], resources: ['*'] }),
    );
    expect(() => withNag(app).synth()).toThrow(/AwsSolutions-IAM5/);
  });

  it('blocks the seller role from gaining a wildcard too', () => {
    const { app, stack } = buildSellerStack();
    stack.role.addToPolicy(new iam.PolicyStatement({ actions: ['kms:Sign'], resources: ['*'] }));
    expect(() => withNag(app).synth()).toThrow(/AwsSolutions-IAM5/);
  });
});
