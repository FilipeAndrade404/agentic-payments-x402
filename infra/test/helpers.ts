import { fileURLToPath } from 'node:url';
import { App, Validations } from 'aws-cdk-lib';
import { AwsSolutionsChecks } from 'cdk-nag';
import { BuyerStack } from '../lib/buyer-stack.js';
import { SellerStack } from '../lib/seller-stack.js';
import { WalletStack } from '../lib/wallet-stack.js';

export const PROJECT_NAME = 'agentic-payments-x402';
export const FACILITATOR_URL = 'https://x402.org/facilitator';
const SELLER_CODE = fileURLToPath(new URL('./fixtures/seller-lambda', import.meta.url));
const API_CODE = fileURLToPath(new URL('./fixtures/api-lambda', import.meta.url));
const WALLET_CODE = fileURLToPath(new URL('./fixtures/wallet-lambda', import.meta.url));
export const SELLER_KEY_ARN =
  'arn:aws:kms:us-east-1:123456789012:key/11111111-2222-3333-4444-555555555555';
export const SELLER_API_URL = 'https://seller.example.test';

interface BuildOptions {
  /** Synthesize without account/region, as `cdk synth` does in CI. */
  readonly envAgnostic?: boolean;
}

function newApp({ envAgnostic = false }: BuildOptions) {
  const app = new App();
  const env = envAgnostic ? {} : { env: { account: '123456789012', region: 'us-east-1' } };
  return { app, env };
}

export function buildStack(options: BuildOptions = {}): { app: App; stack: WalletStack } {
  const { app, env } = newApp(options);
  const stack = new WalletStack(app, 'TestStack', {
    projectName: PROJECT_NAME,
    codePath: WALLET_CODE,
    sellerWalletKeyArn: SELLER_KEY_ARN,
    sellerApiUrl: SELLER_API_URL,
    ...env,
  });
  return { app, stack };
}

export function buildSellerStack(options: BuildOptions = {}): { app: App; stack: SellerStack } {
  const { app, env } = newApp(options);
  const stack = new SellerStack(app, 'TestSellerStack', {
    projectName: PROJECT_NAME,
    codePath: SELLER_CODE,
    facilitatorUrl: FACILITATOR_URL,
    ...env,
  });
  return { app, stack };
}

export const FRONTEND_ORIGIN = 'http://localhost:5173';

/** The buyer stack with the real wallet stack next to it, as `bin/app.ts` wires them. */
export function buildBuyerStack(options: BuildOptions = {}): {
  app: App;
  stack: BuyerStack;
  wallet: WalletStack;
} {
  const { app, stack: wallet } = buildStack(options);
  const env = options.envAgnostic ? {} : { env: { account: '123456789012', region: 'us-east-1' } };
  const stack = new BuyerStack(app, 'TestBuyerStack', {
    projectName: PROJECT_NAME,
    codePath: API_CODE,
    ledger: wallet.ledger,
    allowedOrigins: [FRONTEND_ORIGIN],
    ...env,
  });
  return { app, stack, wallet };
}

/** Same rule pack `bin/app.ts` registers, so tests fail exactly when `cdk synth` would. */
export function withNag(app: App): App {
  Validations.of(app).addPlugins(new AwsSolutionsChecks(app));
  return app;
}
