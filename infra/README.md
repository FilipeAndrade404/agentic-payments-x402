# infra

CDK (TypeScript) app for the x402 buyer and seller on AWS.

```bash
npm ci
npm run check      # format, lint, types, tests (with coverage) and synth with cdk-nag
npx cdk diff
npx cdk deploy --all   # manual only: deploying from CI/CD is not allowed in this project
```

`cdk synth` runs [cdk-nag](https://github.com/cdklabs/cdk-nag) `AwsSolutionsChecks` as a validation
plugin: any unacknowledged finding fails the synth. Acknowledgments live next to the resource, always
with a `reason`.

## Stacks

- `agentic-payments-x402-wallet`: the buyer wallet, an AWS KMS key on secp256k1
  (`ECC_SECG_P256K1`, `SIGN_VERIFY`), and the payment role, the only principal allowed to call
  `kms:Sign` on it (IAM policy + explicit deny in the key policy). The payment Lambda runs with
  that role, next to the budget ledger (DynamoDB, on demand, point-in-time recovery). The role can
  read and update ledger items but not scan or delete them, and it can only read the seller key's
  address. The Lambda has no URL or API: only the agent (next PR) will be allowed to invoke it.
  Synth needs `wallet/dist`: run `npm run build` in `wallet/`. Depends on the seller stack.
- `agentic-payments-x402-seller`: the seller API (Lambda on Node.js 26, arm64, behind an HTTP API
  with throttling and access logs) and its receiving wallet, a second secp256k1 KMS key the seller
  can only read (`kms:GetPublicKey`). Synth needs `seller/dist`: run `npm run build` in `seller/`.
- `agentic-payments-x402-buyer`: buyer access and frontend. A Cognito user pool with public sign-up disabled
  (users are invited by an admin) and the buyer API (HTTP API + Lambda). Every route goes through a
  JWT authorizer for the pool's web client, so a request without a valid token gets 401 before the
  Lambda runs. The API role can create and read tasks in the ledger (`PutItem`, `GetItem`), never
  update them, so a ceiling cannot change after the task exists. Browser origins come from the
  `frontendOrigins` context. Synth needs `api/dist`: run `npm run build` in `api/`.
- `agentic-payments-x402-agent`: the buyer agent on Bedrock AgentCore Runtime (Python 3.13 code,
  from `agent/dist/agent.zip`, built by `uv run python build.py` in `agent/`). Its role can call
  Claude Haiku 4.5 through the US inference profile and invoke the wallet Lambda; no KMS, no ledger.
  The model and Regions come from the `bedrockModelId` and `bedrockInferenceRegions` context.
- The buyer stack also has the task runner: the API invokes it asynchronously after creating a task
  (no retries), and it calls the agent and writes the answer. Its `UpdateItem` carries an IAM
  condition that rejects any update naming `ceiling`, the balances, `owner` or `question`.
- The buyer stack also serves the frontend from the same HTTP API (`frontend/dist-lambda`, built by
  `npm run build`): a small Lambda answers `GET /`, `/config.json` and `/assets/*` with a strict CSP
  and the usual security headers, so page and `/tarefas` share one https origin. These three routes
  are the only ones without the JWT authorizer. The organization's SCP blocks CloudFront, which is
  why the page is not on S3 + CloudFront. Sign-in goes through Cognito managed login (authorization
  code + PKCE); the client has no password flow. Callbacks: the API URL plus `localCallbackUrls`
  from the context (Vite dev server and CLI).
