import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  type Kit,
  MAX_UNITS,
  clampUnits,
  composeRequest,
  emptyKit,
  kitSize,
  normalizeCep,
  saveDraft,
  takeDraft,
} from '../src/kit.js';
import type { ProductId, StoreId } from '../src/shelf.js';
import { MemoryStorage } from './memory-storage.js';

interface KpiCart {
  id: string;
  carrinho: { produtoId: ProductId; quantidade: number }[];
  primeiraCompraNaLoja: StoreId | null;
  cep: string;
  retirada: boolean;
  pergunta: string;
}

const carts = JSON.parse(
  readFileSync(new URL('../../seller/kpi/carrinhos.json', import.meta.url), 'utf8'),
) as KpiCart[];

function cart(id: string): KpiCart {
  const found = carts.find((item) => item.id === id);
  if (!found) throw new Error(`missing ${id}`);
  return found;
}

function kitOf(cart: KpiCart): Kit {
  const kit = emptyKit();
  const quantidades = { ...kit.quantidades };
  for (const item of cart.carrinho) quantidades[item.produtoId] = item.quantidade;
  return {
    quantidades,
    cep: cart.cep,
    retirada: cart.retirada,
    primeiraCompra: cart.primeiraCompraNaLoja ?? undefined,
  };
}

describe('composeRequest', () => {
  it('writes, word for word, the request of each of the 20 KPI carts (the agent saw these)', () => {
    expect(carts).toHaveLength(20);
    for (const cart of carts) {
      expect(composeRequest(kitOf(cart)), cart.id).toEqual({ ok: true, pergunta: cart.pergunta });
    }
  });

  it('lists three items with commas and "e"', () => {
    const kit: Kit = {
      ...emptyKit(),
      quantidades: { 'fone-bluetooth': 1, 'mouse-sem-fio': 2, 'teclado-mecanico': 1 },
      cep: '01001000',
    };
    const result = composeRequest(kit);
    expect(result.ok && result.pergunta).toContain(
      'Quero comprar 1 Fone Bluetooth, 1 Teclado Mecânico e 2 Mouse Sem Fio.',
    );
    expect(result.ok && result.pergunta).toContain('CEP 01001-000.');
  });

  it('refuses an empty kit and a missing or broken CEP', () => {
    expect(composeRequest({ ...emptyKit(), cep: '01001-000' })).toEqual({
      ok: false,
      message: 'Escolha pelo menos um item para o kit.',
    });
    const one = { ...emptyKit(), quantidades: { ...emptyKit().quantidades, 'mouse-sem-fio': 1 } };
    for (const cep of ['', '0100-000', '01001-0000', 'abc01001000']) {
      expect(composeRequest({ ...one, cep }).ok, cep).toBe(false);
    }
  });
});

describe('kit helpers', () => {
  it('keeps units between 0 and the maximum', () => {
    expect(clampUnits(-1)).toBe(0);
    expect(clampUnits(2.7)).toBe(2);
    expect(clampUnits(99)).toBe(MAX_UNITS);
    expect(clampUnits(Number.NaN)).toBe(0);
  });

  it('normalizes a CEP with or without the dash', () => {
    expect(normalizeCep('01001000')).toBe('01001-000');
    expect(normalizeCep(' 01001-000 ')).toBe('01001-000');
    expect(normalizeCep('01001.000')).toBeUndefined();
  });

  it('counts the units in the kit', () => {
    expect(kitSize(kitOf(cart('c16')))).toBe(2);
    expect(kitSize(emptyKit())).toBe(0);
  });
});

describe('draft across sign-in', () => {
  it('gives the kit back once, after the trip to the sign-in page', () => {
    const storage = new MemoryStorage();
    const kit = kitOf(cart('c17'));
    saveDraft(storage, kit);
    expect(takeDraft(storage)).toEqual(kit);
    expect(takeDraft(storage)).toBeUndefined();
  });

  it('drops anything that is not a valid kit field', () => {
    const storage = new MemoryStorage();
    storage.setItem(
      'kit.draft',
      JSON.stringify({
        quantidades: { 'fone-bluetooth': 50, 'mouse-sem-fio': 'x', extra: 3 },
        cep: '01001-000-and-more',
        retirada: 'yes',
        primeiraCompra: 'Z',
      }),
    );
    expect(takeDraft(storage)).toEqual({
      quantidades: { 'fone-bluetooth': MAX_UNITS, 'mouse-sem-fio': 0, 'teclado-mecanico': 0 },
      cep: '01001-000',
      retirada: false,
      primeiraCompra: undefined,
    });
    storage.setItem('kit.draft', '{broken');
    expect(takeDraft(storage)).toBeUndefined();
  });
});
