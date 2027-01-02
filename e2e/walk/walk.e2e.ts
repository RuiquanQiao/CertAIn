import { writeFileSync } from 'node:fs';
import { test } from '@playwright/test';
import { LIBRARY, OUT, openCopy } from './library';

test.skip(!LIBRARY || !OUT, 'WALK_LIBRARY and WALK_OUT are not set');

test('every page, with a copy of a real library', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await openCopy(page);
  const only = process.env.WALK_VIEW;
  for (const v of await page.locator('nav[data-views] [data-view]').evaluateAll((l) => l.map((e) => (e as HTMLElement).dataset.view!))) {
    if (only && v !== only) continue;
    await page.locator(`nav[data-views] [data-view="${v}"]`).click();
    await page.waitForTimeout(1200);
    await page.screenshot({ path: `${OUT}/walk-${v}.png` });
    if (v === 'agent') for (const s of await page.locator('[data-assistant-tab]').evaluateAll((l) => l.map((e) => (e as HTMLElement).dataset.assistantTab!))) {
      await page.locator(`[data-assistant-tab="${s}"]`).click();
      await page.waitForTimeout(500);
      await page.screenshot({ path: `${OUT}/walk-agent-${s}.png` });
    }
  }
});

test('the assistant\'s own pages, with a copy of a real library', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 1600 });
  await openCopy(page);
  await page.locator('[data-chat-toggle]').click();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${OUT}/walk-assistant.png` });
  const tabs = page.locator('[role="tab"]');
  for (let i = 0; i < (await tabs.count()); i++) {
    await tabs.nth(i).click();
    await page.waitForTimeout(700);
    await page.screenshot({ path: `${OUT}/walk-assistant-${i}.png` });
  }
});

/** The assistant left to itself for some minutes, as when the app has just been
 *  opened: what it makes of a real plan. Costs usage, so only with WALK_LIVE. */
test('left to itself', async ({ page }) => {
  test.skip(!process.env.WALK_LIVE, 'WALK_LIVE is not set');
  test.setTimeout(480_000);
  await page.setViewportSize({ width: 1440, height: 1600 });
  const log: string[] = [];
  page.on('console', (m) => m.type() === 'warning' && log.push(m.text().slice(0, 300)));
  await openCopy(page, true);
  await page.locator('[data-view="today"]').click();
  await page.waitForTimeout(Number(process.env.WALK_LIVE) * 1000);
  const state = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((ok) => {
      const r = indexedDB.open('certain');
      r.onsuccess = () => ok(r.result);
    });
    const all = (t: string) => new Promise<any[]>((ok) => {
      const r = db.transaction(t).objectStore(t).getAll();
      r.onsuccess = () => ok(r.result);
    });
    return { tasks: await all('tasks'), relations: await all('relations'), kv: await all('kv') };
  });
  writeFileSync(`${OUT}/after.json`, JSON.stringify({ ...state, log }, null, 1));
  await page.screenshot({ path: `${OUT}/live-today.png`, fullPage: true });
  await page.locator('[data-chat-toggle]').click();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${OUT}/live-talk.png` });
});
