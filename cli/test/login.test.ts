import { describe, expect, it, vi } from 'vitest';
import { login } from '../src/login.js';
import { challengeOf } from '../src/pkce.js';

const CONFIG = {
  appUrl: 'https://x.cloudfront.net',
  authDomain: 'https://d.auth.us-east-1.amazoncognito.com',
  userPoolClientId: 'client-1',
};
let port = 18_787;

/** Stands in for the browser: follows the login URL back to the local callback. */
function browser(callback: (authorizeUrl: URL) => string) {
  return (url: string) => {
    void fetch(callback(new URL(url))).catch(() => undefined);
  };
}

function tokenFetch(body: unknown, ok = true) {
  return vi.fn(() => Promise.resolve(Response.json(body, { status: ok ? 200 : 400 })));
}

describe('login', () => {
  it('runs authorization code + PKCE through a one-shot localhost callback', async () => {
    let authorize: URL | undefined;
    const fetchImpl = tokenFetch({ access_token: 'access-jwt', expires_in: 3600 });
    const tokens = await login({
      config: CONFIG,
      port: ++port,
      fetchImpl,
      now: () => 1000,
      openBrowser: browser((url) => {
        authorize = url;
        return `${url.searchParams.get('redirect_uri') ?? ''}?code=abc&state=${url.searchParams.get('state') ?? ''}`;
      }),
    });
    expect(tokens).toEqual({ accessToken: 'access-jwt', expiresAt: 1000 + 3_600_000 });
    expect(authorize?.searchParams.get('redirect_uri')).toBe(
      `http://localhost:${String(port)}/callback`,
    );
    expect(authorize?.searchParams.get('code_challenge_method')).toBe('S256');
    const form = new URLSearchParams(
      (fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body as string,
    );
    expect(form.get('code')).toBe('abc');
    expect(challengeOf(form.get('code_verifier') ?? '')).toBe(
      authorize?.searchParams.get('code_challenge'),
    );
  });

  it.each([
    [
      'a different state',
      (url: URL) => `${url.searchParams.get('redirect_uri') ?? ''}?code=abc&state=forged`,
    ],
    [
      'an error from Cognito',
      (url: URL) => `${url.searchParams.get('redirect_uri') ?? ''}?error=access_denied`,
    ],
  ])('refuses %s and never asks for tokens', async (_label, callback) => {
    const fetchImpl = tokenFetch({});
    await expect(
      login({ config: CONFIG, port: ++port, fetchImpl, openBrowser: browser(callback) }),
    ).rejects.toThrow(/recusado ou inválido/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('gives up when the browser never comes back', async () => {
    await expect(
      login({
        config: CONFIG,
        port: ++port,
        timeoutMs: 50,
        fetchImpl: tokenFetch({}),
        openBrowser: () => undefined,
      }),
    ).rejects.toThrow(/Tempo esgotado/);
  });

  it.each([
    ['Cognito refuses the code', tokenFetch({ error: 'invalid_grant' }, false), /recusou/],
    [
      'no access token comes back',
      tokenFetch({ id_token: 'x', expires_in: 3600 }),
      /sem token de acesso/,
    ],
  ])('fails when %s', async (_label, fetchImpl, message) => {
    await expect(
      login({
        config: CONFIG,
        port: ++port,
        fetchImpl,
        openBrowser: browser(
          (url) =>
            `${url.searchParams.get('redirect_uri') ?? ''}?code=abc&state=${url.searchParams.get('state') ?? ''}`,
        ),
      }),
    ).rejects.toThrow(message);
  });

  it('ignores other paths on the callback server', async () => {
    const fetchImpl = tokenFetch({ access_token: 't', expires_in: 60 });
    const statuses: number[] = [];
    const tokens = await login({
      config: CONFIG,
      port: ++port,
      fetchImpl,
      openBrowser: (url) => {
        const authorize = new URL(url);
        const redirect = authorize.searchParams.get('redirect_uri') ?? '';
        void fetch(redirect.replace('/callback', '/favicon.ico'))
          .then((response) => statuses.push(response.status))
          .then(() =>
            fetch(`${redirect}?code=abc&state=${authorize.searchParams.get('state') ?? ''}`),
          );
      },
    });
    expect(tokens.accessToken).toBe('t');
    expect(statuses).toEqual([404]);
  });

  it('reports a port that is already taken', async () => {
    const taken = ++port;
    const { createServer } = await import('node:http');
    const blocker = createServer().listen(taken, 'localhost');
    await new Promise((resolve) => blocker.once('listening', resolve));
    await expect(
      login({
        config: CONFIG,
        port: taken,
        fetchImpl: tokenFetch({}),
        openBrowser: () => undefined,
      }),
    ).rejects.toThrow(/localhost/);
    blocker.close();
  });
});
