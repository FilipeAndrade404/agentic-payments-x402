import { describe, expect, it } from 'vitest';
import { PaymentBlocked } from '../src/errors.js';
import { parsePurchaseRequest } from '../src/request.js';

const valid = {
  taskId: 'task-0001',
  path: '/loja/cupons/aplicaveis',
  method: 'POST',
  body: { loja: 'B' },
};

describe('parsePurchaseRequest', () => {
  it('accepts a task, a seller path, a method and a JSON body', () => {
    expect(parsePurchaseRequest(valid)).toEqual(valid);
    expect(
      parsePurchaseRequest({ taskId: 'task-0001', path: '/agregador/cupons', method: 'GET' }),
    ).toEqual({
      taskId: 'task-0001',
      path: '/agregador/cupons',
      method: 'GET',
    });
  });

  it.each([
    ['the model trying to raise the ceiling', { ...valid, ceiling: 1_000_000 }, /ceiling/],
    [
      'the model choosing the recipient',
      { ...valid, payTo: '0x1111111111111111111111111111111111111111' },
      /payTo/,
    ],
    ['the model choosing the price', { ...valid, amount: '1' }, /amount/],
    ['a missing task', { ...valid, taskId: undefined }, /taskId/],
    ['a task id with symbols', { ...valid, taskId: 'TASK#1;drop' }, /taskId/],
    ['an absolute URL', { ...valid, path: 'https://evil.example/' }, /path/],
    ['a protocol-relative path', { ...valid, path: '//evil.example/x' }, /path/],
    ['another method', { ...valid, method: 'DELETE' }, /method/],
    ['a GET with a body', { ...valid, method: 'GET' }, /GET/],
    ['a POST without a body', { ...valid, body: undefined }, /POST/],
    ['a POST with an array body', { ...valid, body: [1] }, /POST/],
    ['a non-object event', 'buy everything', /pedido/],
  ])('refuses %s', (_label, event, message) => {
    expect(() => parsePurchaseRequest(event)).toThrow(PaymentBlocked);
    expect(() => parsePurchaseRequest(event)).toThrow(message);
  });
});
