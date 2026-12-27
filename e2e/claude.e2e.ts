/** The assistant on the user's own Claude Code: choosing it, a turn with a
 *  tool call, switching to the API. The desktop shell and `claude` are stood in
 *  for by a script that speaks Claude Code's protocol. */
import { expect, test } from '@playwright/test';
import { fakeApi, FIRST_REPLY, open, READY, toAgent } from './fakeClaude';

test('Claude Code answers, its tool call becomes a proposal, and the API is one click away', async ({ page }) => {
  await open(page, READY);
  await toAgent(page, /AI/);
  const pick = page.locator('[data-model-menu]');
  await expect(pick).toHaveText('Claude Code');
  await page.locator('textarea').last().fill('帮我建一个写周报的任务');
  await page.locator('textarea').last().press('Enter');
  await expect(page.getByText('已提议新建「写周报」。')).toBeVisible(FIRST_REPLY);
  await expect(page.getByText('先看一看。')).toHaveCount(0);
  await expect(page.getByText('建议的改动（1）')).toBeVisible();
  await page.screenshot({ path: '.cache/playwright/chat-proposal.png' });
  const w = await page.evaluate(() => ({ sent: (window as any).sent, start: (window as any).startedWith, stopped: (window as any).stopped }));
  expect(w.start).toEqual({ model: '', effort: '', web: true });
  expect(w.stopped).toBe(1);
  expect(w.sent[0].request.systemPrompt).toContain('CertAIn');
  expect(JSON.stringify(w.sent[1])).toContain('帮我建一个写周报的任务');

  await pick.click();
  await page.getByRole('radio', { name: /DeepSeek API/ }).click();
  await expect(pick).toHaveText('DeepSeekV4.1 Flash');
  await page.reload();
  await page.locator('aside').waitFor();
  await toAgent(page, /AI/);
  await expect(pick).toHaveText('DeepSeekV4.1 Flash');
});

test('the switch: the service first, then only the settings of that service', async ({ page }) => {
  await open(page, READY);
  const asked: any[] = [];
  await fakeApi(page, asked, [{ id: 'deepseek-v5', name: 'DeepSeek-V5' }]);
  await toAgent(page, /AI/);
  const pick = page.locator('[data-model-menu]');
  await pick.click();
  const menu = page.getByRole('dialog', { name: 'AI 服务' });
  const service = menu.getByRole('radiogroup', { name: '服务' });
  await expect(service.getByRole('radio')).toHaveCount(2);
  await expect(service.getByRole('radio', { name: /Claude Code/ })).toBeChecked();
  await expect(menu.getByRole('radio', { name: 'Sonnet' })).toBeVisible();
  await expect(menu.getByRole('radio', { name: /V4 Pro/ })).toBeHidden();
  await page.screenshot({ path: '.cache/playwright/switch-claude.png' });

  // Switching keeps the menu open, and in place under the pointer.
  const before = (await service.boundingBox())!;
  await service.getByRole('radio', { name: /DeepSeek API/ }).click();
  await expect(menu.getByRole('radio', { name: /V4 Pro/ })).toBeVisible();
  await expect(menu.getByRole('radio', { name: 'Sonnet' })).toBeHidden();
  expect((await service.boundingBox())!.y).toBeCloseTo(before.y, 0);
  await menu.getByRole('radio', { name: /V4 Pro/ }).click();
  await menu.getByRole('radio', { name: '最高' }).click();
  await expect(pick).toHaveText('DeepSeekV4 Pro最高');
  await page.screenshot({ path: '.cache/playwright/switch-api.png' });
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await page.locator('textarea').last().fill('你好');
  await page.locator('textarea').last().press('Enter');
  await expect(page.getByText('API 已回答：deepseek-v4-pro')).toBeVisible(FIRST_REPLY);
  expect(asked[0]).toMatchObject({ model: 'deepseek-v4-pro', reasoning_effort: 'max' });

  // A model that takes no effort has no such setting; the arrow keys choose.
  await pick.click();
  await menu.getByRole('radio', { name: /V4 Pro/ }).focus();
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('radio', { name: 'V5' })).toBeFocused();
  await expect(pick).toHaveText('DeepSeekV5');
  await expect(menu.getByRole('radiogroup')).toHaveCount(2);
  // Picked from the service's list, it still counts after a restart.
  await page.reload();
  await page.locator('aside').waitFor();
  await toAgent(page, /AI/);
  await expect(pick).toHaveText('DeepSeekV5');
});

test('stopping ends the process', async ({ page }) => {
  await open(page, READY);
  await page.evaluate(() => ((window as any).hang = true));
  await toAgent(page, /AI/);
  await page.locator('textarea').last().fill('你好');
  await page.locator('textarea').last().press('Enter');
  await expect(page.getByText('先看一看。')).toBeVisible(FIRST_REPLY);
  await page.getByRole('button', { name: /停止生成/ }).first().click();
  await expect.poll(() => page.evaluate(() => (window as any).stopped)).toBe(1);
});

for (const lang of ['zh', 'en'] as const)
  for (const [name, status] of Object.entries({
    ready: READY,
    loggedOut: { installed: true, loggedIn: false, plan: null },
    missing: { installed: false, loggedIn: false, plan: null },
  }))
    test(`settings, ${name}, ${lang}`, async ({ page }) => {
      await page.setViewportSize({ width: 880, height: 560 });
      await open(page, status, lang);
      await page.getByRole('button', { name: lang === 'zh' ? '设置' : 'Settings', exact: true }).click();
      const box = page.locator('[data-ai-section]');
      await box.getByRole('radio', { name: /Claude Code/ }).click();
      await box.scrollIntoViewIfNeeded();
      await expect(box).toContainText(
        { ready: lang === 'zh' ? '已登录，Max 订阅' : 'Signed in, Max plan', loggedOut: lang === 'zh' ? '未登录' : 'Not signed in', missing: lang === 'zh' ? '未安装' : 'Not installed' }[name]!,
      );
      const over = await box.evaluate((el) =>
        [el, ...el.querySelectorAll<HTMLElement>('*')].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline').map((e) => e.textContent));
      expect(over).toEqual([]);
      await page.screenshot({ path: `.cache/playwright/ai-${name}-${lang}.png` });
      if (name === 'ready') {
        await box.getByRole('radio', { name: 'Sonnet' }).click();
        await expect(box.getByRole('radio', { name: 'Sonnet' })).toBeChecked();
        await box.getByRole('radio', { name: /DeepSeek API/ }).click();
        await box.getByRole('radio', { name: /V4 Pro/ }).click();
        await box.scrollIntoViewIfNeeded();
        await page.screenshot({ path: `.cache/playwright/ai-api-${lang}.png` });
      }
    });

for (const theme of ['light', 'dark'] as const)
  for (const lang of ['zh', 'en'] as const)
    test(`the switch fits a small window, ${theme}, ${lang}`, async ({ page }) => {
      await page.setViewportSize({ width: 880, height: 560 });
      await open(page, READY, lang);
      await fakeApi(page, [], [{ id: 'long', name: 'An-extraordinarily-long-model-name-without-any-end-2026-12-28-preview', input_modalities: ['text', 'image'] }]);
      await page.evaluate((theme) => {
        const p = JSON.parse(localStorage.getItem('certain.appPrefs.v1')!);
        localStorage.setItem('certain.appPrefs.v1', JSON.stringify({ ...p, theme }));
      }, theme);
      await page.reload();
      await toAgent(page, lang === 'zh' ? /AI 助手/ : /Agent/);
      // The floating window is the narrowest place the button has to fit.
      await page.getByRole('button', { name: lang === 'zh' ? '缩小为悬浮框' : /float/i }).click();
      await page.locator('[data-model-menu]').click();
      const menu = page.getByRole('dialog');
      await menu.getByRole('radio', { name: /DeepSeek API/ }).click();
      await menu.getByRole('radio', { name: /extraordinarily/ }).click();
      await page.screenshot({ path: `.cache/playwright/switch-small-${theme}-${lang}.png` });
      const out = await page.evaluate(() => {
        const menu = document.querySelector('[role=dialog]')!;
        const box = menu.getBoundingClientRect();
        const pick = document.querySelector('[data-model-menu]')!.getBoundingClientRect();
        return { inside: box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight, sideways: menu.scrollWidth > menu.clientWidth, pick: pick.width > 120 && pick.right <= document.querySelector('[data-chat-composer]')!.getBoundingClientRect().right, page: document.documentElement.scrollWidth > innerWidth };
      });
      expect(out).toEqual({ inside: true, sideways: false, pick: true, page: false });
    });
