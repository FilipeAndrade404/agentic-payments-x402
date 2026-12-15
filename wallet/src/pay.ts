import { x402Client } from '@x402/core/client';
import {
  decodePaymentRequiredHeader,
  decodePaymentResponseHeader,
  encodePaymentSignatureHeader,
} from '@x402/core/http';
import { ExactEvmScheme } from '@x402/evm/exact/client';
import type { Address } from 'viem';
import { NETWORK } from './config.js';
import { PaymentBlocked } from './errors.js';
import { selectPayment } from './guard.js';
import { createKmsSigner, type KmsPort } from './kms-signer.js';
import { type Balance, type BudgetStore, formatUsdc } from './ledger.js';
import type { PurchaseRequest } from './request.js';

export interface WalletDeps {
  ledger: BudgetStore;
  kms: KmsPort;
  /** KMS key of the buyer wallet. */
  keyId: string;
  /** The buyer wallet's address (derived from the KMS public key). */
  walletAddress: () => Promise<Address>;
  /** The only recipient the wallet pays (derived from the seller's KMS public key). */
  sellerPayTo: () => Promise<Address>;
  /** The only origin the wallet calls. */
  sellerBaseUrl: URL;
  fetch: typeof fetch;
  newPaymentId: () => string;
  now?: () => number;
}

export type PurchaseOutcome =
  | { status: 'free'; httpStatus: number; data: unknown; spent: '0' }
  | {
      status: 'paid';
      httpStatus: number;
      data: unknown;
      spent: string;
      transaction: string;
      balance?: Balance;
    }
  | { status: 'blocked'; reason: string; message: string; spent: '0'; balance?: Balance }
  | {
      status: 'not_settled';
      httpStatus: number;
      /** Why the seller or its facilitator refused, as a short code (e.g. `transaction_failed`). */
      reason: string;
      data: unknown;
      spent: '0';
      balance?: Balance;
    }
  | { status: 'pending'; message: string; spent: string; balance?: Balance };

const MAX_BODY_BYTES = 64 * 1024;

async function readBody(response: Response): Promise<unknown> {
  const text = (await response.text()).slice(0, MAX_BODY_BYTES);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

function sellerUrl(base: URL, path: string): URL {
  const url = new URL(path, base);
  if (url.origin !== base.origin) {
    throw new PaymentBlocked('invalid_request', 'o caminho precisa ser do seller configurado');
  }
  return url;
}

/**
 * Buys one seller resource for a task. Order matters and is the point of this module:
 * 1. call the seller without paying (free data costs nothing);
 * 2. check network, asset, recipient and amount from the 402 against the backend config;
 * 3. reserve the amount in the task budget (atomic, refuses past the ceiling);
 * 4. only then sign in KMS, and only that exact transfer;
 * 5. confirm the spend if the seller settled, release the reservation if it did not.
 */
/**
 * Refusals that mean the facilitator's settlement transaction failed on-chain after our
 * authorization was verified. No USDC moved (the ledger and the wallets reconcile), so one fresh
 * attempt is safe: it reads a new 402, validates, reserves and signs a new authorization.
 */
const RETRYABLE_REASONS = new Set(['invalid_exact_evm_transaction_failed', 'transaction_failed']);
/** Retry only if the first attempt was quick enough for a second one to fit the Lambda timeout. */
const RETRY_WINDOW_MS = 12_000;

export async function purchase(
  deps: WalletDeps,
  request: PurchaseRequest,
): Promise<PurchaseOutcome> {
  const clock = deps.now ?? Date.now;
  const started = clock();
  const outcome = await attempt(deps, request);
  if (
    outcome.status !== 'not_settled' ||
    !RETRYABLE_REASONS.has(outcome.reason) ||
    clock() - started > RETRY_WINDOW_MS
  ) {
    return outcome;
  }
  console.warn(
    JSON.stringify({ event: 'payment_retry', path: request.path, reason: outcome.reason }),
  );
  return attempt(deps, request);
}

async function attempt(deps: WalletDeps, request: PurchaseRequest): Promise<PurchaseOutcome> {
  let url: URL;
  try {
    url = sellerUrl(deps.sellerBaseUrl, request.path);
  } catch (error) {
    if (error instanceof PaymentBlocked) return blocked(deps, request.taskId, error);
    throw error;
  }
  const init: RequestInit = {
    method: request.method,
    headers: { 'content-type': 'application/json' },
    ...(request.body === undefined ? {} : { body: JSON.stringify(request.body) }),
  };

  const first = await deps.fetch(url, init);
  if (first.status !== 402) {
    return { status: 'free', httpStatus: first.status, data: await readBody(first), spent: '0' };
  }

  let payment;
  try {
    const header = first.headers.get('payment-required');
    if (!header)
      throw new PaymentBlocked(
        'invalid_payment_required',
        'resposta 402 sem o cabeçalho PAYMENT-REQUIRED',
      );
    let paymentRequired;
    try {
      paymentRequired = decodePaymentRequiredHeader(header);
    } catch {
      throw new PaymentBlocked('invalid_payment_required', 'cabeçalho PAYMENT-REQUIRED ilegível');
    }
    payment = { paymentRequired, ...selectPayment(paymentRequired, await deps.sellerPayTo()) };
  } catch (error) {
    if (error instanceof PaymentBlocked) return blocked(deps, request.taskId, error);
    throw error;
  }

  const amount = Number(payment.amount);
  const paymentId = deps.newPaymentId();
  try {
    await deps.ledger.reserve({
      taskId: request.taskId,
      paymentId,
      amount,
      resource: url.pathname,
      payTo: payment.payTo,
    });
  } catch (error) {
    if (error instanceof PaymentBlocked) return blocked(deps, request.taskId, error);
    throw error;
  }

  let signatureHeader: string;
  try {
    const signer = createKmsSigner({
      kms: deps.kms,
      keyId: deps.keyId,
      expected: { from: await deps.walletAddress(), to: payment.payTo, value: payment.amount },
      ...(deps.now ? { now: deps.now } : {}),
    });
    const client = new x402Client().register(NETWORK, new ExactEvmScheme(signer));
    const payload = await client.createPaymentPayload({
      ...payment.paymentRequired,
      accepts: [payment.requirement],
    });
    signatureHeader = encodePaymentSignatureHeader(payload);
  } catch (error) {
    // Nothing left the wallet: the reservation goes back to the budget.
    await deps.ledger.release(request.taskId, paymentId, amount, 'signing_failed');
    if (error instanceof PaymentBlocked) return blocked(deps, request.taskId, error);
    throw error;
  }

  let paid: Response;
  try {
    paid = await deps.fetch(url, {
      ...init,
      headers: {
        ...(init.headers as Record<string, string>),
        'payment-signature': signatureHeader,
      },
    });
  } catch {
    // The signed authorization may have reached the seller: keep the reservation so it still
    // counts against the ceiling until someone reconciles it.
    return {
      status: 'pending',
      message: 'sem resposta do seller depois de assinar: a reserva continua até a conciliação',
      spent: formatUsdc(amount),
      ...(await balanceOf(deps, request.taskId)),
    };
  }

  const settlement = readSettlement(paid);
  if (paid.ok && settlement?.success) {
    await deps.ledger.confirm(request.taskId, paymentId, amount, settlement.transaction);
    return {
      status: 'paid',
      httpStatus: paid.status,
      data: await readBody(paid),
      spent: formatUsdc(amount),
      transaction: settlement.transaction,
      ...(await balanceOf(deps, request.taskId)),
    };
  }

  if (paid.ok) {
    // Success without a readable settlement: we cannot tell if money moved, so it stays reserved.
    return {
      status: 'pending',
      message:
        'o seller respondeu sem confirmar a liquidação: a reserva continua até a conciliação',
      spent: formatUsdc(amount),
      ...(await balanceOf(deps, request.taskId)),
    };
  }

  // x402 only settles successful responses, so an error means no money moved.
  const reason = failureReason(paid);
  await deps.ledger.release(
    request.taskId,
    paymentId,
    amount,
    `not_settled_${String(paid.status)}_${reason}`,
  );
  // Only codes and the route: enough to tell a facilitator outage from a bug, nothing sensitive.
  console.warn(
    JSON.stringify({
      event: 'payment_not_settled',
      path: url.pathname,
      httpStatus: paid.status,
      reason,
    }),
  );
  return {
    status: 'not_settled',
    httpStatus: paid.status,
    reason,
    data: await readBody(paid),
    spent: '0',
    ...(await balanceOf(deps, request.taskId)),
  };
}

function readSettlement(response: Response) {
  const header = response.headers.get('payment-response');
  if (!header) return undefined;
  try {
    return decodePaymentResponseHeader(header);
  } catch {
    return undefined;
  }
}

/**
 * The refusal code of a paid retry that did not settle: `errorReason` of a failed settlement
 * (PAYMENT-RESPONSE) or `error` of a new 402 (PAYMENT-REQUIRED, the verification failed).
 */
export function failureReason(response: Response): string {
  const settlement = readSettlement(response);
  if (settlement && !settlement.success && settlement.errorReason) {
    return reasonCode(settlement.errorReason);
  }
  const required = response.headers.get('payment-required');
  if (required) {
    try {
      const error = decodePaymentRequiredHeader(required).error;
      if (error) return reasonCode(error);
    } catch {
      // Unreadable header: fall through.
    }
  }
  return 'unknown';
}

function reasonCode(text: string): string {
  const code = text
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  return code || 'unknown';
}

async function balanceOf(deps: WalletDeps, taskId: string): Promise<{ balance?: Balance }> {
  const balance = await deps.ledger.balance(taskId);
  return balance ? { balance } : {};
}

async function blocked(
  deps: WalletDeps,
  taskId: string,
  error: PaymentBlocked,
): Promise<PurchaseOutcome> {
  return {
    status: 'blocked',
    reason: error.reason,
    message: error.message,
    spent: '0',
    ...(await balanceOf(deps, taskId)),
  };
}
