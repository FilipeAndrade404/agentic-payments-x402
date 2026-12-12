import { secp256k1 } from '@noble/curves/secp256k1';
import { describe, expect, it } from 'vitest';
import { SECP256K1_N, parseDerSignature } from '../src/der.js';

function randomSignature() {
  const secret = secp256k1.utils.randomSecretKey();
  return secp256k1.sign(crypto.getRandomValues(new Uint8Array(32)), secret);
}

const hex = (value: string) => Uint8Array.from(Buffer.from(value, 'hex'));

describe('parseDerSignature', () => {
  it('reads the same r and s as noble for many random signatures', () => {
    for (let i = 0; i < 200; i++) {
      const signature = randomSignature();
      expect(parseDerSignature(signature.toBytes('der'))).toEqual({
        r: signature.r,
        s: signature.s,
      });
    }
  });

  it('returns the low-S form of a high-S signature', () => {
    const signature = randomSignature();
    const high = new secp256k1.Signature(signature.r, SECP256K1_N - signature.s);
    expect(high.hasHighS()).toBe(true);
    expect(parseDerSignature(high.toBytes('der'))).toEqual({ r: signature.r, s: signature.s });
  });

  it.each([
    ['empty input', ''],
    ['not a SEQUENCE', '3106020101020101'],
    ['a wrong SEQUENCE length', '3007020101020101'],
    ['r not an INTEGER', '3006030101020101'],
    ['a zero-length INTEGER', '30060200020101ff'],
    ['an INTEGER past the end', '3006020501020101'],
    ['a negative r', '3006020180020101'],
    ['a non-minimal r', '300702020001020101'],
    ['trailing bytes', '30080201010201010000'],
    ['r = 0', '3006020100020101'],
    ['s = n', '3026020101022100' + SECP256K1_N.toString(16)],
  ])('refuses %s', (_label, value) => {
    expect(() => parseDerSignature(hex(value))).toThrow(/DER signature/);
  });
});
