/** On Windows no element shows a system hand, crosshair or resize arrow (docs/ui-chrome.md U15). */
import { expect, test } from '@playwright/test';
import { CURSORS } from '../src/lib/cursors';

const VIEWS = ['today', 'table', 'graph', 'kanban', 'calendar', 'schedule', 'swimlane', 'analytics', 'stack', 'agent'];
test.use({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36' });

test('every hand is the app’s own, in every view', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 832 });
  await page.addInitScript(
    (p) => localStorage.setItem('certain.appPrefs.v1', JSON.stringify(p)),
    { onboarded: true, language: 'zh', theme: 'light', look: 'pi', modules: { views: VIEWS }, extras: [], gamification: false },
  );
  await page.goto('/');
  await page.locator('nav[data-views]').waitFor();
  const tabs = page.locator('nav[data-views] button');
  const seen = new Set<string>();
  for (let i = 0; i < (await tabs.count()); i++) {
    await tabs.nth(i).click();
    await page.waitForTimeout(250);
    const found = await page.evaluate(() => [...document.querySelectorAll('*')].map((e) => getComputedStyle(e).cursor));
    for (const c of found) seen.add(c);
  }
  const names = Object.keys(CURSORS);
  expect([...seen].filter((c) => names.includes(c))).toEqual([]);
  for (const name of ['pointer', 'grab']) expect([...seen].some((c) => c.startsWith('url(') && c.endsWith(` ${name}`)), name).toBe(true);
});
