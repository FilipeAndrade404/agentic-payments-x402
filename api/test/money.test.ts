import { describe, expect, it } from 'vitest';
import { DEFAULT_CEILING, InputError, formatUsdc, parseCeiling } from '../src/money.js';

describe('parseCeiling', () => {
  it('defaults to 0.05 USDC', () => {
    expect(parseCeiling(undefined)).toBe(DEFAULT_CEILING);
    expect(DEFAULT_CEILING).toBe(50_000);
  });

  it.each([
    ['0', 0],
    ['0.05', 50_000],
    ['0.000001', 1],
    [0.1, 100_000],
    ['1.0', 1_000_000],
  ])('reads %s as %i base units', (input, expected) => {
    expect(parseCeiling(input)).toBe(expected);
  });

  it.each(['', '.5', '1e-2', '0,05', '-1', '2', null, true, Number.NaN, Number.POSITIVE_INFINITY])(
    'refuses %s',
    (input) => {
      expect(() => parseCeiling(input)).toThrow(InputError);
    },
  );
});

describe('formatUsdc', () => {
  it.each([
    [0, '0'],
    [20_000, '0.02'],
    [1_234_500, '1.2345'],
  ])('formats %i as %s', (amount, text) => {
    expect(formatUsdc(amount)).toBe(text);
  });
});
