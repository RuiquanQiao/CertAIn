import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { defineConfig } from '@playwright/test';
import { besideOtherWork, namesItsTests } from './scripts/besideOtherWork';

/** The window-less Chromium in puppeteer's shared cache, newest first: Edge's own
 *  "headless" opens a hidden window that shows up in Alt+Tab. Same engine. */
function headlessShell(): string | undefined {
  const root = path.join(homedir(), '.cache/puppeteer/chrome-headless-shell');
  if (process.platform !== 'win32' || !existsSync(root)) return undefined;
  const newest = readdirSync(root).sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
  return newest.map((v) => path.join(root, v, 'chrome-headless-shell-win64/chrome-headless-shell.exe')).find(existsSync);
}
const shell = headlessShell();

/**
 * Layout tests — run in a real browser, because jsdom (what vitest uses) has
 * no layout engine: every width there is 0, so a clipped "11/13 15:…" or a
 * wrapped week label is invisible to the unit tests.
 *
 *   npm run test:layout
 *
 * - Browser: chrome-headless-shell when it is on this machine, else the installed
 *   Edge (`channel: 'msedge'`). WebView2 is the same Chromium engine, so the
 *   layout measured here is the layout the user sees.
 * - Data: a throw-away browser profile against a dev server on its own port,
 *   seeded by the test itself. It never touches the installed app's database
 *   (ai.certain.app) or the bench copy (.cache/bench-app) — see CLAUDE.md.
 * - Output (traces, screenshots of failures) goes to .cache/playwright/
 *   (git-ignored), never the project root.
 */
/** Tests put things "today" and look for them there; near midnight that is two
 *  days. Then the whole run, browser included, is in a zone where it is 14:00. */
const hour = new Date().getHours();
if (!process.env.E2E_ZONE && (hour < 6 || hour >= 22)) {
  const off = ((14 - new Date().getUTCHours() + 36) % 24) - 12;
  process.env.E2E_ZONE = off ? `Etc/GMT${off > 0 ? '-' : '+'}${Math.abs(off)}` : 'Etc/GMT';
}
if (process.env.E2E_ZONE) process.env.TZ = process.env.E2E_ZONE;
const PORT = Number(process.env.LAYOUT_PORT ?? 5197);

// On GitHub a run has the machine to itself; here it shares it with its user. The
// runner only: its workers read this file too, with other arguments.
const local = besideOtherWork();
if (local && !process.env.LOCAL_FULL && process.env.TEST_WORKER_INDEX === undefined && !namesItsTests(process.argv.slice(2))) {
  throw new Error('The whole suite runs on GitHub: push to a ci/<name> branch. Here, name the files the change touches, or set LOCAL_FULL=1.');
}

export default defineConfig({
  testDir: './e2e',
  // `*.e2e.ts`, not `*.spec.ts`, so vitest's default glob never picks these up.
  testMatch: '**/*.e2e.ts',
  // Speed is measured on its own (playwright.perf.config.ts).
  // So are the pages, on GitHub: a job of its own measures them (tests.yml).
  testIgnore: process.env.NOT_SHOWS ? ['perf/**', 'shows/**'] : 'perf/**',
  outputDir: '.cache/playwright/results',
  fullyParallel: true,
  // Left alone, Playwright takes half the processor.
  ...(local ? { workers: 3 } : {}),
  forbidOnly: true,
  retries: 0,
  // One line per test plus the failures — cheap to read.
  reporter: [['line']],
  timeout: 60_000,
  // A control that is not there within this long is missing: fail then, not at 60 s.
  use: {
    actionTimeout: 10_000,
    // Nothing leaves this machine: the app asks its AI by itself now (lib/care.ts).
    launchOptions: { args: ['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost'], ...(shell ? { executablePath: shell } : {}) },
    ...(shell ? {} : { channel: 'msedge' }),
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    locale: 'zh-CN',
    ...(process.env.E2E_ZONE ? { timezoneId: process.env.E2E_ZONE } : {}),
  },
  webServer: {
    command: `npx vite --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    timeout: 120_000,
    // Never the developer's own key: the API is stood in for (e2e/fakeClaude.ts).
    env: { VITE_AI_API_KEY: '', VITE_AI_BASE_URL: '', VITE_AI_MODEL: '', VITE_DEEPSEEK_API_KEY: 'test-key', VITE_DEEPSEEK_MODEL: 'deepseek-v4-flash' },
    stdout: 'ignore',
    stderr: 'ignore',
  },
});
