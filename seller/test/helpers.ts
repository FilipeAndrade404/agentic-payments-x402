import type { FacilitatorClient } from '@x402/core/server';
import type { Hono } from 'hono';
import { createApp } from '../src/app.js';

export const PAY_TO = '0x000000000000000000000000000000000000dEaD';
/** USDC on Base Sepolia, the asset the exact EVM scheme charges in. */
export const USDC_BASE_SEPOLIA = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';
/** A day when every coupon but the closed campaign is still valid. */
export const TODAY = new Date('2026-12-11T12:00:00Z');

export interface FakeFacilitator extends FacilitatorClient {
  readonly calls: { verify: number; settle: number };
}

/** In-memory facilitator: accepts any payment, counts verify/settle, never touches a chain. */
export function fakeFacilitator(): FakeFacilitator {
  const calls = { verify: 0, settle: 0 };
  return {
    calls,
    getSupported: () =>
      Promise.resolve({
        kinds: [{ x402Version: 2, scheme: 'exact', network: 'eip155:84532' }],
        extensions: [],
        signers: {},
      }),
    verify: () => {
      calls.verify += 1;
      return Promise.resolve({ isValid: true, payer: PAY_TO });
    },
    settle: () => {
      calls.settle += 1;
      return Promise.resolve({
        success: true,
        transaction: '0xabc',
        network: 'eip155:84532',
        payer: PAY_TO,
      });
    },
  };
}

export function buildApp(payTo: string | (() => Promise<string>) = PAY_TO) {
  const facilitator = fakeFacilitator();
  const app = createApp({ facilitator, payTo, now: () => TODAY });
  return { app, facilitator };
}

interface PaymentRequired {
  x402Version: number;
  resource: unknown;
  accepts: { amount: string; asset: string; network: string; payTo: string }[];
}

export function decodePaymentRequired(response: Response): PaymentRequired {
  const header = response.headers.get('payment-required');
  if (!header) throw new Error('missing PAYMENT-REQUIRED header');
  return JSON.parse(Buffer.from(header, 'base64').toString('utf8')) as PaymentRequired;
}

/**
 * Calls a paid route twice, like an x402 client: first to read the 402 requirements, then with a
 * PAYMENT-SIGNATURE built from them. The fake facilitator accepts it, so this exercises the
 * server flow (verify → handler → settle) without a wallet or a chain.
 */
export async function paidRequest(
  app: Hono,
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
): Promise<Response> {
  const init: RequestInit = { method, headers: { 'content-type': 'application/json' } };
  if (body !== undefined) init.body = JSON.stringify(body);
  const challenge = await app.request(path, init);
  const required = decodePaymentRequired(challenge);
  const payload = {
    x402Version: 2,
    resource: required.resource,
    accepted: required.accepts[0],
    payload: { signature: '0x00', authorization: {} },
  };
  return app.request(path, {
    ...init,
    headers: {
      'content-type': 'application/json',
      'payment-signature': Buffer.from(JSON.stringify(payload)).toString('base64'),
    },
  });
}
