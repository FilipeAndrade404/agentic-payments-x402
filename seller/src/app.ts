import type { FacilitatorClient } from '@x402/core/server';
import { ExactEvmScheme } from '@x402/evm/exact/server';
import { paymentMiddleware, x402ResourceServer } from '@x402/hono';
import { Hono } from 'hono';
import { PRODUCTS, PUBLIC_OFFERS, STORES } from './catalog.js';
import { NETWORK, PAID_OFFERS } from './offers.js';
import {
  bestApplicableCoupon,
  InputError,
  listCoupons,
  parseApplicableCouponRequest,
  parseShippingRequest,
  shippingQuotes,
} from './shopping.js';

export interface SellerDeps {
  /** Verifies and settles payments (the public PayAI facilitator on Base Sepolia in production; see infra/cdk.json). */
  readonly facilitator: FacilitatorClient;
  /** Address that receives the USDC, or a function that resolves it (from KMS). */
  readonly payTo: string | (() => Promise<string>);
  /** Injected clock, so coupon validity is testable. */
  readonly now?: () => Date;
}

/**
 * Seller API of the Compras track. Three routes are paid through x402 v2 on Base Sepolia: without
 * a valid payment they answer HTTP 402 with the price. Offers and public prices are free and need
 * no login (clients pay per call, without Cognito).
 */
export function createApp({ facilitator, payTo, now = () => new Date() }: SellerDeps): Hono {
  const server = new x402ResourceServer(facilitator).register(NETWORK, new ExactEvmScheme());
  const resolvePayTo = typeof payTo === 'string' ? () => payTo : payTo;

  const routes = Object.fromEntries(
    PAID_OFFERS.map((offer) => [
      `${offer.method} ${offer.path}`,
      {
        accepts: {
          scheme: 'exact',
          price: `$${offer.precoUsdc}`,
          network: NETWORK,
          payTo: resolvePayTo,
        },
        description: offer.descricao,
        mimeType: 'application/json',
      },
    ]),
  );

  const app = new Hono();

  app.onError((error, c) => {
    if (error instanceof InputError) return c.json({ erro: error.message }, 400);
    console.error(JSON.stringify({ event: 'unhandled_error', name: error.name }));
    return c.json({ erro: 'Erro interno' }, 500);
  });

  // Free: what each paid offer costs, covers and how often it changes.
  app.get('/ofertas', (c) =>
    c.json({
      rede: NETWORK,
      ativo: 'USDC (teste)',
      ofertas: PAID_OFFERS.map(
        ({ method, path, precoUsdc, descricao, cobertura, atualizacao }) => ({
          rota: `${method} ${path}`,
          precoUsdc,
          descricao,
          cobertura,
          atualizacao,
        }),
      ),
    }),
  );

  // Free: public shelf prices, the data anyone sees before paying for anything.
  app.get('/produtos', (c) =>
    c.json({ lojas: STORES, produtos: PRODUCTS, ofertasPublicas: PUBLIC_OFFERS }),
  );

  app.use(paymentMiddleware(routes, server));

  app.get('/agregador/cupons', (c) => c.json({ cupons: listCoupons(now()) }));

  app.post('/loja/cupons/aplicaveis', async (c) => {
    const request = parseApplicableCouponRequest(await readJson(c.req.raw));
    return c.json(bestApplicableCoupon(request, now()));
  });

  app.post('/entregas/cotacoes', async (c) => {
    const request = parseShippingRequest(await readJson(c.req.raw));
    return c.json(shippingQuotes(request));
  });

  return app;
}

async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new InputError('o corpo deve ser um JSON válido');
  }
}
