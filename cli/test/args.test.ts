import { describe, expect, it } from 'vitest';
import { parseArgs } from '../src/args.js';

describe('parseArgs', () => {
  it('reads a task with the ceiling given by CLI', () => {
    expect(
      parseArgs([
        'tarefa',
        'Melhor oferta?',
        '--teto',
        '0.03',
        '--app',
        'https://x.cloudfront.net',
      ]),
    ).toEqual({
      app: 'https://x.cloudfront.net',
      json: false,
      command: { name: 'tarefa', pergunta: 'Melhor oferta?', teto: '0.03', wait: true },
    });
  });

  it('accepts a comma and leaves the ceiling to the API default when omitted', () => {
    expect(parseArgs(['tarefa', 'x', '--teto', '0,05']).command).toMatchObject({ teto: '0.05' });
    expect(parseArgs(['tarefa', 'x', '--sem-esperar', '--json'])).toEqual({
      json: true,
      command: { name: 'tarefa', pergunta: 'x', wait: false },
    });
  });

  it.each(['-1', 'tudo', '0.0000001', '1e3'])(
    'refuses the ceiling %s before calling anything',
    (teto) => {
      expect(() => parseArgs(['tarefa', 'x', '--teto', teto])).toThrow(/--teto/);
    },
  );

  it('reads the KPI run with its ceiling and output file', () => {
    expect(parseArgs(['kpi', 'carrinhos.json']).command).toEqual({
      name: 'kpi',
      arquivo: 'carrinhos.json',
      teto: '0.05',
      saida: 'kpi-resultados.json',
    });
    expect(
      parseArgs(['kpi', 'c.json', '--teto', '0,03', '--saida', 'r.json']).command,
    ).toMatchObject({ teto: '0.03', saida: 'r.json' });
    expect(() => parseArgs(['kpi'])).toThrow(/carrinhos/);
    expect(() => parseArgs(['kpi', 'c.json', '--teto', 'tudo'])).toThrow(/--teto/);
  });

  it('reads the other commands', () => {
    expect(parseArgs(['login']).command).toEqual({ name: 'login' });
    expect(parseArgs(['logout']).command).toEqual({ name: 'logout' });
    expect(parseArgs(['status', 'task-1']).command).toEqual({ name: 'status', id: 'task-1' });
    expect(parseArgs(['sem-token']).command).toEqual({
      name: 'sem-token',
      pergunta: 'Teste de acesso sem token',
    });
    expect(parseArgs([]).command).toEqual({ name: 'ajuda' });
    expect(parseArgs(['--help']).command).toEqual({ name: 'ajuda' });
  });

  it.each([
    [['tarefa'], /pedido/],
    [['status'], /id/],
    [['comprar'], /desconhecido/],
    [['tarefa', 'x', '--limite', '9'], /Opção desconhecida/],
  ])('explains a wrong call %o', (argv, message) => {
    expect(() => parseArgs(argv)).toThrow(message);
  });
});
