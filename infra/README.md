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
  `kms:Sign` on it (IAM policy + explicit deny in the key policy).
- `agentic-payments-x402-seller`: the seller API (Lambda on Node.js 26, arm64, behind an HTTP API
  with throttling and access logs) and its receiving wallet, a second secp256k1 KMS key the seller
  can only read (`kms:GetPublicKey`). Synth needs `seller/dist`: run `npm run build` in `seller/`.
