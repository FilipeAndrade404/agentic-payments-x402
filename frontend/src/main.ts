import { type TaskView, SessionExpired, createTask, getTask, isFinished } from './api.js';
import { beginLogin, completeLogin, currentSession, logoutUrl } from './auth.js';
import { renderAnswer } from './answer-dom.js';
import {
  checkCeiling,
  explorerUrl,
  purchaseLabel,
  routeLabel,
  shortHash,
  statusLabel,
} from './ceiling.js';
import { type AppConfig, loadConfig } from './config.js';
import {
  type Kit,
  clampUnits,
  composeRequest,
  emptyKit,
  kitSize,
  saveDraft,
  takeDraft,
} from './kit.js';
import { renderKitItems, renderShelf } from './shelf-dom.js';
import type { ProductId } from './shelf.js';

const POLL_MS = 3000;
const redirectUri = `${window.location.origin}/`;
const storage = window.sessionStorage;

function element(id: string): HTMLElement {
  const found = document.getElementById(id);
  if (!found) throw new Error(`missing #${id}`);
  return found;
}

function input(id: string): HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement {
  const found = element(id);
  if (!(
    found instanceof HTMLInputElement ||
    found instanceof HTMLTextAreaElement ||
    found instanceof HTMLSelectElement
  )) {
    throw new Error(`#${id} is not a field`);
  }
  return found;
}

function show(id: string, visible: boolean): void {
  element(id).hidden = !visible;
}

function say(text: string | undefined): void {
  const message = element('message');
  message.textContent = text ?? '';
  message.hidden = !text;
  if (text) message.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

/** The query in plain words, with the seller route underneath for whoever checks the receipt. */
function routeCell(route: string): HTMLTableCellElement {
  const cell = document.createElement('td');
  const name = document.createElement('span');
  name.className = 'route-name';
  name.textContent = routeLabel(route);
  cell.append(name);
  if (name.textContent !== route) {
    const code = document.createElement('code');
    code.className = 'route-code';
    code.textContent = route;
    cell.append(code);
  }
  return cell;
}

/** A link to the settlement on BaseScan, so anyone can check the payment happened. */
function transactionCell(hash: string | undefined): HTMLTableCellElement {
  const cell = document.createElement('td');
  const url = explorerUrl(hash);
  if (!url || !hash) {
    cell.textContent = '—';
    return cell;
  }
  const link = document.createElement('a');
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.className = 'tx-link';
  link.title = hash;
  link.textContent = shortHash(hash);
  cell.append(link);
  return cell;
}

function renderTask(task: TaskView): void {
  element('task-status').textContent = statusLabel(task.status);
  element('task-status').dataset.state = task.status;
  element('task-pedido').textContent = task.pergunta;
  element('task-teto').textContent = `${task.tetoUsdc} USDC`;
  element('task-gasto').textContent = `${task.gastoUsdc} USDC`;
  element('task-reservado').textContent = `${task.reservadoUsdc} USDC`;
  element('task-disponivel').textContent = `${task.disponivelUsdc} USDC`;
  renderAnswer(element('task-resposta'), task.resposta ?? task.erro ?? 'Comparando as lojas…');
  const rows = (task.compras ?? []).map((purchase) => {
    const row = document.createElement('tr');
    const result = document.createElement('td');
    result.textContent = purchaseLabel(purchase.status);
    row.append(routeCell(purchase.rota), result);
    row.append(transactionCell(purchase.transacao));
    const spent = document.createElement('td');
    spent.textContent = purchase.gastoUsdc;
    row.append(spent);
    return row;
  });
  if (rows.length === 0) {
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    cell.colSpan = 4;
    cell.textContent = isFinished(task) ? 'Nenhuma: a resposta veio só de dados gratuitos.' : '—';
    row.append(cell);
    rows.push(row);
  }
  element('task-compras').replaceChildren(...rows);
}

function start(): void {
  // The shelf and the kit come first and need nothing from the network: a visitor sees the
  // stores and products right away, signed in or not.
  let kit: Kit = emptyKit();
  const refreshCounts = renderKitItems(element('kit-items'), (id, delta) => {
    setUnits(id, kit.quantidades[id] + delta);
  });
  renderShelf(element('shelf-products'), element('shelf-stores'), (id) => {
    setUnits(id, kit.quantidades[id] + 1);
    element('kit').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  function setUnits(id: ProductId, units: number): void {
    kit = { ...kit, quantidades: { ...kit.quantidades, [id]: clampUnits(units) } };
    refresh();
  }

  function readFields(): void {
    const primeira = input('primeira').value;
    kit = {
      ...kit,
      cep: input('cep').value,
      retirada: (input('retirada') as HTMLInputElement).checked,
      primeiraCompra:
        primeira === 'A' || primeira === 'B' || primeira === 'C' ? primeira : undefined,
    };
  }

  function writeFields(): void {
    input('cep').value = kit.cep;
    (input('retirada') as HTMLInputElement).checked = kit.retirada;
    const delivery = document.querySelector<HTMLInputElement>(
      'input[name="entrega"][value="entrega"]',
    );
    if (delivery) delivery.checked = !kit.retirada;
    input('primeira').value = kit.primeiraCompra ?? '';
  }

  function ownText(): string {
    return input('pergunta').value.trim();
  }

  function refresh(): void {
    refreshCounts(kit.quantidades);
    const size = kitSize(kit);
    const button = element('submit-kit');
    button.textContent =
      size > 0
        ? `Comparar lojas · ${String(size)} ${size === 1 ? 'item' : 'itens'}`
        : 'Comparar lojas';
    const preview = element('kit-preview');
    if (ownText()) {
      preview.textContent = 'Vale o pedido escrito por você.';
      return;
    }
    const check = composeRequest(kit);
    preview.textContent = check.ok ? check.pergunta : check.message;
    preview.classList.toggle('ready', check.ok);
  }

  element('task-form').addEventListener('input', () => {
    readFields();
    refresh();
  });

  function showForm(): void {
    show('task', false);
    show('task-form', true);
  }

  function showSignedIn(signedIn: boolean): void {
    show('logout', signedIn);
    show('signin', !signedIn);
    show('signed-out-hint', !signedIn);
  }

  const draft = takeDraft(storage);
  if (draft) {
    kit = draft;
    writeFields();
  }
  refresh();
  element('new-task').addEventListener('click', () => {
    showForm();
    element('kit').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  void (async () => {
    const config: AppConfig = await loadConfig();
    const url = new URL(window.location.href);
    if (url.searchParams.has('code') || url.searchParams.has('error')) {
      await completeLogin(config, storage, url, redirectUri);
      window.history.replaceState(null, '', '/');
      if (draft) {
        say('Pronto, você entrou. Confira o kit e clique em Comparar lojas.');
        element('kit').scrollIntoView({ block: 'start' });
      }
    }
    showSignedIn(Boolean(currentSession(storage)));

    element('signin').addEventListener('click', () => void signIn(config));
    element('logout').addEventListener('click', () => {
      window.location.assign(logoutUrl(config, storage, redirectUri));
    });

    element('task-form').addEventListener('submit', (event) => {
      event.preventDefault();
      say(undefined);
      readFields();
      const pergunta = ownText() || undefined;
      const request = pergunta ? { ok: true as const, pergunta } : composeRequest(kit);
      if (!request.ok) {
        say(request.message);
        return;
      }
      const ceiling = checkCeiling(input('teto').value);
      if (!ceiling.ok) {
        element('advanced').setAttribute('open', '');
        say(ceiling.message);
        return;
      }
      const session = currentSession(storage);
      if (!session) {
        saveDraft(storage, kit);
        return void signIn(config);
      }
      void createTask(fetch, session.accessToken, {
        pergunta: request.pergunta,
        tetoUsdc: ceiling.value,
      })
        .then((task) => {
          show('task-form', false);
          show('task', true);
          renderTask(task);
          element('task').scrollIntoView({ behavior: 'smooth', block: 'start' });
          return follow(config, task.id);
        })
        .catch(handleError);
    });
  })().catch(handleError);

  async function follow(config: AppConfig, id: string): Promise<void> {
    for (;;) {
      const session = currentSession(storage);
      if (!session) return signIn(config);
      const task = await getTask(fetch, session.accessToken, id);
      renderTask(task);
      if (isFinished(task)) return;
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
  }

  async function signIn(config: AppConfig): Promise<void> {
    window.location.assign(await beginLogin(config, storage, redirectUri));
  }

  function handleError(error: unknown): void {
    if (error instanceof SessionExpired) {
      showSignedIn(false);
      showForm();
    }
    say(error instanceof Error ? error.message : 'Algo deu errado.');
  }
}

start();
