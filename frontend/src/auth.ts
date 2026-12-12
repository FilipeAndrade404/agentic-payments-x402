import type { AppConfig } from './config.js';
import { challengeOf, randomToken } from './pkce.js';

/**
 * Sign-in through Cognito managed login (authorization code + PKCE). The app never sees the
 * password; invited users set a new one on their first sign-in, on Cognito's page. The app keeps
 * only the access token, which is what the buyer API checks.
 */

export interface Session {
  accessToken: string;
  /** Epoch milliseconds. */
  expiresAt: number;
}

const SESSION = 'buyer.session';
const PENDING = 'buyer.pendingLogin';
const SKEW_MS = 60_000;

export class LoginError extends Error {}

export async function beginLogin(
  config: AppConfig,
  storage: Storage,
  redirectUri: string,
): Promise<string> {
  const state = randomToken();
  const verifier = randomToken();
  storage.setItem(PENDING, JSON.stringify({ state, verifier }));
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: config.userPoolClientId,
    redirect_uri: redirectUri,
    scope: 'openid email',
    state,
    code_challenge_method: 'S256',
    code_challenge: await challengeOf(verifier),
  });
  return `${config.authDomain}/oauth2/authorize?${params.toString()}`;
}

/** Finishes the redirect back from Cognito: checks state, swaps the code for tokens. */
export async function completeLogin(
  config: AppConfig,
  storage: Storage,
  callbackUrl: URL,
  redirectUri: string,
  fetchImpl: typeof fetch = fetch,
  now: () => number = Date.now,
): Promise<Session> {
  const pendingText = storage.getItem(PENDING);
  storage.removeItem(PENDING);
  const error = callbackUrl.searchParams.get('error');
  if (error) throw new LoginError('O login foi cancelado ou recusado.');
  const code = callbackUrl.searchParams.get('code');
  const state = callbackUrl.searchParams.get('state');
  const pending = pendingText
    ? (JSON.parse(pendingText) as { state?: unknown; verifier?: unknown })
    : undefined;
  if (!code || !pending || typeof pending.verifier !== 'string' || state !== pending.state) {
    throw new LoginError('Login inválido. Tente entrar de novo.');
  }
  const response = await fetchImpl(`${config.authDomain}/oauth2/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: config.userPoolClientId,
      code,
      redirect_uri: redirectUri,
      code_verifier: pending.verifier,
    }).toString(),
  });
  if (!response.ok) throw new LoginError('Não foi possível concluir o login. Tente de novo.');
  const tokens = (await response.json()) as { access_token?: unknown; expires_in?: unknown };
  if (typeof tokens.access_token !== 'string' || typeof tokens.expires_in !== 'number') {
    throw new LoginError('O Cognito respondeu sem token de acesso.');
  }
  const session = { accessToken: tokens.access_token, expiresAt: now() + tokens.expires_in * 1000 };
  storage.setItem(SESSION, JSON.stringify(session));
  return session;
}

/** The stored session, unless it expires within a minute. */
export function currentSession(
  storage: Storage,
  now: () => number = Date.now,
): Session | undefined {
  const text = storage.getItem(SESSION);
  if (!text) return undefined;
  try {
    const session = JSON.parse(text) as Partial<Session>;
    if (typeof session.accessToken === 'string' && typeof session.expiresAt === 'number') {
      if (session.expiresAt - SKEW_MS > now())
        return { accessToken: session.accessToken, expiresAt: session.expiresAt };
    }
  } catch {
    // fall through: a broken value is the same as no session
  }
  storage.removeItem(SESSION);
  return undefined;
}

export function logoutUrl(config: AppConfig, storage: Storage, redirectUri: string): string {
  storage.removeItem(SESSION);
  const params = new URLSearchParams({
    client_id: config.userPoolClientId,
    logout_uri: redirectUri,
  });
  return `${config.authDomain}/logout?${params.toString()}`;
}
