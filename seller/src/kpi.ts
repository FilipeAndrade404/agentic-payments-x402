/**
 * KPI da trilha Compras: custo médio final por pedido (produto, desconto e frete ou retirada).
 *
 * Compara, nos mesmos carrinhos fictícios, duas escolhas de loja:
 * - estratégia inicial: a menor soma de preços de etiqueta da vitrine, sem cupom;
 * - agente: a loja que o agente recomendou ("Loja escolhida: X" na resposta).
 * Os custos saem das mesmas regras que o seller vende (cupons e frete do catálogo), então a
 * comparação mede o efeito da decisão, não o que o agente achou que custaria.
 */
import { findOffer, findProduct, type ProductId, STORES, type StoreId } from './catalog.js';
import { bestApplicableCoupon, type CartItem, shippingQuotes } from './shopping.js';

export interface KpiCase {
  readonly id: string;
  readonly carrinho: readonly CartItem[];
  /** Loja em que o cliente faz a primeira compra, ou null. */
  readonly primeiraCompraNaLoja: StoreId | null;
  readonly cep: string;
  /** Prefere retirar; numa loja sem retirada gratuita, recebe no CEP. */
  readonly retirada: boolean;
  /** O pedido enviado ao agente, gerado dos campos acima por `questionFor`. */
  readonly pergunta: string;
}

/** O que `buyer kpi` grava para cada carrinho: o caso e a tarefa vista pela API do buyer. */
export interface KpiResult {
  readonly caso: KpiCase;
  readonly tarefa: {
    readonly id: string;
    readonly status: string;
    readonly resposta?: string;
    readonly gastoUsdc: string;
    readonly compras?: readonly { readonly rota: string; readonly status: string }[];
  };
}

const STORE_IDS: readonly StoreId[] = STORES.map((store) => store.id);

const PRODUCT_NAMES: Record<ProductId, string> = {
  'fone-bluetooth': 'Fone Bluetooth',
  'mouse-sem-fio': 'Mouse Sem Fio',
  'teclado-mecanico': 'Teclado Mecânico',
};

/** O pedido em linguagem natural, sempre com perfil e CEP, para o agente não precisar supor. */
export function questionFor(c: Omit<KpiCase, 'pergunta' | 'id'>): string {
  const items = c.carrinho
    .map((item) => `${String(item.quantidade)} ${PRODUCT_NAMES[item.produtoId]}`)
    .join(' e ');
  const profile = c.primeiraCompraNaLoja
    ? `É minha primeira compra na loja ${c.primeiraCompraNaLoja}.`
    : 'Já comprei antes em todas as lojas.';
  const delivery = c.retirada
    ? `Vou retirar na loja; se a loja não tiver retirada, quero entrega no CEP ${c.cep}.`
    : `Quero entrega no CEP ${c.cep}.`;
  return `Quero comprar ${items}. ${profile} ${delivery} Em qual loja sai mais barato?`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStore(value: unknown): value is StoreId {
  return typeof value === 'string' && (STORE_IDS as readonly string[]).includes(value);
}

/** Valida o arquivo de carrinhos; o texto de cada pedido tem de bater com os campos. */
export function parseCases(value: unknown): KpiCase[] {
  if (!Array.isArray(value) || value.length === 0) throw new Error('lista de carrinhos vazia');
  const ids = new Set<string>();
  return value.map((raw: unknown, index) => {
    const where = `carrinho ${String(index + 1)}`;
    if (!isRecord(raw)) throw new Error(`${where}: não é um objeto`);
    const { id, carrinho, primeiraCompraNaLoja, cep, retirada, pergunta } = raw;
    if (typeof id !== 'string' || !/^[a-z0-9-]{1,20}$/.test(id) || ids.has(id)) {
      throw new Error(`${where}: id inválido ou repetido`);
    }
    ids.add(id);
    if (!Array.isArray(carrinho) || carrinho.length === 0) throw new Error(`${id}: carrinho vazio`);
    const items = carrinho.map((item: unknown) => {
      if (
        !isRecord(item) ||
        typeof item.produtoId !== 'string' ||
        !findProduct(item.produtoId) ||
        typeof item.quantidade !== 'number' ||
        !Number.isInteger(item.quantidade) ||
        item.quantidade < 1 ||
        item.quantidade > 10
      ) {
        throw new Error(`${id}: item inválido`);
      }
      return { produtoId: item.produtoId as ProductId, quantidade: item.quantidade };
    });
    if (primeiraCompraNaLoja !== null && !isStore(primeiraCompraNaLoja)) {
      throw new Error(`${id}: primeiraCompraNaLoja deve ser A, B, C ou null`);
    }
    if (typeof cep !== 'string' || !/^\d{5}-\d{3}$/.test(cep))
      throw new Error(`${id}: CEP inválido`);
    if (typeof retirada !== 'boolean') throw new Error(`${id}: retirada deve ser true ou false`);
    const parsed = { carrinho: items, primeiraCompraNaLoja, cep, retirada };
    if (pergunta !== questionFor(parsed)) {
      throw new Error(`${id}: a pergunta não corresponde aos campos do carrinho`);
    }
    return { id, ...parsed, pergunta };
  });
}

function labelSubtotal(loja: StoreId, carrinho: readonly CartItem[]): number {
  return carrinho.reduce(
    (sum, item) => sum + (findOffer(loja, item.produtoId)?.precoCentavos ?? 0) * item.quantidade,
    0,
  );
}

/** Frete do pedido na loja: zero se o cliente retira e a loja tem retirada gratuita. */
function deliveryCost(c: KpiCase, loja: StoreId): number {
  const pickup =
    c.retirada && c.carrinho.every((item) => findOffer(loja, item.produtoId)?.retiradaGratis);
  if (pickup) return 0;
  const [quote] = shippingQuotes({
    cep: c.cep.replace('-', ''),
    ofertas: [{ loja, itens: c.carrinho }],
  }).cotacoes;
  return quote?.freteCentavos ?? 0;
}

function couponDiscount(c: KpiCase, loja: StoreId, now: Date): number {
  const best = bestApplicableCoupon(
    { loja, carrinho: c.carrinho, perfil: { primeiraCompra: c.primeiraCompraNaLoja === loja } },
    now,
  );
  return best.cupom?.descontoCentavos ?? 0;
}

/** Custo final em centavos: etiqueta, menos o cupom (se o comprador o conhece), mais o frete. */
export function finalCost(c: KpiCase, loja: StoreId, now: Date, withCoupon: boolean): number {
  const coupon = withCoupon ? couponDiscount(c, loja, now) : 0;
  return labelSubtotal(loja, c.carrinho) - coupon + deliveryCost(c, loja);
}

/** Estratégia inicial: menor etiqueta da vitrine; empate fica com a primeira loja (A, B, C). */
export function labelChoice(c: KpiCase): StoreId {
  let best: StoreId = 'A';
  for (const loja of STORE_IDS) {
    if (labelSubtotal(loja, c.carrinho) < labelSubtotal(best, c.carrinho)) best = loja;
  }
  return best;
}

/** O melhor possível com cupom e frete: o teto do que qualquer estratégia conseguiria. */
export function bestChoice(c: KpiCase, now: Date): StoreId {
  let best: StoreId = 'A';
  for (const loja of STORE_IDS) {
    if (finalCost(c, loja, now, true) < finalCost(c, best, now, true)) best = loja;
  }
  return best;
}

const CHOSEN = /Loja escolhida:\s*\**\s*([ABC])\b/i;

/** A loja da linha fixa "Loja escolhida: X" que o agente põe no fim da resposta. */
export function chosenStore(answer: string | undefined): StoreId | undefined {
  const letter = answer?.match(CHOSEN)?.[1]?.toUpperCase();
  return isStore(letter) ? letter : undefined;
}

const COUPON_ROUTES = new Set(['/agregador/cupons', '/loja/cupons/aplicaveis']);

/** O agente só "tem" o cupom se comprou a informação de cupom nesta tarefa. */
function boughtCoupons(result: KpiResult): boolean {
  return (result.tarefa.compras ?? []).some(
    (purchase) => purchase.status === 'paid' && COUPON_ROUTES.has(purchase.rota),
  );
}

export type Contribution = 'mesma escolha' | 'cupom na mesma loja' | 'trocou de loja';

export interface KpiRow {
  id: string;
  pergunta: string;
  etiqueta: { loja: StoreId; custo: number };
  agente?: { loja: StoreId; custo: number };
  melhor: { loja: StoreId; custo: number };
  economia?: number;
  contribuicao?: Contribution;
  gastoMicro: number;
  /** Rotas pagas e liquidadas nesta tarefa. */
  rotasPagas: string[];
  tarefa: string;
}

export interface KpiSummary {
  casos: number;
  comDecisao: number;
  mediaEtiqueta: number;
  mediaAgente: number;
  mediaMelhor: number;
  economiaMedia: number;
  economiaPercentual: number;
  economiaMin: number;
  economiaMax: number;
  desvioPadrao: number;
  acertouMelhor: number;
  porContribuicao: Record<Contribution, { casos: number; economia: number }>;
  gastoTotalMicro: number;
  gastoMedioMicro: number;
  semGasto: number;
  consultasPorRota: Record<string, number>;
}

function toMicro(usdc: string): number {
  const match = /^(\d+)(?:\.(\d{1,6}))?$/.exec(usdc);
  if (!match) return 0;
  return Number(match[1]) * 1_000_000 + Number((match[2] ?? '').padEnd(6, '0'));
}

export function evaluateRow(result: KpiResult, now: Date): KpiRow {
  const c = result.caso;
  const label = labelChoice(c);
  const best = bestChoice(c, now);
  const store =
    result.tarefa.status === 'CONCLUIDA' ? chosenStore(result.tarefa.resposta) : undefined;
  const paid = (result.tarefa.compras ?? []).filter((purchase) => purchase.status === 'paid');
  const row: KpiRow = {
    id: c.id,
    pergunta: c.pergunta,
    etiqueta: { loja: label, custo: finalCost(c, label, now, false) },
    melhor: { loja: best, custo: finalCost(c, best, now, true) },
    gastoMicro: toMicro(result.tarefa.gastoUsdc),
    rotasPagas: paid.map((purchase) => purchase.rota),
    tarefa: result.tarefa.id,
  };
  if (!store) return row;
  const custo = finalCost(c, store, now, boughtCoupons(result));
  const economia = row.etiqueta.custo - custo;
  return {
    ...row,
    agente: { loja: store, custo },
    economia,
    contribuicao:
      store !== label ? 'trocou de loja' : economia !== 0 ? 'cupom na mesma loja' : 'mesma escolha',
  };
}

function mean(values: readonly number[]): number {
  return values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;
}

export function summarize(rows: readonly KpiRow[]): KpiSummary {
  const decided = rows.filter(
    (row): row is KpiRow & Required<Pick<KpiRow, 'agente' | 'economia' | 'contribuicao'>> =>
      row.agente !== undefined,
  );
  const savings = decided.map((row) => row.economia);
  const meanSaving = mean(savings);
  const mediaEtiqueta = mean(decided.map((row) => row.etiqueta.custo));
  const porContribuicao: KpiSummary['porContribuicao'] = {
    'mesma escolha': { casos: 0, economia: 0 },
    'cupom na mesma loja': { casos: 0, economia: 0 },
    'trocou de loja': { casos: 0, economia: 0 },
  };
  for (const row of decided) {
    porContribuicao[row.contribuicao].casos += 1;
    porContribuicao[row.contribuicao].economia += row.economia;
  }
  const consultasPorRota: Record<string, number> = {};
  for (const rota of rows.flatMap((row) => row.rotasPagas)) {
    consultasPorRota[rota] = (consultasPorRota[rota] ?? 0) + 1;
  }
  const gastoTotalMicro = rows.reduce((sum, row) => sum + row.gastoMicro, 0);
  return {
    casos: rows.length,
    comDecisao: decided.length,
    mediaEtiqueta,
    mediaAgente: mean(decided.map((row) => row.agente.custo)),
    mediaMelhor: mean(decided.map((row) => row.melhor.custo)),
    economiaMedia: meanSaving,
    economiaPercentual: mediaEtiqueta === 0 ? 0 : (meanSaving / mediaEtiqueta) * 100,
    economiaMin: savings.length ? Math.min(...savings) : 0,
    economiaMax: savings.length ? Math.max(...savings) : 0,
    desvioPadrao: Math.sqrt(mean(savings.map((value) => (value - meanSaving) ** 2))),
    acertouMelhor: decided.filter((row) => row.agente.custo === row.melhor.custo).length,
    porContribuicao,
    gastoTotalMicro,
    gastoMedioMicro: rows.length === 0 ? 0 : gastoTotalMicro / rows.length,
    semGasto: rows.filter((row) => row.gastoMicro === 0).length,
    consultasPorRota,
  };
}

export function brl(centavos: number): string {
  const sign = centavos < 0 ? '−' : '';
  const [int = '0', dec = '00'] = (Math.abs(centavos) / 100).toFixed(2).split('.');
  return `${sign}R$ ${int.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${dec}`;
}

export function usdc(micro: number): string {
  const text = (micro / 1_000_000).toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
  return text || '0';
}
