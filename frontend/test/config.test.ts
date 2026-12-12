import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/config.js';

function serve(body: unknown, status = 200) {
  return vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status })));
}

describe('loadConfig', () => {
  it('reads the deploy-time config and trims a trailing slash', async () => {
    expect(
      await loadConfig(
        serve({ authDomain: 'https://x.auth.us-east-1.amazoncognito.com/', userPoolClientId: 'c' }),
      ),
    ).toEqual({ authDomain: 'https://x.auth.us-east-1.amazoncognito.com', userPoolClientId: 'c' });
  });

  it.each([
    [{ authDomain: 'http://x', userPoolClientId: 'c' }],
    [{ authDomain: 'https://x' }],
    [{ authDomain: 'https://x', userPoolClientId: '' }],
    [null],
  ])('refuses %o', async (body) => {
    await expect(loadConfig(serve(body))).rejects.toThrow(/Configuração/);
  });

  it('fails when config.json is missing', async () => {
    await expect(loadConfig(serve({}, 404))).rejects.toThrow(/indisponível/);
  });
});
