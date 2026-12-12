import { describe, expect, it, vi } from 'vitest';
import { LoginError, beginLogin, completeLogin, currentSession, logoutUrl } from '../src/auth.js';
import { MemoryStorage } from './memory-storage.js';

const CONFIG = {
  authDomain: 'https://buyer.auth.us-east-1.amazoncognito.com',
  userPoolClientId: 'client-1',
};
const REDIRECT = 'https://app.example/';
const NOW = 1_800_000_000_000;

async function startLogin(storage = new MemoryStorage()) {
  const url = new URL(await beginLogin(CONFIG, storage, REDIRECT));
  return { storage, url, state: url.searchParams.get('state') ?? '' };
}

function tokenFetch(body: unknown, ok = true) {
  return vi.fn(() =>
    Promise.resolve(new Response(JSON.stringify(body), { status: ok ? 200 : 400 })),
  );
}

describe('beginLogin', () => {
  it('sends the user to Cognito managed login with an authorization code + PKCE request', async () => {
    const { url } = await startLogin();
    expect(url.origin + url.pathname).toBe(
      'https://buyer.auth.us-east-1.amazoncognito.com/oauth2/authorize',
    );
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      response_type: 'code',
      client_id: 'client-1',
      redirect_uri: REDIRECT,
      scope: 'openid email',
      code_challenge_method: 'S256',
    });
    expect(url.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
});

describe('completeLogin', () => {
  it('swaps the code for tokens with the PKCE verifier and keeps the access token', async () => {
    const { storage, state } = await startLogin();
    const fetchImpl = tokenFetch({
      access_token: 'access-jwt',
      id_token: 'id-jwt',
      expires_in: 3600,
    });
    const session = await completeLogin(
      CONFIG,
      storage,
      new URL(`${REDIRECT}?code=abc&state=${state}`),
      REDIRECT,
      fetchImpl,
      () => NOW,
    );
    expect(session).toEqual({ accessToken: 'access-jwt', expiresAt: NOW + 3_600_000 });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://buyer.auth.us-east-1.amazoncognito.com/oauth2/token');
    const form = new URLSearchParams(init.body as string);
    expect(form.get('grant_type')).toBe('authorization_code');
    expect(form.get('code')).toBe('abc');
    expect(form.get('code_verifier')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(currentSession(storage, () => NOW)).toEqual(session);
    expect(
      JSON.stringify(Object.fromEntries([[0, storage.getItem('buyer.session')]])),
    ).not.toContain('id-jwt');
  });

  it.each([
    ['a different state (possible CSRF)', (state: string) => `?code=abc&state=${state}x`],
    ['no code', (state: string) => `?state=${state}`],
    ['an error from Cognito', () => '?error=access_denied'],
  ])('refuses a callback with %s and calls nothing', async (_label, query) => {
    const { storage, state } = await startLogin();
    const fetchImpl = tokenFetch({});
    await expect(
      completeLogin(CONFIG, storage, new URL(REDIRECT + query(state)), REDIRECT, fetchImpl),
    ).rejects.toThrow(LoginError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('refuses a callback that this browser did not start', async () => {
    await expect(
      completeLogin(
        CONFIG,
        new MemoryStorage(),
        new URL(`${REDIRECT}?code=abc&state=s`),
        REDIRECT,
        tokenFetch({}),
      ),
    ).rejects.toThrow(LoginError);
  });

  it.each([
    ['the token endpoint fails', tokenFetch({ error: 'invalid_grant' }, false)],
    ['no access token comes back', tokenFetch({ id_token: 'id-jwt', expires_in: 3600 })],
  ])('fails when %s', async (_label, fetchImpl) => {
    const { storage, state } = await startLogin();
    await expect(
      completeLogin(
        CONFIG,
        storage,
        new URL(`${REDIRECT}?code=abc&state=${state}`),
        REDIRECT,
        fetchImpl,
      ),
    ).rejects.toThrow(LoginError);
    expect(currentSession(storage)).toBeUndefined();
  });
});

describe('currentSession', () => {
  it('drops a session that expires within a minute, and a broken one', () => {
    const storage = new MemoryStorage();
    storage.setItem('buyer.session', JSON.stringify({ accessToken: 't', expiresAt: NOW + 30_000 }));
    expect(currentSession(storage, () => NOW)).toBeUndefined();
    expect(storage.getItem('buyer.session')).toBeNull();
    storage.setItem('buyer.session', '{not json');
    expect(currentSession(storage, () => NOW)).toBeUndefined();
    expect(currentSession(new MemoryStorage())).toBeUndefined();
  });
});

describe('logoutUrl', () => {
  it('forgets the session and points to Cognito logout', () => {
    const storage = new MemoryStorage();
    storage.setItem('buyer.session', '{}');
    const url = new URL(logoutUrl(CONFIG, storage, REDIRECT));
    expect(url.pathname).toBe('/logout');
    expect(url.searchParams.get('logout_uri')).toBe(REDIRECT);
    expect(storage.getItem('buyer.session')).toBeNull();
  });
});
