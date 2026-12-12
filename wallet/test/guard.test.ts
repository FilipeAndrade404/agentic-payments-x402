import { describe, expect, it } from 'vitest';
import { PaymentBlocked } from '../src/errors.js';
import { selectPayment } from '../src/guard.js';
import { OTHER_ADDRESS, SELLER_PAY_TO, paymentRequired, requirement } from './helpers.js';

function reasonFor(accepts: ReturnType<typeof requirement>[], x402Version = 2): string {
  try {
    selectPayment({ ...paymentRequired(accepts), x402Version }, SELLER_PAY_TO);
  } catch (error) {
    if (error instanceof PaymentBlocked) return error.reason;
    throw error;
  }
  return 'accepted';
}

describe('selectPayment', () => {
  it('accepts exact USDC on Base Sepolia to the configured seller', () => {
    const payment = selectPayment(paymentRequired([requirement()]), SELLER_PAY_TO);
    expect(payment.amount).toBe(30000n);
    expect(payment.payTo).toBe(SELLER_PAY_TO);
  });

  it('accepts the recipient regardless of address casing', () => {
    const payment = selectPayment(
      paymentRequired([requirement({ payTo: SELLER_PAY_TO.toLowerCase() })]),
      SELLER_PAY_TO,
    );
    expect(payment.amount).toBe(30000n);
  });

  it('picks the cheapest acceptable option and skips the ones that fail', () => {
    const payment = selectPayment(
      paymentRequired([
        requirement({ network: 'eip155:8453', amount: '1' }),
        requirement({ amount: '30000' }),
        requirement({ amount: '20000' }),
      ]),
      SELLER_PAY_TO,
    );
    expect(payment.amount).toBe(20000n);
  });

  it.each([
    ['mainnet instead of Base Sepolia', { network: 'eip155:8453' }, 'network_mismatch'],
    ['another token', { asset: OTHER_ADDRESS }, 'asset_mismatch'],
    ['a token that is not an address', { asset: 'USDC' }, 'asset_mismatch'],
    ['another recipient', { payTo: OTHER_ADDRESS }, 'pay_to_mismatch'],
    ['a recipient that is not an address', { payTo: 'seller' }, 'pay_to_mismatch'],
    ['a zero amount', { amount: '0' }, 'invalid_amount'],
    ['a decimal amount', { amount: '0.03' }, 'invalid_amount'],
    ['a negative amount', { amount: '-1' }, 'invalid_amount'],
    ['an absurd amount', { amount: '1'.repeat(16) }, 'invalid_amount'],
    ['another scheme', { scheme: 'upto' }, 'unsupported_payment'],
    [
      'a Permit2 transfer',
      { extra: { name: 'USDC', version: '2', assetTransferMethod: 'permit2' } },
      'unsupported_payment',
    ],
    ['a long-lived authorization', { maxTimeoutSeconds: 3600 }, 'unsupported_payment'],
    ['a zero timeout', { maxTimeoutSeconds: 0 }, 'unsupported_payment'],
  ])('refuses %s', (_label, overrides, reason) => {
    expect(reasonFor([requirement(overrides)])).toBe(reason);
  });

  it('refuses x402 v1 and an empty list of options', () => {
    expect(reasonFor([requirement()], 1)).toBe('invalid_payment_required');
    expect(reasonFor([])).toBe('invalid_payment_required');
  });
});
