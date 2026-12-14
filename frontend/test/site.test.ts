import { describe, expect, it } from 'vitest';
import { securityHeaders, serve } from '../server/site.js';

const CONFIG = {
  authDomain: 'https://buyer.auth.us-east-1.amazoncognito.com',
  userPoolClientId: 'client-1',
};
const FILES = new Map<string, Buffer>([
  ['/index.html', Buffer.from('<!doctype html><title>app</title>')],
  ['/assets/index-abc.js', Buffer.from('console.log(1)')],
  ['/assets/index-abc.css', Buffer.from('body{}')],
  ['/assets/logo.png', Buffer.from([0x89, 0x50, 0x4e, 0x47])],
  ['/assets/data.bin', Buffer.from([1, 2, 3])],
]);

describe('serve', () => {
  it('answers / with the page, never cached', () => {
    const res = serve('GET', '/', FILES, CONFIG);
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('<title>app</title>');
    expect(res.headers).toMatchObject({
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-cache',
    });
  });

  it('serves hashed assets for a year, binary ones in base64', () => {
    expect(serve('GET', '/assets/index-abc.js', FILES, CONFIG)).toMatchObject({
      statusCode: 200,
      body: 'console.log(1)',
      headers: {
        'content-type': 'text/javascript; charset=utf-8',
        'cache-control': 'public, max-age=31536000, immutable',
      },
    });
    expect(serve('GET', '/assets/index-abc.css', FILES, CONFIG).headers['content-type']).toBe(
      'text/css; charset=utf-8',
    );
    expect(serve('GET', '/assets/logo.png', FILES, CONFIG)).toMatchObject({
      isBase64Encoded: true,
      body: Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64'),
      headers: { 'content-type': 'image/png' },
    });
    expect(serve('GET', '/assets/data.bin', FILES, CONFIG).headers['content-type']).toBe(
      'application/octet-stream',
    );
  });

  it('builds config.json from the deploy-time config, never cached', () => {
    const res = serve('GET', '/config.json', FILES, CONFIG);
    expect(JSON.parse(res.body)).toEqual(CONFIG);
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it.each([
    '/assets/../index.html',
    '/assets/missing.js',
    '/index.htm',
    '/tarefas',
    '/.env',
    '/assets',
  ])('answers 404 for %s', (path) => {
    expect(serve('GET', path, FILES, CONFIG).statusCode).toBe(404);
  });

  it('refuses methods other than GET and HEAD', () => {
    expect(serve('POST', '/', FILES, CONFIG).statusCode).toBe(405);
    expect(serve('HEAD', '/', FILES, CONFIG).statusCode).toBe(200);
  });

  it('sends the security headers on every answer, 404 included', () => {
    for (const res of [serve('GET', '/', FILES, CONFIG), serve('GET', '/x', FILES, CONFIG)]) {
      expect(res.headers).toMatchObject({
        'x-content-type-options': 'nosniff',
        'x-frame-options': 'DENY',
        'referrer-policy': 'no-referrer',
      });
      expect(res.headers['strict-transport-security']).toMatch(/max-age=31536000/);
    }
  });
});

describe('securityHeaders', () => {
  it('keeps a strict CSP: own scripts only, and the login domain as the only other connection', () => {
    const csp = securityHeaders(CONFIG.authDomain)['content-security-policy'];
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain(`connect-src 'self' ${CONFIG.authDomain}`);
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toMatch(/unsafe-inline|unsafe-eval|\*/);
  });
});
