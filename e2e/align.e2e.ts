/** Rows of every list line up (align.ts), on every page and in Settings. */
import { expect, test, type Page } from '@playwright/test';
import { misaligned } from './align';
import { seed } from './seed';

test.use({ trace: 'off', screenshot: 'off' });
const VIEWS = ['today', 'checklist', 'table', 'calendar', 'kanban', 'graph', 'swimlane', 'stack', 'timeline', 'timeBlocks', 'schedule', 'diary', 'analytics', 'desk'];

async function start(page: Page, view: string, prefs: object) {
  await page.addInitScript(([view, prefs]) => {
    if (localStorage.getItem('certain.appPrefs.v1')) return;
    localStorage.setItem('certain.appPrefs.v1', JSON.stringify({ onboarded: true, theme: 'light', gamification: true, extras: ['timer', 'estimate', 'pace', 'journal', 'usage', 'game'], modules: { views: [view, 'agent'] }, ...(prefs as object) }));
  }, [view, prefs] as const);
  await page.goto('/');
  await seed(page);
  await page.reload();
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(500);
}

for (const [name, prefs] of [['en notion', { language: 'en', look: 'notion' }], ['zh mono large', { language: 'zh', look: 'pi', typeface: 'mono', fontSize: 'lg' }]] as const) {
  for (const view of VIEWS) test(`${view} · ${name}: rows line up`, async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await start(page, view, prefs);
    // Some games judged, so chosen and unchosen buttons are compared too.
    for (const b of (await page.locator('[data-game-row] .data-verdict').all()).filter((_, i) => i % 7 === 0)) await b.click();
    const found = new Set(await misaligned(page));
    await page.setViewportSize({ width: 1000, height: 800 });
    await page.waitForTimeout(400);
    for (const f of await misaligned(page)) found.add(f);
    expect([...found]).toEqual([]);
  });
  test(`settings, history and menus · ${name}: rows line up`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await start(page, 'table', prefs);
    const found: string[] = [];
    await page.locator('[data-open-settings]').click();
    for (const tab of await page.locator('[data-settings-page]').all()) {
      await tab.click();
      await page.waitForTimeout(200);
      for (const f of await misaligned(page, '[data-settings]')) found.push(`[${await tab.getAttribute('data-settings-page')}] ${f}`);
    }
    expect(found).toEqual([]);
  });
}
