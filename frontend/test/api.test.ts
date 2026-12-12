import { describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  SessionExpired,
  createTask,
  getTask,
  isFinished,
  type TaskView,
} from '../src/api.js';

const TASK: TaskView = {
  id: 'task-0001',
  pergunta: 'Melhor oferta?',
  status: 'CRIADA',
  tetoUsdc: '0.05',
  gastoUsdc: '0',
  reservadoUsdc: '0',
  disponivelUsdc: '0.05',
  criadaEm: '2026-12-12T12:00:00.000Z',
};

function respond(status: number, body: unknown) {
  return vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status })));
}

describe('buyer API client', () => {
  it('creates a task on the same origin with the access token and the ceiling', async () => {
    const fetchImpl = respond(201, TASK);
    expect(
      await createTask(fetchImpl, 'access-jwt', { pergunta: 'Melhor oferta?', tetoUsdc: '0.03' }),
    ).toEqual(TASK);
    const [path, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(path).toBe('/tarefas');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({ authorization: 'Bearer access-jwt' });
    expect(JSON.parse(init.body as string)).toEqual({
      pergunta: 'Melhor oferta?',
      tetoUsdc: '0.03',
    });
  });

  it('reads a task by id, escaping it', async () => {
    const fetchImpl = respond(200, TASK);
    await getTask(fetchImpl, 't', 'a/b');
    expect(fetchImpl.mock.calls[0]?.[0 as never]).toBe('/tarefas/a%2Fb');
  });

  it('turns 401 into SessionExpired', async () => {
    await expect(
      getTask(respond(401, { erro: 'não autorizado' }), 't', 'x'),
    ).rejects.toBeInstanceOf(SessionExpired);
  });

  it("shows the API's own message for other errors", async () => {
    await expect(
      createTask(respond(400, { erro: 'tetoUsdc acima do máximo' }), 't', TASK),
    ).rejects.toThrow(new ApiError('tetoUsdc acima do máximo'));
    await expect(
      getTask(
        vi.fn(() => Promise.resolve(new Response('oops', { status: 502 }))),
        't',
        'x',
      ),
    ).rejects.toThrow(/Não foi possível/);
  });

  it('knows when a task is finished', () => {
    expect(isFinished(TASK)).toBe(false);
    expect(isFinished({ ...TASK, status: 'EM_ANDAMENTO' })).toBe(false);
    expect(isFinished({ ...TASK, status: 'CONCLUIDA' })).toBe(true);
    expect(isFinished({ ...TASK, status: 'FALHOU' })).toBe(true);
  });
});
