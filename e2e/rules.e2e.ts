/** Settings → AI rules: the user's own requirements (docs/ai-agent.md 2.11). */
import { expect, test, type Page } from '@playwright/test';
import { misfits } from './fit';

const LONG = '学习类任务按教材章节拆分，每章一个任务，并注明页码范围和对应的习题编号'.repeat(4);
const stored = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('certain.agentRules.v1') ?? '[]').map((r: { text: string }) => r.text) as string[]);

for (const lang of ['zh', 'en'] as const)
  test(`requirements can be added, changed and deleted, and are kept · ${lang}`, async ({ page }) => {
    await page.addInitScript((lang) => {
      if (!localStorage.getItem('certain.appPrefs.v1')) localStorage.setItem('certain.appPrefs.v1', JSON.stringify({ onboarded: true, language: lang, theme: 'light' }));
    }, lang);
    const open = async () => {
      await page.locator('[data-open-settings]').click();
      await page.locator('[data-settings-page=rules]').click();
    };
    await page.goto('/');
    await open();
    const fields = page.locator('[data-rules] textarea');
    await fields.last().fill('甲');
    await fields.last().press('Enter');
    await fields.last().fill(LONG); // left without Enter: still kept
    await page.locator('[data-rules] h3').first().click();
    expect(await stored(page)).toEqual(['甲', LONG]);
    await fields.first().fill('乙');
    await fields.first().press('Enter');
    expect(await stored(page)).toEqual(['乙', LONG]);
    for (const [w, h] of [[1280, 800], [880, 560]] as const) {
      await page.setViewportSize({ width: w, height: h });
      expect(await misfits(page)).toEqual([]);
      // All of a long one can be read.
      expect(await fields.nth(1).evaluate((e) => e.scrollHeight - e.clientHeight)).toBeLessThanOrEqual(1);
    }
    // One that sets a default aside says so in both places, and still does once reworded.
    await page.evaluate((text) => localStorage.setItem('certain.agentRules.v1', JSON.stringify([{ text: '乙' }, { text, over: 'results', since: Date.now() }])), LONG);
    await page.reload();
    await open();
    await expect(page.locator('[data-rules] p')).toHaveCount(4);
    await fields.nth(1).fill('照目录拆分');
    await fields.nth(1).press('Enter');
    await expect(page.locator('[data-rules] p')).toHaveCount(4);
    await fields.nth(1).fill(LONG);
    await fields.nth(1).press('Enter');
    expect(await misfits(page)).toEqual([]);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.screenshot({ path: `.cache/playwright/rules-${lang}.png` });
    await page.reload();
    await open();
    await expect(page.locator('[data-rule]')).toHaveCount(2);
    // Deleting while the row is being edited takes one click.
    await fields.first().fill('改了一半');
    await page.locator('[data-rule] button').first().click();
    expect(await stored(page)).toEqual([LONG]);
  });
