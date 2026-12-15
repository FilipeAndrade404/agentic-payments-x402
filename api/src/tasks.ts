import {
  type DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';

export type TaskStatus = 'CRIADA' | 'EM_ANDAMENTO' | 'CONCLUIDA' | 'FALHOU';

export interface Task {
  id: string;
  owner: string;
  question: string;
  status: TaskStatus;
  ceiling: number;
  confirmed: number;
  reserved: number;
  available: number;
  createdAt: string;
  answer?: string;
  error?: string;
  purchases?: PurchaseRecord[];
}

/** One wallet call the agent made, as the agent reports it. */
export interface PurchaseRecord {
  rota: string;
  status: string;
  gastoUsdc: string;
  /** Settlement hash on Base Sepolia, only for a paid purchase. */
  transacao?: string;
}

/** What the runner writes when the agent finishes. */
export interface TaskOutcome {
  status: 'CONCLUIDA' | 'FALHOU';
  answer?: string;
  error?: string;
  purchases: PurchaseRecord[];
}

export interface TaskStore {
  create(task: Pick<Task, 'id' | 'owner' | 'question' | 'ceiling'>): Promise<Task>;
  get(id: string): Promise<Task | undefined>;
}

/**
 * What the runner may do to a task: move its status and write the agent's answer. Never the
 * ceiling or the balances: the runner's IAM policy denies updates to those attributes too.
 */
export interface TaskProgress {
  /** CRIADA -> EM_ANDAMENTO, once. Returns false if the task was already started. */
  start(id: string): Promise<boolean>;
  finish(id: string, outcome: TaskOutcome): Promise<void>;
}

/**
 * Tasks live in the budget ledger table, in the item the wallet reads (`pk = TASK#<id>`,
 * `sk = TASK`). This API is the only code that creates that item, so it is the only code that
 * sets a ceiling; the wallet only moves amounts between `available`, `reserved` and `confirmed`.
 */
export class DynamoTaskStore implements TaskStore, TaskProgress {
  constructor(
    private readonly db: Pick<DynamoDBDocumentClient, 'send'>,
    private readonly tableName: string,
    private readonly now: () => number = Date.now,
  ) {}

  async create({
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
      createdAt: new Date(this.now()).toISOString(),
    };
    await this.db.send(
      new PutCommand({
        TableName: this.tableName,
        Item: {
          pk: `TASK#${id}`,
          sk: 'TASK',
          owner,
          question,
          status: task.status,
          ceiling,
          confirmed: 0,
          reserved: 0,
          available: ceiling,
          createdAt: task.createdAt,
        },
        ConditionExpression: 'attribute_not_exists(pk)',
      }),
    );
    return task;
  }

  async start(id: string): Promise<boolean> {
    try {
      await this.db.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: { pk: `TASK#${id}`, sk: 'TASK' },
          UpdateExpression: 'SET #status = :running, startedAt = :now',
          ConditionExpression: '#status = :created',
          ExpressionAttributeNames: { '#status': 'status' },
          ExpressionAttributeValues: {
            ':running': 'EM_ANDAMENTO',
            ':created': 'CRIADA',
            ':now': new Date(this.now()).toISOString(),
          },
        }),
      );
      return true;
    } catch (error) {
      if (error instanceof Error && error.name === 'ConditionalCheckFailedException') return false;
      throw error;
    }
  }

  async finish(id: string, { status, answer, error, purchases }: TaskOutcome): Promise<void> {
    await this.db.send(
      new UpdateCommand({
        TableName: this.tableName,
        Key: { pk: `TASK#${id}`, sk: 'TASK' },
        UpdateExpression:
          'SET #status = :status, answer = :answer, #error = :error, purchases = :purchases, finishedAt = :now',
        ConditionExpression: '#status = :running',
        ExpressionAttributeNames: { '#status': 'status', '#error': 'error' },
        ExpressionAttributeValues: {
          ':status': status,
          ':answer': answer ?? '',
          ':error': error ?? '',
          ':purchases': purchases,
          ':running': 'EM_ANDAMENTO',
          ':now': new Date(this.now()).toISOString(),
        },
      }),
    );
  }

  async get(id: string): Promise<Task | undefined> {
    const { Item } = await this.db.send(
      new GetCommand({
        TableName: this.tableName,
        Key: { pk: `TASK#${id}`, sk: 'TASK' },
        ConsistentRead: true,
      }),
    );
    if (!Item) return undefined;
    return {
      id,
      owner: String(Item.owner),
      question: String(Item.question),
      status: Item.status as TaskStatus,
      ceiling: Number(Item.ceiling),
      confirmed: Number(Item.confirmed),
      reserved: Number(Item.reserved),
      available: Number(Item.available),
      createdAt: String(Item.createdAt),
      ...(typeof Item.answer === 'string' && Item.answer ? { answer: Item.answer } : {}),
      ...(typeof Item.error === 'string' && Item.error ? { error: Item.error } : {}),
      ...(Array.isArray(Item.purchases) ? { purchases: Item.purchases as PurchaseRecord[] } : {}),
    };
  }
}
