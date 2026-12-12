import type { PaymentRequired, PaymentRequirements } from '@x402/core/types';
import { type Address, isAddress, isAddressEqual } from 'viem';
import { MAX_TIMEOUT_SECONDS, NETWORK, USDC_ADDRESS } from './config.js';
import { type BlockReason, PaymentBlocked } from './errors.js';

/** A payment the wallet accepted: one requirement from the 402, amount in USDC base units. */
export interface ApprovedPayment {
  requirement: PaymentRequirements;
  payTo: Address;
  amount: bigint;
}

type Check =
  { ok: true; payment: ApprovedPayment } | { ok: false; reason: BlockReason; message: string };

// Up to 15 digits keeps every amount a safe JavaScript integer (far above any real price here).
const AMOUNT = /^[1-9]\d{0,14}$/;

function check(requirement: PaymentRequirements, payTo: Address): Check {
  if (requirement.network !== NETWORK) {
    return {
      ok: false,
      reason: 'network_mismatch',
      message: `rede ${requirement.network} não é ${NETWORK}`,
    };
  }
  if (!isAddress(requirement.asset) || !isAddressEqual(requirement.asset, USDC_ADDRESS)) {
    return {
      ok: false,
      reason: 'asset_mismatch',
      message: 'o ativo cobrado não é o USDC da Base Sepolia',
    };
  }
  if (!isAddress(requirement.payTo) || !isAddressEqual(requirement.payTo, payTo)) {
    return {
      ok: false,
      reason: 'pay_to_mismatch',
      message: 'o destinatário não é o seller configurado',
    };
  }
  if (!AMOUNT.test(requirement.amount)) {
    return { ok: false, reason: 'invalid_amount', message: 'valor cobrado inválido' };
  }
  const method = requirement.extra.assetTransferMethod;
  if (requirement.scheme !== 'exact' || (method !== undefined && method !== 'eip3009')) {
    return {
      ok: false,
      reason: 'unsupported_payment',
      message: 'só o esquema exact com EIP-3009 é aceito',
    };
  }
  if (
    !Number.isInteger(requirement.maxTimeoutSeconds) ||
    requirement.maxTimeoutSeconds <= 0 ||
    requirement.maxTimeoutSeconds > MAX_TIMEOUT_SECONDS
  ) {
    return {
      ok: false,
      reason: 'unsupported_payment',
      message: 'prazo de validade do pagamento fora do limite',
    };
  }
  return { ok: true, payment: { requirement, payTo, amount: BigInt(requirement.amount) } };
}

/**
 * Picks the payment to make from a 402 challenge, or refuses. Checks network, asset, recipient,
 * amount format and scheme against the backend's configuration, never against anything the agent
 * says. The budget check comes next, in the ledger, atomically with the reservation.
 */
export function selectPayment(paymentRequired: PaymentRequired, payTo: Address): ApprovedPayment {
  if (paymentRequired.x402Version !== 2 || paymentRequired.accepts.length === 0) {
    throw new PaymentBlocked('invalid_payment_required', 'resposta 402 sem uma oferta x402 v2');
  }
  const checks = paymentRequired.accepts.map((requirement) => check(requirement, payTo));
  const approved = checks
    .flatMap((result) => (result.ok ? [result.payment] : []))
    .sort((a, b) => (a.amount < b.amount ? -1 : a.amount > b.amount ? 1 : 0));
  const cheapest = approved[0];
  if (cheapest) return cheapest;
  const first = checks[0];
  if (first && !first.ok) throw new PaymentBlocked(first.reason, first.message);
  /* c8 ignore next */
  throw new PaymentBlocked('invalid_payment_required', 'nenhuma oferta aceita');
}
