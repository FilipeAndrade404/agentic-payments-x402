import { describe, expect, it, vi } from 'vitest';
import { runTask } from '../src/runner.js';
import type { TaskOutcome, TaskProgress } from '../src/tasks.js';

function progress(startResult = true) {
  const finished: { id: string; outcome: TaskOutcome }[] = [];
  const started: string[] = [];
  const tasks: TaskProgress & { finished: typeof finished; started: string[] } = {
    finished,
    started,
    start: (id) => {
      started.push(id);
      return Promise.resolve(startResult);
    },
    finish: (id, outcome) => {
      finished.push({ id, outcome });
      return Promise.resolve();
    },
  };
  return tasks;
}

const EVENT = { taskId: 'task-0001', pergunta: 'Onde o fone sai mais barato?' };
const TX = `0x${'ab'.repeat(32)}`;
const COMPRAS = [
  { rota: '/loja/cupons/aplicaveis', status: 'paid', gastoUsdc: '0.03', transacao: TX },
];

describe('runTask', () => {
  it('starts the task once, calls the agent and stores its answer and purchases', async () => {
    const tasks = progress();
    const invokeAgent = vi.fn(() =>
      Promise.resolve({
        status: 'CONCLUIDA',
        resposta: 'Loja A',
        gastoUsdc: '0.03',
        compras: COMPRAS,
      }),
    );
    expect(await runTask({ tasks, invokeAgent }, EVENT)).toEqual({
      status: 'CONCLUIDA',
      answer: 'Loja A',
      purchases: COMPRAS,
    });
    expect(invokeAgent).toHaveBeenCalledWith(EVENT);
    expect(tasks.finished.map(({ id, outcome }) => [id, outcome.status])).toEqual([
      ['task-0001', 'CONCLUIDA'],
    ]);
  });

  it('does nothing when the task was already started (duplicate or retried event)', async () => {
    const tasks = progress(false);
    const invokeAgent = vi.fn();
    expect(await runTask({ tasks, invokeAgent }, EVENT)).toBe('skipped');
    expect(invokeAgent).not.toHaveBeenCalled();
    expect(tasks.finished).toEqual([]);
  });

  it.each([null, 'x', {}, { taskId: 'TASK#1', pergunta: 'x' }, { taskId: 'task-0001' }])(
    'ignores a malformed event without touching the task: %o',
    async (event) => {
      const tasks = progress();
      expect(await runTask({ tasks, invokeAgent: vi.fn() }, event)).toBe('skipped');
      expect(tasks.started).toEqual([]);
    },
  );

  it('stores a failure the agent reported, with what it bought before failing', async () => {
    const tasks = progress();
    const invokeAgent = () =>
      Promise.resolve({ status: 'FALHOU', erro: 'o agente não conseguiu', compras: COMPRAS });
    expect(await runTask({ tasks, invokeAgent }, EVENT)).toEqual({
      status: 'FALHOU',
      error: 'o agente não conseguiu',
      purchases: COMPRAS,
    });
  });

  it('marks the task as failed when AgentCore cannot be reached, without leaking the error', async () => {
    const tasks = progress();
    const invokeAgent = () =>
      Promise.reject(new Error('AccessDenied arn:aws:bedrock-agentcore:...'));
    const outcome = await runTask({ tasks, invokeAgent }, EVENT);
    expect(outcome).toEqual({ status: 'FALHOU', error: 'o agente não respondeu', purchases: [] });
    expect(JSON.stringify(tasks.finished)).not.toMatch(/arn:/);
  });

  it('treats an unexpected reply as a failure and keeps only well-formed purchase records', async () => {
    const tasks = progress();
    const invokeAgent = () =>
      Promise.resolve({ status: 'OK', compras: [COMPRAS[0], 'lixo', null] });
    expect(await runTask({ tasks, invokeAgent }, EVENT)).toEqual({
      status: 'FALHOU',
      error: 'o agente não concluiu a tarefa',
      purchases: COMPRAS,
    });
  });

  it('caps a very long answer', async () => {
    const tasks = progress();
    const invokeAgent = () =>
      Promise.resolve({ status: 'CONCLUIDA', resposta: 'x'.repeat(10_000) });
    const outcome = await runTask({ tasks, invokeAgent }, EVENT);
    expect(outcome !== 'skipped' && outcome.answer?.length).toBe(4000);
  });

  it('keeps only a well-formed settlement hash, and only on a paid purchase', async () => {
    const tasks = progress();
    const invokeAgent = () =>
      Promise.resolve({
        status: 'CONCLUIDA',
        resposta: 'Loja A',
        compras: [
          { rota: '/agregador/cupons', status: 'paid', gastoUsdc: '0.01', transacao: TX },
          {
            rota: '/loja/cupons/aplicaveis',
            status: 'paid',
            gastoUsdc: '0.03',
            transacao: 'javascript:x',
          },
          { rota: '/entregas/cotacoes', status: 'blocked', gastoUsdc: '0', transacao: TX },
        ],
      });
    const outcome = await runTask({ tasks, invokeAgent }, EVENT);
    expect(outcome !== 'skipped' && outcome.purchases.map((item) => item.transacao)).toEqual([
      TX,
      undefined,
      undefined,
    ]);
  });
});
