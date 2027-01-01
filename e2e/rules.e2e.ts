/** The assistant's page → Working with you: what the user has asked of it (docs/ai-agent.md 4.2). */
import { expect, test, type Page } from '@playwright/test';
import { misfits } from './fit';
import { misaligned } from './align';

const LONG = '学习类任务按教材章节拆分，每章一个任务，并注明页码范围和对应的习题编号'.repeat(4);
const stored = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('certain.agentRules.v1') ?? '[]').map((r: { text: string }) => r.text) as string[]);

for (const lang of ['zh', 'en'] as const)
  test(`requirements can be added, changed and deleted, and are kept · ${lang}`, async ({ page }) => {
    await page.addInitScript((lang) => {
      if (!localStorage.getItem('certain.appPrefs.v1')) localStorage.setItem('certain.appPrefs.v1', JSON.stringify({ onboarded: true, language: lang, theme: 'light' }));
    }, lang);
    const open = async () => {
      if (!(await page.locator('[data-assistant-page]').count())) await page.locator('[data-chat-toggle], [data-view=agent]').first().click();
      await page.locator('[data-assistant-tab=ways]').click();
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
    await expect(page.locator('[data-rules] [data-over]')).toHaveCount(1);
    await expect(page.locator('[data-replaced]')).toContainText(LONG);
    await fields.nth(1).fill('照目录拆分');
    await fields.nth(1).press('Enter');
    await expect(page.locator('[data-replaced]')).toContainText('照目录拆分');
    await expect(page.locator('[data-rules] [data-over]')).toHaveCount(1);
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

for (const lang of ['zh', 'en'] as const)
  test(`requirements stand by what they are about, each with the words behind it; a change the assistant made can be undone · ${lang}`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1000 });
    await page.addInitScript((lang) => {
      localStorage.setItem('certain.appPrefs.v1', JSON.stringify({ onboarded: true, language: lang, theme: 'light' }));
      localStorage.getItem('certain.agentRules.v1') ?? localStorage.setItem('certain.agentRules.v1', JSON.stringify([
        { text: '先给结论，再说理由', about: 'talk', said: '别绕弯子，先说结果', at: Date.now() }, { text: '相邻的小步骤合成一件', about: 'tasks' }, { text: '周末不提工作' },
      ]));
    }, lang);
    await page.goto('/');
    await page.evaluate(async () => {
      const { store } = await import(/* @vite-ignore */ '/src/db/index.ts' as string);
      await store.setKV('certain.learned.v1', { apart: true, readTo: Date.now(), log: [
        { id: 'a', at: Date.now(), way: true, now: '先给结论，再说理由', said: '别绕弯子，先说结果' },
        { id: 'b', at: Date.now(), now: '养了一只猫', section: '处境', said: '我家的猫' },
      ] });
    });
    await page.reload();
    await page.locator('[data-chat-toggle], [data-view=agent]').first().click();
    await page.locator('[data-assistant-tab=ways]').click();
    await expect(page.locator('[data-aspect]')).toHaveCount(3);
    await expect(page.locator('[data-aspect=talk] [data-said]')).toContainText('别绕弯子');
    await expect(page.locator('[data-learned] li')).toHaveCount(1);
    await page.screenshot({ path: `.cache/playwright/ways-${lang}.png` });
    for (const width of [1280, 520]) {
      await page.setViewportSize({ width, height: 1000 });
      expect(await misfits(page)).toEqual([]);
      expect(await misaligned(page)).toEqual([]);
    }
    await page.locator('[data-learned] button').click();
    expect(await stored(page)).toEqual(['相邻的小步骤合成一件', '周末不提工作']);
    await page.locator('[data-assistant-tab=you]').click();
    await expect(page.locator('[data-learned] li')).toHaveCount(1);
    await expect(page.locator('[data-learned]')).toContainText('养了一只猫');
  });
