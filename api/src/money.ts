/** Ceiling used when the user does not set one: 0.05 USDC (the challenge's default). */
export const DEFAULT_CEILING = 50_000;

/** Highest ceiling a task may have: 1 USDC. Test money, but a typo should not become a big budget. */
export const MAX_CEILING = 1_000_000;

export class InputError extends Error {}

const DECIMAL = /^\d{1,7}(\.\d{1,6})?$/;

/**
 * Turns a ceiling in USDC ("0.05", 0.05, "0") into base units (6 decimals) without floating-point
 * math. 0 is valid and disables purchases for the task.
 */
export function parseCeiling(value: unknown): number {
  if (value === undefined) return DEFAULT_CEILING;
  const text = typeof value === 'number' && Number.isFinite(value) ? String(value) : value;
  if (typeof text !== 'string' || !DECIMAL.test(text)) {
    throw new InputError(
      'tetoUsdc deve ser um valor em USDC com até 6 casas decimais, como "0.05"',
    );
  }
  const [units = '0', fraction = ''] = text.split('.');
  const amount = Number(units) * 1_000_000 + Number(fraction.padEnd(6, '0'));
  if (amount > MAX_CEILING) throw new InputError('tetoUsdc acima do máximo de 1 USDC por tarefa');
  return amount;
}

/** 30000 -> "0.03" */
export function formatUsdc(amount: number): string {
  const units = Math.trunc(amount / 1_000_000);
  const fraction = String(amount % 1_000_000)
    .padStart(6, '0')
    .replace(/0+$/, '');
  return fraction ? `${String(units)}.${fraction}` : String(units);
}
