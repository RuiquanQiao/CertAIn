/** How much work the app does on a heavy library, in the built version.
 *
 *  A cloud machine is slower than a laptop and not equally slow each day, so no
 *  figure here is in milliseconds. A fixed piece of work is timed right before
 *  and after each action; the action's cost is main-thread time divided by that.
 *  A machine half as fast doubles both, and the ratio stays (`budget.json`). */
import { writeFileSync } from 'node:fs';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import budget from './budget.json' with { type: 'json' };
import { buildScale } from './scale';

test.use({ trace: 'off', screenshot: 'off' });

const VIEWS = ['today', 'table', 'graph', 'analytics', 'swimlane', 'timeBlocks', 'schedule', 'stack'];

async function busy(cdp: CDPSession): Promise<number> {
  const { metrics } = await cdp.send('Performance.getMetrics');
  return metrics.find((m) => m.name === 'TaskDuration')!.value * 1000;
}
/** The fixed work: objects, maps, sorting, strings — what the app itself does. */
const yardstick = (page: Page): Promise<number> =>
  page.evaluate(() => {
    const once = () => {
      const t0 = performance.now();
      const m = new Map<string, { k: string; v: number }>();
      for (let i = 0; i < 60_000; i++) m.set(`k${(i * 7919) % 60_000}`, { k: `v${i}`, v: (i * 31) % 997 });
      const a = [...m.values()].sort((x, y) => x.v - y.v || (x.k < y.k ? -1 : 1));
      (window as unknown as { __keep: unknown }).__keep = a.map((x) => ({ ...x, k: x.k.toUpperCase() })).filter((x) => x.v % 3);
      return performance.now() - t0;
    };
    return Array.from({ length: 5 }, once).sort((x, y) => x - y)[2]!;
  });
/** Resolves once the main thread has been quiet for 400 ms. */
async function quiet(page: Page, cdp: CDPSession) {
  for (let last = await busy(cdp), calm = 0; calm < 4; ) {
    await page.waitForTimeout(100);
    const at = await busy(cdp);
    calm = at - last < 12 ? calm + 1 : 0;
    last = at;
  }
}

test('a heavy library stays quick', async ({ page }) => {
  test.setTimeout(420_000);
  await page.setViewportSize({ width: 1440, height: 860 });
  await page.goto('/');
  await page.locator('nav[data-views]').or(page.getByRole('textbox')).first().waitFor();
  await page.evaluate(async ([dump, views]) => {
    // Straight into the database the app has just made: the built app has no
    // module to import.
    const db = await new Promise<IDBDatabase>((ok, no) => { const q = indexedDB.open('certain'); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); });
    const names = Object.keys(dump).filter((n) => db.objectStoreNames.contains(n));
    const tx = db.transaction(names, 'readwrite');
    for (const n of names) for (const row of dump[n as keyof typeof dump]) tx.objectStore(n).put(row);
    await new Promise<void>((ok, no) => { tx.oncomplete = () => ok(); tx.onerror = () => no(tx.error); });
    db.close();
    localStorage.setItem('certain.appPrefs.v1', JSON.stringify({ onboarded: true, language: 'zh', theme: 'light', look: 'certain', gamification: true, autoFill: false, extras: ['timer', 'estimate', 'pace', 'journal'], modules: { views: [...views, 'agent'] } }));
  }, [buildScale(Date.now()), VIEWS] as const);

  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const cost: Record<string, number> = {}, speed: number[] = [];
  const measure = async (name: string, act: () => Promise<unknown>) => {
    await quiet(page, cdp);
    const before = await yardstick(page);
    await quiet(page, cdp);
    const t0 = await busy(cdp);
    await act();
    await quiet(page, cdp);
    const used = (await busy(cdp)) - t0;
    const unit = (before + (await yardstick(page))) / 2;
    speed.push(unit);
    cost[name] = Math.min(cost[name] ?? Infinity, Math.round((used / unit) * 100) / 100);
  };

  const allowed = budget as Record<string, number>;
  const over = () => Object.entries(cost).filter(([k, v]) => allowed[k] === undefined || v > allowed[k]!);
  // The machine is shared with others: what looks slow is measured again before it is called so.
  for (let round = 0; round < 3 || (round < 7 && over().length); round++) {
    // Opened afresh each round, so "first open" is the first open three times.
    await page.reload();
    await page.locator('nav[data-views]').waitFor();
    // Always from the same light page: what leaving a heavy one costs is its own
    // figure, not part of opening the page that happens to come next.
    for (const v of VIEWS) {
      await measure(`open ${v}`, () => page.locator(`[data-view=${v}]`).first().click());
      if (v !== 'today') await measure(`leave ${v}`, () => page.locator('[data-view=today]').first().click());
    }
    await page.locator('[data-view=graph]').first().click();
    await page.mouse.move(1000, 500);
    await measure('graph: zoom', async () => { for (let i = 0; i < 24; i++) { await page.keyboard.down('Control'); await page.mouse.wheel(0, i < 12 ? 120 : -120); await page.keyboard.up('Control'); await page.waitForTimeout(16); } });
    await measure('graph: pan', async () => { for (let i = 0; i < 40; i++) { await page.mouse.wheel(i < 20 ? 90 : -90, 60); await page.waitForTimeout(16); } });
    await page.locator('[data-view=table]').first().click();
    await measure('table: scroll', async () => { for (let i = 0; i < 40; i++) { await page.mouse.wheel(0, 240); await page.waitForTimeout(16); } });
  }

  const lines = Object.entries(cost).map(([k, v]) => `${k.padEnd(18)} ${v.toFixed(2).padStart(7)}  allowed ${allowed[k] ?? '—'}`);
  const text = `yardstick on this machine: ${Math.round(speed.sort((a, b) => a - b)[speed.length >> 1]!)} ms\n${lines.join('\n')}`;
  console.log(`\n${text}`);
  writeFileSync('.cache/perf.txt', text);
  expect(over().map(([k, v]) => `${k}: ${v}, allowed ${allowed[k]}`)).toEqual([]);
});
