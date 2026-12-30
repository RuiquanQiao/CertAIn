import { expect, test } from '@playwright/test';
import type { TaskStore } from '../src/db/store';

/** Work past midnight belongs to both days (2026-12-30): the chart of time by
 *  day gave 23:47–00:23 to the first day whole, 23 minutes short of the card
 *  beside it. */
test('time worked past midnight counts for the day it was worked on', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.clock.setFixedTime(new Date(2026, 11, 30, 17, 0));
  await page.addInitScript(() => {
    if (localStorage.getItem('certain.appPrefs.v1')) return;
    localStorage.setItem('certain.appPrefs.v1', JSON.stringify({ onboarded: true, language: 'zh', theme: 'light', modules: { views: ['analytics', 'agent'] } }));
    localStorage.setItem('certain.analyticsBlocks.v3', JSON.stringify([[{ id: 'c', weight: 1, blocks: [{ id: 'timeHistory', kind: 'timeHistory' }] }]]));
  });
  await page.goto('/');
  await page.evaluate(async () => {
    const url = '/src/db/index.ts';
    const { store } = (await import(/* @vite-ignore */ url)) as { store: TaskStore };
    const t = await store.createTask({ title: '跨零点的任务', status: 'doing' });
    for (const [from, to] of [
      [new Date(2026, 11, 29, 23, 47), new Date(2026, 11, 30, 0, 23)],
      [new Date(2026, 11, 30, 9, 0), new Date(2026, 11, 30, 10, 51)],
    ]) {
      const b = await store.startTimeBlock(t.id);
      await store.updateTimeBlock(b.id, { startedAt: +from!, endedAt: +to! });
    }
  });
  await page.reload();
  await expect(page.getByLabel(/^12\/30.*2h\s?14m/)).toHaveCount(1);
  await expect(page.getByLabel(/^12\/29.*13m/)).toHaveCount(1);
});
