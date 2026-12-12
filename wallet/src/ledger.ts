import {
  type DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  TransactWriteCommand,
} from '@aws-sdk/lib-dynamodb';
import { PaymentBlocked } from './errors.js';

/**
 * A task's budget in USDC base units (6 decimals). `available` is always
 * `ceiling - confirmed - reserved`; it is stored so DynamoDB can check it in a condition.
 */
export interface Balance {
  ceiling: number;
  confirmed: number;
  reserved: number;
  available: number;
}

export interface Reservation {
  taskId: string;
  paymentId: string;
  amount: number;
  resource: string;
  payTo: string;
}

/** Ceiling, reservations and confirmed spend of each task. Only the backend writes the ceiling. */
export interface BudgetStore {
  /** Holds `amount` against the task's budget, or throws PaymentBlocked. Atomic. */
  reserve(reservation: Reservation): Promise<void>;
  /** The seller settled the payment: the reservation becomes confirmed spend. */
  confirm(taskId: string, paymentId: string, amount: number, transaction: string): Promise<void>;
  /** The payment did not happen: the reservation goes back to the available balance. */
  release(taskId: string, paymentId: string, amount: number, reason: string): Promise<void>;
  balance(taskId: string): Promise<Balance | undefined>;
}

/** Highest ceiling the backend accepts: 1 USDC per task. */
export const MAX_CEILING = 1_000_000;

const taskKey = (taskId: string) => ({ pk: `TASK#${taskId}`, sk: 'TASK' });
const paymentKey = (taskId: string, paymentId: string) => ({
  pk: `TASK#${taskId}`,
  sk: `PAY#${paymentId}`,
});

function isConditionFailure(error: unknown): boolean {
  return error instanceof Error && error.name === 'TransactionCanceledException';
}

/** BudgetStore on one DynamoDB table (`pk`, `sk`), using conditional transactions. */
export class DynamoBudgetStore implements BudgetStore {
  constructor(
    private readonly db: Pick<DynamoDBDocumentClient, 'send'>,
    private readonly tableName: string,
    private readonly now: () => number = Date.now,
  ) {}

  /** Creates a task with its ceiling. Called by the backend API only, never by the agent. */
  async createTask(taskId: string, ceiling: number, owner: string): Promise<void> {
    if (!Number.isSafeInteger(ceiling) || ceiling < 0 || ceiling > MAX_CEILING) {
      throw new RangeError(`ceiling must be an integer between 0 and ${String(MAX_CEILING)}`);
    }
    await this.db.send(
      new PutCommand({
        TableName: this.tableName,
        Item: {
          ...taskKey(taskId),
          owner,
          ceiling,
          confirmed: 0,
          reserved: 0,
          available: ceiling,
          createdAt: new Date(this.now()).toISOString(),
        },
        ConditionExpression: 'attribute_not_exists(pk)',
      }),
    );
  }

  async balance(taskId: string): Promise<Balance | undefined> {
    const { Item } = await this.db.send(
      new GetCommand({ TableName: this.tableName, Key: taskKey(taskId), ConsistentRead: true }),
    );
    if (!Item) return undefined;
    return {
      ceiling: Number(Item.ceiling),
      confirmed: Number(Item.confirmed),
      reserved: Number(Item.reserved),
      available: Number(Item.available),
    };
  }

  async reserve({ taskId, paymentId, amount, resource, payTo }: Reservation): Promise<void> {
    try {
      await this.db.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Update: {
                TableName: this.tableName,
                Key: taskKey(taskId),
                UpdateExpression:
                  'SET available = available - :amount, reserved = reserved + :amount',
                ConditionExpression:
                  'attribute_exists(pk) AND ceiling > :zero AND available >= :amount',
                ExpressionAttributeValues: { ':amount': amount, ':zero': 0 },
              },
            },
            {
              Put: {
                TableName: this.tableName,
                Item: {
                  ...paymentKey(taskId, paymentId),
                  amount,
                  resource,
                  payTo,
                  status: 'PENDING',
                  createdAt: new Date(this.now()).toISOString(),
                },
                ConditionExpression: 'attribute_not_exists(pk)',
              },
            },
          ],
        }),
      );
    } catch (error) {
      if (!isConditionFailure(error)) throw error;
      throw await this.explainRefusal(taskId, amount);
    }
  }

  async confirm(
    taskId: string,
    paymentId: string,
    amount: number,
    transaction: string,
  ): Promise<void> {
    await this.settle(
      taskId,
      paymentId,
      'CONFIRMED',
      'SET reserved = reserved - :amount, confirmed = confirmed + :amount',
      {
        ':amount': amount,
        ':transaction': transaction,
      },
    );
  }

  async release(taskId: string, paymentId: string, amount: number, reason: string): Promise<void> {
    await this.settle(
      taskId,
      paymentId,
      'RELEASED',
      'SET reserved = reserved - :amount, available = available + :amount',
      {
        ':amount': amount,
        ':reason': reason,
      },
    );
  }

  /** Closes a PENDING reservation exactly once, moving its amount in the same transaction. */
  private async settle(
    taskId: string,
    paymentId: string,
    status: 'CONFIRMED' | 'RELEASED',
    taskUpdate: string,
    values: Record<string, string | number>,
  ): Promise<void> {
    const detail = status === 'CONFIRMED' ? ', #transaction = :transaction' : ', #reason = :reason';
    await this.db.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Update: {
              TableName: this.tableName,
              Key: taskKey(taskId),
              UpdateExpression: taskUpdate,
              ConditionExpression: 'reserved >= :amount',
              ExpressionAttributeValues: { ':amount': values[':amount'] },
            },
          },
          {
            Update: {
              TableName: this.tableName,
              Key: paymentKey(taskId, paymentId),
              UpdateExpression: `SET #status = :status, settledAt = :settledAt${detail}`,
              ConditionExpression: '#status = :pending AND amount = :amount',
              ExpressionAttributeNames: {
                '#status': 'status',
                ...(status === 'CONFIRMED'
                  ? { '#transaction': 'transaction' }
                  : { '#reason': 'reason' }),
              },
              ExpressionAttributeValues: {
                ...values,
                ':status': status,
                ':pending': 'PENDING',
                ':settledAt': new Date(this.now()).toISOString(),
              },
            },
          },
        ],
      }),
    );
  }

  private async explainRefusal(taskId: string, amount: number): Promise<PaymentBlocked> {
    const balance = await this.balance(taskId);
    if (!balance) return new PaymentBlocked('task_not_found', 'tarefa não encontrada');
    if (balance.ceiling === 0)
      return new PaymentBlocked('purchases_disabled', 'teto 0: compras desativadas nesta tarefa');
    return new PaymentBlocked(
      'insufficient_budget',
      `saldo insuficiente: custa ${formatUsdc(amount)} USDC e restam ${formatUsdc(balance.available)} USDC`,
    );
  }
}

/** 30000 -> "0.03" */
export function formatUsdc(amount: number): string {
  const units = Math.trunc(amount / 1_000_000);
  const cents = String(amount % 1_000_000)
    .padStart(6, '0')
    .replace(/0+$/, '');
  return cents ? `${String(units)}.${cents}` : String(units);
}
