import { type DynamoDBDocumentClient, GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';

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
}

export interface TaskStore {
  create(task: Pick<Task, 'id' | 'owner' | 'question' | 'ceiling'>): Promise<Task>;
  get(id: string): Promise<Task | undefined>;
}

/**
 * Tasks live in the budget ledger table, in the item the wallet reads (`pk = TASK#<id>`,
 * `sk = TASK`). This API is the only code that creates that item, so it is the only code that
 * sets a ceiling; the wallet only moves amounts between `available`, `reserved` and `confirmed`.
 */
export class DynamoTaskStore implements TaskStore {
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
      ...(typeof Item.answer === 'string' ? { answer: Item.answer } : {}),
    };
  }
}
