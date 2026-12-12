import { fileURLToPath } from 'node:url';
import { App, Validations } from 'aws-cdk-lib';
import { AwsSolutionsChecks } from 'cdk-nag';
import { AgentStack } from '../lib/agent-stack.js';
import { BuyerStack } from '../lib/buyer-stack.js';
import { SellerStack } from '../lib/seller-stack.js';
import { WalletStack } from '../lib/wallet-stack.js';

export const PROJECT_NAME = 'agentic-payments-x402';
export const FACILITATOR_URL = 'https://x402.org/facilitator';
const SELLER_CODE = fileURLToPath(new URL('./fixtures/seller-lambda', import.meta.url));
const AGENT_CODE = fileURLToPath(new URL('./fixtures/agent', import.meta.url));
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

export const LOCAL_CALLBACK = 'http://localhost:5173/';
const FRONTEND_CODE = fileURLToPath(new URL('./fixtures/frontend', import.meta.url));
export const MODEL_ID = 'anthropic.claude-haiku-4-5-20251001-v1:0';
export const AGENT_RUNTIME_ARN =
  'arn:aws:bedrock-agentcore:us-east-1:123456789012:runtime/agentic_payments_x402_buyer-abc123';

/** The agent stack with the real wallet stack next to it, as `bin/app.ts` wires them. */
export function buildAgentStack(options: BuildOptions = {}): {
  app: App;
  stack: AgentStack;
  wallet: WalletStack;
} {
  const { app, stack: wallet } = buildStack(options);
  const env = options.envAgnostic ? {} : { env: { account: '123456789012', region: 'us-east-1' } };
  const stack = new AgentStack(app, 'TestAgentStack', {
    projectName: PROJECT_NAME,
    codePath: AGENT_CODE,
    modelId: MODEL_ID,
    inferenceRegions: ['us-east-1', 'us-east-2', 'us-west-2'],
    walletFunction: wallet.paymentFunction,
    ...env,
  });
  return { app, stack, wallet };
}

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
    frontendPath: FRONTEND_CODE,
    localCallbackUrls: [LOCAL_CALLBACK],
    agentRuntimeArn: AGENT_RUNTIME_ARN,
    ...env,
  });
  return { app, stack, wallet };
}

/** Same rule pack `bin/app.ts` registers, so tests fail exactly when `cdk synth` would. */
export function withNag(app: App): App {
  Validations.of(app).addPlugins(new AwsSolutionsChecks(app));
  return app;
}
