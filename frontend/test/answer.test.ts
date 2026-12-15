import { describe, expect, it } from 'vitest';
import { parseAnswer, parseInline } from '../src/answer.js';

describe('parseInline', () => {
  it('reads bold and code, and keeps the rest as text', () => {
    expect(parseInline('**Loja A**: R$ 200,00 com `PRIMEIRACOMPRA20`')).toEqual([
      { text: 'Loja A', bold: true },
      { text: ': R$ 200,00 com ' },
      { text: 'PRIMEIRACOMPRA20', code: true },
    ]);
  });

  it('leaves an unmatched marker as text', () => {
    expect(parseInline('2 ** 3 e `sem fim')).toEqual([{ text: '2 ** 3 e `sem fim' }]);
  });

  it('never turns markup into anything but text', () => {
    expect(parseInline('<img src=x onerror=alert(1)> **<b>oi</b>**')).toEqual([
      { text: '<img src=x onerror=alert(1)> ' },
      { text: '<b>oi</b>', bold: true },
    ]);
  });
});

describe('parseAnswer', () => {
  it('splits a real answer into headings, paragraphs, lists and the store choice', () => {
    const answer = [
      '## Resultado',
      '',
      '**Loja recomendada: Loja A — R$ 200,00**',
      '',
      '**Detalhamento:**',
      '- **Loja A**: R$ 200,00 (frete grátis)',
      '- **Loja B**: R$ 208,00',
      '',
      '---',
      'Linha um',
      'linha dois',
      '',
      '1. cupons',
      '2) frete',
      '',
      'Loja escolhida: A',
    ].join('\r\n');
    expect(parseAnswer(answer)).toEqual([
      { kind: 'heading', content: [{ text: 'Resultado' }] },
      {
        kind: 'paragraph',
        lines: [[{ text: 'Loja recomendada: Loja A — R$ 200,00', bold: true }]],
      },
      { kind: 'paragraph', lines: [[{ text: 'Detalhamento:', bold: true }]] },
      {
        kind: 'list',
        ordered: false,
        items: [
          [{ text: 'Loja A', bold: true }, { text: ': R$ 200,00 (frete grátis)' }],
          [{ text: 'Loja B', bold: true }, { text: ': R$ 208,00' }],
        ],
      },
      { kind: 'rule' },
      { kind: 'paragraph', lines: [[{ text: 'Linha um' }], [{ text: 'linha dois' }]] },
      { kind: 'list', ordered: true, items: [[{ text: 'cupons' }], [{ text: 'frete' }]] },
      { kind: 'choice', store: 'A' },
    ]);
  });

  it('reads a pipe table and drops its separator row', () => {
    const answer = '| Aspecto | Valor |\n|--------|-------|\n| **Total** | R$ 200,00 |';
    expect(parseAnswer(answer)).toEqual([
      {
        kind: 'table',
        head: [[{ text: 'Aspecto' }], [{ text: 'Valor' }]],
        rows: [[[{ text: 'Total', bold: true }], [{ text: 'R$ 200,00' }]]],
      },
    ]);
  });

  it.each(['**Loja escolhida: b**', 'Loja escolhida: **C**', '**Loja escolhida:** A'])(
    'finds the store choice in %j',
    (line) => {
      expect(parseAnswer(line)).toEqual([
        { kind: 'choice', store: expect.stringMatching(/^[ABC]$/) as unknown },
      ]);
    },
  );

  it('keeps a choice line that is not the fixed format as text', () => {
    expect(parseAnswer('Loja escolhida: D, a melhor')[0]?.kind).toBe('paragraph');
  });

  it('a paragraph ends where another block starts', () => {
    expect(parseAnswer('texto\n- item\ntexto\n# título').map((block) => block.kind)).toEqual([
      'paragraph',
      'list',
      'paragraph',
      'heading',
    ]);
  });

  it('gives nothing for an empty answer', () => {
    expect(parseAnswer('\n \n')).toEqual([]);
  });
});
