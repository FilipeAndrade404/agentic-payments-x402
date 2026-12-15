import type { PurchaseRecord, TaskOutcome, TaskProgress } from './tasks.js';

/** The agent's reply, as `agent/task.py` returns it. */
export interface AgentReply {
  status?: unknown;
  resposta?: unknown;
  erro?: unknown;
  compras?: unknown;
}

export interface RunnerDeps {
  tasks: TaskProgress;
  invokeAgent: (payload: { taskId: string; pergunta: string }) => Promise<AgentReply>;
}

const TASK_ID = /^[A-Za-z0-9-]{8,64}$/;
const MAX_ANSWER = 4000;
const TX_HASH = /^0x[0-9a-fA-F]{64}$/;

function purchases(value: unknown): PurchaseRecord[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null)
    .slice(0, 20)
    .map((item) => ({
      rota: String(item.rota),
      status: String(item.status),
      gastoUsdc: String(item.gastoUsdc),
      // Only a well-formed hash of a paid purchase is stored; anything else is dropped.
      ...(item.status === 'paid' &&
      typeof item.transacao === 'string' &&
      TX_HASH.test(item.transacao)
        ? { transacao: item.transacao }
        : {}),
    }));
}

function outcomeOf(reply: AgentReply): TaskOutcome {
  if (reply.status === 'CONCLUIDA' && typeof reply.resposta === 'string') {
    return {
      status: 'CONCLUIDA',
      answer: reply.resposta.slice(0, MAX_ANSWER),
      purchases: purchases(reply.compras),
    };
  }
  return {
    status: 'FALHOU',
    error:
      typeof reply.erro === 'string' ? reply.erro.slice(0, 200) : 'o agente não concluiu a tarefa',
    purchases: purchases(reply.compras),
  };
}

/**
 * Runs one task in the background: marks it as started (once), calls the agent on AgentCore and
 * stores the answer. The amounts shown to the user come from the ledger, not from this reply.
 */
export async function runTask(deps: RunnerDeps, event: unknown): Promise<TaskOutcome | 'skipped'> {
  if (typeof event !== 'object' || event === null) return 'skipped';
  const { taskId, pergunta } = event as Record<string, unknown>;
  if (typeof taskId !== 'string' || !TASK_ID.test(taskId) || typeof pergunta !== 'string')
    return 'skipped';

  // A retried or duplicated event finds the task already started and does nothing.
  if (!(await deps.tasks.start(taskId))) return 'skipped';

  let outcome: TaskOutcome;
  try {
    outcome = outcomeOf(await deps.invokeAgent({ taskId, pergunta }));
  } catch (error) {
    console.error('Agent invocation failed', error instanceof Error ? error.name : 'unknown');
    outcome = { status: 'FALHOU', error: 'o agente não respondeu', purchases: [] };
  }
  await deps.tasks.finish(taskId, outcome);
  return outcome;
}
