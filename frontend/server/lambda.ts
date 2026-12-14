import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { type SiteFiles, serve } from './site.js';

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable ${name}`);
  return value;
}

/** Loads every file shipped in ./site once per cold start (a few KB). */
function loadSite(root: string): SiteFiles {
  const files = new Map<string, Buffer>();
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else files.set(`/${relative(root, full).split(sep).join('/')}`, readFileSync(full));
    }
  };
  walk(root);
  return files;
}

const files = loadSite(join(import.meta.dirname, 'site'));
const config = {
  authDomain: requiredEnv('AUTH_DOMAIN'),
  userPoolClientId: requiredEnv('USER_POOL_CLIENT_ID'),
};

/** HTTP API (payload 2.0) event: only the method and path matter here. */
export const handler = (event: {
  rawPath?: string;
  requestContext?: { http?: { method?: string } };
}) =>
  Promise.resolve(
    serve(event.requestContext?.http?.method ?? 'GET', event.rawPath ?? '/', files, config),
  );
