import { PaymentBlocked } from './errors.js';

/** What the agent may ask the wallet: which task pays, and which seller resource to buy. */
export interface PurchaseRequest {
  taskId: string;
  path: string;
  method: 'GET' | 'POST';
  body?: Record<string, unknown>;
}

const TASK_ID = /^[A-Za-z0-9-]{8,64}$/;
const PATH = /^\/[A-Za-z0-9/_\-.?=&%]{0,199}$/;

function invalid(message: string): never {
  throw new PaymentBlocked('invalid_request', message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Validates the wallet's input. Note what is NOT here: no ceiling, price, recipient or network.
 * Those come from the backend, so nothing the model writes can change them.
 */
export function parsePurchaseRequest(event: unknown): PurchaseRequest {
  if (!isRecord(event)) invalid('pedido inválido');
  const allowed = new Set(['taskId', 'path', 'method', 'body']);
  const extra = Object.keys(event).filter((key) => !allowed.has(key));
  if (extra.length > 0) invalid(`campos não permitidos: ${extra.join(', ')}`);

  const { taskId, path, method, body } = event;
  if (typeof taskId !== 'string' || !TASK_ID.test(taskId)) invalid('taskId inválido');
  if (typeof path !== 'string' || !PATH.test(path) || path.startsWith('//'))
    invalid('path inválido');
  if (method !== 'GET' && method !== 'POST') invalid('method deve ser GET ou POST');
  if (method === 'GET' && body !== undefined) invalid('GET não leva body');
  if (method === 'POST' && !isRecord(body)) invalid('POST precisa de um body JSON');
  return { taskId, path, method, ...(isRecord(body) ? { body } : {}) };
}
