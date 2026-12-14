import { type Address, erc20Abi, formatUnits } from 'viem';
import { USDC_ADDRESS } from './config.js';
import { addressFromSpki } from './wallet-address.js';

export interface WalletReport {
  keyId: string;
  address: Address;
  usdc: string;
  explorer: string;
}

export interface BalanceDeps {
  /** `kms:GetPublicKey` (DER SubjectPublicKeyInfo). Reading the public key cannot sign anything. */
  publicKey: (keyId: string) => Promise<Uint8Array>;
  /** ERC-20 balanceOf on Base Sepolia. */
  usdcBalance: (address: Address) => Promise<bigint>;
}

/**
 * Address and USDC balance of each KMS wallet: what to paste in the Circle faucet, and the
 * before/after balances for the evidence of a confirmed purchase.
 */
export async function walletReports(keyIds: string[], deps: BalanceDeps): Promise<WalletReport[]> {
  return Promise.all(
    keyIds.map(async (keyId) => {
      const address = addressFromSpki(await deps.publicKey(keyId));
      return {
        keyId,
        address,
        usdc: formatUnits(await deps.usdcBalance(address), 6),
        explorer: `https://sepolia.basescan.org/address/${address}`,
      };
    }),
  );
}

export const balanceOfCall = (address: Address) =>
  ({ address: USDC_ADDRESS, abi: erc20Abi, functionName: 'balanceOf', args: [address] }) as const;
