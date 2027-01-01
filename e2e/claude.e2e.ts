/** The assistant on the user's own Claude Code: choosing it, a turn with a
 *  tool call, switching to the API. The desktop shell and `claude` are stood in
 *  for by a script that speaks Claude Code's protocol. */
import { misfits } from './fit';
import { expect, test } from '@playwright/test';
import { fakeApi, fakeService, FIRST_REPLY, open, READY, toAgent, toFloat } from './fakeClaude';

test('Claude Code answers, its tool call becomes a proposal, and the API is one click away', async ({ page }) => {
  await open(page, READY);
  await toAgent(page, /AI/);
  const run = page.locator('[data-ai-menu=run]');
  const model = page.locator('[data-ai-menu=model]');
  await expect(run).toHaveAccessibleName('运行方式: Claude Code');
  await expect(model).toHaveText('Opus 5.6中');
  await page.locator('textarea').last().fill('帮我建一个写周报的任务');
  await page.locator('textarea').last().press('Enter');
  await expect(page.getByText('已提议新建「写周报」。')).toBeVisible(FIRST_REPLY);
  await expect(page.getByText('先看一看。')).toHaveCount(0);
  await expect(page.getByText('建议的改动（1）')).toBeVisible();
  await page.screenshot({ path: '.cache/playwright/chat-proposal.png' });
  const w = await page.evaluate(() => ({ sent: (window as any).sent, start: (window as any).startedWith, stopped: (window as any).stopped }));
  expect(w.start).toEqual({ model: 'opus', effort: 'medium', web: true });
  expect(w.stopped).toBe(1);
  expect(w.sent[0].request.systemPrompt).toContain('CertAIn');
  expect(JSON.stringify(w.sent[1])).toContain('帮我建一个写周报的任务');

  await run.click();
  await page.getByRole('radio', { name: /^API/ }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(run).toHaveAccessibleName('运行方式: API');
  await expect(model).toHaveText('V4.1 Flash');
  await page.reload();
  await page.locator('nav[data-views]').waitFor();
  await toAgent(page, /AI/);
  await expect(run).toHaveAccessibleName('运行方式: API');
  await expect(model).toHaveText('V4.1 Flash');
});

test('what runs and the model are two buttons; models are grouped by service', async ({ page }) => {
  await open(page, READY);
  const asked: any[] = [];
  await fakeApi(page, asked);
  await fakeService(page, 'api.moonshot.cn', ['kimi-k3', 'kimi-k3-mini', 'moonshot-v1-embedding'], asked);
  await page.evaluate(() => {
    localStorage.setItem('certain.ai.source', 'api');
    localStorage.setItem('certain.ai.providers', JSON.stringify([{ id: 'k1', name: 'Kimi', url: 'https://api.moonshot.cn/v1', preset: 'moonshot' }]));
    localStorage.setItem('test.secrets', JSON.stringify({ k1: 'good' }));
  });
  await page.reload();
  await toAgent(page, /AI/);
  const model = page.locator('[data-ai-menu=model]');
  await page.locator('[data-ai-menu=run]').click();
  await expect(page.getByRole('dialog', { name: '运行方式' }).getByRole('radio')).toHaveText([/Claude Code.*Max 订阅/, /API.*DeepSeek、Kimi/]);
  await page.screenshot({ path: '.cache/playwright/menu-run.png' });
  await page.keyboard.press('Escape');
  await model.click();
  const menu = page.getByRole('dialog', { name: '模型' });
  // No service step: every model is here, under its service; the ones that
  // cannot chat are left out.
  await expect(menu.getByRole('radiogroup', { name: '模型' }).getByRole('radio')).toHaveText([/V4.1 Flash/, /V4 Pro/, 'kimi-k3', 'kimi-k3-mini']);
  await menu.getByRole('radio', { name: /V4 Pro/ }).click();
  await menu.getByRole('radio', { name: '最高' }).click();
  await expect(model).toHaveText('V4 Pro最高');
  await page.screenshot({ path: '.cache/playwright/menu-model.png' });
  // A service that takes no effort has no such setting. The arrow keys cross groups.
  await menu.getByRole('radio', { name: /V4 Pro/ }).focus();
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('radio', { name: 'kimi-k3', exact: true })).toBeFocused();
  await expect(menu.getByRole('radiogroup')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await page.locator('textarea').last().fill('你好');
  await page.locator('textarea').last().press('Enter');
  await expect(page.getByText('api.moonshot.cn 已回答')).toBeVisible(FIRST_REPLY);
  expect(asked[0].model).toBe('kimi-k3');
  // Another service mid-conversation; the conversation goes along.
  await model.click();
  await menu.getByRole('radio', { name: /V4 Pro/ }).click();
  await page.keyboard.press('Escape');
  await page.locator('textarea').last().fill('再见');
  await page.locator('textarea').last().press('Enter');
  await expect(page.getByText('API 已回答：deepseek-v4-pro')).toBeVisible();
  expect(asked[1]).toMatchObject({ model: 'deepseek-v4-pro', reasoning_effort: 'max' });
  expect(JSON.stringify(asked[1].messages)).toContain('api.moonshot.cn 已回答');
  await page.reload();
  await toAgent(page, /AI/);
  await expect(model).toHaveText('V4 Pro最高');
});

test('services: add, a wrong key, edit, delete; many models are searched', async ({ page }) => {
  await open(page, READY);
  await fakeService(page, 'api.openai.com', [...Array.from({ length: 60 }, (_, i) => `gpt-test-${i}`), 'text-embedding-3', 'whisper-1']);
  await page.evaluate(() => localStorage.setItem('certain.ai.source', 'api'));
  await page.reload();
  await toAgent(page, /AI/);
  const model = page.locator('[data-ai-menu=model]');
  await model.click();
  await page.getByRole('button', { name: '管理 API 服务商' }).click();
  const box = page.locator('[data-api-providers]');
  await expect(box).toBeInViewport();
  await expect(box.locator('[data-provider=DeepSeek]')).toContainText('2 个可用模型');
  await box.getByRole('button', { name: '添加服务商' }).click();
  const form = box.locator('[data-provider-form]');
  await form.getByRole('combobox').click();
  await page.getByRole('option', { name: 'OpenAI', exact: true }).click();
  await expect(form.getByLabel('接口地址')).toHaveValue('https://api.openai.com/v1');
  await form.getByRole('button', { name: '测试并保存' }).click();
  await expect(form.getByRole('alert')).toHaveText('请填写 API 密钥');
  await form.getByLabel('API 密钥').fill('bad');
  await form.getByRole('button', { name: '测试并保存' }).click();
  await expect(form.getByRole('alert')).toContainText('OpenAI 拒绝了 API 密钥');
  await form.scrollIntoViewIfNeeded();
  await page.screenshot({ path: '.cache/playwright/provider-form.png' });
  await form.getByLabel('API 密钥').fill('good');
  await form.getByLabel('API 密钥').press('Enter');
  await expect(form).toHaveCount(0);
  const row = box.locator('[data-provider=OpenAI]');
  await expect(row).toContainText('60 个可用模型');
  const kept = await page.evaluate(() => ({ list: localStorage.getItem('certain.ai.providers')!, keys: Object.values(JSON.parse(localStorage.getItem('test.secrets')!)) }));
  expect(kept.list).not.toContain('good');
  expect(kept.keys).toEqual(['good']);
  // Changed: another name; the key stays.
  await row.getByRole('button', { name: '编辑' }).click();
  await form.getByLabel('显示名称').fill('公司账号');
  await form.getByLabel('接口地址').fill('https://elsewhere.test/v1');
  await form.getByRole('button', { name: '测试并保存' }).click();
  await expect(form.getByRole('alert')).toContainText('请重新填写 API 密钥');
  await form.getByLabel('接口地址').fill('https://api.openai.com/v1/chat/completions');
  await form.getByRole('button', { name: '测试并保存' }).click();
  await expect(box.locator('[data-provider=公司账号]')).toContainText('60 个可用模型');
  await page.screenshot({ path: '.cache/playwright/providers.png' });
  await page.keyboard.press('Escape');

  await model.click();
  const menu = page.getByRole('dialog', { name: '模型' });
  await expect(menu.getByLabel('搜索模型')).toBeFocused();
  await page.keyboard.type('test 42');
  await expect(menu.getByRole('radiogroup', { name: '模型' }).getByRole('radio')).toHaveText(['gpt-test-42']);
  await page.keyboard.press('Enter');
  await expect(model).toHaveText('gpt-test-42');
  await page.screenshot({ path: '.cache/playwright/menu-search.png' });
  await page.keyboard.press('Escape');
  await model.click();
  await expect(menu.getByRole('radio', { name: 'gpt-test-42' })).toBeInViewport();
  await menu.getByRole('button', { name: '管理 API 服务商' }).click();
  await box.locator('[data-provider=公司账号]').getByRole('button', { name: '删除' }).click();
  await page.getByRole('button', { name: '删除' }).last().click();
  await expect(box.locator('[data-provider]')).toHaveCount(1);
  expect(await page.evaluate(() => localStorage.getItem('test.secrets'))).toBe('{}');
  await page.keyboard.press('Escape');
  await expect(model).toHaveText('V4.1 Flash');
});

test("Claude's own API: a key, the models with what they can do, tools, and no search key to ask for", async ({ page }) => {
  await open(page, READY);
  const sent: any[] = [];
  const can = { supported: true };
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
  await page.route('https://api.anthropic.com/**', async (r) => {
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
    if (r.request().url().includes('/models'))
      return r.fulfill({ headers: cors, json: { has_more: false, first_id: null, last_id: null, data: [['claude-opus-5-6', 'Claude Opus 5.6'], ['claude-haiku-5-5', 'Claude Haiku 5.5']].map(([id, display_name]) => ({
        type: 'model', id, display_name, created_at: '2026-10-01T00:00:00Z', max_input_tokens: 1_000_000, max_tokens: 128_000,
        capabilities: { image_input: can, effort: { supported: true, low: can, medium: can, high: can, xhigh: can, max: can }, thinking: { supported: true, types: { adaptive: can } } },
      })) } });
    sent.push(r.request().postDataJSON());
    const tool = sent.length === 1;
    const block = tool ? { type: 'tool_use', id: 't1', name: 'create_task', input: {} } : { type: 'text', text: '' };
    const delta = tool ? { type: 'input_json_delta', partial_json: JSON.stringify({ title: '寄出包裹', doneWhen: '拿到寄件单号', estimateMinutes: 30, deadlineIso: '2030-01-05' }) } : { type: 'text_delta', text: '已提议。' };
    const events: Array<[string, object]> = [
      ['message_start', { message: { id: 'm', type: 'message', role: 'assistant', model: 'claude-opus-5-6', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 9, output_tokens: 1 } } }],
      ['content_block_start', { index: 0, content_block: block }], ['content_block_delta', { index: 0, delta }], ['content_block_stop', { index: 0 }],
      ['message_delta', { delta: { stop_reason: tool ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 9 } }], ['message_stop', {}],
    ];
    await r.fulfill({ headers: { ...cors, 'content-type': 'text/event-stream' }, body: events.map(([type, x]) => `event: ${type}\ndata: ${JSON.stringify({ type, ...x })}\n\n`).join('') });
  });
  await fakeService(page, 'api.openai.com', ['gpt-test']);
  await page.evaluate(() => localStorage.setItem('certain.ai.source', 'api'));
  await page.reload();
  await toAgent(page, /AI/);
  const model = page.locator('[data-ai-menu=model]');
  await model.click();
  await page.getByRole('button', { name: '管理 API 服务商' }).click();
  const box = page.locator('[data-api-providers]');
  const form = box.locator('[data-provider-form]');
  const add = async (name: string) => {
    await box.getByRole('button', { name: '添加服务商' }).click();
    await form.getByRole('combobox').click();
    await page.getByRole('option', { name, exact: true }).click();
    await form.getByLabel('API 密钥').fill('good');
    await form.getByRole('button', { name: '测试并保存' }).click();
    await expect(form).toHaveCount(0);
  };
  await add('OpenAI');
  const key = page.locator('[data-search-key]');
  await key.getByRole('button', { name: '填写 Tavily 密钥' }).click();
  await key.scrollIntoViewIfNeeded();
  await page.screenshot({ path: '.cache/playwright/search-key.png' });
  expect(await misfits(page)).toEqual([]);
  await key.getByRole('button', { name: '取消' }).click();
  await add('Claude（Anthropic）');
  await page.keyboard.press('Escape');
  await model.click();
  const menu = page.getByRole('dialog', { name: '模型' });
  await menu.getByRole('radio', { name: /Opus 5\.6/ }).click();
  // It thinks as much as it sees fit: there is no "none".
  await expect(menu).toContainText('强度');
  await page.screenshot({ path: '.cache/playwright/claude-api-menu.png' });
  await page.keyboard.press('Escape');
  await page.locator('[data-chat-composer] textarea').fill('明天寄包裹');
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-chat-text]').last()).toHaveText('已提议。');
  await expect(page.getByText('寄出包裹').first()).toBeVisible();
  expect(sent[0].thinking).toEqual({ type: 'adaptive' });
  expect(sent[1].messages.at(-1).content[0]).toMatchObject({ type: 'tool_result', tool_use_id: 't1' });
  await page.locator('[data-ai-menu=model]').click();
  await page.getByRole('button', { name: '管理 API 服务商' }).click();
  await expect(box).toBeVisible();
  await expect(key).toHaveCount(0);
});

test('no service yet: the chat says so and leads to adding one, then to a model', async ({ page }) => {
  // As installed by someone without a `.env.local`.
  await page.route('**/src/lib/ai/api.ts*', async (r) => {
    const res = await r.fetch();
    await r.fulfill({ response: res, body: (await res.text()).replace(/test-key/g, '') });
  });
  await open(page, { installed: false, loggedIn: false, plan: null });
  await fakeService(page, 'api.openai.com', ['gpt-a', 'gpt-b']);
  await toAgent(page, /AI/);
  await expect(page.locator('[data-chat-unavailable]')).toContainText('尚未选择 AI 服务');
  await expect(page.locator('[data-ai-menu=model]')).toHaveText('未配置');
  await page.screenshot({ path: '.cache/playwright/no-service.png' });
  await page.getByRole('button', { name: '选择 AI 服务' }).click();
  const box = page.locator('[data-api-providers]');
  await box.getByRole('button', { name: '添加服务商' }).click();
  await box.getByRole('combobox').click();
  await page.getByRole('option', { name: 'OpenAI', exact: true }).click();
  await box.getByLabel('API 密钥').fill('good');
  await box.getByRole('button', { name: '测试并保存' }).click();
  await expect(box.locator('[data-provider=OpenAI]')).toContainText('2 个可用模型');
  await page.keyboard.press('Escape');
  // The app does not guess which model the user wants to pay for.
  await expect(page.locator('[data-chat-unavailable]')).toBeVisible();
  await page.screenshot({ path: '.cache/playwright/no-model.png' });
  await page.locator('[data-ai-menu=model]').click();
  await page.getByRole('radio', { name: 'gpt-b' }).click();
  await page.keyboard.press('Escape');
  await page.locator('textarea').last().fill('你好');
  await page.locator('textarea').last().press('Enter');
  await expect(page.getByText('api.openai.com 已回答')).toBeVisible(FIRST_REPLY);
});

test('stopping ends the process', async ({ page }) => {
  await open(page, READY);
  await page.evaluate(() => ((window as any).hang = true));
  await toAgent(page, /AI/);
  await page.locator('textarea').last().fill('你好');
  await page.locator('textarea').last().press('Enter');
  await expect.poll(() => page.evaluate(() => (window as any).sent?.length ?? 0), FIRST_REPLY).toBeGreaterThan(0);
  await expect(page.locator('[data-message=live] [data-typing]')).toBeVisible();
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
      await page.locator('[data-settings-page=ai]').click();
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
        await box.getByRole('radio', { name: 'Sonnet 5.6' }).click();
        await expect(box.getByRole('radio', { name: 'Sonnet 5.6' })).toBeChecked();
        await box.getByRole('radio', { name: /^API/ }).click();
        await box.getByRole('radio', { name: /V4 Pro/ }).click();
        await box.evaluate((el) => el.scrollIntoView({ block: 'start' }));
        await page.screenshot({ path: `.cache/playwright/ai-api-${lang}.png` });
      }
    });

for (const theme of ['light', 'dark'] as const)
  for (const lang of ['zh', 'en'] as const)
    test(`the two buttons and their menus fit the floating window, ${theme}, ${lang}`, async ({ page }) => {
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
      await toFloat(page);
      await page.locator('[data-ai-menu=run]').click();
      await page.getByRole('radio', { name: /^API/ }).click();
      await page.locator('[data-ai-menu=model]').click();
      const menu = page.getByRole('dialog');
      await menu.getByRole('radio', { name: /extraordinarily/ }).click();
      await page.screenshot({ path: `.cache/playwright/switch-small-${theme}-${lang}.png` });
      const out = await page.evaluate(() => {
        const menu = document.querySelector('[role=dialog]')!;
        const box = menu.getBoundingClientRect();
        const pick = document.querySelector('[data-ai-menu=model]')!.getBoundingClientRect();
        const run = document.querySelector('[data-ai-menu=run] svg')!;
        return { run: run.clientWidth > 0 && run.scrollWidth <= run.clientWidth, inside: box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight, sideways: menu.scrollWidth > menu.clientWidth, pick: pick.width > 90 && pick.right <= document.querySelector('[data-chat-composer]')!.getBoundingClientRect().right, page: document.documentElement.scrollWidth > innerWidth };
      });
      expect(out).toEqual({ run: true, inside: true, sideways: false, pick: true, page: false });
    });
