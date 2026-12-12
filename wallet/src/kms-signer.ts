import { secp256k1 } from '@noble/curves/secp256k1';
import type { ClientEvmSigner } from '@x402/evm';
import {
  type Address,
  type Hex,
  getAddress,
  hashTypedData,
  hexToBytes,
  isAddress,
  isAddressEqual,
  numberToHex,
  recoverAddress,
  serializeSignature,
} from 'viem';
import {
  CHAIN_ID,
  MAX_TIMEOUT_SECONDS,
  TRANSFER_WITH_AUTHORIZATION_TYPES,
  USDC_ADDRESS,
} from './config.js';
import { PaymentBlocked } from './errors.js';

/** The two KMS calls the wallet makes. Only the payment role may call `sign`. */
export interface KmsPort {
  /** `kms:GetPublicKey`: DER SubjectPublicKeyInfo. */
  getPublicKey(keyId: string): Promise<Uint8Array>;
  /** `kms:Sign` with ECDSA_SHA_256 over a 32-byte digest: DER-encoded signature. */
  sign(keyId: string, digest: Uint8Array): Promise<Uint8Array>;
}

/** What the backend approved for this one payment. Anything else is refused before KMS. */
export interface ExpectedTransfer {
  from: Address;
  to: Address;
  value: bigint;
}

type TypedData = Parameters<ClientEvmSigner['signTypedData']>[0];

/** Small allowance for clock drift between the wallet and the x402 library. */
const CLOCK_SKEW_SECONDS = 5n;

function addressField(value: unknown): Address | undefined {
  return typeof value === 'string' && isAddress(value) ? getAddress(value) : undefined;
}

function uintField(value: unknown): bigint | undefined {
  if (typeof value === 'bigint') return value;
  if (
    (typeof value === 'string' && /^\d+$/.test(value)) ||
    (typeof value === 'number' && Number.isSafeInteger(value))
  ) {
    return BigInt(value);
  }
  return undefined;
}

function refuse(message: string): never {
  throw new PaymentBlocked('signature_mismatch', message);
}

/**
 * Checks the typed data right before it reaches KMS: an EIP-3009 transfer of exactly the approved
 * amount, from this wallet, to the approved seller, of Base Sepolia USDC, valid for a short time.
 * This is the last gate: even a bug upstream cannot make the key sign anything else.
 */
export function assertTransfer(
  data: TypedData,
  expected: ExpectedTransfer,
  nowSeconds: bigint,
): void {
  if (data.primaryType !== 'TransferWithAuthorization') refuse('tipo de assinatura não permitido');
  if (JSON.stringify(data.types) !== JSON.stringify(TRANSFER_WITH_AUTHORIZATION_TYPES)) {
    refuse('estrutura EIP-712 inesperada');
  }
  const { domain, message } = data;
  if (uintField(domain.chainId) !== BigInt(CHAIN_ID)) refuse('assinatura para outra rede');
  const contract = addressField(domain.verifyingContract);
  if (!contract || !isAddressEqual(contract, USDC_ADDRESS)) refuse('assinatura para outro token');
  const from = addressField(message.from);
  if (!from || !isAddressEqual(from, expected.from)) refuse('assinatura de outra carteira');
  const to = addressField(message.to);
  if (!to || !isAddressEqual(to, expected.to)) refuse('assinatura para outro destinatário');
  if (uintField(message.value) !== expected.value) refuse('valor diferente do aprovado');
  const validBefore = uintField(message.validBefore);
  if (
    validBefore === undefined ||
    validBefore > nowSeconds + BigInt(MAX_TIMEOUT_SECONDS) + CLOCK_SKEW_SECONDS
  ) {
    refuse('validade da autorização longa demais');
  }
}

/**
 * Turns a KMS DER signature into the 65-byte EVM signature: low-S form (as Ethereum requires) and
 * the recovery bit found by recovering the wallet's own address.
 */
export async function toEvmSignature(der: Uint8Array, digest: Hex, address: Address): Promise<Hex> {
  const { r, s } = secp256k1.Signature.fromDER(der).normalizeS();
  for (const yParity of [0, 1]) {
    const signature = serializeSignature({
      r: numberToHex(r, { size: 32 }),
      s: numberToHex(s, { size: 32 }),
      yParity,
    });
    const recovered = await recoverAddress({ hash: digest, signature });
    if (isAddressEqual(recovered, address)) return signature;
  }
  throw new Error('KMS signature does not match the wallet address');
}

export interface KmsSignerOptions {
  kms: KmsPort;
  keyId: string;
  expected: ExpectedTransfer;
  now?: () => number;
}

/**
 * An x402 `ClientEvmSigner` backed by KMS that signs exactly one approved transfer. The private
 * key never leaves KMS; this object only ever sees digests and signatures.
 */
export function createKmsSigner({
  kms,
  keyId,
  expected,
  now = Date.now,
}: KmsSignerOptions): ClientEvmSigner {
  let used = false;
  return {
    address: expected.from,
    async signTypedData(data) {
      if (used) refuse('esta autorização já foi assinada');
      assertTransfer(data, expected, BigInt(Math.floor(now() / 1000)));
      used = true;
      const digest = hashTypedData(data as Parameters<typeof hashTypedData>[0]);
      const der = await kms.sign(keyId, hexToBytes(digest));
      return toEvmSignature(der, digest, expected.from);
    },
  };
}
