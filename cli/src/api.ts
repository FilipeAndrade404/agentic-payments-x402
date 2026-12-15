export interface Purchase {
  rota: string;
  status: string;
  gastoUsdc: string;
  transacao?: string;
}

export interface TaskView {
  id: string;
  pergunta: string;
  status: string;
  tetoUsdc: string;
  gastoUsdc: string;
  reservadoUsdc: string;
  disponivelUsdc: string;
  criadaEm: string;
  resposta?: string;
  erro?: string;
  compras?: Purchase[];
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Calls the buyer API through the app URL (CloudFront forwards /tarefas to the API). */
export async function request(
  fetchImpl: typeof fetch,
  appUrl: string,
  path: string,
  token: string | undefined,
  init: RequestInit = {},
): Promise<{ status: number; body: unknown }> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  const response = await fetchImpl(`${appUrl}${path}`, { ...init, headers });
  const body: unknown = await response.json().catch(() => undefined);
  return { status: response.status, body };
}

function errorMessage(status: number, body: unknown): string {
  if (status === 401) return 'Sessão expirada ou ausente. Rode `buyer login`.';
  const erro =
    typeof body === 'object' && body !== null ? (body as { erro?: unknown }).erro : undefined;
  return typeof erro === 'string' ? erro : `A API respondeu ${String(status)}.`;
}

function expectTask({ status, body }: { status: number; body: unknown }): TaskView {
  if (status >= 200 && status < 300) return body as TaskView;
  throw new ApiError(status, errorMessage(status, body));
}

export async function createTask(
  fetchImpl: typeof fetch,
  appUrl: string,
  token: string,
  task: { pergunta: string; tetoUsdc?: string },
): Promise<TaskView> {
  return expectTask(
    await request(fetchImpl, appUrl, '/tarefas', token, {
      method: 'POST',
      body: JSON.stringify(task),
    }),
  );
}

export async function getTask(
  fetchImpl: typeof fetch,
  appUrl: string,
  token: string,
  id: string,
): Promise<TaskView> {
  return expectTask(await request(fetchImpl, appUrl, `/tarefas/${encodeURIComponent(id)}`, token));
}

export function isFinished(task: TaskView): boolean {
  return task.status === 'CONCLUIDA' || task.status === 'FALHOU';
}

/** Polls until the agent finishes (or the time runs out), calling onUpdate on each change. */
export async function waitForTask(
  read: () => Promise<TaskView>,
  onUpdate: (task: TaskView) => void,
  {
    intervalMs = 3000,
    timeoutMs = 5 * 60_000,
    sleep = (ms: number) => new Promise((r) => setTimeout(r, ms)),
  } = {},
): Promise<TaskView> {
  let last = '';
  for (let waited = 0; ; waited += intervalMs) {
    const task = await read();
    const key = `${task.status}|${task.gastoUsdc}|${String(task.compras?.length ?? 0)}`;
    if (key !== last) onUpdate(task);
    last = key;
    if (isFinished(task) || waited >= timeoutMs) return task;
    await sleep(intervalMs);
  }
}
