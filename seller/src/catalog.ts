/**
 * Dados de negócio FICTÍCIOS da trilha Compras ("qual loja oferece o menor preço final?").
 *
 * Valores em centavos de real (inteiros), para não ter erro de arredondamento. Os números
 * reproduzem o exemplo do desafio: o fone sai por R$ 200 com frete grátis na loja A; na loja B
 * o cupom de primeira compra reduz para R$ 180, mas o frete custa R$ 28. Com entrega, A vence;
 * com retirada gratuita, B vence.
 */

export type StoreId = 'A' | 'B' | 'C';
export type ProductId = 'fone-bluetooth' | 'mouse-sem-fio' | 'teclado-mecanico';
export type Category = 'audio' | 'perifericos';

export interface Store {
  readonly id: StoreId;
  readonly nome: string;
}

export interface Product {
  readonly id: ProductId;
  readonly nome: string;
  readonly categoria: Category;
}

/** Oferta pública de uma loja: o que qualquer pessoa vê sem pagar. */
export interface PublicOffer {
  readonly loja: StoreId;
  readonly produtoId: ProductId;
  readonly precoCentavos: number;
  /** Frete grátis anunciado publicamente para este produto. */
  readonly freteGratis: boolean;
  /** Retirada na loja sem custo. */
  readonly retiradaGratis: boolean;
}

export type CouponDiscount =
  | { readonly tipo: 'percentual'; readonly percentual: number }
  | { readonly tipo: 'fixo'; readonly valorCentavos: number };

export interface Coupon {
  readonly codigo: string;
  readonly loja: StoreId;
  readonly descricao: string;
  readonly desconto: CouponDiscount;
  readonly minimoCentavos: number;
  /** Último dia de validade (inclusive), no formato AAAA-MM-DD. */
  readonly validoAte: string;
  readonly somentePrimeiraCompra: boolean;
  /** Se definido, o cupom só vale para produtos destas categorias. */
  readonly categorias?: readonly Category[];
}

export type Region = 'sudeste' | 'sul' | 'nordeste' | 'norte' | 'centro-oeste';

export interface ShippingRate {
  readonly freteCentavos: number;
  readonly prazoDiasUteis: number;
}

export const STORES: readonly Store[] = [
  { id: 'A', nome: 'Loja Aurora' },
  { id: 'B', nome: 'Loja Brisa' },
  { id: 'C', nome: 'Loja Cobalto' },
];

export const PRODUCTS: readonly Product[] = [
  { id: 'fone-bluetooth', nome: 'Fone Bluetooth', categoria: 'audio' },
  { id: 'mouse-sem-fio', nome: 'Mouse Sem Fio', categoria: 'perifericos' },
  { id: 'teclado-mecanico', nome: 'Teclado Mecânico', categoria: 'perifericos' },
];

export const PUBLIC_OFFERS: readonly PublicOffer[] = [
  {
    loja: 'A',
    produtoId: 'fone-bluetooth',
    precoCentavos: 20000,
    freteGratis: true,
    retiradaGratis: true,
  },
  {
    loja: 'B',
    produtoId: 'fone-bluetooth',
    precoCentavos: 20000,
    freteGratis: false,
    retiradaGratis: true,
  },
  {
    loja: 'C',
    produtoId: 'fone-bluetooth',
    precoCentavos: 21500,
    freteGratis: false,
    retiradaGratis: false,
  },
  {
    loja: 'A',
    produtoId: 'mouse-sem-fio',
    precoCentavos: 15000,
    freteGratis: false,
    retiradaGratis: true,
  },
  {
    loja: 'B',
    produtoId: 'mouse-sem-fio',
    precoCentavos: 14000,
    freteGratis: false,
    retiradaGratis: true,
  },
  {
    loja: 'C',
    produtoId: 'mouse-sem-fio',
    precoCentavos: 12990,
    freteGratis: true,
    retiradaGratis: false,
  },
  {
    loja: 'A',
    produtoId: 'teclado-mecanico',
    precoCentavos: 39990,
    freteGratis: false,
    retiradaGratis: true,
  },
  {
    loja: 'B',
    produtoId: 'teclado-mecanico',
    precoCentavos: 41000,
    freteGratis: false,
    retiradaGratis: true,
  },
  {
    loja: 'C',
    produtoId: 'teclado-mecanico',
    precoCentavos: 38990,
    freteGratis: false,
    retiradaGratis: false,
  },
];

export const COUPONS: readonly Coupon[] = [
  {
    codigo: 'AURORA10',
    loja: 'A',
    descricao: '10% em produtos de áudio acima de R$ 300',
    desconto: { tipo: 'percentual', percentual: 10 },
    minimoCentavos: 30000,
    validoAte: '2027-03-31',
    somentePrimeiraCompra: false,
    categorias: ['audio'],
  },
  {
    codigo: 'PRIMEIRACOMPRA20',
    loja: 'B',
    descricao: 'R$ 20 de desconto na primeira compra acima de R$ 100',
    desconto: { tipo: 'fixo', valorCentavos: 2000 },
    minimoCentavos: 10000,
    validoAte: '2027-03-31',
    somentePrimeiraCompra: true,
  },
  {
    codigo: 'BRISA5',
    loja: 'B',
    descricao: '5% em qualquer pedido acima de R$ 200',
    desconto: { tipo: 'percentual', percentual: 5 },
    minimoCentavos: 20000,
    validoAte: '2027-03-31',
    somentePrimeiraCompra: false,
  },
  {
    codigo: 'COBALTO15',
    loja: 'C',
    descricao: 'R$ 15 de desconto em periféricos acima de R$ 300',
    desconto: { tipo: 'fixo', valorCentavos: 1500 },
    minimoCentavos: 30000,
    validoAte: '2027-03-31',
    somentePrimeiraCompra: false,
    categorias: ['perifericos'],
  },
  {
    codigo: 'BLACKCOBALTO30',
    loja: 'C',
    descricao: '30% em tudo (campanha encerrada)',
    desconto: { tipo: 'percentual', percentual: 30 },
    minimoCentavos: 0,
    validoAte: '2026-11-30',
    somentePrimeiraCompra: false,
  },
];

/** Frete por loja e região de destino. Pedidos com frete grátis anunciado ignoram a tabela. */
export const SHIPPING_TABLE: Readonly<Record<StoreId, Readonly<Record<Region, ShippingRate>>>> = {
  A: {
    sudeste: { freteCentavos: 1990, prazoDiasUteis: 2 },
    sul: { freteCentavos: 2490, prazoDiasUteis: 4 },
    'centro-oeste': { freteCentavos: 2990, prazoDiasUteis: 5 },
    nordeste: { freteCentavos: 3490, prazoDiasUteis: 7 },
    norte: { freteCentavos: 3990, prazoDiasUteis: 9 },
  },
  B: {
    sudeste: { freteCentavos: 2800, prazoDiasUteis: 3 },
    sul: { freteCentavos: 2800, prazoDiasUteis: 4 },
    'centro-oeste': { freteCentavos: 3200, prazoDiasUteis: 5 },
    nordeste: { freteCentavos: 3600, prazoDiasUteis: 6 },
    norte: { freteCentavos: 4200, prazoDiasUteis: 8 },
  },
  C: {
    sudeste: { freteCentavos: 1500, prazoDiasUteis: 4 },
    sul: { freteCentavos: 1500, prazoDiasUteis: 5 },
    'centro-oeste': { freteCentavos: 1900, prazoDiasUteis: 6 },
    nordeste: { freteCentavos: 2400, prazoDiasUteis: 8 },
    norte: { freteCentavos: 2900, prazoDiasUteis: 10 },
  },
};

export function findStore(id: string): Store | undefined {
  return STORES.find((store) => store.id === id);
}

export function findProduct(id: string): Product | undefined {
  return PRODUCTS.find((product) => product.id === id);
}

export function findOffer(loja: StoreId, produtoId: ProductId): PublicOffer | undefined {
  return PUBLIC_OFFERS.find((offer) => offer.loja === loja && offer.produtoId === produtoId);
}
