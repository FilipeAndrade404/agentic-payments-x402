import { GetPublicKeyCommand, KMSClient } from '@aws-sdk/client-kms';
import { argv, stdout } from 'node:process';
import { http, createPublicClient } from 'viem';
import { baseSepolia } from 'viem/chains';
import { balanceOfCall, walletReports } from './balances.js';

// Runs on your machine with your AWS profile: `npm run wallets` (see the README).
const project = 'agentic-payments-x402';
const keyIds =
  argv.length > 2
    ? argv.slice(2)
    : [`alias/${project}/buyer-wallet`, `alias/${project}/seller-wallet`];

const kms = new KMSClient({});
const chain = createPublicClient({ chain: baseSepolia, transport: http() });

const reports = await walletReports(keyIds, {
  async publicKey(keyId) {
    const { PublicKey } = await kms.send(new GetPublicKeyCommand({ KeyId: keyId }));
    if (!PublicKey) throw new Error(`KMS returned no public key for ${keyId}`);
    return PublicKey;
  },
  usdcBalance: (address) => chain.readContract(balanceOfCall(address)),
});

for (const report of reports) {
  stdout.write(
    `${report.keyId}\n  endereço: ${report.address}\n  USDC (Base Sepolia): ${report.usdc}\n  ${report.explorer}\n`,
  );
}
