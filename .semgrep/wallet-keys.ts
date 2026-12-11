// Fixture for `semgrep --test .semgrep/`: each `ruleid:` line must match, each `ok:` must not.
import { privateKeyToAccount } from 'viem/accounts';

// ruleid: wallet-private-key-from-env
const key = process.env.BUYER_PRIVATE_KEY;

// ruleid: wallet-private-key-from-env
const words = process.env['WALLET_MNEMONIC'];

// ok: wallet-private-key-from-env
const keyId = process.env.WALLET_KMS_KEY_ID;

// ruleid: wallet-local-signer
const account = privateKeyToAccount('0x0000000000000000000000000000000000000000000000000000000000000001');

export { key, words, keyId, account };
