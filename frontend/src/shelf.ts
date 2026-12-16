/**
 * The free shelf: the same stores, products and public offers the seller publishes at
 * GET /produtos, for anyone to see before signing in. It is a copy made at build time because the
 * page may only talk to its own origin (CSP `connect-src 'self'`) and the seller API has no CORS;
 * test/shelf.test.ts fails if it drifts from seller/src/catalog.ts.
 *
 * Only what is free lives here. Coupons and freight quotes are what the assistant pays for, so
 * they never reach the page (the same test checks that no coupon code does).
 */

export type StoreId = 'A' | 'B' | 'C';
export type ProductId = 'fone-bluetooth' | 'mouse-sem-fio' | 'teclado-mecanico';

export interface ShelfStore {
  readonly id: StoreId;
  readonly nome: string;
}

export interface ShelfProduct {
  readonly id: ProductId;
  readonly nome: string;
  readonly categoria: 'audio' | 'perifericos';
}

export interface ShelfOffer {
  readonly loja: StoreId;
  readonly produtoId: ProductId;
  readonly precoCentavos: number;
  readonly freteGratis: boolean;
  readonly retiradaGratis: boolean;
}

export const STORES: readonly ShelfStore[] = [
  { id: 'A', nome: 'Loja Aurora' },
  { id: 'B', nome: 'Loja Brisa' },
  { id: 'C', nome: 'Loja Cobalto' },
];

export const PRODUCTS: readonly ShelfProduct[] = [
  { id: 'fone-bluetooth', nome: 'Fone Bluetooth', categoria: 'audio' },
  { id: 'mouse-sem-fio', nome: 'Mouse Sem Fio', categoria: 'perifericos' },
  { id: 'teclado-mecanico', nome: 'Teclado Mecânico', categoria: 'perifericos' },
];

export const OFFERS: readonly ShelfOffer[] = [
  offer('A', 'fone-bluetooth', 20000, true, true),
  offer('B', 'fone-bluetooth', 20000, false, true),
  offer('C', 'fone-bluetooth', 21500, false, false),
  offer('A', 'mouse-sem-fio', 15000, false, true),
  offer('B', 'mouse-sem-fio', 14000, false, true),
  offer('C', 'mouse-sem-fio', 12990, true, false),
  offer('A', 'teclado-mecanico', 39990, false, true),
  offer('B', 'teclado-mecanico', 41000, false, true),
  offer('C', 'teclado-mecanico', 38990, false, false),
];

function offer(
  loja: StoreId,
  produtoId: ProductId,
  precoCentavos: number,
  freteGratis: boolean,
  retiradaGratis: boolean,
): ShelfOffer {
  return { loja, produtoId, precoCentavos, freteGratis, retiradaGratis };
}

/** What a product card shows: copy for a person, plus the image the page serves itself. */
export const PRODUCT_COPY: Readonly<Record<ProductId, { image: string; uso: string }>> = {
  'fone-bluetooth': { image: '/assets/fone.svg', uso: 'Reuniões e foco' },
  'mouse-sem-fio': { image: '/assets/mouse.svg', uso: 'Dia a dia na mesa' },
  'teclado-mecanico': { image: '/assets/teclado.svg', uso: 'Quem digita o dia todo' },
};

export const CATEGORY_LABEL: Readonly<Record<ShelfProduct['categoria'], string>> = {
  audio: 'Áudio',
  perifericos: 'Periféricos',
};

const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

export function formatBrl(centavos: number): string {
  // Intl puts a no-break space after "R$"; a normal one reads the same and is easier to test.
  return BRL.format(centavos / 100).replace(/\s/u, ' ');
}

export interface StoreRow {
  readonly store: ShelfStore;
  readonly preco: string;
  readonly freteGratis: boolean;
  readonly retiradaGratis: boolean;
  /** Lowest shelf price for this product (ties included). Cupom and frete may still change it. */
  readonly menorEtiqueta: boolean;
}

export interface ProductCard {
  readonly product: ShelfProduct;
  readonly categoria: string;
  readonly image: string;
  readonly uso: string;
  readonly aPartirDe: string;
  readonly rows: readonly StoreRow[];
}

/** One card per product, with every store's shelf price, in store order. */
export function productCards(): ProductCard[] {
  return PRODUCTS.map((product) => {
    const offers = OFFERS.filter((item) => item.produtoId === product.id);
    const lowest = Math.min(...offers.map((item) => item.precoCentavos));
    const rows = STORES.flatMap((store) => {
      const found = offers.find((item) => item.loja === store.id);
      if (!found) return [];
      return [
        {
          store,
          preco: formatBrl(found.precoCentavos),
          freteGratis: found.freteGratis,
          retiradaGratis: found.retiradaGratis,
          menorEtiqueta: found.precoCentavos === lowest,
        },
      ];
    });
    const copy = PRODUCT_COPY[product.id];
    return {
      product,
      categoria: CATEGORY_LABEL[product.categoria],
      image: copy.image,
      uso: copy.uso,
      aPartirDe: formatBrl(lowest),
      rows,
    };
  });
}

export interface StoreSummary {
  readonly store: ShelfStore;
  readonly retiradaGratis: boolean;
  /** Product names this store ships for free, as the shelf announces. */
  readonly freteGratisEm: readonly string[];
}

/** What each store offers on the shelf, for the "lojas" strip. */
export function storeSummaries(): StoreSummary[] {
  return STORES.map((store) => {
    const offers = OFFERS.filter((item) => item.loja === store.id);
    return {
      store,
      retiradaGratis: offers.some((item) => item.retiradaGratis),
      freteGratisEm: PRODUCTS.filter((product) =>
        offers.some((item) => item.produtoId === product.id && item.freteGratis),
      ).map((product) => product.nome),
    };
  });
}
