import { describe, expect, it } from 'vitest';
import { ALICE, BOB, accessClaims, buildApp, env, postTask } from './helpers.js';

describe('POST /tarefas', () => {
  it('creates a task with the default 0.05 USDC ceiling for the token owner, then starts the agent', async () => {
    const { app, tasks, started } = buildApp();
    const res = await postTask(
      app,
      { pergunta: 'Qual loja tem o menor preço final do fone?' },
      accessClaims(),
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      pergunta: 'Qual loja tem o menor preço final do fone?',
      status: 'CRIADA',
      tetoUsdc: '0.05',
      gastoUsdc: '0',
      disponivelUsdc: '0.05',
    });
    expect(tasks.tasks.get(body.id as string)).toMatchObject({
      owner: ALICE,
      ceiling: 50000,
      available: 50000,
    });
    expect(started).toEqual([
      { id: body.id, question: 'Qual loja tem o menor preço final do fone?' },
    ]);
  });

  it.each([
    ['0.03', 30000],
    [0.03, 30000],
    ['0', 0],
    ['1', 1_000_000],
  ])('accepts the ceiling %s chosen in the advanced options', async (tetoUsdc, ceiling) => {
    const { app, tasks } = buildApp();
    const res = await postTask(app, { pergunta: 'Melhor oferta?', tetoUsdc }, accessClaims());
    expect(res.status).toBe(201);
    expect([...tasks.tasks.values()][0]?.ceiling).toBe(ceiling);
  });

  it.each([
    ['without a token', undefined],
    ['with an ID token', { ...accessClaims(), token_use: 'id' }],
    ['with a token from another client', { ...accessClaims(), client_id: 'other-client' }],
    ['with a token without a user', { ...accessClaims(), sub: '' }],
  ])('answers 401, creates no task and starts no purchase %s', async (_label, claims) => {
    const { app, tasks, started } = buildApp();
    const res = await postTask(app, { pergunta: 'Melhor oferta?' }, claims);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ erro: 'não autorizado' });
    expect(tasks.tasks.size).toBe(0);
    expect(started).toEqual([]);
  });

  it.each([
    ['a ceiling above 1 USDC', { pergunta: 'Melhor oferta?', tetoUsdc: '1.000001' }, /máximo/],
    ['a negative ceiling', { pergunta: 'Melhor oferta?', tetoUsdc: '-0.01' }, /tetoUsdc/],
    [
      'a ceiling with 7 decimals',
      { pergunta: 'Melhor oferta?', tetoUsdc: '0.0000001' },
      /tetoUsdc/,
    ],
    [
      'a ceiling that is not a number',
      { pergunta: 'Melhor oferta?', tetoUsdc: 'tudo' },
      /tetoUsdc/,
    ],
    ['a question that is too short', { pergunta: 'oi' }, /pergunta/],
    ['a question that is too long', { pergunta: 'x'.repeat(501) }, /pergunta/],
    ['unknown fields', { pergunta: 'Melhor oferta?', owner: 'user-bob' }, /owner/],
    ['an array body', [1, 2], /JSON/],
  ])('answers 400 for %s', async (_label, body, message) => {
    const { app, tasks, started } = buildApp();
    const res = await postTask(app, body, accessClaims());
    expect(res.status).toBe(400);
    expect(((await res.json()) as { erro: string }).erro).toMatch(message);
    expect(tasks.tasks.size).toBe(0);
    expect(started).toEqual([]);
  });

  it('answers 400 for a body that is not JSON', async () => {
    const { app } = buildApp();
    const res = await app.request(
      '/tarefas',
      { method: 'POST', body: 'pergunta=oi' },
      env(accessClaims()),
    );
    expect(res.status).toBe(400);
  });

  it('answers 400 for a body above 8 KB', async () => {
    const { app } = buildApp();
    const res = await app.request(
      '/tarefas',
      { method: 'POST', headers: { 'content-length': String(9000) }, body: 'x'.repeat(9000) },
      env(accessClaims()),
    );
    expect(res.status).toBe(400);
  });
});

describe('GET /tarefas/:id', () => {
  it('shows the task, its ceiling and its spend to its owner', async () => {
    const { app } = buildApp();
    const created = (await (
      await postTask(app, { pergunta: 'Melhor oferta?', tetoUsdc: '0.03' }, accessClaims())
    ).json()) as {
      id: string;
    };
    const res = await app.request(`/tarefas/${created.id}`, {}, env(accessClaims()));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      id: created.id,
      tetoUsdc: '0.03',
      gastoUsdc: '0',
      status: 'CRIADA',
    });
  });

  it("answers 404 for someone else's task, the same as for a missing one", async () => {
    const { app } = buildApp();
    const created = (await (
      await postTask(app, { pergunta: 'Melhor oferta?' }, accessClaims(ALICE))
    ).json()) as {
      id: string;
    };
    const other = await app.request(`/tarefas/${created.id}`, {}, env(accessClaims(BOB)));
    const missing = await app.request('/tarefas/task-9999', {}, env(accessClaims(BOB)));
    const malformed = await app.request('/tarefas/TASK%231', {}, env(accessClaims(BOB)));
    for (const res of [other, missing, malformed]) {
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ erro: 'tarefa não encontrada' });
    }
  });

  it('answers 401 without a token', async () => {
    const { app } = buildApp();
    expect((await app.request('/tarefas/task-0001', {}, env())).status).toBe(401);
  });

  it('includes the answer once the agent has written it', async () => {
    const { app, tasks } = buildApp();
    await postTask(app, { pergunta: 'Melhor oferta?' }, accessClaims());
    const [task] = [...tasks.tasks.values()];
    if (!task) throw new Error('no task');
    tasks.tasks.set(task.id, {
      ...task,
      status: 'CONCLUIDA',
      confirmed: 30000,
      available: 20000,
      answer: 'Loja A',
      purchases: [{ rota: '/loja/cupons/aplicaveis', status: 'paid', gastoUsdc: '0.03' }],
    });
    expect(
      await (await app.request(`/tarefas/${task.id}`, {}, env(accessClaims()))).json(),
    ).toMatchObject({
      status: 'CONCLUIDA',
      gastoUsdc: '0.03',
      disponivelUsdc: '0.02',
      resposta: 'Loja A',
      compras: [{ rota: '/loja/cupons/aplicaveis', status: 'paid', gastoUsdc: '0.03' }],
    });
  });
});

describe('errors', () => {
  it('hides unexpected errors behind a generic 500', async () => {
    const { app } = buildApp({
      create: () => Promise.reject(new Error('DynamoDB is down at arn:aws:dynamodb:...')),
      get: () => Promise.resolve(undefined),
    });
    const res = await postTask(app, { pergunta: 'Melhor oferta?' }, accessClaims());
    expect(res.status).toBe(500);
    expect(await res.text()).not.toMatch(/DynamoDB|arn:/);
  });
});
