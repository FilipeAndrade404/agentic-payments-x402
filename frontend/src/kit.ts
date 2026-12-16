import { PRODUCTS, type ProductId, STORES, type StoreId } from './shelf.js';

/**
 * "Montar kit": the choices a buyer makes with clicks, turned into the same plain request the
 * KPI carts use (seller/kpi/carrinhos.json). The page only writes the request; the API, the agent
 * and the wallet decide everything else, exactly as when the request is typed by hand.
 */

export const MAX_UNITS = 5;

export interface Kit {
  /** Units per product; 0 means the product is not in the kit. */
  readonly quantidades: Readonly<Record<ProductId, number>>;
  readonly cep: string;
  readonly retirada: boolean;
  /** Store where the company has never bought, or undefined when it bought in all of them. */
  readonly primeiraCompra: StoreId | undefined;
}

export function emptyKit(): Kit {
  return {
    quantidades: { 'fone-bluetooth': 0, 'mouse-sem-fio': 0, 'teclado-mecanico': 0 },
    cep: '',
    retirada: false,
    primeiraCompra: undefined,
  };
}

export function clampUnits(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(MAX_UNITS, Math.max(0, Math.trunc(value)));
}

/** "01001000" or "01001-000" → "01001-000"; anything else → undefined. */
export function normalizeCep(text: string): string | undefined {
  const digits = text.replace(/\D/g, '');
  if (digits.length !== 8 || text.replace(/[\d\s-]/g, '') !== '') return undefined;
  return `${digits.slice(0, 5)}-${digits.slice(5)}`;
}

function joinPt(parts: readonly string[]): string {
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} e ${parts.at(-1) ?? ''}`;
}

/** Order of the items in the request, as in the KPI carts: the bigger item first, the mouse last. */
const REQUEST_ORDER: readonly ProductId[] = ['fone-bluetooth', 'teclado-mecanico', 'mouse-sem-fio'];

export type KitCheck = { ok: true; pergunta: string } | { ok: false; message: string };

/** Validates the kit and writes the request, in the words the KPI carts use. */
export function composeRequest(kit: Kit): KitCheck {
  const items = REQUEST_ORDER.flatMap((id) => {
    const units = clampUnits(kit.quantidades[id]);
    const product = PRODUCTS.find((item) => item.id === id);
    return units > 0 && product ? [`${String(units)} ${product.nome}`] : [];
  });
  if (items.length === 0) return { ok: false, message: 'Escolha pelo menos um item para o kit.' };
  const cep = normalizeCep(kit.cep);
  if (!cep) return { ok: false, message: 'Informe o CEP do colaborador, como 01001-000.' };

  const store = STORES.find((item) => item.id === kit.primeiraCompra);
  const history = store
    ? `É minha primeira compra na loja ${store.id}.`
    : 'Já comprei antes em todas as lojas.';
  const delivery = kit.retirada
    ? `Vou retirar na loja; se a loja não tiver retirada, quero entrega no CEP ${cep}.`
    : `Quero entrega no CEP ${cep}.`;
  return {
    ok: true,
    pergunta: `Quero comprar ${joinPt(items)}. ${history} ${delivery} Em qual loja sai mais barato?`,
  };
}

/** Units in the kit, for the counter on the button. */
export function kitSize(kit: Kit): number {
  return PRODUCTS.reduce((total, product) => total + clampUnits(kit.quantidades[product.id]), 0);
}

const DRAFT = 'kit.draft';

/** Keeps the kit across the trip to the sign-in page, so nobody has to build it twice. */
export function saveDraft(storage: Storage, kit: Kit): void {
  storage.setItem(DRAFT, JSON.stringify(kit));
}

/** The kit saved before signing in, read once and checked field by field. */
export function takeDraft(storage: Storage): Kit | undefined {
  const text = storage.getItem(DRAFT);
  storage.removeItem(DRAFT);
  if (!text) return undefined;
  try {
    const raw = JSON.parse(text) as Partial<Record<keyof Kit, unknown>>;
    const kit = emptyKit();
    const units = (raw.quantidades ?? {}) as Partial<Record<ProductId, unknown>>;
    const quantidades = { ...kit.quantidades };
    for (const product of PRODUCTS) {
      const value = units[product.id];
      quantidades[product.id] = typeof value === 'number' ? clampUnits(value) : 0;
    }
    const primeira = STORES.find((store) => store.id === raw.primeiraCompra)?.id;
    return {
      quantidades,
      cep: typeof raw.cep === 'string' ? raw.cep.slice(0, 9) : '',
      retirada: raw.retirada === true,
      primeiraCompra: primeira,
    };
  } catch {
    return undefined;
  }
}
