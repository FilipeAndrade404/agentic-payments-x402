import { describe, expect, it } from 'vitest';
import { progressLine, report } from '../src/report.js';

const TASK = {
  id: 'task-1',
  pergunta: 'Onde o fone sai mais barato?',
  status: 'CONCLUIDA',
  tetoUsdc: '0.03',
  gastoUsdc: '0.03',
  reservadoUsdc: '0',
  disponivelUsdc: '0',
  criadaEm: '2026-12-12T12:00:00.000Z',
  resposta: 'Loja A: R$ 200,00 com frete grátis.',
  compras: [
    { rota: '/loja/cupons/aplicaveis', status: 'paid', gastoUsdc: '0.03' },
    { rota: '/entregas/cotacoes', status: 'blocked', gastoUsdc: '0' },
  ],
};

describe('report', () => {
  it('shows the answer, each paid query and the totals', () => {
    const text = report(TASK);
    expect(text).toContain('Teto: 0.03 USDC · Gasto: 0.03 USDC');
    expect(text).toContain('Loja A: R$ 200,00 com frete grátis.');
    expect(text).toContain('/loja/cupons/aplicaveis  paga  0.03 USDC');
    expect(text).toContain('/entregas/cotacoes  bloqueada antes de assinar  0 USDC');
  });

  it('says when nothing had to be bought, and shows an error or a pending answer', () => {
    expect(report({ ...TASK, compras: [], resposta: 'Loja C.' })).toContain(
      'nenhuma: o agente não precisou comprar',
    );
    const base = {
      id: TASK.id,
      pergunta: TASK.pergunta,
      tetoUsdc: TASK.tetoUsdc,
      gastoUsdc: TASK.gastoUsdc,
      reservadoUsdc: TASK.reservadoUsdc,
      disponivelUsdc: TASK.disponivelUsdc,
      criadaEm: TASK.criadaEm,
    };
    const failed = { ...base, status: 'FALHOU', erro: 'o agente não respondeu' };
    expect(report(failed)).toContain('falhou');
    expect(report(failed)).toContain('o agente não respondeu');
    const waiting = { ...base, status: 'OUTRO' };
    expect(report(waiting)).toContain('(sem resposta ainda)');
  });

  it('prints a one-line progress update', () => {
    expect(progressLine({ ...TASK, status: 'EM_ANDAMENTO' })).toBe(
      '[o agente está trabalhando] gasto 0.03 USDC · reservado 0 · disponível 0 de 0.03',
    );
  });
});
