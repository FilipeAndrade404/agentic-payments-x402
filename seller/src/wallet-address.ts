import { type Address, getAddress, keccak256, toHex } from 'viem';

/** Reads the DER-encoded public key of a KMS key (`kms:GetPublicKey`). */
export type PublicKeyReader = (keyId: string) => Promise<Uint8Array>;

const UNCOMPRESSED_POINT_LENGTH = 65;

/**
 * Derives the EVM address of a secp256k1 key from its DER SubjectPublicKeyInfo, as returned by
 * AWS KMS GetPublicKey. The key ends with the uncompressed point (0x04 || X || Y); the address is
 * the last 20 bytes of keccak256(X || Y). Only the public key is read: nothing here can sign.
 */
export function addressFromSpki(spki: Uint8Array): Address {
  const point = spki.slice(-UNCOMPRESSED_POINT_LENGTH);
  if (point.length !== UNCOMPRESSED_POINT_LENGTH || point[0] !== 0x04) {
    throw new Error('Expected an uncompressed secp256k1 public key');
  }
  const hash = keccak256(toHex(point.slice(1)));
  return getAddress(`0x${hash.slice(-40)}`);
}

/** Resolves the seller's receiving address once and reuses it (one KMS call per cold start). */
export function cachedKmsAddress(keyId: string, readPublicKey: PublicKeyReader) {
  let address: Promise<Address> | undefined;
  return (): Promise<Address> => {
    address ??= readPublicKey(keyId).then(addressFromSpki);
    // A failed lookup is not cached, so the next request retries.
    address.catch(() => {
      address = undefined;
    });
    return address;
  };
}
