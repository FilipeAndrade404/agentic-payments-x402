// Packages the site Lambda: dist-lambda/index.mjs (the handler) + dist-lambda/site (vite build).
// Plain Node, so it runs the same on Windows, macOS and Linux.
import { cpSync, rmSync } from 'node:fs';
import { build } from 'esbuild';

rmSync('dist-lambda', { recursive: true, force: true });
await build({
  entryPoints: ['server/lambda.ts'],
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  outfile: 'dist-lambda/index.mjs',
});
cpSync('dist', 'dist-lambda/site', { recursive: true });
console.log('dist-lambda/ ready');
