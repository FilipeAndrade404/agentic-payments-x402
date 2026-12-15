import { secp256k1 } from '@noble/curves/secp256k1';
import {
  encodePaymentRequiredHeader,
  encodePaymentResponseHeader,
  decodePaymentSignatureHeader,
} from '@x402/core/http';
import type { PaymentRequired, PaymentRequirements } from '@x402/core/types';
import { type Address, type Hex, bytesToHex, verifyTypedData } from 'viem';
import {
  CHAIN_ID,
  NETWORK,
  TRANSFER_WITH_AUTHORIZATION_TYPES,
  USDC_ADDRESS,
} from '../src/config.js';
import { PaymentBlocked } from '../src/errors.js';
import type { KmsPort } from '../src/kms-signer.js';
import { type Balance, type BudgetStore, formatUsdc, type Reservation } from '../src/ledger.js';
import type { WalletDeps } from '../src/pay.js';
import { addressFromSpki } from '../src/wallet-address.js';
import { SECP256K1_N } from '../src/der.js';

export const SELLER_URL = new URL('https://seller.example.test');
export const SELLER_PAY_TO: Address = '0x000000000000000000000000000000000000dEaD';
export const OTHER_ADDRESS: Address = '0x1111111111111111111111111111111111111111';
export const TASK = 'task-0001';

/** DER SubjectPublicKeyInfo header for a secp256k1 key, as KMS GetPublicKey returns it. */
const SPKI_PREFIX = Uint8Array.from(
  Buffer.from('3056301006072a8648ce3d020106052b8104000a034200', 'hex'),
);

/**
 * A stand-in for AWS KMS in tests: a random secp256k1 key created per test, used the way KMS uses
 * it (digest in, DER signature out). Production code never sees a private key.
 */
export function fakeKms(options: { highS?: boolean } = {}) {
  const secret = secp256k1.utils.randomSecretKey();
  const spki = new Uint8Array([...SPKI_PREFIX, ...secp256k1.getPublicKey(secret, false)]);
  const signCalls: Uint8Array[] = [];
  const kms: KmsPort = {
    getPublicKey: () => Promise.resolve(spki),
    sign: (_keyId, digest) => {
      signCalls.push(digest);
      const signature = secp256k1.sign(digest, secret);
      const der = options.highS
        ? new secp256k1.Signature(signature.r, SECP256K1_N - signature.s).toBytes('der')
        : signature.toBytes('der');
      return Promise.resolve(der);
    },
  };
  return { kms, address: addressFromSpki(spki), signCalls };
}

/** BudgetStore with the same rules as the DynamoDB one, kept in memory. */
export class MemoryBudgetStore implements BudgetStore {
  readonly tasks = new Map<string, Balance>();
  readonly payments = new Map<string, { amount: number; status: string; detail?: string }>();

  constructor(tasks: Record<string, number> = {}) {
    for (const [taskId, ceiling] of Object.entries(tasks)) {
      this.tasks.set(taskId, { ceiling, confirmed: 0, reserved: 0, available: ceiling });
    }
  }

  reserve({ taskId, paymentId, amount }: Reservation): Promise<void> {
    const task = this.tasks.get(taskId);
    if (!task) return Promise.reject(new PaymentBlocked('task_not_found', 'tarefa não encontrada'));
    if (task.ceiling === 0)
      return Promise.reject(new PaymentBlocked('purchases_disabled', 'teto 0'));
    if (task.available < amount) {
      return Promise.reject(
        new PaymentBlocked(
          'insufficient_budget',
          `saldo insuficiente: restam ${formatUsdc(task.available)} USDC`,
        ),
      );
    }
    task.available -= amount;
    task.reserved += amount;
    this.payments.set(paymentId, { amount, status: 'PENDING' });
    return Promise.resolve();
  }

  confirm(taskId: string, paymentId: string, amount: number, transaction: string): Promise<void> {
    this.close(taskId, paymentId, amount, 'CONFIRMED', transaction);
    return Promise.resolve();
  }

  release(taskId: string, paymentId: string, amount: number, reason: string): Promise<void> {
    this.close(taskId, paymentId, amount, 'RELEASED', reason);
    return Promise.resolve();
  }

  balance(taskId: string): Promise<Balance | undefined> {
    const task = this.tasks.get(taskId);
    return Promise.resolve(task ? { ...task } : undefined);
  }

  private close(taskId: string, paymentId: string, amount: number, status: string, detail: string) {
    const task = this.tasks.get(taskId);
    const payment = this.payments.get(paymentId);
    if (!task || payment?.status !== 'PENDING' || payment.amount !== amount)
      throw new Error('condition failed');
    task.reserved -= amount;
    if (status === 'CONFIRMED') task.confirmed += amount;
    else task.available += amount;
    this.payments.set(paymentId, { amount, status, detail });
  }
}

/** A valid requirement; overrides may break it on purpose, so they are loosely typed. */
export function requirement(overrides: Record<string, unknown> = {}): PaymentRequirements {
  return {
    scheme: 'exact',
    network: NETWORK,
    asset: USDC_ADDRESS,
    amount: '30000',
    payTo: SELLER_PAY_TO,
    maxTimeoutSeconds: 300,
    extra: { name: 'USDC', version: '2' },
    ...overrides,
  };
}

export function paymentRequired(accepts: PaymentRequirements[]): PaymentRequired {
  return {
    x402Version: 2,
    resource: { url: `${SELLER_URL.origin}/loja/cupons/aplicaveis` },
    accepts,
  };
}

type SettleMode =
  | 'success'
  | 'reject'
  | 'network_error'
  | 'ok_without_receipt'
  | 'settle_failed'
  | 'settle_failed_once'
  | 'verify_failed';

interface SellerOptions {
  /** Price per path in USDC base units; paths not listed are free. */
  prices?: Record<string, string>;
  accepts?: (path: string) => PaymentRequirements[];
  /** Raw PAYMENT-REQUIRED header, to send garbage. */
  rawHeader?: string | null;
  settle?: SettleMode;
}

/**
 * A seller that speaks x402 v2 over fetch. On the paid retry it verifies the EIP-712 signature
 * with viem, so a test passes only if KMS produced a signature the facilitator would accept.
 */
export function fakeSeller(options: SellerOptions = {}) {
  const prices = options.prices ?? {
    '/loja/cupons/aplicaveis': '30000',
    '/entregas/cotacoes': '20000',
  };
  const calls: { path: string; paid: boolean }[] = [];
  const verified: { from: Address; to: Address; value: bigint }[] = [];

  const fetchImpl = async (
    input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : input);
    const headers = new Headers(init?.headers);
    const signature = headers.get('payment-signature');
    calls.push({ path: url.pathname, paid: signature !== null });
    const price = prices[url.pathname];
    if (price === undefined) return Response.json({ gratis: true });

    if (!signature) {
      const accepts = options.accepts?.(url.pathname) ?? [requirement({ amount: price })];
      const header =
        options.rawHeader === undefined
          ? encodePaymentRequiredHeader(paymentRequired(accepts))
          : options.rawHeader;
      return new Response('{}', {
        status: 402,
        headers: header === null ? {} : { 'payment-required': header },
      });
    }

    const settle = options.settle ?? 'success';
    if (settle === 'network_error') throw new TypeError('fetch failed');
    if (settle === 'reject') return Response.json({ error: 'carrinho inválido' }, { status: 400 });

    const payload = decodePaymentSignatureHeader(signature);
    const { authorization, signature: sig } = payload.payload as {
      authorization: Record<string, string>;
      signature: Hex;
    };
    const message = {
      from: authorization.from as Address,
      to: authorization.to as Address,
      value: BigInt(authorization.value ?? ''),
      validAfter: BigInt(authorization.validAfter ?? ''),
      validBefore: BigInt(authorization.validBefore ?? ''),
      nonce: authorization.nonce as Hex,
    };
    const valid = await verifyTypedData({
      address: message.from,
      domain: { name: 'USDC', version: '2', chainId: CHAIN_ID, verifyingContract: USDC_ADDRESS },
      types: TRANSFER_WITH_AUTHORIZATION_TYPES,
      primaryType: 'TransferWithAuthorization',
      message,
      signature: sig,
    });
    if (!valid) return Response.json({ error: 'invalid signature' }, { status: 402 });
    if (settle === 'verify_failed') {
      const refused = {
        ...paymentRequired([requirement({ amount: price })]),
        error: 'invalid_exact_evm_payload_authorization_valid_after',
      };
      return new Response('{}', {
        status: 402,
        headers: { 'payment-required': encodePaymentRequiredHeader(refused) },
      });
    }
    const failsNow =
      settle === 'settle_failed' ||
      (settle === 'settle_failed_once' && calls.filter((call) => call.paid).length === 1);
    if (failsNow) {
      const failed = encodePaymentResponseHeader({
        success: false,
        errorReason: 'Transaction Failed',
        transaction: '',
        network: NETWORK,
        payer: message.from,
      });
      return new Response('{}', { status: 402, headers: { 'payment-response': failed } });
    }
    verified.push({ from: message.from, to: message.to, value: message.value });
    if (settle === 'ok_without_receipt') return Response.json({ dado: 'pago' });
    const receipt = encodePaymentResponseHeader({
      success: true,
      transaction: bytesToHex(new Uint8Array(32).fill(7)),
      network: NETWORK,
      payer: message.from,
    });
    return Response.json(
      { dado: 'pago', path: url.pathname },
      { headers: { 'payment-response': receipt } },
    );
  };

  return { fetch: fetchImpl, calls, verified };
}

let ids = 0;

export function walletDeps(
  overrides: Partial<WalletDeps> & Pick<WalletDeps, 'ledger' | 'fetch'>,
): WalletDeps & {
  signCalls: Uint8Array[];
  address: Address;
} {
  const { kms, address, signCalls } = fakeKms();
  return {
    kms,
    keyId: 'buyer-key',
    walletAddress: () => Promise.resolve(address),
    sellerPayTo: () => Promise.resolve(SELLER_PAY_TO),
    sellerBaseUrl: SELLER_URL,
    newPaymentId: () => `pay-${String(++ids)}`,
    signCalls,
    address,
    ...overrides,
  };
}
