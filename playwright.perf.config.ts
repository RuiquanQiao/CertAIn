import { defineConfig } from '@playwright/test';
import base from './playwright.config';

/** Speed on a heavy made-up library: the built app, alone on the machine.
 *    npm run test:perf */
const PORT = Number(process.env.PERF_PORT ?? 5196);
export default defineConfig({
  ...base,
  testDir: './e2e/perf',
  testIgnore: [],
  workers: 1,
  use: { ...base.use, baseURL: `http://localhost:${PORT}` },
  webServer: { ...(base.webServer as object), command: `npx vite build --outDir .cache/perf-dist --emptyOutDir && npx vite preview --outDir .cache/perf-dist --port ${PORT} --strictPort`, url: `http://localhost:${PORT}`, timeout: 240_000 },
});
