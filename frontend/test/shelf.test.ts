import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as seller from '../../seller/src/catalog.js';
import { OFFERS, PRODUCTS, STORES, formatBrl, productCards, storeSummaries } from '../src/shelf.js';

describe('shelf', () => {
  it('is the same free shelf the seller publishes at GET /produtos', () => {
    expect(STORES).toEqual(seller.STORES);
    expect(PRODUCTS).toEqual(seller.PRODUCTS);
    expect(OFFERS).toEqual(seller.PUBLIC_OFFERS);
  });

  it('never carries what the assistant pays for: no coupon reaches the page', () => {
    const dir = new URL('../src/', import.meta.url);
    const source = readdirSync(dir)
      .map((name) => readFileSync(new URL(name, dir), 'utf8'))
      .join('\n');
    const page = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    expect(seller.COUPONS.length).toBeGreaterThan(0);
    for (const coupon of seller.COUPONS) {
      expect(source).not.toContain(coupon.codigo);
      expect(page).not.toContain(coupon.codigo);
    }
  });

  it('formats reais the Brazilian way', () => {
    expect(formatBrl(20000)).toBe('R$ 200,00');
    expect(formatBrl(12990)).toBe('R$ 129,90');
  });

  it('shows every store on every product card and marks the lowest shelf price', () => {
    const cards = productCards();
    expect(cards.map((card) => card.product.id)).toEqual([
      'fone-bluetooth',
      'mouse-sem-fio',
      'teclado-mecanico',
    ]);
    const fone = cards[0];
    expect(fone?.aPartirDe).toBe('R$ 200,00');
    expect(fone?.rows.map((row) => [row.store.id, row.preco, row.menorEtiqueta])).toEqual([
      ['A', 'R$ 200,00', true],
      ['B', 'R$ 200,00', true],
      ['C', 'R$ 215,00', false],
    ]);
    expect(fone?.rows[0]?.freteGratis).toBe(true);
    expect(cards[1]?.rows.find((row) => row.menorEtiqueta)?.store.id).toBe('C');
    expect(cards[2]?.categoria).toBe('Periféricos');
  });

  it('sums up what each store offers for free on the shelf', () => {
    expect(storeSummaries().map((s) => [s.store.id, s.retiradaGratis, s.freteGratisEm])).toEqual([
      ['A', true, ['Fone Bluetooth']],
      ['B', true, []],
      ['C', false, ['Mouse Sem Fio']],
    ]);
  });
});
