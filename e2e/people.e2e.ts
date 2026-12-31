/** Every made-up user (people/stages.ts), opened: each view they have switched
 *  on, wide and narrow, must fit, line up and raise no error. */
import { expect, test } from '@playwright/test';
import { misaligned } from './align';
import { misfits } from './fit';
import { buildStage } from './people/build';
import { STAGES } from './people/stages';

test.use({ trace: 'off', screenshot: 'off' });

for (const s of STAGES) {
  test(s.name, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.setViewportSize({ width: 1440, height: 860 });
    await page.goto('/');
    await page.evaluate(async ([dump]) => {
      const [db, prefs] = ['/src/db/dexie-store.ts', '/src/lib/library/prefs.ts'];
      const { loadLibrary } = (await import(/* @vite-ignore */ db!)) as typeof import('../src/db/dexie-store');
      const { readoptLibraryPrefs } = (await import(/* @vite-ignore */ prefs!)) as typeof import('../src/lib/library/prefs');
      // The running app may write a setting of its own between the write and the check.
      for (let i = 0; ; i++) try { await loadLibrary('certain', dump); break; } catch (e) { if (i === 3) throw e; }
      readoptLibraryPrefs();
    }, [buildStage(s, Date.now())] as const);
    await page.reload();
    await page.locator('nav[data-views]').waitFor();
    const found = new Set<string>();
    for (const view of s.views) {
      await page.locator(`[data-view=${view}]`).first().click();
      for (const width of [1440, 1000]) {
        await page.setViewportSize({ width, height: 860 });
        await page.waitForTimeout(350);
        for (const f of await misfits(page)) found.add(`[${view} ${width}] ${f}`);
        for (const f of await misaligned(page)) found.add(`[${view} ${width}] not level: ${f}`);
      }
      if (process.env.PEOPLE_SHOTS) { await page.setViewportSize({ width: 1440, height: Math.max(860, Number(process.env.PEOPLE_SHOTS)) }); await page.waitForTimeout(400); await page.screenshot({ path: `.cache/people/${s.id}-${view}.png` }); }
    }
    if (s.id === 'power-2') {
      // Finished goals said "overdue by 20d" (2026-12-29).
      const card = page.locator('[data-goal-card]').filter({ hasText: 'Tasks 8/8' });
      // The goals are not on the page until they are added to it.
      await page.evaluate(() => localStorage.setItem('certain.analyticsBlocks.v3', JSON.stringify([[{ id: 'c', blocks: [{ id: 'g', kind: 'goals' }] }]])));
      await page.reload();
      await page.locator('[data-view=analytics]').click();
      await expect(card.first()).toContainText('Done');
      await expect(page.locator('main')).not.toContainText('overdue');
      await page.locator('[data-view=swimlane]').click();
      await expect(page.locator('main')).not.toContainText('overdue');
    }
    if (s.id === 'work-2') {
      // The shipped statuses were English in the Chinese interface (2026-12-29).
      await page.locator('[data-view=table]').click();
      await expect(page.locator('main')).toContainText('进行中');
      await expect(page.locator('main')).not.toContainText('Doing');
    }
    expect(errors).toEqual([]);
    expect([...found]).toEqual([]);
  });
}
