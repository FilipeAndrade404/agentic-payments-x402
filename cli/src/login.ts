import { createServer } from 'node:http';
import type { AppConfig } from './config.js';
import { challengeOf, randomToken } from './pkce.js';

/** Registered in Cognito as a callback (`localCallbackUrls` in infra/cdk.json). */
export const CALLBACK_PORT = 8787;
export const REDIRECT_URI = `http://localhost:${String(CALLBACK_PORT)}/callback`;

export interface LoginDeps {
  config: AppConfig;
  /** Opens the login page in the user's browser (or prints the URL). */
  openBrowser: (url: string) => void;
  fetchImpl?: typeof fetch;
  port?: number;
  timeoutMs?: number;
  now?: () => number;
}

export interface Tokens {
  accessToken: string;
  expiresAt: number;
}

const PAGE = (message: string) =>
  `<!doctype html><meta charset="utf-8"><title>Login</title><p>${message}</p><p>Pode fechar esta aba.</p>`;

/**
 * Sign-in through Cognito managed login, like the page: authorization code + PKCE, with the code
 * delivered to a one-shot server on localhost. The CLI never asks for or sees the password.
 */
export async function login({
  config,
  openBrowser,
  fetchImpl = fetch,
  port = CALLBACK_PORT,
  timeoutMs = 5 * 60_000,
  now = Date.now,
}: LoginDeps): Promise<Tokens> {
  const state = randomToken();
  const verifier = randomToken();
  const redirectUri = `http://localhost:${String(port)}/callback`;

  const code = await new Promise<string>((resolve, reject) => {
    const server = createServer((request, response) => {
      const url = new URL(request.url ?? '/', redirectUri);
      if (url.pathname !== '/callback') {
        response.writeHead(404).end();
        return;
      }
      const received = url.searchParams.get('code');
      const ok =
        !url.searchParams.has('error') && received && url.searchParams.get('state') === state;
      response.writeHead(ok ? 200 : 400, { 'content-type': 'text/html; charset=utf-8' });
      response.end(
        PAGE(ok ? 'Login concluído. Volte ao terminal.' : 'Login recusado ou inválido.'),
      );
      finish(
        ok
          ? undefined
          : new Error('Login recusado ou inválido (state diferente ou erro do Cognito).'),
        received,
      );
    });
    const timer = setTimeout(() => {
      finish(new Error('Tempo esgotado esperando o login no navegador.'));
    }, timeoutMs);
    function finish(error: Error | undefined, received?: string | null): void {
      clearTimeout(timer);
      server.close();
      if (error || !received) reject(error ?? new Error('Login sem código.'));
      else resolve(received);
    }
    server.on('error', (error) => {
      finish(new Error(`Não foi possível abrir localhost:${String(port)} (${error.message}).`));
    });
    server.listen(port, 'localhost', () => {
      const params = new URLSearchParams({
        response_type: 'code',
        client_id: config.userPoolClientId,
        redirect_uri: redirectUri,
        scope: 'openid email',
        state,
        code_challenge_method: 'S256',
        code_challenge: challengeOf(verifier),
      });
      openBrowser(`${config.authDomain}/oauth2/authorize?${params.toString()}`);
    });
  });

  const response = await fetchImpl(`${config.authDomain}/oauth2/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: config.userPoolClientId,
      code,
      redirect_uri: redirectUri,
      code_verifier: verifier,
    }).toString(),
  });
  if (!response.ok) throw new Error('O Cognito recusou o código de login.');
  const tokens = (await response.json()) as { access_token?: unknown; expires_in?: unknown };
  if (typeof tokens.access_token !== 'string' || typeof tokens.expires_in !== 'number') {
    throw new Error('O Cognito respondeu sem token de acesso.');
  }
  return { accessToken: tokens.access_token, expiresAt: now() + tokens.expires_in * 1000 };
}
