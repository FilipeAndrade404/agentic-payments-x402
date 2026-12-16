import { MAX_UNITS } from './kit.js';
import { PRODUCTS, type ProductId, productCards, storeSummaries } from './shelf.js';

/** Builds the shelf and the kit items with DOM nodes and textContent only, like answer-dom.ts. */

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function image(src: string, width: number, height: number): HTMLImageElement {
  const node = document.createElement('img');
  node.src = src;
  node.alt = '';
  node.width = width;
  node.height = height;
  node.decoding = 'async';
  return node;
}

/** One card per product with every store's shelf price, and the partner stores underneath. */
export function renderShelf(
  products: HTMLElement,
  stores: HTMLElement,
  onAdd: (id: ProductId) => void,
): void {
  products.replaceChildren(
    ...productCards().map((card) => {
      const article = el('article', 'product');
      article.append(image(card.image, 200, 150));

      const head = el('div', 'product-head');
      const title = el('div');
      title.append(el('p', 'product-tag', `${card.categoria} · ${card.uso}`));
      title.append(el('h3', undefined, card.product.nome));
      const from = el('p', 'product-from');
      from.append(el('span', undefined, 'a partir de'), el('strong', undefined, card.aPartirDe));
      head.append(title, from);
      article.append(head);

      const list = el('ul', 'offer-list');
      for (const row of card.rows) {
        const item = el('li', row.menorEtiqueta ? 'offer best' : 'offer');
        const info = el('span', 'offer-info');
        const store = el('span', 'offer-store');
        store.append(el('span', 'store-dot', row.store.id), el('span', undefined, row.store.nome));
        const tags = el('span', 'offer-tags');
        if (row.freteGratis) tags.append(el('span', 'tag tag-green', 'frete grátis'));
        if (row.retiradaGratis) tags.append(el('span', 'tag', 'retirada grátis'));
        info.append(store, tags);
        const price = el('span', 'offer-price', row.preco);
        if (row.menorEtiqueta) price.append(el('small', undefined, 'menor etiqueta'));
        item.append(info, price);
        list.append(item);
      }
      article.append(list);

      const add = el('button', 'button ghost wide', 'Adicionar ao kit');
      add.type = 'button';
      add.addEventListener('click', () => {
        onAdd(card.product.id);
      });
      article.append(add);
      return article;
    }),
  );

  stores.replaceChildren(
    ...storeSummaries().map((summary) => {
      const item = el('div', 'store');
      item.append(el('span', 'store-dot big', summary.store.id));
      const text = el('div');
      text.append(el('strong', undefined, summary.store.nome));
      const parts = [
        summary.retiradaGratis ? 'Retirada grátis' : 'Sem retirada na loja',
        summary.freteGratisEm.length > 0
          ? `frete grátis em ${summary.freteGratisEm.join(', ')}`
          : 'frete pelo CEP',
      ];
      text.append(el('span', undefined, parts.join(' · ')));
      item.append(text);
      return item;
    }),
  );
}

/** The kit list: one row per product with a − / + stepper. Returns a function to refresh counts. */
export function renderKitItems(
  target: HTMLElement,
  onStep: (id: ProductId, delta: number) => void,
): (units: Readonly<Record<ProductId, number>>) => void {
  const cards = new Map(productCards().map((card) => [card.product.id, card]));
  const counters = new Map<
    ProductId,
    { value: HTMLElement; row: HTMLElement; minus: HTMLButtonElement; plus: HTMLButtonElement }
  >();

  target.replaceChildren(
    ...PRODUCTS.map((product) => {
      const card = cards.get(product.id);
      const row = el('div', 'kit-item');
      if (card) row.append(image(card.image, 64, 48));
      const text = el('div', 'kit-item-text');
      text.append(el('strong', undefined, product.nome));
      text.append(el('span', undefined, `a partir de ${card?.aPartirDe ?? '—'}`));
      row.append(text);

      const stepper = el('div', 'stepper');
      const minus = el('button', 'step', '−');
      minus.type = 'button';
      minus.setAttribute('aria-label', `Tirar um ${product.nome}`);
      minus.addEventListener('click', () => {
        onStep(product.id, -1);
      });
      const value = el('output', 'step-value', '0');
      value.setAttribute('aria-label', `Quantidade de ${product.nome}`);
      const plus = el('button', 'step', '+');
      plus.type = 'button';
      plus.setAttribute('aria-label', `Pôr mais um ${product.nome}`);
      plus.addEventListener('click', () => {
        onStep(product.id, 1);
      });
      stepper.append(minus, value, plus);
      row.append(stepper);
      counters.set(product.id, { value, row, minus, plus });
      return row;
    }),
  );

  return (units) => {
    for (const [id, counter] of counters) {
      const count = units[id];
      counter.value.textContent = String(count);
      counter.row.classList.toggle('active', count > 0);
      counter.minus.disabled = count <= 0;
      counter.plus.disabled = count >= MAX_UNITS;
    }
  };
}
