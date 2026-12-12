import { GetCommand, PutCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it, vi } from 'vitest';
import { PaymentBlocked } from '../src/errors.js';
import { DynamoBudgetStore, MAX_CEILING, formatUsdc } from '../src/ledger.js';

const NOW = Date.parse('2026-12-11T12:00:00Z');

function cancelled() {
  const error = new Error('Transaction cancelled');
  error.name = 'TransactionCanceledException';
  return error;
}

/** A DynamoDB client that records commands and answers from a script. */
function stubDb(answer: (command: object) => unknown = () => ({})) {
  const sent: object[] = [];
  const send = vi.fn((command: object) => {
    sent.push(command);
    const result = answer(command);
    return result instanceof Error ? Promise.reject(result) : Promise.resolve(result);
  });
  return { db: { send } as never, sent };
}

type Items = Record<string, Record<string, unknown>>[];

/** The input of the first command sent. */
function firstInput(sent: object[]): Record<string, unknown> {
  const [command] = sent;
  if (!command) throw new Error('no command sent');
  return (command as { input: Record<string, unknown> }).input;
}

function transactItems(sent: object[]): Items {
  return firstInput(sent).TransactItems as Items;
}

const reservation = {
  taskId: 'task-0001',
  paymentId: 'pay-1',
  amount: 30000,
  resource: '/x',
  payTo: '0xdead',
};

describe('DynamoBudgetStore', () => {
  it('creates a task with its ceiling only if it does not exist yet', async () => {
    const { db, sent } = stubDb();
    await new DynamoBudgetStore(db, 'ledger', () => NOW).createTask('task-0001', 50000, 'user-1');
    expect(sent[0]).toBeInstanceOf(PutCommand);
    expect(firstInput(sent)).toEqual({
      TableName: 'ledger',
      Item: {
        pk: 'TASK#task-0001',
        sk: 'TASK',
        owner: 'user-1',
        ceiling: 50000,
        confirmed: 0,
        reserved: 0,
        available: 50000,
        createdAt: '2026-12-11T12:00:00.000Z',
      },
      ConditionExpression: 'attribute_not_exists(pk)',
    });
  });

  it.each([-1, 0.5, MAX_CEILING + 1, Number.NaN])('refuses the ceiling %s', async (ceiling) => {
    const { db, sent } = stubDb();
    await expect(
      new DynamoBudgetStore(db, 'ledger').createTask('task-0001', ceiling, 'u'),
    ).rejects.toThrow(RangeError);
    expect(sent).toHaveLength(0);
  });

  it('reserves with one conditional transaction: budget check and reservation together', async () => {
    const { db, sent } = stubDb();
    await new DynamoBudgetStore(db, 'ledger', () => NOW).reserve(reservation);
    expect(sent[0]).toBeInstanceOf(TransactWriteCommand);
    const [task, payment] = transactItems(sent);
    expect(task?.Update).toMatchObject({
      Key: { pk: 'TASK#task-0001', sk: 'TASK' },
      UpdateExpression: 'SET available = available - :amount, reserved = reserved + :amount',
      ConditionExpression: 'attribute_exists(pk) AND ceiling > :zero AND available >= :amount',
      ExpressionAttributeValues: { ':amount': 30000, ':zero': 0 },
    });
    expect(payment?.Put).toMatchObject({
      Item: { pk: 'TASK#task-0001', sk: 'PAY#pay-1', amount: 30000, status: 'PENDING' },
      ConditionExpression: 'attribute_not_exists(pk)',
    });
  });

  it.each([
    [undefined, 'task_not_found', /não encontrada/],
    [{ ceiling: 0, confirmed: 0, reserved: 0, available: 0 }, 'purchases_disabled', /teto 0/],
    [
      { ceiling: 30000, confirmed: 30000, reserved: 0, available: 0 },
      'insufficient_budget',
      /custa 0.03 USDC e restam 0 USDC/,
    ],
  ])('explains a refused reservation (%o)', async (item, reason, message) => {
    const { db } = stubDb((command) => {
      if (command instanceof TransactWriteCommand) return cancelled();
      return { Item: item };
    });
    const error = await new DynamoBudgetStore(db, 'ledger')
      .reserve(reservation)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PaymentBlocked);
    expect((error as PaymentBlocked).reason).toBe(reason);
    expect((error as PaymentBlocked).message).toMatch(message);
  });

  it('does not hide unexpected DynamoDB errors', async () => {
    const { db } = stubDb(() => new Error('throttled'));
    await expect(new DynamoBudgetStore(db, 'ledger').reserve(reservation)).rejects.toThrow(
      'throttled',
    );
  });

  it('confirms a pending reservation once, moving it to confirmed spend', async () => {
    const { db, sent } = stubDb();
    await new DynamoBudgetStore(db, 'ledger', () => NOW).confirm(
      'task-0001',
      'pay-1',
      30000,
      '0xabc',
    );
    const [task, payment] = transactItems(sent);
    expect(task?.Update).toMatchObject({
      UpdateExpression: 'SET reserved = reserved - :amount, confirmed = confirmed + :amount',
      ConditionExpression: 'reserved >= :amount',
    });
    expect(payment?.Update).toMatchObject({
      Key: { pk: 'TASK#task-0001', sk: 'PAY#pay-1' },
      ConditionExpression: '#status = :pending AND amount = :amount',
      ExpressionAttributeValues: {
        ':status': 'CONFIRMED',
        ':transaction': '0xabc',
        ':pending': 'PENDING',
      },
    });
  });

  it('releases a pending reservation back to the available balance', async () => {
    const { db, sent } = stubDb();
    await new DynamoBudgetStore(db, 'ledger').release(
      'task-0001',
      'pay-1',
      30000,
      'not_settled_400',
    );
    const [task, payment] = transactItems(sent);
    expect(task?.Update).toMatchObject({
      UpdateExpression: 'SET reserved = reserved - :amount, available = available + :amount',
    });
    expect(payment?.Update).toMatchObject({
      ExpressionAttributeValues: { ':status': 'RELEASED', ':reason': 'not_settled_400' },
    });
  });

  it('reads the balance with a strongly consistent read', async () => {
    const { db, sent } = stubDb(() => ({
      Item: { ceiling: 50000, confirmed: 30000, reserved: 0, available: 20000 },
    }));
    const balance = await new DynamoBudgetStore(db, 'ledger').balance('task-0001');
    expect(balance).toEqual({ ceiling: 50000, confirmed: 30000, reserved: 0, available: 20000 });
    expect(sent[0]).toBeInstanceOf(GetCommand);
    expect(firstInput(sent).ConsistentRead).toBe(true);
  });
});

describe('formatUsdc', () => {
  it.each([
    [0, '0'],
    [10000, '0.01'],
    [20000, '0.02'],
    [50000, '0.05'],
    [1_000_000, '1'],
    [1_234_500, '1.2345'],
  ])('formats %i as %s', (amount, text) => {
    expect(formatUsdc(amount)).toBe(text);
  });
});
