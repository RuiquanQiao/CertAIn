/** Choosing a style changes the font of everything on screen; Settings can then change it alone. */
import { expect, test } from '@playwright/test';

test('the font comes with the style, and can still be chosen separately', async ({ page }) => {
  // `font` is the setting as it was stored before 2026-12-29, when it overrode every style.
  await page.addInitScript(() => {
    if (localStorage.getItem('certain.appPrefs.v1')) return;
    localStorage.setItem('certain.appPrefs.v1', JSON.stringify({ onboarded: true, language: 'zh', theme: 'light', font: 'mono', look: 'notion', modules: { views: ['table', 'agent'] } }));
  });
  await page.goto('/');
  await page.locator('[data-open-settings]').click();
  for (const tab of await page.locator('[data-settings-page]').all()) {
    await tab.click();
    if (await page.locator('[data-look-choice]').count()) break;
  }
  const fonts = () => page.evaluate(() => {
    const of = (s: string) => getComputedStyle(document.querySelector(s)!).fontFamily;
    return [of('body'), of('nav[data-views] button'), of('[data-open-settings]')];
  });
  const seen = new Set<string>();
  for (const look of ['certain', 'pi', 'notion', 'linear']) {
    await page.locator(`[data-look-choice=${look}]`).click();
    const f = await fonts();
    expect(new Set(f).size).toBe(1);
    expect(f[0]).not.toMatch(/mono/i);
    seen.add(f[0]!);
  }
  expect(seen.size).toBe(4);
  await page.getByText('等宽', { exact: true }).click();
  expect((await fonts()).every((f) => /mono/i.test(f))).toBe(true);
  // A style chosen after that brings its own font again.
  await page.locator('[data-look-choice=pi]').click();
  expect((await fonts())[0]).not.toMatch(/mono/i);
});
