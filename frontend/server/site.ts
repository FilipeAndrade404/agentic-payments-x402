/**
 * Serves the built page from a Lambda behind the buyer's HTTP API, next to /tarefas: one https
 * origin for page and API, so the browser needs no CORS. The organization's SCP blocks CloudFront,
 * so this replaces S3 + CloudFront.
 */

export interface SiteConfig {
  authDomain: string;
  userPoolClientId: string;
}

export interface SiteResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
  isBase64Encoded?: boolean;
}

/** Files from `dist/`, keyed by URL path (`/index.html`, `/assets/index-abc.js`). */
export type SiteFiles = ReadonlyMap<string, Buffer>;

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const TEXT = /^(text\/|application\/json|image\/svg)/;

export function securityHeaders(authDomain: string): Record<string, string> {
  return {
    'content-security-policy': [
      "default-src 'none'",
      "script-src 'self'",
      "style-src 'self'",
      `connect-src 'self' ${authDomain}`,
      "img-src 'self'",
      "base-uri 'none'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join('; '),
    'strict-transport-security': 'max-age=31536000; includeSubDomains',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'no-referrer',
  };
}

function typeOf(path: string): string {
  const dot = path.lastIndexOf('.');
  return TYPES[dot === -1 ? '' : path.slice(dot)] ?? 'application/octet-stream';
}

function notFound(headers: Record<string, string>): SiteResponse {
  return {
    statusCode: 404,
    headers: { ...headers, 'content-type': 'text/plain; charset=utf-8' },
    body: 'Não encontrado',
  };
}

/** Answers GET / (index.html), /config.json (built from the deploy config) and /assets/*. */
export function serve(
  method: string,
  rawPath: string,
  files: SiteFiles,
  config: SiteConfig,
): SiteResponse {
  const headers = securityHeaders(config.authDomain);
  if (method !== 'GET' && method !== 'HEAD') return { ...notFound(headers), statusCode: 405 };

  if (rawPath === '/config.json') {
    return {
      statusCode: 200,
      headers: { ...headers, 'content-type': TYPES['.json'] ?? '', 'cache-control': 'no-store' },
      body: JSON.stringify(config),
    };
  }

  const path = rawPath === '/' ? '/index.html' : rawPath;
  // Only exact file names from the build: no "..", no directory listing.
  const file = path === '/index.html' || path.startsWith('/assets/') ? files.get(path) : undefined;
  if (!file) return notFound(headers);

  const type = typeOf(path);
  // Vite puts a content hash in /assets names, so they never change; the page itself may.
  const cache = path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache';
  const text = TEXT.test(type);
  return {
    statusCode: 200,
    headers: { ...headers, 'content-type': type, 'cache-control': cache },
    body: file.toString(text ? 'utf8' : 'base64'),
    ...(text ? {} : { isBase64Encoded: true }),
  };
}
