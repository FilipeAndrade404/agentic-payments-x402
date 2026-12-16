import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CEILING,
  checkCeiling,
  explorerUrl,
  purchaseLabel,
  routeLabel,
  shortHash,
  statusLabel,
} from '../src/ceiling.js';

describe('checkCeiling', () => {
  it.each([
    ['0.05', '0.05'],
    ['0,03', '0.03'],
    [' 0 ', '0'],
    ['1', '1'],
    ['0.000001', '0.000001'],
  ])('accepts %s', (input, value) => {
    expect(checkCeiling(input)).toEqual({ ok: true, value });
  });

  it.each(['', 'abc', '-1', '1.5', '0.0000001', '1e-2'])('refuses %s', (input) => {
    expect(checkCeiling(input).ok).toBe(false);
  });

  it('defaults to the 0.05 USDC the challenge suggests', () => {
    expect(DEFAULT_CEILING).toBe('0.05');
  });
});

describe('labels', () => {
  it('names statuses and purchase results in Portuguese, keeping unknown ones', () => {
    expect(statusLabel('EM_ANDAMENTO')).toBe('Comparando as lojas');
    expect(statusLabel('OUTRO')).toBe('OUTRO');
    expect(purchaseLabel('blocked')).toBe('bloqueada antes de assinar');
    expect(purchaseLabel('not_settled')).toBe('não concluída, nada foi cobrado');
    expect(purchaseLabel('x')).toBe('x');
  });

  it('names each paid route as a shopper would, keeping unknown routes', () => {
    expect(routeLabel('/agregador/cupons')).toBe('Cupons divulgados');
    expect(routeLabel('/loja/cupons/aplicaveis')).toBe('Cupons válidos para você');
    expect(routeLabel('/entregas/cotacoes')).toBe('Cotação de frete');
    expect(routeLabel('/outra')).toBe('/outra');
  });
});

describe('settlement links', () => {
  const tx = `0x${'ab'.repeat(32)}`;

  it('links a well-formed hash to BaseScan on Base Sepolia', () => {
    expect(explorerUrl(tx)).toBe(`https://sepolia.basescan.org/tx/${tx}`);
    expect(shortHash(tx)).toBe('0xabab…abab');
  });

  it.each([undefined, '', '0x12', `${tx}?x=1`, 'javascript:alert(1)'])(
    'refuses to link %s',
    (hash) => {
      expect(explorerUrl(hash)).toBeUndefined();
    },
  );
});
