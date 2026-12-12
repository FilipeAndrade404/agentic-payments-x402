import { createApp } from '../src/app.js';
import type { Task, TaskStore } from '../src/tasks.js';

export const CLIENT_ID = 'web-client-id';
export const ALICE = 'user-alice';
export const BOB = 'user-bob';

export class MemoryTaskStore implements TaskStore {
  readonly tasks = new Map<string, Task>();

  create({
    id,
    owner,
    question,
    ceiling,
  }: Pick<Task, 'id' | 'owner' | 'question' | 'ceiling'>): Promise<Task> {
    const task: Task = {
      id,
      owner,
      question,
      status: 'CRIADA',
      ceiling,
      confirmed: 0,
      reserved: 0,
      available: ceiling,
      createdAt: '2026-12-12T12:00:00.000Z',
    };
    this.tasks.set(id, task);
    return Promise.resolve(task);
  }

  get(id: string): Promise<Task | undefined> {
    return Promise.resolve(this.tasks.get(id));
  }
}

/** Claims as API Gateway's JWT authorizer passes them for a Cognito access token. */
export function accessClaims(sub = ALICE): Record<string, unknown> {
  return { sub, token_use: 'access', client_id: CLIENT_ID, scope: 'aws.cognito.signin.user.admin' };
}

let ids = 0;

export function buildApp<T extends TaskStore = MemoryTaskStore>(
  tasks: T = new MemoryTaskStore() as unknown as T,
) {
  const started: Pick<Task, 'id' | 'question'>[] = [];
  const app = createApp({
    tasks,
    clientId: CLIENT_ID,
    newId: () => `task-${String(++ids).padStart(4, '0')}`,
    startTask: (task) => {
      started.push({ id: task.id, question: task.question });
      return Promise.resolve();
    },
  });
  return { app, tasks, started };
}

export function env(claims?: Record<string, unknown>) {
  return { requestContext: { authorizer: { jwt: { claims } } } };
}

export function postTask(
  app: ReturnType<typeof buildApp>['app'],
  body: unknown,
  claims?: Record<string, unknown>,
) {
  return app.request(
    '/tarefas',
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
    env(claims),
  );
}
