import { readFile, writeFile } from 'node:fs/promises';
import { argv, exit, stderr, stdout } from 'node:process';
import { evaluateRow, type KpiResult, parseCases, summarize } from './kpi.js';
import { headline, renderMarkdown } from './kpi-report.js';

// Runs on your machine: `npm run kpi -- <resultados.json> [relatorio.md]` (see docs/kpi.md).
const [input, output = 'kpi-relatorio.md'] = argv.slice(2);
if (!input) {
  stderr.write('Uso: npm run kpi -- <resultados.json> [relatorio.md]\n');
  exit(1);
}

const file = JSON.parse(await readFile(input, 'utf8')) as {
  geradoEm?: string;
  tetoUsdc?: string;
  resultados?: KpiResult[];
};
const results = file.resultados ?? [];
// Re-validates every cart: a hand-edited results file cannot change what was asked.
const cases = parseCases(results.map((result) => result.caso));
const now = new Date(file.geradoEm ?? Date.now());
const rows = results.map((result, index) =>
  evaluateRow({ ...result, caso: cases[index] ?? result.caso }, now),
);
const summary = summarize(rows);

await writeFile(
  output,
  renderMarkdown(rows, summary, {
    geradoEm: now.toISOString().slice(0, 10),
    tetoUsdc: file.tetoUsdc ?? 'padrão',
    arquivo: input.replace(/\\/g, '/').split('/').pop() ?? input,
  }),
  'utf8',
);
stdout.write(`${headline(summary)}\n\nRelatório completo: ${output}\n`);
