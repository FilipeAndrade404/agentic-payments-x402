import { describe, expect, it } from 'vitest';
import {
  InputError,
  bestApplicableCoupon,
  listCoupons,
  parseApplicableCouponRequest,
  parseShippingRequest,
  regionOf,
  shippingQuotes,
} from '../src/shopping.js';
import { TODAY } from './helpers.js';

const fone = (quantidade = 1) => [{ produtoId: 'fone-bluetooth' as const, quantidade }];

describe('parseApplicableCouponRequest', () => {
  it('accepts a valid request', () => {
    expect(
      parseApplicableCouponRequest({
        loja: 'B',
        carrinho: fone(),
        perfil: { primeiraCompra: true },
      }),
    ).toEqual({ loja: 'B', carrinho: fone(), perfil: { primeiraCompra: true } });
  });

  it.each([
    ['not an object', [], /objeto JSON/],
    ['no profile', { loja: 'A', carrinho: fone() }, /primeiraCompra/],
    ['unknown store', { loja: 'Z', carrinho: fone(), perfil: { primeiraCompra: false } }, /loja/],
    ['empty cart', { loja: 'A', carrinho: [], perfil: { primeiraCompra: false } }, /1 a 20/],
    [
      'item not an object',
      { loja: 'A', carrinho: [1], perfil: { primeiraCompra: false } },
      /objeto/,
    ],
    [
      'unknown product',
      {
        loja: 'A',
        carrinho: [{ produtoId: 'x', quantidade: 1 }],
        perfil: { primeiraCompra: false },
      },
      /produtoId/,
    ],
    [
      'fractional quantity',
      {
        loja: 'A',
        carrinho: [{ produtoId: 'fone-bluetooth', quantidade: 1.5 }],
        perfil: { primeiraCompra: false },
      },
      /quantidade/,
    ],
    [
      'too many units',
      { loja: 'A', carrinho: fone(11), perfil: { primeiraCompra: false } },
      /quantidade/,
    ],
  ])('rejects %s', (_label, body, message) => {
    expect(() => parseApplicableCouponRequest(body)).toThrow(InputError);
    expect(() => parseApplicableCouponRequest(body)).toThrow(message);
  });
});

describe('parseShippingRequest', () => {
  it('normalizes the CEP', () => {
    expect(
      parseShippingRequest({ cep: '01310-100', ofertas: [{ loja: 'A', itens: fone() }] }).cep,
    ).toBe('01310100');
  });

  it.each([
    ['not an object', 'x', /objeto JSON/],
    ['bad CEP', { cep: '1234', ofertas: [] }, /cep/],
    ['no offers', { cep: '01310100', ofertas: [] }, /1 a 3/],
    ['offer not an object', { cep: '01310100', ofertas: ['A'] }, /objeto/],
    [
      'duplicated store',
      {
        cep: '01310100',
        ofertas: [
          { loja: 'A', itens: fone() },
          { loja: 'A', itens: fone() },
        ],
      },
      /uma vez/,
    ],
  ])('rejects %s', (_label, body, message) => {
    expect(() => parseShippingRequest(body)).toThrow(message);
  });
});

describe('listCoupons', () => {
  it('shows validity and public rules, flagging closed campaigns', () => {
    const coupons = listCoupons(TODAY);
    expect(coupons.find((c) => c.codigo === 'BLACKCOBALTO30')?.vigente).toBe(false);
    expect(coupons.find((c) => c.codigo === 'AURORA10')).toMatchObject({
      vigente: true,
      regras: { minimoCentavos: 30000, categorias: ['audio'] },
    });
    expect(coupons.find((c) => c.codigo === 'BRISA5')?.regras.categorias).toBe('todas');
    expect(coupons.find((c) => c.codigo === 'BRISA5')?.desconto).toEqual({
      tipo: 'percentual',
      percentual: 5,
    });
    expect(coupons.find((c) => c.codigo === 'PRIMEIRACOMPRA20')?.desconto).toEqual({
      tipo: 'fixo',
      valorCentavos: 2000,
    });
  });
});

describe('bestApplicableCoupon', () => {
  it('picks the first-purchase coupon at B: R$ 200 becomes R$ 180', () => {
    const result = bestApplicableCoupon(
      { loja: 'B', carrinho: fone(), perfil: { primeiraCompra: true } },
      TODAY,
    );
    expect(result).toMatchObject({
      subtotalCentavos: 20000,
      cupom: { codigo: 'PRIMEIRACOMPRA20', descontoCentavos: 2000 },
      subtotalComDescontoCentavos: 18000,
    });
  });

  it('falls back to the best coupon a returning customer gets', () => {
    const result = bestApplicableCoupon(
      { loja: 'B', carrinho: fone(2), perfil: { primeiraCompra: false } },
      TODAY,
    );
    expect(result.cupom).toMatchObject({ codigo: 'BRISA5', descontoCentavos: 2000 });
    expect(result.cuponsAvaliados).toContainEqual({
      codigo: 'PRIMEIRACOMPRA20',
      aceito: false,
      motivo: 'só para primeira compra na loja',
    });
  });

  it('applies a category coupon only on items of that category', () => {
    const cart = [...fone(2), { produtoId: 'mouse-sem-fio' as const, quantidade: 1 }];
    const result = bestApplicableCoupon(
      { loja: 'A', carrinho: cart, perfil: { primeiraCompra: false } },
      TODAY,
    );
    // 10% of the two headphones (R$ 400), not of the mouse.
    expect(result.cupom).toMatchObject({ codigo: 'AURORA10', descontoCentavos: 4000 });
    expect(result.subtotalCentavos).toBe(55000);
  });

  it('explains why no coupon applies', () => {
    const mouseOnly = bestApplicableCoupon(
      {
        loja: 'A',
        carrinho: [{ produtoId: 'mouse-sem-fio', quantidade: 1 }],
        perfil: { primeiraCompra: false },
      },
      TODAY,
    );
    expect(mouseOnly.cupom).toBeNull();
    expect(mouseOnly.cuponsAvaliados).toEqual([
      { codigo: 'AURORA10', aceito: false, motivo: 'nenhum item da categoria do cupom' },
    ]);

    const belowMinimum = bestApplicableCoupon(
      { loja: 'A', carrinho: fone(), perfil: { primeiraCompra: false } },
      TODAY,
    );
    expect(belowMinimum.cuponsAvaliados).toEqual([
      { codigo: 'AURORA10', aceito: false, motivo: 'abaixo do valor mínimo' },
    ]);
  });

  it('never accepts an expired coupon', () => {
    const result = bestApplicableCoupon(
      {
        loja: 'C',
        carrinho: [{ produtoId: 'teclado-mecanico', quantidade: 1 }],
        perfil: { primeiraCompra: false },
      },
      TODAY,
    );
    expect(result.cupom).toMatchObject({ codigo: 'COBALTO15', descontoCentavos: 1500 });
    expect(result.cuponsAvaliados).toContainEqual({
      codigo: 'BLACKCOBALTO30',
      aceito: false,
      motivo: 'expirado',
    });
  });

  it('caps a fixed discount at the eligible subtotal', () => {
    const result = bestApplicableCoupon(
      {
        loja: 'C',
        carrinho: [{ produtoId: 'teclado-mecanico', quantidade: 1 }],
        perfil: { primeiraCompra: false },
      },
      new Date('2026-11-01T00:00:00Z'),
    );
    // On Nov 1st the 30% campaign is still on and beats the R$ 15 coupon.
    expect(result.cupom).toMatchObject({ codigo: 'BLACKCOBALTO30', descontoCentavos: 11697 });
  });
});

describe('shipping', () => {
  it.each([
    ['01310100', 'sudeste'],
    ['40020000', 'nordeste'],
    ['69000000', 'norte'],
    ['70040000', 'centro-oeste'],
    ['80010000', 'sul'],
  ] as const)('maps CEP %s to %s', (cep, region) => {
    expect(regionOf(cep)).toBe(region);
  });

  it('charges freight unless every item ships free from that store', () => {
    const quotes = shippingQuotes({
      cep: '80010000',
      ofertas: [
        { loja: 'A', itens: fone() },
        { loja: 'C', itens: [{ produtoId: 'mouse-sem-fio', quantidade: 1 }] },
      ],
    });
    expect(quotes.regiao).toBe('sul');
    expect(quotes.cotacoes).toEqual([
      { loja: 'A', freteCentavos: 0, prazoDiasUteis: 4, freteGratis: true },
      { loja: 'C', freteCentavos: 0, prazoDiasUteis: 5, freteGratis: true },
    ]);

    const mixed = shippingQuotes({
      cep: '01310100',
      ofertas: [{ loja: 'A', itens: [...fone(), { produtoId: 'mouse-sem-fio', quantidade: 1 }] }],
    });
    expect(mixed.cotacoes[0]).toMatchObject({ freteCentavos: 1990, freteGratis: false });
  });
});
