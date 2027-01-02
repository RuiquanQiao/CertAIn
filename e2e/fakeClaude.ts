/** The desktop shell and `claude`, stood in for by a script in the page that
 *  speaks Claude Code's protocol. */
import type { Page } from '@playwright/test';

export type Status = { installed: boolean; loggedIn: boolean; plan: string | null };

/** The API, stood in for: what DeepSeek lists, and an answer that names the
 *  model and the effort it was asked with. */
export async function fakeApi(page: Page, asked: any[] = [], extra: unknown[] = []) {
  const model = (id: string, name: string, input: string[]) => ({ id, name, input_modalities: input, effort: { supported_levels: ['low', 'high', 'max'], default_level: 'high' } });
  await page.route('https://api.deepseek.com/**', async (r) => {
    if (r.request().url().endsWith('/models'))
      return r.fulfill({ json: { data: [model('deepseek-flash', 'DeepSeek-V4.1-Flash', ['text', 'image']), model('deepseek-v4-pro', 'DeepSeek-V4-Pro', ['text']), ...extra] } });
    const body = r.request().postDataJSON();
    asked.push(body);
    const chunk = (delta: unknown) => `data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`;
    return r.fulfill({ contentType: 'text/event-stream', body: `${chunk({ reasoning_content: '想' })}${chunk({ content: `API 已回答：${body.model}` })}data: [DONE]\n\n` });
  });
}

/** Another service, which takes only the key `good`. */
export async function fakeService(page: Page, host: string, ids: string[], asked: any[] = []) {
  await page.route(`https://${host}/**`, async (r) => {
    const key = r.request().headers()['authorization'];
    if (key !== 'Bearer good') return r.fulfill({ status: 401, json: { error: { message: 'Incorrect API key provided' } } });
    if (r.request().url().endsWith('/models')) return r.fulfill({ json: { data: ids.map((id) => ({ id })) } });
    asked.push(r.request().postDataJSON());
    return r.fulfill({ contentType: 'text/event-stream', body: `data: ${JSON.stringify({ choices: [{ delta: { content: `${host} 已回答` } }] })}\n\ndata: [DONE]\n\n` });
  });
}

export async function open(page: Page, status: Status, lang: 'zh' | 'en' = 'zh') {
  await fakeApi(page);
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
    w.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
    w.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
      transformCallback: (cb: (m: unknown) => void) => ((cbs[++n] = cb), n),
      unregisterCallback: () => {},
      invoke: async (cmd: string, a: any) => {
        if (cmd === 'titlebar_max_button') return void (w.maxButton = a);
        if (cmd === 'plugin:event|listen') return ((w.heard ??= {})[a.event] = cbs[a.handler], n);
        if (cmd.startsWith('plugin:event|')) return null;
        if (cmd === 'plugin:window|is_maximized') return !!w.maximised;
        if (cmd.startsWith('plugin:window|')) {
          const what = cmd.split('|')[1];
          (w.windowCalls ??= []).push(what);
          if (what === 'toggle_maximize') {
            w.maximised = !w.maximised;
            w.heard['tauri://resize']?.({ payload: { width: 1, height: 1 } });
          }
          return null;
        }
        if (cmd === 'library_home') return 'D:\\Docs';
        if (cmd === 'library_read') return null;
        if (cmd === 'library_repo') return JSON.parse(localStorage.getItem('test.repo') ?? 'null');
        if (cmd.startsWith('library_')) return null;
        // A page asked for by the desktop's own http: `gone` is not there.
        if (cmd === 'plugin:http|fetch') return ((w.fetched ??= []).push(a.clientConfig.url), w.fetched.length - 1);
        if (cmd === 'plugin:http|fetch_send') return { status: /gone/.test(w.fetched[a.rid]) || (w.pages && !w.pages[w.fetched[a.rid]]) ? 404 : 200, statusText: '', url: w.fetched[a.rid], headers: [], rid: 1000 + a.rid };
        if (cmd === 'plugin:http|fetch_read_body') {
          // In one piece, then the mark that it has ended.
          const read = ((w.read ??= {}) as Record<number, boolean>);
          const body = read[a.rid] ? '' : (w.pages?.[w.fetched[a.rid - 1000]] ?? '');
          read[a.rid] = true;
          return body ? [...new TextEncoder().encode(body), 0] : [1];
        }
        if (cmd.startsWith('plugin:http|')) return null;
        if (cmd.startsWith('secret_')) {
          const kept = JSON.parse(localStorage.getItem('test.secrets') ?? '{}');
          if (cmd === 'secret_get') return kept[a.id] ?? null;
          if (cmd === 'secret_set') kept[a.id] = a.value;
          else delete kept[a.id];
          return void localStorage.setItem('test.secrets', JSON.stringify(kept));
        }
        if (cmd === 'claude_status') return { ...status };
        // The browser's part: a test ends it with `w.loginEnds()` or `w.loginEnds('why not')`.
        if (cmd === 'claude_login') {
          (w.logins ??= []).push(a.id);
          return new Promise<void>((ok, no) => (w.loginEnds = (why?: string) => (why === undefined ? ((status.loggedIn = true), (status.plan = 'pro'), ok()) : no(why))));
        }
        if (cmd === 'claude_start') {
          if (a.model || a.web) w.startedWith = { model: a.model, effort: a.effort, web: a.web };
          let i = 0;
          emit = (o) => cbs[a.onEvent.id]!({ index: i++, message: { kind: 'line', text: JSON.stringify(o) } });
          return null;
        }
        // Work with a skill: a test ends it with `w.workEnds('what came of it')`.
        if (cmd === 'claude_work') {
          w.workedIn = a.folder;
          w.workEnds = (result: string) => cbs[a.onEvent.id]!({ index: 0, message: { kind: 'line', text: JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result }) } });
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
        if (m.request_id === 'models') {
          // The app asking for the list is not one of the runs a test counts.
          w.sent.pop();
          w.stopped--;
          const levels = ['low', 'medium', 'high', 'xhigh', 'max'];
          const model = (value: string, resolvedModel: string, displayName: string, supportedEffortLevels?: string[]) => ({ value, resolvedModel, displayName, supportedEffortLevels });
          emit({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { models: [
            model('default', 'claude-opus-5-6', 'Default (recommended)', levels),
            model('opus', 'claude-opus-5-6', 'Opus 5.6', levels),
            model('sonnet', 'claude-sonnet-5-6', 'Sonnet 5.6', levels),
            model('haiku', 'claude-haiku-4-5-20251001', 'Haiku 4.5'),
            model('claude-opus-4-7', 'claude-opus-4-7', 'Opus 4.7', levels),
          ] } } });
        } else if (m.type === 'user' && w.script) {
          // A test's own answer: {steps, text, wait, usage}.
          const asked = m.message.content.map((c: any) => c.text ?? '').join('');
          const s = w.script(asked);
          emit({ type: 'system', subtype: 'init', model: 'claude-opus-5-6' });
          for (const x of s.search ?? []) emit({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'WebSearch', input: { query: x } }] } });
          for (let i = 0; i < s.text.length; i += 12) {
            if (i === 0) emit({ type: 'stream_event', event: { type: 'message_start' } });
            emit({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: s.text.slice(i, i + 12) } } });
          }
          emit({ type: 'rate_limit_event', rate_limit_info: { unifiedWindows: { five_hour: { utilization: 0.42, resetsAt: Date.now() / 1000 + 7200 }, seven_day: { utilization: 0.93, resetsAt: Date.now() / 1000 + 260000 } } } });
          const end = () => emit({ type: 'result', subtype: 'success', is_error: false, result: s.text, usage: { input_tokens: 10, output_tokens: 5 } });
          if (s.wait) w.finish = end;
          else end();
        } else if (m.type === 'user') {
          say('先看一看。');
          if (!w.hang) rpc(1, 'tools/call', { name: 'create_task', arguments: { deadlineIso: '2030-01-31', title: '写周报', why: '用户要求' } });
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
    if (await page.locator('nav[data-views]').waitFor({ timeout: 10_000 }).then(() => true, () => false)) return;
    await page.reload();
  }
}
/** The conversation, in the floating window. */
export async function toFloat(page: Page) {
  await page.locator('[data-chat-menu]').click();
  await page.getByRole('menuitem', { name: /^(独立浮窗|Floating)$/ }).click();
}
/** The conversation, over the whole window. */
export async function toAgent(page: Page, _name?: RegExp) {
  // From beside a view or from its window; otherwise by its tab.
  const fill = page.getByRole('button', { name: /^(铺满窗口|Fill the window)$/ });
  await page.locator('[data-chat-toggle]').waitFor();
  await ((await fill.count()) ? fill : page.locator('[data-chat-toggle]')).click();
}
// The dev server compiles the tool library on its first use, which is slow on a
// busy machine; the packaged app has it ready.
export const FIRST_REPLY = { timeout: 40_000 };
export const READY: Status = { installed: true, loggedIn: true, plan: 'max' };
