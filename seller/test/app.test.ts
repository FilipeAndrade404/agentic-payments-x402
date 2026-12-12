import { describe, expect, it } from 'vitest';
import {
  PAY_TO,
  USDC_BASE_SEPOLIA,
  buildApp,
  decodePaymentRequired,
  paidRequest,
} from './helpers.js';

const CART_FONE = [{ produtoId: 'fone-bluetooth', quantidade: 1 }];

describe('free routes', () => {
  it('publishes price, coverage and update frequency of every paid offer, without payment', async () => {
    const { app } = buildApp();
    const response = await app.request('/ofertas');
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      rede: string;
      ofertas: { rota: string; precoUsdc: string }[];
    };
    expect(body.rede).toBe('eip155:84532');
    expect(body.ofertas.map(({ rota, precoUsdc }) => [rota, precoUsdc])).toEqual([
      ['GET /agregador/cupons', '0.01'],
      ['POST /loja/cupons/aplicaveis', '0.03'],
      ['POST /entregas/cotacoes', '0.02'],
    ]);
  });

  it('publishes shelf prices for free', async () => {
    const { app } = buildApp();
    const response = await app.request('/produtos');
    expect(response.status).toBe(200);
    const body = (await response.json()) as { ofertasPublicas: unknown[] };
    expect(body.ofertasPublicas).toHaveLength(9);
  });
});

describe('paid routes without payment', () => {
  it.each([
    ['GET', '/agregador/cupons', '10000'],
    ['POST', '/loja/cupons/aplicaveis', '30000'],
    ['POST', '/entregas/cotacoes', '20000'],
  ] as const)(
    '%s %s answers HTTP 402 with its price in USDC on Base Sepolia',
    async (method, path, amount) => {
      const { app, facilitator } = buildApp();
      const response = await app.request(path, { method });
      expect(response.status).toBe(402);
      const [accept] = decodePaymentRequired(response).accepts;
      expect(accept).toMatchObject({
        amount, // USDC has 6 decimals: 10000 = 0.01
        asset: USDC_BASE_SEPOLIA,
        network: 'eip155:84532',
        payTo: PAY_TO,
      });
      expect(facilitator.calls.settle).toBe(0);
    },
  );

  it('resolves the receiving address lazily, as the Lambda does from KMS', async () => {
    const kmsAddress = '0x1111111111111111111111111111111111111111';
    const { app } = buildApp(() => Promise.resolve(kmsAddress));
    const response = await app.request('/agregador/cupons');
    expect(decodePaymentRequired(response).accepts[0]?.payTo).toBe(kmsAddress);
  });
});

describe('paid routes with payment', () => {
  it('delivers the coupons and settles exactly once', async () => {
    const { app, facilitator } = buildApp();
    const response = await paidRequest(app, 'GET', '/agregador/cupons');
    expect(response.status).toBe(200);
    expect(response.headers.get('payment-response')).toBeTruthy();
    expect(facilitator.calls.settle).toBe(1);
    const body = (await response.json()) as { cupons: unknown[] };
    expect(body.cupons).toHaveLength(5);
  });

  it('does not settle when the input is invalid: the buyer pays only for useful answers', async () => {
    const { app, facilitator } = buildApp();
    const response = await paidRequest(app, 'POST', '/entregas/cotacoes', { cep: '123' });
    expect(response.status).toBe(400);
    expect(facilitator.calls.verify).toBe(1);
    expect(facilitator.calls.settle).toBe(0);
  });

  it('rejects a body that is not JSON without settling', async () => {
    const { app, facilitator } = buildApp();
    const challenge = await app.request('/loja/cupons/aplicaveis', { method: 'POST' });
    const required = decodePaymentRequired(challenge);
    const payment = Buffer.from(
      JSON.stringify({
        x402Version: 2,
        resource: required.resource,
        accepted: required.accepts[0],
        payload: { signature: '0x00', authorization: {} },
      }),
    ).toString('base64');
    const response = await app.request('/loja/cupons/aplicaveis', {
      method: 'POST',
      body: 'not json',
      headers: { 'payment-signature': payment },
    });
    expect(response.status).toBe(400);
    expect(facilitator.calls.settle).toBe(0);
  });
});

describe('the example from the challenge', () => {
  // "Onde este fone sai mais barato com entrega? É minha primeira compra na loja B."
  it('paid data changes the answer: with delivery A wins, with free pickup B wins', async () => {
    const { app } = buildApp();

    const couponB = (await (
      await paidRequest(app, 'POST', '/loja/cupons/aplicaveis', {
        loja: 'B',
        carrinho: CART_FONE,
        perfil: { primeiraCompra: true },
      })
    ).json()) as { cupom: { codigo: string }; subtotalComDescontoCentavos: number };
    expect(couponB.cupom.codigo).toBe('PRIMEIRACOMPRA20');
    expect(couponB.subtotalComDescontoCentavos).toBe(18000);

    const shipping = (await (
      await paidRequest(app, 'POST', '/entregas/cotacoes', {
        cep: '01310-100',
        ofertas: [
          { loja: 'A', itens: CART_FONE },
          { loja: 'B', itens: CART_FONE },
        ],
      })
    ).json()) as { cotacoes: { loja: string; freteCentavos: number }[] };
    const frete = Object.fromEntries(shipping.cotacoes.map((q) => [q.loja, q.freteCentavos]));
    expect(frete).toEqual({ A: 0, B: 2800 });

    const comEntrega = {
      A: 20000 + (frete.A ?? 0),
      B: couponB.subtotalComDescontoCentavos + (frete.B ?? 0),
    };
    expect(comEntrega).toEqual({ A: 20000, B: 20800 });
    expect(comEntrega.A).toBeLessThan(comEntrega.B);

    const comRetirada = { A: 20000, B: couponB.subtotalComDescontoCentavos };
    expect(comRetirada.B).toBeLessThan(comRetirada.A);
  });
});

describe('errors', () => {
  it('hides internal errors behind a generic 500', async () => {
    const { app } = buildApp(() => Promise.reject(new Error('kms down')));
    const response = await app.request('/agregador/cupons');
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain('kms down');
  });
});
