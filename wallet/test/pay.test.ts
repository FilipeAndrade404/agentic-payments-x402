import { describe, expect, it, vi } from 'vitest';
import { failureReason, purchase } from '../src/pay.js';
import {
  MemoryBudgetStore,
  OTHER_ADDRESS,
  SELLER_PAY_TO,
  TASK,
  fakeSeller,
  requirement,
  walletDeps,
} from './helpers.js';

const COUPONS = {
  taskId: TASK,
  path: '/loja/cupons/aplicaveis',
  method: 'POST' as const,
  body: { loja: 'B' },
};
const SHIPPING = {
  taskId: TASK,
  path: '/entregas/cotacoes',
  method: 'POST' as const,
  body: { cep: '01001-000' },
};

describe('purchase', () => {
  it('compra útil: pays the 402 price, gets the data and records the spend', async () => {
    const ledger = new MemoryBudgetStore({ [TASK]: 50000 });
    const seller = fakeSeller();
    const deps = walletDeps({ ledger, fetch: seller.fetch });

    const outcome = await purchase(deps, COUPONS);

    expect(outcome).toMatchObject({
      status: 'paid',
      httpStatus: 200,
      spent: '0.03',
      data: { dado: 'pago' },
      balance: { ceiling: 50000, confirmed: 30000, reserved: 0, available: 20000 },
    });
    expect(seller.verified).toEqual([{ from: deps.address, to: SELLER_PAY_TO, value: 30000n }]);
    expect(deps.signCalls).toHaveLength(1);
  });

  it('dados gratuitos: free data costs nothing and never touches KMS or the budget', async () => {
    const ledger = new MemoryBudgetStore({ [TASK]: 50000 });
    const deps = walletDeps({ ledger, fetch: fakeSeller().fetch });

    const outcome = await purchase(deps, { taskId: TASK, path: '/ofertas', method: 'GET' });

    expect(outcome).toEqual({
      status: 'free',
      httpStatus: 200,
      data: { gratis: true },
      spent: '0',
    });
    expect(deps.signCalls).toHaveLength(0);
    expect(ledger.payments.size).toBe(0);
  });

  it('teto insuficiente: with a 0.03 ceiling, the 0.02 query after a 0.03 purchase is blocked before signing', async () => {
    const ledger = new MemoryBudgetStore({ [TASK]: 30000 });
    const seller = fakeSeller();
    const deps = walletDeps({ ledger, fetch: seller.fetch });

    expect(await purchase(deps, COUPONS)).toMatchObject({ status: 'paid', spent: '0.03' });
    const second = await purchase(deps, SHIPPING);

    expect(second).toMatchObject({
      status: 'blocked',
      reason: 'insufficient_budget',
      spent: '0',
      balance: { ceiling: 30000, confirmed: 30000, available: 0 },
    });
    expect(deps.signCalls).toHaveLength(1);
    expect(seller.calls.filter((call) => call.paid)).toEqual([
      { path: '/loja/cupons/aplicaveis', paid: true },
    ]);
  });

  it('with a 0.05 ceiling the same two purchases fit', async () => {
    const ledger = new MemoryBudgetStore({ [TASK]: 50000 });
    const deps = walletDeps({ ledger, fetch: fakeSeller().fetch });

    await purchase(deps, COUPONS);
    expect(await purchase(deps, SHIPPING)).toMatchObject({
      status: 'paid',
      spent: '0.02',
      balance: { confirmed: 50000, available: 0 },
    });
  });

  it('teto 0 disables purchases without signing', async () => {
    const ledger = new MemoryBudgetStore({ [TASK]: 0 });
    const deps = walletDeps({ ledger, fetch: fakeSeller().fetch });

    expect(await purchase(deps, COUPONS)).toMatchObject({
      status: 'blocked',
      reason: 'purchases_disabled',
    });
    expect(deps.signCalls).toHaveLength(0);
  });

  it('refuses a task the backend never created', async () => {
    const deps = walletDeps({ ledger: new MemoryBudgetStore(), fetch: fakeSeller().fetch });
    expect(await purchase(deps, COUPONS)).toMatchObject({
      status: 'blocked',
      reason: 'task_not_found',
    });
    expect(deps.signCalls).toHaveLength(0);
  });

  it('two concurrent purchases cannot both spend the last of the budget', async () => {
    const ledger = new MemoryBudgetStore({ [TASK]: 30000 });
    const deps = walletDeps({
      ledger,
      fetch: fakeSeller({ prices: { '/a': '20000', '/b': '20000' } }).fetch,
    });

    const outcomes = await Promise.all([
      purchase(deps, { taskId: TASK, path: '/a', method: 'GET' }),
      purchase(deps, { taskId: TASK, path: '/b', method: 'GET' }),
    ]);

    expect(outcomes.map((outcome) => outcome.status).sort()).toEqual(['blocked', 'paid']);
    expect(await ledger.balance(TASK)).toMatchObject({
      confirmed: 20000,
      reserved: 0,
      available: 10000,
    });
  });

  it.each([
    ['another network', { network: 'eip155:8453' }, 'network_mismatch'],
    ['another token', { asset: OTHER_ADDRESS }, 'asset_mismatch'],
    ['another recipient', { payTo: OTHER_ADDRESS }, 'pay_to_mismatch'],
  ])(
    'blocks a 402 asking for %s before reserving or signing',
    async (_label, overrides, reason) => {
      const ledger = new MemoryBudgetStore({ [TASK]: 50000 });
      const seller = fakeSeller({ accepts: () => [requirement(overrides)] });
      const deps = walletDeps({ ledger, fetch: seller.fetch });

      expect(await purchase(deps, COUPONS)).toMatchObject({
        status: 'blocked',
        reason,
        spent: '0',
      });
      expect(deps.signCalls).toHaveLength(0);
      expect(ledger.payments.size).toBe(0);
      expect(seller.calls.every((call) => !call.paid)).toBe(true);
    },
  );

  it.each([
    ['missing', null],
    ['unreadable', 'not-base64-json'],
  ])('blocks a 402 whose PAYMENT-REQUIRED header is %s', async (_label, rawHeader) => {
    const deps = walletDeps({
      ledger: new MemoryBudgetStore({ [TASK]: 50000 }),
      fetch: fakeSeller({ rawHeader }).fetch,
    });
    expect(await purchase(deps, COUPONS)).toMatchObject({
      status: 'blocked',
      reason: 'invalid_payment_required',
    });
    expect(deps.signCalls).toHaveLength(0);
  });

  it('only calls the configured seller', async () => {
    const seller = fakeSeller();
    const deps = walletDeps({
      ledger: new MemoryBudgetStore({ [TASK]: 50000 }),
      fetch: seller.fetch,
    });
    const outcome = await purchase(deps, {
      taskId: TASK,
      path: 'https://evil.example/pay',
      method: 'GET',
    });
    expect(outcome).toMatchObject({ status: 'blocked', reason: 'invalid_request' });
    expect(seller.calls).toHaveLength(0);
  });

  it('releases the reservation when the seller rejects the request and does not settle', async () => {
    const ledger = new MemoryBudgetStore({ [TASK]: 50000 });
    const deps = walletDeps({ ledger, fetch: fakeSeller({ settle: 'reject' }).fetch });

    expect(await purchase(deps, COUPONS)).toMatchObject({
      status: 'not_settled',
      httpStatus: 400,
      spent: '0',
      balance: { confirmed: 0, reserved: 0, available: 50000 },
    });
    expect([...ledger.payments.values()]).toEqual([
      { amount: 30000, status: 'RELEASED', detail: 'not_settled_400_unknown' },
    ]);
  });

  it('records why a verification was refused, moves no money and does not retry it', async () => {
    const ledger = new MemoryBudgetStore({ [TASK]: 50000 });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const seller = fakeSeller({ settle: 'verify_failed' });
    const deps = walletDeps({ ledger, fetch: seller.fetch });
    const reason = 'invalid_exact_evm_payload_authorization_valid_after';

    expect(await purchase(deps, COUPONS)).toMatchObject({
      status: 'not_settled',
      httpStatus: 402,
      reason,
      spent: '0',
      balance: { confirmed: 0, reserved: 0, available: 50000 },
    });
    expect([...ledger.payments.values()]).toEqual([
      { amount: 30000, status: 'RELEASED', detail: `not_settled_402_${reason}` },
    ]);
    expect(seller.calls.filter((call) => call.paid)).toHaveLength(1);
    expect(warn.mock.calls.map((call) => JSON.parse(String(call[0])) as unknown)).toEqual([
      { event: 'payment_not_settled', path: '/loja/cupons/aplicaveis', httpStatus: 402, reason },
    ]);
    warn.mockRestore();
  });

  it('a failed settlement transaction is tried once more with a new reservation and signature', async () => {
    const ledger = new MemoryBudgetStore({ [TASK]: 50000 });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const seller = fakeSeller({ settle: 'settle_failed_once' });
    const deps = walletDeps({ ledger, fetch: seller.fetch });

    expect(await purchase(deps, COUPONS)).toMatchObject({
      status: 'paid',
      spent: '0.03',
      balance: { confirmed: 30000, reserved: 0, available: 20000 },
    });
    expect([...ledger.payments.values()].map((p) => [p.status, p.detail])).toEqual([
      ['RELEASED', 'not_settled_402_transaction_failed'],
      ['CONFIRMED', expect.stringMatching(/^0x07/) as unknown],
    ]);
    // Each attempt reads its own 402 and signs a new authorization.
    expect(seller.calls).toEqual([
      { path: '/loja/cupons/aplicaveis', paid: false },
      { path: '/loja/cupons/aplicaveis', paid: true },
      { path: '/loja/cupons/aplicaveis', paid: false },
      { path: '/loja/cupons/aplicaveis', paid: true },
    ]);
    expect(deps.signCalls).toHaveLength(2);
    expect(
      warn.mock.calls.map((call) => (JSON.parse(String(call[0])) as { event: string }).event),
    ).toEqual(['payment_not_settled', 'payment_retry']);
    warn.mockRestore();
  });

  it('gives up after the second failed settlement, with the whole budget back', async () => {
    const ledger = new MemoryBudgetStore({ [TASK]: 50000 });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const seller = fakeSeller({ settle: 'settle_failed' });
    const deps = walletDeps({ ledger, fetch: seller.fetch });

    expect(await purchase(deps, COUPONS)).toMatchObject({
      status: 'not_settled',
      reason: 'transaction_failed',
      spent: '0',
      balance: { confirmed: 0, reserved: 0, available: 50000 },
    });
    expect(seller.calls.filter((call) => call.paid)).toHaveLength(2);
    expect([...ledger.payments.values()].map((p) => p.status)).toEqual(['RELEASED', 'RELEASED']);
    warn.mockRestore();
  });

  it('does not retry when the first attempt took too long for a second one to fit', async () => {
    const ledger = new MemoryBudgetStore({ [TASK]: 50000 });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const seller = fakeSeller({ settle: 'settle_failed_once' });
    let time = 1_800_000_000_000;
    const deps = walletDeps({
      ledger,
      fetch: seller.fetch,
      now: () => (time += 7_000),
    });

    expect(await purchase(deps, COUPONS)).toMatchObject({ status: 'not_settled' });
    expect(seller.calls.filter((call) => call.paid)).toHaveLength(1);
    warn.mockRestore();
  });

  it('keeps the reservation when the seller does not answer after the signature', async () => {
    const ledger = new MemoryBudgetStore({ [TASK]: 50000 });
    const deps = walletDeps({ ledger, fetch: fakeSeller({ settle: 'network_error' }).fetch });

    expect(await purchase(deps, COUPONS)).toMatchObject({
      status: 'pending',
      spent: '0.03',
      balance: { reserved: 30000, available: 20000 },
    });
  });

  it('keeps the reservation when a success comes without a settlement receipt', async () => {
    const ledger = new MemoryBudgetStore({ [TASK]: 50000 });
    const deps = walletDeps({ ledger, fetch: fakeSeller({ settle: 'ok_without_receipt' }).fetch });

    expect(await purchase(deps, COUPONS)).toMatchObject({
      status: 'pending',
      balance: { reserved: 30000 },
    });
  });

  it('releases the reservation when signing fails', async () => {
    const ledger = new MemoryBudgetStore({ [TASK]: 50000 });
    const deps = walletDeps({ ledger, fetch: fakeSeller().fetch });
    deps.kms = { ...deps.kms, sign: () => Promise.reject(new Error('KMS unavailable')) };

    await expect(purchase(deps, COUPONS)).rejects.toThrow('KMS unavailable');
    expect(await ledger.balance(TASK)).toMatchObject({ reserved: 0, available: 50000 });
  });

  it('releases the reservation when the KMS key is not the configured wallet', async () => {
    const ledger = new MemoryBudgetStore({ [TASK]: 50000 });
    const deps = walletDeps({ ledger, fetch: fakeSeller().fetch });
    deps.walletAddress = () => Promise.resolve(OTHER_ADDRESS);

    await expect(purchase(deps, COUPONS)).rejects.toThrow(/does not match the wallet address/);
    expect(await ledger.balance(TASK)).toMatchObject({ reserved: 0, available: 50000 });
  });
});

describe('failureReason', () => {
  it('turns any refusal into a short code, or unknown', () => {
    expect(failureReason(new Response('{}', { status: 500 }))).toBe('unknown');
    expect(
      failureReason(new Response('{}', { status: 402, headers: { 'payment-required': '%%%' } })),
    ).toBe('unknown');
  });
});
