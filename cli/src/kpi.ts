import type { TaskView } from './api.js';

/** One cart from `seller/kpi/carrinhos.json`. The CLI only needs the id and the question. */
export interface KpiCase {
  id: string;
  pergunta: string;
  [field: string]: unknown;
}

export interface KpiFile {
  geradoEm: string;
  tetoUsdc: string;
  resultados: { caso: KpiCase; tarefa: TaskView }[];
}

export function parseKpiCases(text: string): KpiCase[] {
  const value: unknown = JSON.parse(text);
  if (!Array.isArray(value) || value.length === 0 || value.length > 50) {
    throw new Error('O arquivo de carrinhos deve ser uma lista de 1 a 50 carrinhos.');
  }
  const ids = new Set<string>();
  return value.map((item: unknown, index) => {
    const where = `Carrinho ${String(index + 1)}`;
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      throw new Error(`${where} não é um objeto.`);
    }
    const { id, pergunta } = item as Record<string, unknown>;
    if (typeof id !== 'string' || id === '' || ids.has(id)) {
      throw new Error(`${where}: id ausente ou repetido.`);
    }
    if (typeof pergunta !== 'string' || pergunta.length < 3 || pergunta.length > 500) {
      throw new Error(`${where}: pergunta deve ter de 3 a 500 caracteres.`);
    }
    ids.add(id);
    return item as KpiCase;
  });
}

/** Reads a previous run, if any, so finished carts are not bought again. */
export function parseKpiFile(text: string | undefined): KpiFile | undefined {
  if (text === undefined) return undefined;
  const value = JSON.parse(text) as Partial<KpiFile>;
  if (typeof value.tetoUsdc !== 'string' || !Array.isArray(value.resultados)) {
    throw new Error('O arquivo de saída existe mas não é um resultado de `buyer kpi`.');
  }
  return value as KpiFile;
}

export interface KpiDeps {
  /** Creates a task with the ceiling and waits for the agent. */
  runTask: (pergunta: string, tetoUsdc: string) => Promise<TaskView>;
  save: (file: KpiFile) => Promise<void>;
  log: (line: string) => void;
  now?: () => Date;
}

/**
 * Runs every cart as a normal buyer task, one after the other, with the same ceiling. Saves after
 * each cart, and on a rerun keeps the carts that already finished (same ceiling only), so a
 * dropped connection does not pay for the same queries twice.
 */
export async function runKpi(
  deps: KpiDeps,
  cases: readonly KpiCase[],
  tetoUsdc: string,
  previous?: KpiFile,
): Promise<KpiFile> {
  if (previous && previous.tetoUsdc !== tetoUsdc) {
    throw new Error(
      `O arquivo de saída foi gerado com teto ${previous.tetoUsdc} USDC; use outro --saida para ${tetoUsdc}.`,
    );
  }
  const done = new Map(
    (previous?.resultados ?? [])
      .filter((result) => result.tarefa.status === 'CONCLUIDA')
      .map((result) => [result.caso.id, result]),
  );
  const file: KpiFile = {
    geradoEm: previous?.geradoEm ?? (deps.now?.() ?? new Date()).toISOString(),
    tetoUsdc,
    resultados: [],
  };
  for (const [index, caso] of cases.entries()) {
    const position = `[${String(index + 1)}/${String(cases.length)}] ${caso.id}`;
    const kept = done.get(caso.id);
    if (kept?.caso.pergunta === caso.pergunta) {
      deps.log(`${position}: já concluído na tarefa ${kept.tarefa.id}, mantido`);
      file.resultados.push(kept);
      continue;
    }
    const tarefa = await deps.runTask(caso.pergunta, tetoUsdc);
    deps.log(
      `${position}: ${tarefa.status} · gasto ${tarefa.gastoUsdc} USDC · tarefa ${tarefa.id}`,
    );
    file.resultados.push({ caso, tarefa });
    await deps.save(file);
  }
  await deps.save(file);
  return file;
}
