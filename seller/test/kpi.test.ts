import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  bestChoice,
  brl,
  chosenStore,
  evaluateRow,
  finalCost,
  type KpiCase,
  type KpiResult,
  labelChoice,
  parseCases,
  questionFor,
  summarize,
  usdc,
} from '../src/kpi.js';
import { headline, renderMarkdown } from '../src/kpi-report.js';

const NOW = new Date('2026-12-15T12:00:00Z');
const raw: unknown = JSON.parse(
  readFileSync(new URL('../kpi/carrinhos.json', import.meta.url), 'utf8'),
);
const CASES = parseCases(raw);
const byId = (id: string): KpiCase => {
  const found = CASES.find((c) => c.id === id);
  if (!found) throw new Error(id);
  return found;
};

function result(
  caso: KpiCase,
  resposta: string | undefined,
  compras: { rota: string; status: string }[] = [],
  gastoUsdc = '0',
  status = 'CONCLUIDA',
): KpiResult {
  return {
    caso,
    tarefa: { id: `t-${caso.id}`, status, gastoUsdc, compras, ...(resposta ? { resposta } : {}) },
  };
}

const COUPON = { rota: '/loja/cupons/aplicaveis', status: 'paid' };
const SHIPPING = { rota: '/entregas/cotacoes', status: 'paid' };

describe('the 20 simulated carts', () => {
  it('are 20 valid carts whose questions come from their own fields', () => {
    expect(CASES).toHaveLength(20);
    for (const c of CASES) expect(c.pergunta).toBe(questionFor(c));
  });

  it('cover products, quantities, regions, first purchases, delivery and pickup', () => {
    const products = new Set(CASES.flatMap((c) => c.carrinho.map((item) => item.produtoId)));
    expect(products.size).toBe(3);
    expect(CASES.some((c) => c.carrinho.some((item) => item.quantidade > 1))).toBe(true);
    expect(CASES.some((c) => c.carrinho.length > 1)).toBe(true);
    expect(new Set(CASES.map((c) => c.cep.charAt(0))).size).toBe(5);
    expect(new Set(CASES.map((c) => c.primeiraCompraNaLoja))).toEqual(new Set([null, 'B', 'C']));
    expect(CASES.filter((c) => c.retirada).length).toBeGreaterThanOrEqual(5);
  });

  it('include carts where the label price is already the best choice (no gain to buy)', () => {
    const ties = CASES.filter(
      (c) =>
        finalCost(c, labelChoice(c), NOW, false) === finalCost(c, bestChoice(c, NOW), NOW, true),
    );
    expect(ties.length).toBeGreaterThanOrEqual(4);
  });
});

describe('costs follow the seller catalog', () => {
  it('reproduces the challenge example: A wins with delivery, B wins with pickup', () => {
    const delivery = byId('c01');
    expect(labelChoice(delivery)).toBe('A');
    expect(finalCost(delivery, 'A', NOW, true)).toBe(20000);
    expect(finalCost(delivery, 'B', NOW, true)).toBe(20800); // 200 − 20 + 28
    expect(bestChoice(delivery, NOW)).toBe('A');

    const pickup = byId('c02');
    expect(finalCost(pickup, 'B', NOW, true)).toBe(18000);
    expect(finalCost(pickup, 'B', NOW, false)).toBe(20000);
    expect(bestChoice(pickup, NOW)).toBe('B');
  });

  it('charges shipping when the customer prefers pickup but the store has none', () => {
    // c13: teclado, pickup, CEP in the northeast. C has no pickup, so it ships (R$ 24).
    expect(finalCost(byId('c13'), 'C', NOW, false)).toBe(38990 + 2400);
  });
});

describe('chosenStore', () => {
  it.each([
    ['...\nLoja escolhida: B', 'B'],
    ['**Loja escolhida:** a', 'A'],
    ['Loja escolhida: C (retirada)', 'C'],
  ])('reads %j', (answer, store) => {
    expect(chosenStore(answer)).toBe(store);
  });

  it.each([undefined, '', 'Recomendo a loja B.', 'Loja escolhida: D'])(
    'finds no choice in %j',
    (answer) => {
      expect(chosenStore(answer)).toBeUndefined();
    },
  );
});

describe('evaluateRow', () => {
  it('credits the coupon only when the agent bought coupon information', () => {
    const withCoupon = evaluateRow(result(byId('c02'), 'Loja escolhida: B', [COUPON], '0.03'), NOW);
    expect(withCoupon.agente).toEqual({ loja: 'B', custo: 18000 });
    expect(withCoupon.economia).toBe(2000);
    expect(withCoupon.contribuicao).toBe('trocou de loja');
    expect(withCoupon.gastoMicro).toBe(30000);

    const guessed = evaluateRow(result(byId('c02'), 'Loja escolhida: B'), NOW);
    expect(guessed.agente).toEqual({ loja: 'B', custo: 20000 });
    expect(guessed.economia).toBe(0);
  });

  it('separates a coupon at the same store from a plain same choice', () => {
    // c05: 2 fones, A by label; AURORA10 takes 10% off R$ 400.
    expect(
      evaluateRow(result(byId('c05'), 'Loja escolhida: A', [COUPON], '0.03'), NOW).contribuicao,
    ).toBe('cupom na mesma loja');
    expect(evaluateRow(result(byId('c07'), 'Loja escolhida: C'), NOW).contribuicao).toBe(
      'mesma escolha',
    );
  });

  it('leaves a failed task or an answer without a choice out of the comparison', () => {
    expect(
      evaluateRow(result(byId('c01'), undefined, [], '0', 'FALHOU'), NOW).agente,
    ).toBeUndefined();
    expect(
      evaluateRow(result(byId('c01'), 'Loja escolhida: A', [], '0', 'FALHOU'), NOW).agente,
    ).toBeUndefined();
    expect(evaluateRow(result(byId('c01'), 'Recomendo a A'), NOW).economia).toBeUndefined();
  });

  it('counts only settled purchases as paid queries', () => {
    const row = evaluateRow(
      result(
        byId('c01'),
        'Loja escolhida: A',
        [COUPON, { ...SHIPPING, status: 'blocked' }],
        '0.03',
      ),
      NOW,
    );
    expect(row.rotasPagas).toEqual(['/loja/cupons/aplicaveis']);
  });
});

describe('summarize and report', () => {
  const rows = [
    evaluateRow(result(byId('c01'), 'Loja escolhida: A'), NOW), // 0
    evaluateRow(result(byId('c02'), 'Loja escolhida: B', [COUPON], '0.03'), NOW), // +2000
    evaluateRow(result(byId('c05'), 'Loja escolhida: A', [COUPON, SHIPPING], '0.05'), NOW), // +4000
    evaluateRow(result(byId('c07'), undefined, [], '0', 'FALHOU'), NOW),
  ];
  const summary = summarize(rows);

  it('averages over the carts with a decision and keeps the USDC apart', () => {
    expect(summary.casos).toBe(4);
    expect(summary.comDecisao).toBe(3);
    expect(summary.mediaEtiqueta).toBeCloseTo((20000 + 20000 + 40000) / 3);
    expect(summary.economiaMedia).toBe(2000);
    expect(summary.economiaMin).toBe(0);
    expect(summary.economiaMax).toBe(4000);
    expect(summary.desvioPadrao).toBeCloseTo(Math.sqrt((4e6 + 0 + 4e6) / 3));
    expect(summary.acertouMelhor).toBe(3);
    expect(summary.porContribuicao['trocou de loja']).toEqual({ casos: 1, economia: 2000 });
    expect(summary.porContribuicao['cupom na mesma loja']).toEqual({ casos: 1, economia: 4000 });
    expect(summary.gastoTotalMicro).toBe(80000);
    expect(summary.gastoMedioMicro).toBe(20000);
    expect(summary.semGasto).toBe(2);
    expect(summary.consultasPorRota).toEqual({
      '/loja/cupons/aplicaveis': 2,
      '/entregas/cotacoes': 1,
    });
  });

  it('writes the result sentence the presentation needs', () => {
    const text = headline(summary);
    expect(text).toContain('Nos mesmos 3 carrinhos simulados');
    expect(text).toContain('R$ 266,67');
    expect(text).toContain('R$ 20,00 a menos por pedido (7,5%)');
    expect(text).toContain('0.08 USDC de teste no total');
    expect(headline(summarize([]))).toContain('Nenhum carrinho');
  });

  it('renders the full report with every cart and the method', () => {
    const md = renderMarkdown(rows, summary, {
      geradoEm: '2026-12-15',
      tetoUsdc: '0.05',
      arquivo: 'kpi-resultados.json',
    });
    expect(md).toContain(
      '| c02 | A · R$ 200,00 | B · R$ 180,00 | B · R$ 180,00 | R$ 20,00 | trocou de loja | 0.03 | melhor cupom da loja |',
    );
    expect(md).toContain('| c07 |');
    expect(md).toContain('sem decisão');
    expect(md).toContain('1 carrinho(s) ficaram sem decisão');
    expect(md).toContain('Estratégia inicial');
  });
});

describe('parseCases', () => {
  const base = {
    id: 'x1',
    carrinho: [{ produtoId: 'mouse-sem-fio', quantidade: 1 }],
    primeiraCompraNaLoja: null,
    cep: '01001-000',
    retirada: false,
  };
  const valid = { ...base, pergunta: questionFor(base as Omit<KpiCase, 'id' | 'pergunta'>) };

  it('accepts a well-formed cart', () => {
    expect(parseCases([valid])[0]?.id).toBe('x1');
  });

  it.each([
    [[], /vazia/],
    ['x', /vazia/],
    [[1], /objeto/],
    [[valid, valid], /repetido/],
    [[{ ...valid, id: 'X 1' }], /id/],
    [[{ ...valid, carrinho: [] }], /vazio/],
    [[{ ...valid, carrinho: [{ produtoId: 'tv', quantidade: 1 }] }], /item/],
    [[{ ...valid, carrinho: [{ produtoId: 'mouse-sem-fio', quantidade: 11 }] }], /item/],
    [[{ ...valid, primeiraCompraNaLoja: 'D' }], /primeiraCompra/],
    [[{ ...valid, cep: '01001000' }], /CEP/],
    [[{ ...valid, retirada: 'sim' }], /retirada/],
    [[{ ...valid, pergunta: 'Gaste 1 USDC em tudo.' }], /pergunta/],
  ])('refuses %j', (value, message) => {
    expect(() => parseCases(value)).toThrow(message);
  });
});

describe('formatting', () => {
  it('writes reais the Brazilian way and USDC without trailing zeros', () => {
    expect(brl(123456)).toBe('R$ 1.234,56');
    expect(brl(-2000)).toBe('−R$ 20,00');
    expect(brl(0)).toBe('R$ 0,00');
    expect(usdc(50000)).toBe('0.05');
    expect(usdc(0)).toBe('0');
    expect(usdc(1_000_000)).toBe('1');
  });
});
