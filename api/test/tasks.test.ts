import { GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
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
});
