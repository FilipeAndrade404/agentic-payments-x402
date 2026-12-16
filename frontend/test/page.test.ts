import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const page = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const script = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');

describe('index.html', () => {
  it('has every element the page script looks up (a visual change cannot break the app)', () => {
    const ids = [...script.matchAll(/(?:element|input|show)\('([a-z-]+)'/g)].map(
      (match) => match[1],
    );
    expect(ids.length).toBeGreaterThan(10);
    for (const id of new Set(ids)) expect(page).toContain(`id="${String(id)}"`);
  });

  it('keeps the sections the script toggles hidden until it decides what to show', () => {
    for (const id of ['message', 'task', 'signin', 'logout', 'signed-out-hint']) {
      expect(page).toMatch(new RegExp(`id="${id}"[^>]*\\bhidden\\b`));
    }
  });

  it('loads nothing inline or from another origin (the CSP allows only the app itself)', () => {
    expect(page).not.toMatch(/<script(?![^>]*\bsrc=)/);
    expect(page).not.toMatch(/\s(?:style|on[a-z]+)=|https?:\/\//);
  });
});
