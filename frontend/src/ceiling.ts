export const DEFAULT_CEILING = '0.05';

/**
 * Checks the ceiling typed in "Opções avançadas" before sending it, with the same rules as the
 * API (the API checks again: the browser is never trusted with the ceiling).
 */
export function checkCeiling(
  text: string,
): { ok: true; value: string } | { ok: false; message: string } {
  const value = text.trim().replace(',', '.');
  if (!/^\d{1,7}(\.\d{1,6})?$/.test(value)) {
    return { ok: false, message: 'Use um valor em USDC com até 6 casas decimais, como 0,05.' };
  }
  if (Number(value) > 1) return { ok: false, message: 'O teto máximo é 1 USDC por tarefa.' };
  return { ok: true, value };
}

const STATUS: Record<string, string> = {
  CRIADA: 'Na fila',
  EM_ANDAMENTO: 'O agente está trabalhando',
  CONCLUIDA: 'Concluída',
  FALHOU: 'Falhou',
};

export function statusLabel(status: string): string {
  return STATUS[status] ?? status;
}

const PURCHASE: Record<string, string> = {
  paid: 'paga',
  blocked: 'bloqueada antes de assinar',
  not_settled: 'não liquidada (reserva devolvida)',
  pending: 'pendente de confirmação',
  erro: 'erro na carteira',
};

export function purchaseLabel(status: string): string {
  return PURCHASE[status] ?? status;
}
