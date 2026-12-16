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
  EM_ANDAMENTO: 'Comparando as lojas',
  CONCLUIDA: 'Concluída',
  FALHOU: 'Falhou',
};

export function statusLabel(status: string): string {
  return STATUS[status] ?? status;
}

const PURCHASE: Record<string, string> = {
  paid: 'paga',
  blocked: 'bloqueada antes de assinar',
  not_settled: 'não concluída, nada foi cobrado',
  pending: 'pendente de confirmação',
  erro: 'erro no pagamento',
};

export function purchaseLabel(status: string): string {
  return PURCHASE[status] ?? status;
}

const ROUTES: Record<string, string> = {
  '/agregador/cupons': 'Cupons divulgados',
  '/loja/cupons/aplicaveis': 'Cupons válidos para você',
  '/entregas/cotacoes': 'Cotação de frete',
};

/** What a paid query was, in words a shopper understands; unknown routes stay as they are. */
export function routeLabel(route: string): string {
  return ROUTES[route] ?? route;
}

const TX_HASH = /^0x[0-9a-fA-F]{64}$/;

/** Where anyone can check a settlement on Base Sepolia; nothing for a malformed hash. */
export function explorerUrl(hash: string | undefined): string | undefined {
  return hash !== undefined && TX_HASH.test(hash)
    ? `https://sepolia.basescan.org/tx/${hash}`
    : undefined;
}

/** 0x1234…cdef */
export function shortHash(hash: string): string {
  return `${hash.slice(0, 6)}…${hash.slice(-4)}`;
}
