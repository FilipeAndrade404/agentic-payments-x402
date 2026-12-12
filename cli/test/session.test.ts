import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { clearSession, loadSession, saveSession, sessionPath } from '../src/session.js';

const APP = 'https://x.cloudfront.net';
const NOW = 1_800_000_000_000;

async function tempPath() {
  return join(await mkdtemp(join(tmpdir(), 'buyer-cli-')), 'nested', 'session.json');
}

describe('session file', () => {
  it('keeps the access token in a file only the user can read', async () => {
    const path = await tempPath();
    await saveSession(path, { appUrl: APP, accessToken: 't', expiresAt: NOW + 3_600_000 });
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect(await loadSession(path, APP, NOW)).toEqual({
      appUrl: APP,
      accessToken: 't',
      expiresAt: NOW + 3_600_000,
    });
  });

  it('ignores a token for another app, one about to expire, a broken file and no file', async () => {
    const path = await tempPath();
    await saveSession(path, { appUrl: APP, accessToken: 't', expiresAt: NOW + 30_000 });
    expect(await loadSession(path, APP, NOW)).toBeUndefined();
    expect(await loadSession(path, 'https://other', NOW - 3_600_000)).toBeUndefined();
    await writeFile(path, '{broken');
    expect(await loadSession(path, APP, NOW)).toBeUndefined();
    await clearSession(path);
    expect(await loadSession(path, APP, NOW)).toBeUndefined();
    await expect(readFile(path)).rejects.toThrow();
  });

  it('lives under XDG_CONFIG_HOME when set', () => {
    expect(sessionPath({ XDG_CONFIG_HOME: '/cfg' })).toBe(
      join('/cfg', 'agentic-payments-x402', 'session.json'),
    );
    expect(sessionPath({})).toMatch(/agentic-payments-x402[/\\]session\.json$/);
  });
});
