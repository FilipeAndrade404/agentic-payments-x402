#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { argv, env, exit, platform, stderr, stdout } from 'node:process';
import { ApiError, createTask, getTask, request, waitForTask } from './api.js';
import { HELP, type Parsed, parseArgs } from './args.js';
import { appUrlFrom, loadConfig } from './config.js';
import { login } from './login.js';
import { progressLine, report } from './report.js';
import { clearSession, loadSession, saveSession, sessionPath } from './session.js';

function openBrowser(url: string): void {
  stdout.write(`Abrindo o login no navegador. Se não abrir, acesse:\n${url}\n`);
  // Arguments, never a shell string: the URL has & and other characters a shell would read.
  const [command, args] =
    platform === 'win32'
      ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
      : platform === 'darwin'
        ? ['open', [url]]
        : ['xdg-open', [url]];
  spawn(command, args, { stdio: 'ignore', detached: true })
    .on('error', () => undefined)
    .unref();
}

async function token(parsed: Parsed, appUrl: string): Promise<string> {
  const path = sessionPath();
  const saved = await loadSession(path, appUrl);
  if (saved) return saved.accessToken;
  const tokens = await login({ config: await loadConfig(appUrl), openBrowser });
  await saveSession(path, { appUrl, ...tokens });
  if (!parsed.json) stdout.write('Login concluído.\n');
  return tokens.accessToken;
}

async function run(parsed: Parsed): Promise<number> {
  const { command } = parsed;
  if (command.name === 'ajuda') {
    stdout.write(`${HELP}\n`);
    return 0;
  }
  if (command.name === 'logout') {
    await clearSession(sessionPath());
    stdout.write('Token removido.\n');
    return 0;
  }

  const appUrl = appUrlFrom(parsed.app, env);
  const print = (value: unknown, text: string) =>
    stdout.write(`${parsed.json ? JSON.stringify(value, null, 2) : text}\n`);

  switch (command.name) {
    case 'login': {
      await clearSession(sessionPath());
      await token(parsed, appUrl);
      return 0;
    }
    case 'sem-token': {
      // Access test from the challenge: no token must mean 401, no task and no purchase.
      const result = await request(fetch, appUrl, '/tarefas', undefined, {
        method: 'POST',
        body: JSON.stringify({ pergunta: command.pergunta }),
      });
      print(result, `HTTP ${String(result.status)} ${JSON.stringify(result.body)}`);
      return result.status === 401 ? 0 : 1;
    }
    case 'status': {
      const task = await getTask(fetch, appUrl, await token(parsed, appUrl), command.id);
      print(task, report(task));
      return 0;
    }
    case 'tarefa': {
      const accessToken = await token(parsed, appUrl);
      const created = await createTask(fetch, appUrl, accessToken, {
        pergunta: command.pergunta,
        ...(command.teto === undefined ? {} : { tetoUsdc: command.teto }),
      });
      if (!parsed.json)
        stdout.write(`Tarefa ${created.id} criada com teto ${created.tetoUsdc} USDC.\n`);
      if (!command.wait) {
        print(created, `Acompanhe com: buyer status ${created.id}`);
        return 0;
      }
      const task = await waitForTask(
        () => getTask(fetch, appUrl, accessToken, created.id),
        (update) => {
          if (!parsed.json) stdout.write(`${progressLine(update)}\n`);
        },
      );
      print(task, `\n${report(task)}`);
      return task.status === 'CONCLUIDA' ? 0 : 1;
    }
  }
}

try {
  exit(await run(parseArgs(argv.slice(2))));
} catch (error) {
  stderr.write(`Erro: ${error instanceof Error ? error.message : String(error)}\n`);
  if (error instanceof ApiError && error.status === 401) await clearSession(sessionPath());
  exit(1);
}
