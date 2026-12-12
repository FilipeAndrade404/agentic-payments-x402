import { secp256k1 } from '@noble/curves/secp256k1';
import type { ClientEvmSigner } from '@x402/evm';
import {
  type Address,
  hashTypedData,
  hexToBytes,
  parseSignature,
  recoverTypedDataAddress,
} from 'viem';
import { describe, expect, it } from 'vitest';
import { CHAIN_ID, TRANSFER_WITH_AUTHORIZATION_TYPES, USDC_ADDRESS } from '../src/config.js';
import { SECP256K1_N } from '../src/der.js';
import { PaymentBlocked } from '../src/errors.js';
import { assertTransfer, createKmsSigner, toEvmSignature } from '../src/kms-signer.js';
import { OTHER_ADDRESS, SELLER_PAY_TO, fakeKms } from './helpers.js';

const nowSeconds = () => BigInt(Math.floor(Date.now() / 1000));

type TypedData = Parameters<ClientEvmSigner['signTypedData']>[0];

function transfer(
  from: Address,
  overrides: {
    domain?: Record<string, unknown>;
    message?: Record<string, unknown>;
    primaryType?: string;
    types?: Record<string, unknown>;
  } = {},
): TypedData {
  return {
    domain: {
      name: 'USDC',
      version: '2',
      chainId: CHAIN_ID,
      verifyingContract: USDC_ADDRESS,
      ...overrides.domain,
    },
    types: overrides.types ?? TRANSFER_WITH_AUTHORIZATION_TYPES,
    primaryType: overrides.primaryType ?? 'TransferWithAuthorization',
    message: {
      from,
      to: SELLER_PAY_TO,
      value: 30000n,
      validAfter: nowSeconds() - 600n,
      validBefore: nowSeconds() + 300n,
      nonce: `0x${'ab'.repeat(32)}`,
      ...overrides.message,
    },
  };
}

describe('createKmsSigner', () => {
  it('signs the approved transfer with a signature that recovers to the wallet', async () => {
    const { kms, address, signCalls } = fakeKms();
    const signer = createKmsSigner({
      kms,
      keyId: 'k',
      expected: { from: address, to: SELLER_PAY_TO, value: 30000n },
    });
    const data = transfer(address);
    const signature = await signer.signTypedData(data);
    expect(signCalls).toHaveLength(1);
    expect(signCalls[0]).toEqual(
      hexToBytes(hashTypedData(data as Parameters<typeof hashTypedData>[0])),
    );
    expect(
      await recoverTypedDataAddress({
        ...(data as Parameters<typeof hashTypedData>[0]),
        signature,
      }),
    ).toBe(address);
  });

  it('signs only once', async () => {
    const { kms, address, signCalls } = fakeKms();
    const signer = createKmsSigner({
      kms,
      keyId: 'k',
      expected: { from: address, to: SELLER_PAY_TO, value: 30000n },
    });
    await signer.signTypedData(transfer(address));
    await expect(signer.signTypedData(transfer(address))).rejects.toThrow(/já foi assinada/);
    expect(signCalls).toHaveLength(1);
  });

  it.each([
    ['another primary type', { primaryType: 'Permit' }],
    ['extra EIP-712 types', { types: { ...TRANSFER_WITH_AUTHORIZATION_TYPES, Extra: [] } }],
    ['another chain', { domain: { chainId: 8453 } }],
    ['another token contract', { domain: { verifyingContract: OTHER_ADDRESS } }],
    ['another recipient', { message: { to: OTHER_ADDRESS } }],
    ['a bigger amount', { message: { value: 30001n } }],
    ['an amount that is not a number', { message: { value: 'all' } }],
    ['a long validity', { message: { validBefore: nowSeconds() + 86_400n } }],
  ])('never calls KMS for %s', async (_label, overrides) => {
    const { kms, address, signCalls } = fakeKms();
    const signer = createKmsSigner({
      kms,
      keyId: 'k',
      expected: { from: address, to: SELLER_PAY_TO, value: 30000n },
    });
    await expect(signer.signTypedData(transfer(address, overrides))).rejects.toBeInstanceOf(
      PaymentBlocked,
    );
    expect(signCalls).toHaveLength(0);
  });

  it('never calls KMS for a transfer from another wallet', async () => {
    const { kms, address, signCalls } = fakeKms();
    const signer = createKmsSigner({
      kms,
      keyId: 'k',
      expected: { from: address, to: SELLER_PAY_TO, value: 30000n },
    });
    await expect(signer.signTypedData(transfer(OTHER_ADDRESS))).rejects.toThrow(/outra carteira/);
    expect(signCalls).toHaveLength(0);
  });
});

describe('assertTransfer', () => {
  it('accepts numbers and decimal strings as the x402 library may send them', () => {
    const { address } = fakeKms();
    const data = transfer(address, {
      domain: { chainId: String(CHAIN_ID) },
      message: { value: '30000', validBefore: Number(nowSeconds() + 60n) },
    });
    expect(() => {
      assertTransfer(data, { from: address, to: SELLER_PAY_TO, value: 30000n }, nowSeconds());
    }).not.toThrow();
  });
});

describe('toEvmSignature', () => {
  it('normalizes a high-S signature from KMS to the low-S form Ethereum accepts', async () => {
    const { kms, address } = fakeKms({ highS: true });
    const digest = hashTypedData(transfer(address) as Parameters<typeof hashTypedData>[0]);
    const der = await kms.sign('k', hexToBytes(digest));
    expect(secp256k1.Signature.fromBytes(der, 'der').hasHighS()).toBe(true);
    const signature = await toEvmSignature(der, digest, address);
    expect(BigInt(parseSignature(signature).s) <= SECP256K1_N / 2n).toBe(true);
  });

  it('fails when the signature belongs to another key', async () => {
    const { kms } = fakeKms();
    const other = fakeKms();
    const digest = hashTypedData(transfer(other.address) as Parameters<typeof hashTypedData>[0]);
    const der = await kms.sign('k', hexToBytes(digest));
    await expect(toEvmSignature(der, digest, other.address)).rejects.toThrow(/does not match/);
  });
});
