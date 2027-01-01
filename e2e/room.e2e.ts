/** The assistant's own page (docs/ai-agent.md 6.1): met first, asking to be
 *  told, with everything of its own beside the conversation. */
import { expect, test, type Page } from '@playwright/test';
import { FIRST_REPLY, open, READY } from './fakeClaude';
import { misfits } from './fit';

const SECTIONS = ['talk', 'brief', 'notes', 'you', 'ways', 'sources', 'how'];
async function start(page: Page, lang: 'zh' | 'en', onboarded: boolean, more: object = {}) {
  await page.addInitScript(([lang, onboarded, more]) => {
    localStorage.getItem('certain.appPrefs.v1') ?? localStorage.setItem('certain.appPrefs.v1', JSON.stringify({ onboarded, language: lang, theme: 'light', look: 'pi', modules: { views: ['today', 'table', 'graph', 'agent'] }, ...(more as object) }));
  }, [lang, onboarded, more] as const);
  await open(page, READY, lang);
}
const finish = (page: Page) => page.waitForFunction(() => ((window as any).finish ? ((window as any).finish(), true) : false), undefined, FIRST_REPLY);
const shot = (page: Page, name: string) => page.screenshot({ path: `.cache/playwright/room-${name}.png` });

for (const lang of ['zh', 'en'] as const) {
  test(`the first time: the assistant is there, asks to be told, and says how it goes (${lang})`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 832 });
    await start(page, lang, false);
    const invite = page.locator('[data-invite]');
    await expect(invite).toBeVisible();
    await expect(page.locator('[data-chat-welcome] [data-how] li')).toHaveCount(3);
    await expect(page.locator('nav[data-views] [data-view]')).toHaveCount(3);
    await page.waitForTimeout(300);
    await shot(page, `first-${lang}`);
    expect(await misfits(page)).toEqual([]);
    // It attends to whoever is speaking.
    const asked = await invite.innerText();
    await page.locator('[data-chat-input]').fill('…');
    await expect(page.locator('[data-presence=listening]')).toBeVisible();
    expect(await invite.innerText()).not.toBe(asked);
    // No gate: any page is one click away.
    await page.locator('[data-view=table]').click();
    await expect(page.locator('[data-view=table]')).toHaveAttribute('aria-current', 'page');
  });

  test(`every part of its page, in a wide and a small window (${lang})`, async ({ page }) => {
    test.setTimeout(90_000);
    await start(page, lang, true, { typeface: lang === 'en' ? 'mono' : 'look' });
    await page.locator('[data-chat-toggle]').click();
    for (const [width, height] of [[1280, 832], [880, 560], [420, 760]] as const) {
      await page.setViewportSize({ width, height });
      for (const k of [...SECTIONS, 'look']) {
        await page.locator(k === 'look' ? '[data-assistant-look]' : `[data-assistant-tab=${k}]`).click();
        await page.waitForTimeout(250);
        expect(await misfits(page), `${k} ${width}`).toEqual([]);
        await shot(page, `${k}-${lang}-${width}`);
      }
    }
    // From the instructions to one of the pages they name.
    await page.locator('[data-assistant-tab=how]').click();
    await page.locator('[data-how-view=today]').click();
    await expect(page.locator('main [data-today-view]')).toBeVisible();
    await page.setViewportSize({ width: 1280, height: 832 });
    await shot(page, `plan-${lang}`);
  });
}

test('the invitation stays once the conversation has begun; it thinks while it answers', async ({ page }) => {
  await start(page, 'zh', true);
  await page.evaluate(() => ((window as any).script = () => ({ text: '好，先说说最急的一件。', wait: true })));
  await page.locator('[data-chat-toggle]').click();
  await page.locator('[data-chat-input]').fill('最近事情很多');
  await page.locator('[data-chat-input]').press('Enter');
  await expect(page.locator('[data-presence=thinking]')).toBeVisible();
  await expect(page.locator('[data-message=live] [data-typing]')).toBeVisible(FIRST_REPLY);
  await shot(page, 'thinking');
  // Looked at something else of its own meanwhile: the answer is announced.
  await page.locator('[data-assistant-tab=brief]').click();
  await finish(page);
  await expect(page.locator('[data-assistant-tab=talk] [data-chat-news]')).toHaveText('1');
  await page.locator('[data-assistant-tab=talk]').click();
  await expect(page.locator('[data-message=assistant]')).toContainText('先说说最急的一件');
  await expect(page.locator('[data-presence=calm] [data-invite]')).toContainText('告诉我');
  await shot(page, 'after');
});
