import { defineConfig } from '@playwright/test';

/**
 * Layout tests — run in a real browser, because jsdom (what vitest uses) has
 * no layout engine: every width there is 0, so a clipped "11/13 15:…" or a
 * wrapped week label is invisible to the unit tests.
 *
 *   npm run test:layout
 *
 * - Browser: the Edge already installed on this machine (`channel: 'msedge'`).
 *   The desktop app renders in WebView2, which IS Edge's engine, so the layout
 *   measured here is the layout the user sees — and nothing has to download.
 * - Data: a throw-away browser profile against a dev server on its own port,
 *   seeded by the test itself. It never touches the installed app's database
 *   (ai.certain.app) or the bench copy (.cache/bench-app) — see CLAUDE.md.
 * - Output (traces, screenshots of failures) goes to .cache/playwright/
 *   (git-ignored), never the project root.
 */
const PORT = Number(process.env.LAYOUT_PORT ?? 5197);

export default defineConfig({
  testDir: './e2e',
  // `*.e2e.ts`, not `*.spec.ts`, so vitest's default glob never picks these up.
  testMatch: '**/*.e2e.ts',
  outputDir: '.cache/playwright/results',
  fullyParallel: true,
  forbidOnly: true,
  retries: 0,
  // One line per test plus the failures — cheap to read.
  reporter: [['line']],
  timeout: 60_000,
  use: {
    channel: 'msedge',
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    locale: 'zh-CN',
  },
  webServer: {
    command: `npx vite --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    timeout: 120_000,
    stdout: 'ignore',
    stderr: 'ignore',
  },
});
