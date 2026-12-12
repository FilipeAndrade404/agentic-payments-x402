import { randomUUID } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { handle } from '@hono/aws-lambda';
import { createApp } from './app.js';
import { DynamoTaskStore } from './tasks.js';

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable ${name}`);
  return value;
}

const app = createApp({
  tasks: new DynamoTaskStore(
    DynamoDBDocumentClient.from(new DynamoDBClient({})),
    requiredEnv('LEDGER_TABLE'),
  ),
  clientId: requiredEnv('COGNITO_CLIENT_ID'),
  newId: randomUUID,
});

export const handler = handle(app);
