import { describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  createTask,
  getTask,
  isFinished,
  request,
  type TaskView,
  waitForTask,
} from '../src/api.js';

const APP = 'https://x.cloudfront.net';
const TASK: TaskView = {
  id: 'task-1',
  pergunta: 'Melhor oferta?',
  status: 'CRIADA',
  tetoUsdc: '0.03',
  gastoUsdc: '0',
  reservadoUsdc: '0',
  disponivelUsdc: '0.03',
  criadaEm: '2026-12-12T12:00:00.000Z',
};

function respond(status: number, body: unknown) {
  return vi.fn(() => Promise.resolve(Response.json(body, { status })));
}

describe('buyer API from the CLI', () => {
  it('creates the task with the access token and the ceiling from --teto', async () => {
    const fetchImpl = respond(201, TASK);
    await createTask(fetchImpl, APP, 'jwt', { pergunta: 'Melhor oferta?', tetoUsdc: '0.03' });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${APP}/tarefas`);
    expect(init.headers).toMatchObject({ authorization: 'Bearer jwt' });
    expect(JSON.parse(init.body as string)).toEqual({
      pergunta: 'Melhor oferta?',
      tetoUsdc: '0.03',
    });
  });

  it('sends no Authorization header at all without a token (access test)', async () => {
    const fetchImpl = respond(401, { message: 'Unauthorized' });
    expect(await request(fetchImpl, APP, '/tarefas', undefined, { method: 'POST' })).toEqual({
      status: 401,
      body: { message: 'Unauthorized' },
    });
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.headers).not.toHaveProperty('authorization');
  });

  it('turns errors into messages', async () => {
    await expect(getTask(respond(401, {}), APP, 'jwt', 'task-1')).rejects.toThrow(/buyer login/);
    await expect(
      createTask(respond(400, { erro: 'tetoUsdc acima do máximo' }), APP, 'jwt', TASK),
    ).rejects.toThrow(new ApiError(400, 'tetoUsdc acima do máximo'));
    await expect(
      getTask(
        vi.fn(() => Promise.resolve(new Response('bad gateway', { status: 502 }))),
        APP,
        'jwt',
        'x',
      ),
    ).rejects.toThrow(/502/);
  });

  it('polls until the agent finishes, reporting only changes', async () => {
    const states = [
      TASK,
      TASK,
      { ...TASK, status: 'EM_ANDAMENTO' },
      { ...TASK, status: 'CONCLUIDA', gastoUsdc: '0.03' },
    ];
    const read = vi.fn(() => Promise.resolve(states.shift() ?? TASK));
    const updates: string[] = [];
    const final = await waitForTask(read, (task) => updates.push(task.status), {
      sleep: () => Promise.resolve(),
    });
    expect(final.status).toBe('CONCLUIDA');
    expect(updates).toEqual(['CRIADA', 'EM_ANDAMENTO', 'CONCLUIDA']);
    expect(isFinished(final)).toBe(true);
  });

  it('stops polling at the timeout', async () => {
    const read = vi.fn(() => Promise.resolve(TASK));
    const final = await waitForTask(read, () => undefined, {
      intervalMs: 10,
      timeoutMs: 30,
      sleep: () => Promise.resolve(),
    });
    expect(final.status).toBe('CRIADA');
    expect(read).toHaveBeenCalledTimes(4);
  });
});
