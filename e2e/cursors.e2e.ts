/** On Windows the pointer is the app's own everywhere, unless Settings says otherwise (docs/ui-chrome.md U15). */
import { expect, test, type Page } from '@playwright/test';

const VIEWS = ['today', 'table', 'graph', 'kanban', 'calendar', 'schedule', 'diary', 'swimlane', 'analytics', 'stack', 'agent'];
test.use({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36' });


/** What shows the system's pointer, and which of the app's are in use. */
const pointers = (page: Page) =>
  page.evaluate(() => {
    const system = new Set<string>();
    const own = new Set<string>();
    for (const e of document.querySelectorAll('body, body *')) {
      const c = getComputedStyle(e).cursor;
      if (c.startsWith('url(')) own.add(c.split(' ').pop()!);
      else system.add(`${e.tagName} ${e.getAttribute('class') ?? ''} ${c}`.slice(0, 120));
    }
    return { system: [...system], own: [...own] };
  });

test('the pointer is the app’s own in every view and in Settings; the system’s can be had back', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 832 });
  await page.addInitScript(
    (p) => localStorage.getItem('certain.appPrefs.v1') ?? localStorage.setItem('certain.appPrefs.v1', JSON.stringify(p)),
    { onboarded: true, language: 'zh', theme: 'light', look: 'pi', modules: { views: VIEWS }, extras: [], gamification: false },
  );
  await page.goto('/');
  await page.locator('nav[data-views]').waitFor();
  const tabs = page.locator('nav[data-views] button');
  const used = new Set<string>();
  for (let i = 0; i < (await tabs.count()); i++) {
    await tabs.nth(i).click();
    await page.waitForTimeout(250);
    const { system, own } = await pointers(page);
    expect(system).toEqual([]);
    own.forEach((c) => used.add(c));
  }
  for (const name of ['default', 'text', 'pointer', 'grab']) expect([...used]).toContain(name);

  await page.reload(); // the last tab opens the list of features
  await page.locator('[data-open-settings]').click();
  await page.locator('[data-settings-page=looks]').click();
  await page.getByText('鼠标指针').waitFor();
  expect((await pointers(page)).system).toEqual([]);
  await page.getByRole('radiogroup').getByText('跟随系统').last().click();
  expect((await pointers(page)).own).toEqual([]);
  await page.reload();
  await page.locator('nav[data-views]').waitFor();
  expect((await pointers(page)).own).toEqual([]);
});
