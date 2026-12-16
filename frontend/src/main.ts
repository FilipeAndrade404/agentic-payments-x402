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

const POLL_MS = 3000;
const redirectUri = `${window.location.origin}/`;
const storage = window.sessionStorage;

function element(id: string): HTMLElement {
  const found = document.getElementById(id);
  if (!found) throw new Error(`missing #${id}`);
  return found;
}

function input(id: string): HTMLInputElement | HTMLTextAreaElement {
  const found = element(id);
  if (!(found instanceof HTMLInputElement || found instanceof HTMLTextAreaElement)) {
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

function showForm(): void {
  show('task', false);
  show('task-form', true);
  show('logout', true);
}

async function start(): Promise<void> {
  const config = await loadConfig();
  const url = new URL(window.location.href);
  if (url.searchParams.has('code') || url.searchParams.has('error')) {
    await completeLogin(config, storage, url, redirectUri);
    window.history.replaceState(null, '', '/');
  }

  element('login-button').addEventListener('click', () => void signIn(config));
  element('logout').addEventListener('click', () => {
    window.location.assign(logoutUrl(config, storage, redirectUri));
  });
  element('new-task').addEventListener('click', showForm);
  element('task-form').addEventListener('submit', (event) => {
    event.preventDefault();
    say(undefined);
    const session = currentSession(storage);
    if (!session) return void signIn(config);
    const ceiling = checkCeiling(input('teto').value);
    if (!ceiling.ok) {
      element('advanced').setAttribute('open', '');
      say(ceiling.message);
      return;
    }
    const pergunta = input('pergunta').value;
    void createTask(fetch, session.accessToken, { pergunta, tetoUsdc: ceiling.value })
      .then((task) => {
        show('task-form', false);
        show('task', true);
        renderTask(task);
        return follow(config, task.id);
      })
      .catch(handleError);
  });

  if (currentSession(storage)) showForm();
  else show('login', true);

  function handleError(error: unknown): void {
    if (error instanceof SessionExpired) {
      show('task-form', false);
      show('login', true);
    }
    say(error instanceof Error ? error.message : 'Algo deu errado.');
  }
}

start().catch((error: unknown) => {
  say(error instanceof Error ? error.message : 'Não foi possível abrir o app.');
});
