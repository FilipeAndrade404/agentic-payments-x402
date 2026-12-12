import { describe, expect, it } from 'vitest';
import { DEFAULT_CEILING, checkCeiling, purchaseLabel, statusLabel } from '../src/ceiling.js';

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
    expect(statusLabel('EM_ANDAMENTO')).toBe('O agente está trabalhando');
    expect(statusLabel('OUTRO')).toBe('OUTRO');
    expect(purchaseLabel('blocked')).toBe('bloqueada antes de assinar');
    expect(purchaseLabel('x')).toBe('x');
  });
});
