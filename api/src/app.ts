import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { type Claims, Unauthorized, userFromAccessToken } from './auth.js';
import { InputError, formatUsdc, parseCeiling } from './money.js';
import type { Task, TaskStore } from './tasks.js';

/** What the Lambda adapter puts in `c.env`: the API Gateway request context carries the claims. */
export interface Bindings {
  requestContext?: { authorizer?: { jwt?: { claims?: Claims } } };
}

interface Variables {
  user: string;
}

export interface AppDeps {
  tasks: TaskStore;
  clientId: string;
  newId: () => string;
  /** Starts the buyer agent for a task, in the background (async Lambda invoke of the runner). */
  startTask: (task: Pick<Task, 'id' | 'question'>) => Promise<void>;
}

const TASK_ID = /^[A-Za-z0-9-]{8,64}$/;

function view(task: Task) {
  return {
    id: task.id,
    pergunta: task.question,
    status: task.status,
    tetoUsdc: formatUsdc(task.ceiling),
    gastoUsdc: formatUsdc(task.confirmed),
    reservadoUsdc: formatUsdc(task.reserved),
    disponivelUsdc: formatUsdc(task.available),
    criadaEm: task.createdAt,
    ...(task.answer === undefined ? {} : { resposta: task.answer }),
    ...(task.error === undefined ? {} : { erro: task.error }),
    ...(task.purchases === undefined ? {} : { compras: task.purchases }),
  };
}

function parseTaskRequest(body: unknown): { question: string; ceiling: number } {
  if (typeof body !== 'object' || body === null || Array.isArray(body))
    throw new InputError('corpo JSON inválido');
  const allowed = new Set(['pergunta', 'tetoUsdc']);
  const extra = Object.keys(body).filter((key) => !allowed.has(key));
  if (extra.length > 0) throw new InputError(`campos não permitidos: ${extra.join(', ')}`);
  const { pergunta, tetoUsdc } = body as Record<string, unknown>;
  if (typeof pergunta !== 'string' || pergunta.trim().length < 3 || pergunta.length > 500) {
    throw new InputError('pergunta deve ter entre 3 e 500 caracteres');
  }
  return { question: pergunta.trim(), ceiling: parseCeiling(tetoUsdc) };
}

/**
 * Buyer API. Every route needs a valid access token: API Gateway checks it first (JWT
 * authorizer) and the app checks it again before touching any data, so a request without one
 * gets 401, creates nothing and starts no purchase. The ceiling is set here, once, when the task is
 * created, and only then is the agent started.
 */
export function createApp({ tasks, clientId, newId, startTask }: AppDeps) {
  const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();

  app.onError((error, c) => {
    if (error instanceof Unauthorized) return c.json({ erro: 'não autorizado' }, 401);
    if (error instanceof InputError) return c.json({ erro: error.message }, 400);
    console.error('Unexpected error', error instanceof Error ? error.name : 'unknown');
    return c.json({ erro: 'erro interno' }, 500);
  });

  app.use('*', async (c, next) => {
    c.set('user', userFromAccessToken(c.env.requestContext?.authorizer?.jwt?.claims, clientId));
    await next();
  });

  app.post(
    '/tarefas',
    bodyLimit({
      maxSize: 8 * 1024,
      onError: () => Promise.reject(new InputError('corpo grande demais')),
    }),
    async (c) => {
      let body: unknown;
      try {
        body = await c.req.json();
      } catch {
        throw new InputError('corpo JSON inválido');
      }
      const { question, ceiling } = parseTaskRequest(body);
      const task = await tasks.create({ id: newId(), owner: c.get('user'), question, ceiling });
      // Only after the token check and the task (with its ceiling) exist does the buyer start.
      await startTask(task);
      return c.json(view(task), 201);
    },
  );

  app.get('/tarefas/:id', async (c) => {
    const id = c.req.param('id');
    const task = TASK_ID.test(id) ? await tasks.get(id) : undefined;
    // Someone else's task answers exactly like a missing one.
    if (task?.owner !== c.get('user')) return c.json({ erro: 'tarefa não encontrada' }, 404);
    return c.json(view(task));
  });

  return app;
}
