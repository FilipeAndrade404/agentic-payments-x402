#!/usr/bin/env node
import { App, Validations } from 'aws-cdk-lib';
import { AwsSolutionsChecks } from 'cdk-nag';
import { WalletStack } from '../lib/wallet-stack.js';

const app = new App();

const projectName: unknown = app.node.tryGetContext('projectName');
if (typeof projectName !== 'string' || projectName.length === 0) {
  throw new Error('Missing context value "projectName" (see cdk.json)');
}

new WalletStack(app, `${projectName}-wallet`, {
  projectName,
  env: {
    ...(process.env.CDK_DEFAULT_ACCOUNT && { account: process.env.CDK_DEFAULT_ACCOUNT }),
    ...(process.env.CDK_DEFAULT_REGION && { region: process.env.CDK_DEFAULT_REGION }),
  },
});

// cdk-nag v3 runs as a CDK policy-validation plugin: unacknowledged errors fail `cdk synth`.
Validations.of(app).addPlugins(new AwsSolutionsChecks(app, { verbose: true }));
