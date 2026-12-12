import { describe, expect, it, vi } from 'vitest';
import { appUrlFrom, loadConfig } from '../src/config.js';

describe('appUrlFrom', () => {
  it('uses the flag, then BUYER_APP_URL, keeping only the origin', () => {
    expect(appUrlFrom('https://x.cloudfront.net/index.html', {})).toBe('https://x.cloudfront.net');
    expect(appUrlFrom(undefined, { BUYER_APP_URL: 'https://y.cloudfront.net/' })).toBe(
      'https://y.cloudfront.net',
    );
  });

  it('refuses a missing or plain-http URL', () => {
    expect(() => appUrlFrom(undefined, {})).toThrow(/BUYER_APP_URL/);
    expect(() => appUrlFrom('http://x.cloudfront.net', {})).toThrow(/https/);
  });
});

describe('loadConfig', () => {
  it("reads the app's config.json", async () => {
    const fetchImpl = vi.fn(() =>
      Promise.resolve(
        Response.json({
          authDomain: 'https://d.auth.us-east-1.amazoncognito.com/',
          userPoolClientId: 'c',
        }),
      ),
    );
    expect(await loadConfig('https://x.cloudfront.net', fetchImpl)).toEqual({
      appUrl: 'https://x.cloudfront.net',
      authDomain: 'https://d.auth.us-east-1.amazoncognito.com',
      userPoolClientId: 'c',
    });
    expect(fetchImpl).toHaveBeenCalledWith('https://x.cloudfront.net/config.json');
  });

  it('fails on a missing or invalid config', async () => {
    await expect(
      loadConfig('https://x', () => Promise.resolve(new Response('', { status: 404 }))),
    ).rejects.toThrow(/config.json/);
    await expect(
      loadConfig('https://x', () => Promise.resolve(Response.json({ authDomain: 'http://d' }))),
    ).rejects.toThrow(/inválido/);
  });
});
