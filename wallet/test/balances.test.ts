import { describe, expect, it } from 'vitest';
import { USDC_ADDRESS } from '../src/config.js';
import { balanceOfCall, walletReports } from '../src/balances.js';
import { fakeKms } from './helpers.js';

describe('walletReports', () => {
  it('derives each KMS wallet address and reads its USDC balance', async () => {
    const buyer = fakeKms();
    const seller = fakeKms();
    const keys: Record<string, typeof buyer> = { buyer, seller };
    const reports = await walletReports(['buyer', 'seller'], {
      publicKey: (keyId) =>
        keys[keyId]?.kms.getPublicKey(keyId) ?? Promise.reject(new Error(keyId)),
      usdcBalance: (address) => Promise.resolve(address === buyer.address ? 10_000_000n : 30_000n),
    });
    expect(reports).toEqual([
      {
        keyId: 'buyer',
        address: buyer.address,
        usdc: '10',
        explorer: `https://sepolia.basescan.org/address/${buyer.address}`,
      },
      {
        keyId: 'seller',
        address: seller.address,
        usdc: '0.03',
        explorer: `https://sepolia.basescan.org/address/${seller.address}`,
      },
    ]);
  });

  it('reads the balance from the Base Sepolia USDC contract', () => {
    const { address } = fakeKms();
    expect(balanceOfCall(address)).toMatchObject({
      address: USDC_ADDRESS,
      functionName: 'balanceOf',
      args: [address],
    });
  });
});
