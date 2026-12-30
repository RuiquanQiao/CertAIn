import { expect, test, type Page } from '@playwright/test';
import { FIRST_REPLY, open, toAgent, type Status } from './fakeClaude';
import { misfits } from './fit';

/** Signing in to Claude from inside the app. The browser's part is stood in
 *  for (`loginEnds`); the real command is checked on the bench copy. */
const OUT: Status = { installed: true, loggedIn: false, plan: null };
const w = (page: Page, f: string) => page.evaluate(f);

async function chat(page: Page, lang: 'zh' | 'en', status = OUT, more: Record<string, unknown> = {}) {
  await page.addInitScript(() => localStorage.setItem('certain.ai.source', 'claude'));
  await open(page, { ...status }, lang);
  await page.evaluate((more) => {
    const p = JSON.parse(localStorage.getItem('certain.appPrefs.v1')!);
    localStorage.setItem('certain.appPrefs.v1', JSON.stringify({ ...p, ...more, chat: { ...p.chat, open: true, place: 'left', paged: true } }));
  }, more);
  await page.reload();
  const notice = page.locator('[data-chat-unavailable]');
  await expect(notice).toBeVisible();
  return notice;
}
/** On screen from edge to edge, with nothing over it. */
const whole = (page: Page) =>
  page.locator('[data-chat-unavailable]').evaluate((el) => {
    const r = el.getBoundingClientRect();
    return [r.top + 4, (r.top + r.bottom) / 2, r.bottom - 4].every((y) => [r.left + 8, r.right - 8].every((x) => el.contains(document.elementFromPoint(x, y))));
  });

for (const lang of ['zh', 'en'] as const)
  for (const [width, height] of [[1333, 712], [880, 560]] as const)
    test(`the notice is never covered, in every state, ${lang}, ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      const notice = await chat(page, lang, OUT, { typeface: 'mono', look: 'notion' });
      const check = async (name: string) => {
        await page.screenshot({ path: `.cache/playwright/signin-${name}-${lang}-${width}.png` });
        expect(await whole(page), name).toBe(true);
        expect(await misfits(page), name).toEqual([]);
        // The words above it can still be read.
        expect(await page.locator('[data-chat-welcome] h1').isVisible()).toBe(true);
      };
      await check('out');
      await notice.locator('[data-claude-sign-in]').click();
      await expect(notice.locator('[data-claude-sign-in]')).toHaveCount(0);
      await check('waiting');
      await w(page, `loginEnds('Login failed: ' + 'https://example.com/a-very-long-address-without-any-break'.repeat(4))`);
      await expect(notice).toContainText('example.com');
      await expect(notice).not.toContainText('Login failed');
      await check('failed');
    });

test('one click signs in; what was written stays and is answered', async ({ page }) => {
  const notice = await chat(page, 'zh');
  const box = page.locator('textarea').last();
  await box.fill('我不知道接下来该做什么');
  await box.press('Enter'); // nobody to answer yet: to the button
  await expect(notice.locator('[data-claude-sign-in]')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(notice).toContainText('已在浏览器中打开');
  await w(page, 'loginEnds()');
  await expect(notice).toHaveCount(0);
  await expect(box).toHaveValue('我不知道接下来该做什么');
  await expect(box).toBeFocused();
  await w(page, `window.script = () => ({ text: '听见了。' })`);
  await box.press('Enter');
  await expect(page.getByText('听见了。')).toBeVisible(FIRST_REPLY);
});

test('called off, opened again, and a late end of the first one changes nothing', async ({ page }) => {
  const notice = await chat(page, 'zh');
  await notice.getByRole('button', { name: '登录 Claude' }).click();
  await w(page, 'window.first = loginEnds');
  await notice.getByRole('button', { name: '重新打开页面' }).click();
  await expect.poll(() => w(page, 'logins.length')).toBe(2);
  expect(await w(page, 'stopped')).toBe(1);
  await w(page, `first('cancelled')`);
  await expect(notice).toContainText('已在浏览器中打开');
  await notice.getByRole('button', { name: '取消' }).click();
  await expect(notice.getByRole('button', { name: '登录 Claude' })).toBeVisible();
  expect(await w(page, 'stopped')).toBe(2);
});

test('no AI set up at all: signing in is offered first, and chosen by doing it', async ({ page }) => {
  await page.route('**/src/lib/ai/api.ts*', async (r) => {
    const res = await r.fetch();
    await r.fulfill({ response: res, body: (await res.text()).replace(/test-key/g, '') });
  });
  await open(page, { ...OUT });
  await toAgent(page);
  const notice = page.locator('[data-chat-unavailable]');
  await notice.getByRole('button', { name: '登录 Claude' }).click();
  await w(page, 'loginEnds()');
  await expect(notice).toHaveCount(0);
  expect(await w(page, `localStorage.getItem('certain.ai.source')`)).toBe('claude');
});

test('a sign-in that stopped working: the reply says so and the button is there', async ({ page }) => {
  const notice = page.locator('[data-chat-unavailable]');
  await page.addInitScript(() => localStorage.setItem('certain.ai.source', 'claude'));
  await open(page, { installed: true, loggedIn: true, plan: 'pro' });
  // The process ends its answer the way Claude Code does when refused.
  await page.evaluate(() => {
    const t = (window as any).__TAURI_INTERNALS__;
    const real = t.invoke;
    let line: (o: unknown) => void;
    t.invoke = async (cmd: string, a: any) => {
      if (cmd === 'claude_start') line = (o) => a.onEvent.onmessage({ kind: 'line', text: JSON.stringify(o) });
      if (cmd === 'claude_send') return JSON.parse(a.line).type === 'user' ? line({ type: 'result', subtype: 'success', is_error: true, result: 'Please run /login' }) : null;
      return real(cmd, a);
    };
  });
  await toAgent(page);
  await page.locator('textarea').last().fill('你好');
  await page.locator('textarea').last().press('Enter');
  await expect(page.getByText(/Claude 登录已失效/)).toBeVisible(FIRST_REPLY);
  await expect(notice.getByRole('button', { name: '登录 Claude' })).toBeVisible();
  // A look at the stored sign-in does not take the button away again.
  await page.locator('[data-ai-menu=run]').click();
  await page.keyboard.press('Escape');
  await expect(notice.getByRole('button', { name: '登录 Claude' })).toBeVisible();
});
