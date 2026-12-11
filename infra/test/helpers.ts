import { App, Validations } from 'aws-cdk-lib';
import { AwsSolutionsChecks } from 'cdk-nag';
import { WalletStack } from '../lib/wallet-stack.js';

export const PROJECT_NAME = 'agentic-payments-x402';

/** @param envAgnostic synthesize without account/region, as `cdk synth` does in CI. */
export function buildStack({ envAgnostic = false } = {}): { app: App; stack: WalletStack } {
  const app = new App();
  const stack = new WalletStack(app, 'TestStack', {
    projectName: PROJECT_NAME,
    ...(!envAgnostic && { env: { account: '123456789012', region: 'us-east-1' } }),
  });
  return { app, stack };
}

/** Same rule pack `bin/app.ts` registers, so tests fail exactly when `cdk synth` would. */
export function withNag(app: App): App {
  Validations.of(app).addPlugins(new AwsSolutionsChecks(app));
  return app;
}
