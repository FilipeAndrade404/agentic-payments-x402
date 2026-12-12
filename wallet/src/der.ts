/** Order of the secp256k1 curve. */
export const SECP256K1_N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;

function readInteger(der: Uint8Array, offset: number): { value: bigint; next: number } {
  if (der[offset] !== 0x02) throw new Error('DER signature: expected INTEGER');
  const length = der[offset + 1] ?? 0;
  const start = offset + 2;
  const end = start + length;
  if (length === 0 || length > 33 || end > der.length)
    throw new Error('DER signature: bad INTEGER length');
  const bytes = der.subarray(start, end);
  if ((bytes[0] ?? 0) & 0x80) throw new Error('DER signature: negative INTEGER');
  if (length > 1 && bytes[0] === 0 && !((bytes[1] ?? 0) & 0x80)) {
    throw new Error('DER signature: INTEGER not minimally encoded');
  }
  let value = 0n;
  for (const byte of bytes) value = (value << 8n) | BigInt(byte);
  return { value, next: end };
}

/**
 * Reads the ECDSA signature KMS returns (`SEQUENCE { INTEGER r, INTEGER s }`, strict DER) and
 * returns it in low-S form, the only form Ethereum accepts. Short enough to read in full, so the
 * signing path does not need a second copy of a curve library next to viem's.
 */
export function parseDerSignature(der: Uint8Array): { r: bigint; s: bigint } {
  if (der.length < 8 || der[0] !== 0x30 || der[1] !== der.length - 2) {
    throw new Error('DER signature: expected one SEQUENCE');
  }
  const r = readInteger(der, 2);
  const s = readInteger(der, r.next);
  if (s.next !== der.length) throw new Error('DER signature: trailing bytes');
  for (const value of [r.value, s.value]) {
    if (value <= 0n || value >= SECP256K1_N) throw new Error('DER signature: value out of range');
  }
  return { r: r.value, s: s.value > SECP256K1_N / 2n ? SECP256K1_N - s.value : s.value };
}
