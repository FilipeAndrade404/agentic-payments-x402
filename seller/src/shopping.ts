import {
  COUPONS,
  type Category,
  type Coupon,
  findOffer,
  findProduct,
  findStore,
  type ProductId,
  type Region,
  SHIPPING_TABLE,
  type StoreId,
} from './catalog.js';

/** Entrada inválida: vira HTTP 400, e o x402 não liquida o pagamento de uma resposta de erro. */
export class InputError extends Error {}

export interface CartItem {
  readonly produtoId: ProductId;
  readonly quantidade: number;
}

export interface ApplicableCouponRequest {
  readonly loja: StoreId;
  readonly carrinho: readonly CartItem[];
  readonly perfil: { readonly primeiraCompra: boolean };
}

export interface ShippingRequest {
  readonly cep: string;
  readonly ofertas: readonly { readonly loja: StoreId; readonly itens: readonly CartItem[] }[];
}

const MAX_ITEMS = 20;
const MAX_QUANTITY = 10;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseStore(value: unknown): StoreId {
  const store = typeof value === 'string' ? findStore(value) : undefined;
  if (!store) throw new InputError('loja deve ser "A", "B" ou "C"');
  return store.id;
}

function parseCart(value: unknown, field: string): CartItem[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_ITEMS) {
    throw new InputError(`${field} deve ter de 1 a ${String(MAX_ITEMS)} itens`);
  }
  return value.map((item: unknown) => {
    if (!isRecord(item)) throw new InputError(`cada item de ${field} deve ser um objeto`);
    const product = typeof item.produtoId === 'string' ? findProduct(item.produtoId) : undefined;
    if (!product) throw new InputError(`produtoId inválido em ${field}`);
    const { quantidade } = item;
    if (
      typeof quantidade !== 'number' ||
      !Number.isInteger(quantidade) ||
      quantidade < 1 ||
      quantidade > MAX_QUANTITY
    ) {
      throw new InputError(`quantidade deve ser um inteiro de 1 a ${String(MAX_QUANTITY)}`);
    }
    return { produtoId: product.id, quantidade };
  });
}

export function parseApplicableCouponRequest(body: unknown): ApplicableCouponRequest {
  if (!isRecord(body)) throw new InputError('o corpo deve ser um objeto JSON');
  const perfil = body.perfil;
  if (!isRecord(perfil) || typeof perfil.primeiraCompra !== 'boolean') {
    throw new InputError('perfil.primeiraCompra deve ser true ou false');
  }
  return {
    loja: parseStore(body.loja),
    carrinho: parseCart(body.carrinho, 'carrinho'),
    perfil: { primeiraCompra: perfil.primeiraCompra },
  };
}

export function parseShippingRequest(body: unknown): ShippingRequest {
  if (!isRecord(body)) throw new InputError('o corpo deve ser um objeto JSON');
  if (typeof body.cep !== 'string' || !/^\d{5}-?\d{3}$/.test(body.cep)) {
    throw new InputError('cep deve ter 8 dígitos, com ou sem hífen');
  }
  const { ofertas } = body;
  if (!Array.isArray(ofertas) || ofertas.length === 0 || ofertas.length > 3) {
    throw new InputError('ofertas deve ter de 1 a 3 lojas finalistas');
  }
  const parsed = ofertas.map((offer: unknown) => {
    if (!isRecord(offer)) throw new InputError('cada oferta deve ser um objeto');
    return { loja: parseStore(offer.loja), itens: parseCart(offer.itens, 'itens') };
  });
  if (new Set(parsed.map((offer) => offer.loja)).size !== parsed.length) {
    throw new InputError('cada loja aparece uma vez em ofertas');
  }
  return { cep: body.cep.replace('-', ''), ofertas: parsed };
}

/** Dia corrente (UTC) no formato AAAA-MM-DD, comparável com `Coupon.validoAte`. */
function today(now: Date): string {
  return now.toISOString().slice(0, 10);
}

export function listCoupons(now: Date) {
  return COUPONS.map((coupon) => ({
    codigo: coupon.codigo,
    loja: coupon.loja,
    descricao: coupon.descricao,
    validoAte: coupon.validoAte,
    vigente: coupon.validoAte >= today(now),
    // The discount was already public in the description; it also comes structured, so a buyer
    // can apply the rules without reading text.
    desconto: coupon.desconto,
    regras: {
      minimoCentavos: coupon.minimoCentavos,
      somentePrimeiraCompra: coupon.somentePrimeiraCompra,
      categorias: coupon.categorias ?? 'todas',
    },
  }));
}

function lineTotal(loja: StoreId, item: CartItem): number {
  const offer = findOffer(loja, item.produtoId);
  /* v8 ignore next -- every store sells every product in the fictitious catalog */
  if (!offer) throw new InputError(`a loja ${loja} não vende ${item.produtoId}`);
  return offer.precoCentavos * item.quantidade;
}

function inCategories(produtoId: ProductId, categorias?: readonly Category[]): boolean {
  if (!categorias) return true;
  const product = findProduct(produtoId);
  return product !== undefined && categorias.includes(product.categoria);
}

function eligibleSubtotal(
  loja: StoreId,
  carrinho: readonly CartItem[],
  categorias?: readonly Category[],
): number {
  return carrinho
    .filter((item) => inCategories(item.produtoId, categorias))
    .reduce((sum, item) => sum + lineTotal(loja, item), 0);
}

type CouponCheck =
  | { readonly aceito: true; readonly descontoCentavos: number }
  | { readonly aceito: false; readonly motivo: string };

function checkCoupon(coupon: Coupon, request: ApplicableCouponRequest, now: Date): CouponCheck {
  if (coupon.validoAte < today(now)) return { aceito: false, motivo: 'expirado' };
  if (coupon.somentePrimeiraCompra && !request.perfil.primeiraCompra) {
    return { aceito: false, motivo: 'só para primeira compra na loja' };
  }
  const base = eligibleSubtotal(request.loja, request.carrinho, coupon.categorias);
  if (base === 0) return { aceito: false, motivo: 'nenhum item da categoria do cupom' };
  if (base < coupon.minimoCentavos) return { aceito: false, motivo: 'abaixo do valor mínimo' };
  const descontoCentavos =
    coupon.desconto.tipo === 'percentual'
      ? Math.round((base * coupon.desconto.percentual) / 100)
      : Math.min(coupon.desconto.valorCentavos, base);
  return { aceito: true, descontoCentavos };
}

/** Melhor cupom aceito pela loja para este carrinho e perfil, com o subtotal após o desconto. */
export function bestApplicableCoupon(request: ApplicableCouponRequest, now: Date) {
  const subtotalCentavos = eligibleSubtotal(request.loja, request.carrinho);
  const avaliados = COUPONS.filter((coupon) => coupon.loja === request.loja).map((coupon) => ({
    coupon,
    check: checkCoupon(coupon, request, now),
  }));

  let melhor: { codigo: string; descricao: string; descontoCentavos: number } | null = null;
  for (const { coupon, check } of avaliados) {
    if (check.aceito && (!melhor || check.descontoCentavos > melhor.descontoCentavos)) {
      melhor = {
        codigo: coupon.codigo,
        descricao: coupon.descricao,
        descontoCentavos: check.descontoCentavos,
      };
    }
  }

  return {
    loja: request.loja,
    subtotalCentavos,
    cupom: melhor,
    subtotalComDescontoCentavos: subtotalCentavos - (melhor?.descontoCentavos ?? 0),
    cuponsAvaliados: avaliados.map(({ coupon, check }) =>
      check.aceito
        ? { codigo: coupon.codigo, aceito: true, descontoCentavos: check.descontoCentavos }
        : { codigo: coupon.codigo, aceito: false, motivo: check.motivo },
    ),
  };
}

/** Região de destino pelo primeiro dígito do CEP (faixas simplificadas, dados fictícios). */
export function regionOf(cep: string): Region {
  const first = cep.charAt(0);
  if ('0123'.includes(first)) return 'sudeste';
  if ('45'.includes(first)) return 'nordeste';
  if (first === '6') return 'norte';
  if (first === '7') return 'centro-oeste';
  return 'sul';
}

/** Frete e prazo de cada loja finalista para o CEP informado. */
export function shippingQuotes(request: ShippingRequest) {
  const regiao = regionOf(request.cep);
  return {
    cep: request.cep,
    regiao,
    cotacoes: request.ofertas.map(({ loja, itens }) => {
      const rate = SHIPPING_TABLE[loja][regiao];
      const freteGratis = itens.every((item) => findOffer(loja, item.produtoId)?.freteGratis);
      return {
        loja,
        freteCentavos: freteGratis ? 0 : rate.freteCentavos,
        prazoDiasUteis: rate.prazoDiasUteis,
        freteGratis,
      };
    }),
  };
}
