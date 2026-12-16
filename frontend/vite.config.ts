import { defineConfig } from 'vitest/config';

// Local development: `npm run dev` serves the app and forwards /tarefas to the deployed buyer API,
// the same path the deployed page uses, so the browser never needs CORS.
const apiUrl = process.env.BUYER_API_URL;

export default defineConfig({
  server: apiUrl ? { proxy: { '/tarefas': { target: apiUrl, changeOrigin: true } } } : {},
  build: { sourcemap: false },
  test: {
    include: ['test/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts', 'server/**/*.ts'],
      // DOM and Lambda wiring only; the modules they call are tested in isolation.
      exclude: ['src/main.ts', 'src/answer-dom.ts', 'src/shelf-dom.ts', 'server/lambda.ts'],
      reporter: ['text', 'lcov'],
      thresholds: { lines: 80, functions: 80, branches: 80, statements: 80 },
    },
  },
});
