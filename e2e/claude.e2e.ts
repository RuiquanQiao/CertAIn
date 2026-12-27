/** The assistant on the user's own Claude Code: choosing it, a turn with a
 *  tool call, switching to the API. The desktop shell and `claude` are stood in
 *  for by a script that speaks Claude Code's protocol. */
import { expect, test } from '@playwright/test';
import { FIRST_REPLY, open, READY, toAgent } from './fakeClaude';

test('Claude Code answers, its tool call becomes a proposal, and the API is one click away', async ({ page }) => {
  await open(page, READY);
  await toAgent(page, /AI/);
  const pick = page.locator('[data-model-menu]');
  await expect(pick).toHaveText('Claude');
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
  await page.getByRole('menuitemradio').last().click();
  await expect(pick).not.toHaveText('Claude');
  await page.reload();
  await page.locator('aside').waitFor();
  await toAgent(page, /AI/);
  await expect(pick).not.toHaveText('Claude');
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
      await box.locator('[data-ai-source=claude]').click();
      await box.scrollIntoViewIfNeeded();
      await expect(box).toContainText(
        { ready: lang === 'zh' ? '已登录，Max 订阅' : 'Signed in, Max plan', loggedOut: lang === 'zh' ? '未登录' : 'Not signed in', missing: lang === 'zh' ? '未安装' : 'Not installed' }[name]!,
      );
      const over = await box.evaluate((el) =>
        [el, ...el.querySelectorAll<HTMLElement>('*')].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline').map((e) => e.textContent));
      expect(over).toEqual([]);
      await page.screenshot({ path: `.cache/playwright/ai-${name}-${lang}.png` });
      if (name === 'ready') {
        await box.getByRole('combobox').click();
        await page.getByRole('option', { name: 'Sonnet' }).click();
        await expect(box.getByRole('combobox')).toHaveText('Sonnet');
      }
    });
