import { generateKeyPairSync } from 'node:crypto';
import { toHex } from 'viem';
import { publicKeyToAddress } from 'viem/accounts';
import { describe, expect, it, vi } from 'vitest';
import { addressFromSpki, cachedKmsAddress } from '../src/wallet-address.js';

/** A secp256k1 public key in DER SubjectPublicKeyInfo, the format KMS GetPublicKey returns. */
function secp256k1Spki(): Uint8Array {
  const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'secp256k1' });
  return new Uint8Array(publicKey.export({ type: 'spki', format: 'der' }));
}

describe('addressFromSpki', () => {
  it('derives the same address viem derives from the raw public key', () => {
    const spki = secp256k1Spki();
    const point = spki.slice(-65);
    expect(addressFromSpki(spki)).toBe(publicKeyToAddress(toHex(point)));
  });

  it('refuses a key that is not an uncompressed point', () => {
    expect(() => addressFromSpki(new Uint8Array(65))).toThrow(/uncompressed/);
    expect(() => addressFromSpki(new Uint8Array(10))).toThrow(/uncompressed/);
  });
});

describe('cachedKmsAddress', () => {
  it('reads the public key once per cold start', async () => {
    const spki = secp256k1Spki();
    const reader = vi.fn(() => Promise.resolve(spki));
    const resolve = cachedKmsAddress('key-id', reader);
    const [first, second] = await Promise.all([resolve(), resolve()]);
    expect(first).toBe(second);
    expect(reader).toHaveBeenCalledTimes(1);
    expect(reader).toHaveBeenCalledWith('key-id');
  });

  it('retries after a failed lookup instead of caching the error', async () => {
    const spki = secp256k1Spki();
    const reader = vi
      .fn<(keyId: string) => Promise<Uint8Array>>()
      .mockRejectedValueOnce(new Error('throttled'))
      .mockResolvedValueOnce(spki);
    const resolve = cachedKmsAddress('key-id', reader);
    await expect(resolve()).rejects.toThrow('throttled');
    await expect(resolve()).resolves.toBe(addressFromSpki(spki));
    expect(reader).toHaveBeenCalledTimes(2);
  });
});
