import { describe, expect, it, vi } from 'vitest';
import type { TaskView } from '../src/api.js';
import { type KpiFile, parseKpiCases, parseKpiFile, runKpi } from '../src/kpi.js';

const CASES = [
  { id: 'c01', pergunta: 'Quero 1 fone, entrega no CEP 01001-000.', retirada: false },
  { id: 'c02', pergunta: 'Quero 1 fone, vou retirar.', retirada: true },
];

function task(id: string, status = 'CONCLUIDA', gastoUsdc = '0.03'): TaskView {
  return {
    id,
    pergunta: 'x',
    status,
    tetoUsdc: '0.05',
    gastoUsdc,
    reservadoUsdc: '0',
    disponivelUsdc: '0.02',
    criadaEm: '2026-12-15T00:00:00.000Z',
    resposta: 'Loja escolhida: A',
  };
}

function deps(answers: TaskView[]) {
  const saved: KpiFile[] = [];
  const lines: string[] = [];
  const runTask = vi.fn<(pergunta: string, teto: string) => Promise<TaskView>>(() =>
    Promise.resolve(answers.shift() ?? task('extra')),
  );
  return {
    saved,
    lines,
    runTask,
    deps: {
      runTask,
      save: (file: KpiFile) => {
        saved.push(structuredClone(file));
        return Promise.resolve();
      },
      log: (line: string) => lines.push(line),
      now: () => new Date('2026-12-15T10:00:00Z'),
    },
  };
}

describe('parseKpiCases', () => {
  it('keeps every field of each cart for the evaluator', () => {
    expect(parseKpiCases(JSON.stringify(CASES))).toEqual(CASES);
  });

  it.each([
    ['[]', /lista/],
    ['{}', /lista/],
    ['[1]', /objeto/],
    ['[{"pergunta":"abc"}]', /id/],
    ['[{"id":"a","pergunta":"abc"},{"id":"a","pergunta":"abc"}]', /repetido/],
    ['[{"id":"a","pergunta":"x"}]', /pergunta/],
  ])('refuses %s', (text, message) => {
    expect(() => parseKpiCases(text)).toThrow(message);
  });
});

describe('parseKpiFile', () => {
  it('reads nothing when there is no previous run and refuses a foreign file', () => {
    expect(parseKpiFile(undefined)).toBeUndefined();
    expect(() => parseKpiFile('{"x":1}')).toThrow(/buyer kpi/);
    expect(parseKpiFile('{"geradoEm":"d","tetoUsdc":"0.05","resultados":[]}')?.tetoUsdc).toBe(
      '0.05',
    );
  });
});

describe('runKpi', () => {
  it('runs each cart as a task with the same ceiling and saves after each one', async () => {
    const run = deps([task('t1'), task('t2', 'FALHOU', '0')]);
    const file = await runKpi(run.deps, CASES, '0.05');
    expect(run.runTask.mock.calls).toEqual([
      [CASES[0]?.pergunta, '0.05'],
      [CASES[1]?.pergunta, '0.05'],
    ]);
    expect(file.geradoEm).toBe('2026-12-15T10:00:00.000Z');
    expect(file.resultados.map((r) => [r.caso.id, r.tarefa.id])).toEqual([
      ['c01', 't1'],
      ['c02', 't2'],
    ]);
    expect(run.saved[0]?.resultados).toHaveLength(1);
    expect(run.lines[1]).toBe('[2/2] c02: FALHOU · gasto 0 USDC · tarefa t2');
  });

  it('keeps finished carts from a previous run and retries only the failed ones', async () => {
    const first = await runKpi(deps([task('t1'), task('t2', 'FALHOU', '0')]).deps, CASES, '0.05');
    const again = deps([task('t3')]);
    const file = await runKpi(again.deps, CASES, '0.05', first);
    expect(again.runTask).toHaveBeenCalledTimes(1);
    expect(again.runTask).toHaveBeenCalledWith(CASES[1]?.pergunta, '0.05');
    expect(file.resultados.map((r) => r.tarefa.id)).toEqual(['t1', 't3']);
    expect(file.geradoEm).toBe(first.geradoEm);
    expect(again.lines[0]).toContain('já concluído na tarefa t1');
  });

  it('runs a cart again if its question changed', async () => {
    const first = await runKpi(deps([task('t1'), task('t2')]).deps, CASES, '0.05');
    const changed = [{ ...CASES[0], id: 'c01', pergunta: 'Outra pergunta' }, CASES[1]];
    const again = deps([task('t9')]);
    await runKpi(again.deps, changed as typeof CASES, '0.05', first);
    expect(again.runTask).toHaveBeenCalledWith('Outra pergunta', '0.05');
  });

  it('refuses to mix runs with different ceilings', async () => {
    const first = await runKpi(deps([task('t1'), task('t2')]).deps, CASES, '0.05');
    await expect(runKpi(deps([]).deps, CASES, '0.03', first)).rejects.toThrow(/teto 0.05/);
  });
});
