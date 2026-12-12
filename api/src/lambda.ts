import { randomUUID } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import { handle } from '@hono/aws-lambda';
import { createApp } from './app.js';
import { DynamoTaskStore } from './tasks.js';

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable ${name}`);
  return value;
}

const runnerFunction = requiredEnv('RUNNER_FUNCTION_NAME');
const lambdaClient = new LambdaClient({});

const app = createApp({
  tasks: new DynamoTaskStore(
    DynamoDBDocumentClient.from(new DynamoDBClient({})),
    requiredEnv('LEDGER_TABLE'),
  ),
  clientId: requiredEnv('COGNITO_CLIENT_ID'),
  newId: randomUUID,
  async startTask({ id, question }) {
    // Event = asynchronous: the API answers right away and the runner calls the agent.
    await lambdaClient.send(
      new InvokeCommand({
        FunctionName: runnerFunction,
        InvocationType: 'Event',
        Payload: new TextEncoder().encode(JSON.stringify({ taskId: id, pergunta: question })),
      }),
    );
  },
});

export const handler = handle(app);
