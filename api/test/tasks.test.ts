import { GetCommand, PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it, vi } from 'vitest';
import { DynamoTaskStore } from '../src/tasks.js';

const NOW = Date.parse('2026-12-12T12:00:00Z');

function stubDb(answer: unknown = {}) {
  const sent: { input: Record<string, unknown> }[] = [];
  const send = vi.fn((command: { input: Record<string, unknown> }) => {
    sent.push(command);
    return Promise.resolve(answer);
  });
  return { db: { send } as never, sent };
}

describe('DynamoTaskStore', () => {
  it('creates the task item the wallet reads, with the ceiling as the whole available balance', async () => {
    const { db, sent } = stubDb();
    const task = await new DynamoTaskStore(db, 'ledger', () => NOW).create({
      id: 'task-0001',
      owner: 'user-alice',
      question: 'Melhor oferta?',
      ceiling: 30000,
    });
    expect(task.status).toBe('CRIADA');
    expect(sent[0]).toBeInstanceOf(PutCommand);
    expect(sent[0]?.input).toEqual({
      TableName: 'ledger',
      Item: {
        pk: 'TASK#task-0001',
        sk: 'TASK',
        owner: 'user-alice',
        question: 'Melhor oferta?',
        status: 'CRIADA',
        ceiling: 30000,
        confirmed: 0,
        reserved: 0,
        available: 30000,
        createdAt: '2026-12-12T12:00:00.000Z',
      },
      ConditionExpression: 'attribute_not_exists(pk)',
    });
  });

  it('reads a task with a strongly consistent read', async () => {
    const { db, sent } = stubDb({
      Item: {
        owner: 'user-alice',
        question: 'Melhor oferta?',
        status: 'CONCLUIDA',
        ceiling: 50000,
        confirmed: 30000,
        reserved: 0,
        available: 20000,
        createdAt: '2026-12-12T12:00:00.000Z',
        answer: 'Loja A',
      },
    });
    expect(await new DynamoTaskStore(db, 'ledger').get('task-0001')).toEqual({
      id: 'task-0001',
      owner: 'user-alice',
      question: 'Melhor oferta?',
      status: 'CONCLUIDA',
      ceiling: 50000,
      confirmed: 30000,
      reserved: 0,
      available: 20000,
      createdAt: '2026-12-12T12:00:00.000Z',
      answer: 'Loja A',
    });
    expect(sent[0]).toBeInstanceOf(GetCommand);
    expect(sent[0]?.input).toMatchObject({
      Key: { pk: 'TASK#task-0001', sk: 'TASK' },
      ConsistentRead: true,
    });
  });

  it('returns undefined for a missing task', async () => {
    const { db } = stubDb({});
    expect(await new DynamoTaskStore(db, 'ledger').get('task-0001')).toBeUndefined();
  });

  it('starts a task only from CRIADA, so a second start does nothing', async () => {
    const { db, sent } = stubDb();
    expect(await new DynamoTaskStore(db, 'ledger', () => NOW).start('task-0001')).toBe(true);
    expect(sent[0]).toBeInstanceOf(UpdateCommand);
    expect(sent[0]?.input).toMatchObject({
      Key: { pk: 'TASK#task-0001', sk: 'TASK' },
      UpdateExpression: 'SET #status = :running, startedAt = :now',
      ConditionExpression: '#status = :created',
    });
  });

  it('reports an already started task as not started', async () => {
    const error = new Error('conditional');
    error.name = 'ConditionalCheckFailedException';
    const db = { send: () => Promise.reject(error) } as never;
    expect(await new DynamoTaskStore(db, 'ledger').start('task-0001')).toBe(false);
  });

  it('does not hide other errors when starting', async () => {
    const db = { send: () => Promise.reject(new Error('throttled')) } as never;
    await expect(new DynamoTaskStore(db, 'ledger').start('task-0001')).rejects.toThrow('throttled');
  });

  it('finishes a running task, writing status, answer and purchases but never amounts', async () => {
    const { db, sent } = stubDb();
    await new DynamoTaskStore(db, 'ledger', () => NOW).finish('task-0001', {
      status: 'CONCLUIDA',
      answer: 'Loja A',
      purchases: [{ rota: '/x', status: 'paid', gastoUsdc: '0.03' }],
    });
    const input = sent[0]?.input as { UpdateExpression: string; ConditionExpression: string };
    expect(input.ConditionExpression).toBe('#status = :running');
    expect(input.UpdateExpression).not.toMatch(/ceiling|available|reserved|confirmed|owner/);
  });

  it('reads the error and purchases of a finished task', async () => {
    const { db } = stubDb({
      Item: {
        owner: 'u',
        question: 'q',
        status: 'FALHOU',
        ceiling: 0,
        confirmed: 0,
        reserved: 0,
        available: 0,
        createdAt: 'c',
        answer: '',
        error: 'o agente não respondeu',
        purchases: [],
      },
    });
    expect(await new DynamoTaskStore(db, 'ledger').get('task-0001')).toMatchObject({
      error: 'o agente não respondeu',
      purchases: [],
    });
  });
});
