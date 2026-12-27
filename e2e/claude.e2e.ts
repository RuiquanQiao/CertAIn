/** The assistant on the user's own Claude Code: choosing it, a turn with a
 *  tool call, switching to the API. The desktop shell and `claude` are stood in
 *  for by a script that speaks Claude Code's protocol. */
import { expect, test, type Page } from '@playwright/test';

type Status = { installed: boolean; loggedIn: boolean; plan: string | null };

async function open(page: Page, status: Status, lang: 'zh' | 'en' = 'zh') {
  await page.addInitScript(({ status, lang }) => {
    if (!localStorage.getItem('certain.appPrefs.v1'))
      localStorage.setItem('certain.appPrefs.v1', JSON.stringify({ onboarded: true, language: lang, modules: { views: ['table', 'agent'] } }));
    const w = window as unknown as Record<string, any>;
    const cbs: Record<number, (m: unknown) => void> = {};
    let n = 0;
    let emit: (o: unknown) => void = () => {};
    w.isTauri = true;
    w.sent = [];
    w.stopped = 0;
    w.__TAURI_INTERNALS__ = {
      transformCallback: (cb: (m: unknown) => void) => ((cbs[++n] = cb), n),
      unregisterCallback: () => {},
      invoke: async (cmd: string, a: any) => {
        if (cmd === 'library_home') return 'D:\\Docs';
        if (cmd === 'library_read') return null;
        if (cmd.startsWith('library_')) return null;
        if (cmd === 'claude_status') return status;
        if (cmd === 'claude_start') {
          w.startedWith = { model: a.model, web: a.web };
          let i = 0;
          emit = (o) => cbs[a.onEvent.id]!({ index: i++, message: { kind: 'line', text: JSON.stringify(o) } });
          return null;
        }
        if (cmd === 'claude_stop') return void w.stopped++;
        if (cmd !== 'claude_send') throw `unexpected ${cmd}`;
        const m = JSON.parse(a.line);
        w.sent.push(m);
        const rpc = (id: number, method: string, params = {}) =>
          emit({ type: 'control_request', request_id: `r${id}`, request: { subtype: 'mcp_message', server_name: 'certain', message: { jsonrpc: '2.0', id, method, params } } });
        const say = (text: string) => {
          emit({ type: 'stream_event', event: { type: 'message_start' } });
          for (const ch of text) emit({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: ch } } });
        };
        if (m.type === 'user') {
          say('先看一看。');
          if (!w.hang) rpc(1, 'tools/call', { name: 'create_task', arguments: { title: '写周报', why: '用户要求' } });
        } else if (m.response?.request_id === 'r1') {
          say('已提议新建「写周报」。');
          emit({ type: 'result', subtype: 'success', is_error: false, result: '已提议新建「写周报」。', usage: { input_tokens: 10, cache_read_input_tokens: 90, output_tokens: 5 } });
        }
        return null;
      },
    };
  }, { status, lang });
  await page.goto('/');
  for (let i = 0; i < 3; i++) {
    if (await page.locator('aside').waitFor({ timeout: 10_000 }).then(() => true, () => false)) return;
    await page.reload();
  }
}
const toAgent = (page: Page, name: RegExp) => page.locator('aside').getByRole('button', { name }).first().click();
// The dev server compiles the tool library on its first use, which is slow on a
// busy machine; the packaged app has it ready.
const FIRST_REPLY = { timeout: 40_000 };
const READY: Status = { installed: true, loggedIn: true, plan: 'max' };

test('Claude Code answers, its tool call becomes a proposal, and the API is one click away', async ({ page }) => {
  await open(page, READY);
  await toAgent(page, /AI/);
  const pick = page.locator('[data-ai-switch] [role=combobox]');
  await expect(pick).toHaveText('Claude Code');
  await page.locator('textarea').last().fill('帮我建一个写周报的任务');
  await page.locator('textarea').last().press('Enter');
  await expect(page.getByText('已提议新建「写周报」。')).toBeVisible(FIRST_REPLY);
  await expect(page.getByText('先看一看。')).toHaveCount(0);
  await expect(page.getByText('建议的改动（1）')).toBeVisible();
  const w = await page.evaluate(() => ({ sent: (window as any).sent, start: (window as any).startedWith, stopped: (window as any).stopped }));
  expect(w.start).toEqual({ model: '', web: true });
  expect(w.stopped).toBe(1);
  expect(w.sent[0].request.systemPrompt).toContain('CertAIn');
  expect(JSON.stringify(w.sent[1])).toContain('帮我建一个写周报的任务');

  await pick.click();
  await page.getByRole('option', { name: /^API/ }).click();
  await expect(pick).toHaveText('API');
  await page.reload();
  await page.locator('aside').waitFor();
  await toAgent(page, /AI/);
  await expect(pick).toHaveText('API');
});

test('stopping ends the process', async ({ page }) => {
  await open(page, READY);
  await page.evaluate(() => ((window as any).hang = true));
  await toAgent(page, /AI/);
  await page.locator('textarea').last().fill('你好');
  await page.locator('textarea').last().press('Enter');
  await expect(page.getByText('先看一看。')).toBeVisible(FIRST_REPLY);
  await page.getByRole('button', { name: /停止/ }).first().click();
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
