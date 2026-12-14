#!/usr/bin/env node
import { fileURLToPath } from 'node:url';
import { App, Validations } from 'aws-cdk-lib';
import { AwsSolutionsChecks } from 'cdk-nag';
import { AgentStack } from '../lib/agent-stack.js';
import { BuyerStack } from '../lib/buyer-stack.js';
import { SellerStack } from '../lib/seller-stack.js';
import { WalletStack } from '../lib/wallet-stack.js';

const app = new App();

function requiredContext(key: string): string {
  const value: unknown = app.node.tryGetContext(key);
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`Missing context value "${key}" (see cdk.json)`);
  }
  return value;
}

function requiredList(key: string): string[] {
  const value: unknown = app.node.tryGetContext(key);
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    !value.every((item) => typeof item === 'string')
  ) {
    throw new Error(`Missing context list "${key}" (see cdk.json)`);
  }
  return value;
}

const projectName = requiredContext('projectName');
const env = {
  ...(process.env.CDK_DEFAULT_ACCOUNT && { account: process.env.CDK_DEFAULT_ACCOUNT }),
  ...(process.env.CDK_DEFAULT_REGION && { region: process.env.CDK_DEFAULT_REGION }),
};

const seller = new SellerStack(app, `${projectName}-seller`, {
  projectName,
  // Built by `npm run build` in seller/ (the CI `infra` job builds it before synth).
  codePath: fileURLToPath(new URL('../../seller/dist', import.meta.url)),
  facilitatorUrl: requiredContext('x402FacilitatorUrl'),
  env,
});

const wallet = new WalletStack(app, `${projectName}-wallet`, {
  projectName,
  // Built by `npm run build` in wallet/.
  codePath: fileURLToPath(new URL('../../wallet/dist', import.meta.url)),
  sellerWalletKeyArn: seller.walletKey.keyArn,
  sellerApiUrl: seller.api.apiEndpoint,
  env,
});

const agent = new AgentStack(app, `${projectName}-agent`, {
  projectName,
  // Built by `uv run python build.py` in agent/.
  codePath: fileURLToPath(new URL('../../agent/dist/agent.zip', import.meta.url)),
  modelId: requiredContext('bedrockModelId'),
  inferenceRegions: requiredList('bedrockInferenceRegions'),
  walletFunction: wallet.paymentFunction,
  env,
});

new BuyerStack(app, `${projectName}-buyer`, {
  projectName,
  // Built by `npm run build` in api/.
  codePath: fileURLToPath(new URL('../../api/dist', import.meta.url)),
  ledger: wallet.ledger,
  // Built by `npm run build` in frontend/ (page + the Lambda that serves it).
  frontendPath: fileURLToPath(new URL('../../frontend/dist-lambda', import.meta.url)),
  localCallbackUrls: requiredList('localCallbackUrls'),
  agentRuntimeArn: agent.runtime.attrAgentRuntimeArn,
  env,
});

// cdk-nag v3 runs as a CDK policy-validation plugin: unacknowledged errors fail `cdk synth`.
Validations.of(app).addPlugins(new AwsSolutionsChecks(app, { verbose: true }));
