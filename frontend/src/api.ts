/** Buyer API, served under the same origin as the app (CloudFront forwards /tarefas). */

export interface Purchase {
  rota: string;
  status: string;
  gastoUsdc: string;
  /** Settlement hash on Base Sepolia, only for a paid purchase. */
  transacao?: string;
}

export interface TaskView {
  id: string;
  pergunta: string;
  status: 'CRIADA' | 'EM_ANDAMENTO' | 'CONCLUIDA' | 'FALHOU';
  tetoUsdc: string;
  gastoUsdc: string;
  reservadoUsdc: string;
  disponivelUsdc: string;
  criadaEm: string;
  resposta?: string;
  erro?: string;
  compras?: Purchase[];
}

export class SessionExpired extends Error {}

export class ApiError extends Error {}

async function call(
  fetchImpl: typeof fetch,
  token: string,
  path: string,
  init: RequestInit = {},
): Promise<TaskView> {
  const response = await fetchImpl(path, {
    ...init,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
  });
  if (response.status === 401) throw new SessionExpired('Sua sessão expirou. Entre de novo.');
  const body = (await response.json().catch(() => ({}))) as { erro?: unknown };
  if (!response.ok) {
    throw new ApiError(
      typeof body.erro === 'string' ? body.erro : 'Não foi possível falar com a API.',
    );
  }
  return body as TaskView;
}

export function createTask(
  fetchImpl: typeof fetch,
  token: string,
  request: { pergunta: string; tetoUsdc: string },
): Promise<TaskView> {
  return call(fetchImpl, token, '/tarefas', { method: 'POST', body: JSON.stringify(request) });
}

export function getTask(fetchImpl: typeof fetch, token: string, id: string): Promise<TaskView> {
  return call(fetchImpl, token, `/tarefas/${encodeURIComponent(id)}`);
}

export function isFinished(task: TaskView): boolean {
  return task.status === 'CONCLUIDA' || task.status === 'FALHOU';
}
