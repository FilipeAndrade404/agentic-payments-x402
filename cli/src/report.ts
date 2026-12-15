import type { TaskView } from './api.js';

const STATUS: Record<string, string> = {
  CRIADA: 'na fila',
  EM_ANDAMENTO: 'o agente está trabalhando',
  CONCLUIDA: 'concluída',
  FALHOU: 'falhou',
};

const PURCHASE: Record<string, string> = {
  paid: 'paga',
  blocked: 'bloqueada antes de assinar',
  not_settled: 'não liquidada (reserva devolvida)',
  pending: 'pendente de confirmação',
  erro: 'erro na carteira',
};

const TX_HASH = /^0x[0-9a-fA-F]{64}$/;

/** Where anyone can check a settlement on Base Sepolia. */
export function explorerUrl(hash: string | undefined): string | undefined {
  return hash !== undefined && TX_HASH.test(hash)
    ? `https://sepolia.basescan.org/tx/${hash}`
    : undefined;
}

export function progressLine(task: TaskView): string {
  return `[${STATUS[task.status] ?? task.status}] gasto ${task.gastoUsdc} USDC · reservado ${task.reservadoUsdc} · disponível ${task.disponivelUsdc} de ${task.tetoUsdc}`;
}

/** The final report: the answer, every paid query and the totals from the wallet ledger. */
export function report(task: TaskView): string {
  const lines = [
    `Tarefa ${task.id} · ${STATUS[task.status] ?? task.status}`,
    `Pedido: ${task.pergunta}`,
    `Teto: ${task.tetoUsdc} USDC · Gasto: ${task.gastoUsdc} USDC · Reservado: ${task.reservadoUsdc} USDC · Disponível: ${task.disponivelUsdc} USDC`,
    '',
    task.resposta ?? task.erro ?? '(sem resposta ainda)',
    '',
    'Consultas pagas:',
  ];
  const purchases = task.compras ?? [];
  if (purchases.length === 0) lines.push('  nenhuma: o agente não precisou comprar');
  for (const purchase of purchases) {
    lines.push(
      `  ${purchase.rota}  ${PURCHASE[purchase.status] ?? purchase.status}  ${purchase.gastoUsdc} USDC`,
    );
    const url = explorerUrl(purchase.transacao);
    if (url) lines.push(`    transação: ${url}`);
  }
  return lines.join('\n');
}
