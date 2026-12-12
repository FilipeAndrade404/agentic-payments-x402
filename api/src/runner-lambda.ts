import {
  BedrockAgentCoreClient,
  InvokeAgentRuntimeCommand,
} from '@aws-sdk/client-bedrock-agentcore';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { type AgentReply, runTask } from './runner.js';
import { DynamoTaskStore } from './tasks.js';

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable ${name}`);
  return value;
}

const runtimeArn = requiredEnv('AGENT_RUNTIME_ARN');
const agentCore = new BedrockAgentCoreClient({ maxAttempts: 1 });
const tasks = new DynamoTaskStore(
  DynamoDBDocumentClient.from(new DynamoDBClient({})),
  requiredEnv('LEDGER_TABLE'),
);

async function invokeAgent(payload: { taskId: string; pergunta: string }): Promise<AgentReply> {
  const result = await agentCore.send(
    new InvokeAgentRuntimeCommand({
      agentRuntimeArn: runtimeArn,
      // One AgentCore session per task (the id is a UUID, longer than the 33 characters required).
      runtimeSessionId: `tarefa-${payload.taskId}`,
      contentType: 'application/json',
      accept: 'application/json',
      payload: new TextEncoder().encode(JSON.stringify(payload)),
    }),
  );
  if (!result.response) throw new Error('AgentCore returned no body');
  const body: unknown = JSON.parse(await result.response.transformToString());
  if (typeof body !== 'object' || body === null) throw new Error('AgentCore returned no object');
  return body;
}

/** Invoked asynchronously by the buyer API (never from the internet), once per task. */
export const handler = async (event: unknown) => {
  const outcome = await runTask({ tasks, invokeAgent }, event);
  return { status: outcome === 'skipped' ? 'skipped' : outcome.status };
};
