import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnthropicProvider, toClaudeMessages, type AnthropicOptions } from './anthropicProvider';
import { fromClaude } from './api';
import { runAgent } from '@/lib/agent/loop';

type Body = Record<string, any>;
const usage = { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 90, cache_creation_input_tokens: 0 };
const message = (content: unknown[], stop_reason: string) => ({ id: 'm', type: 'message', role: 'assistant', model: 'x', content, stop_reason, stop_sequence: null, usage });
/** The reply as the service streams it. */
function sse(content: Body[], stop: string): Response {
  const out: Array<[string, unknown]> = [['message_start', { message: { ...message([], stop), stop_reason: null } }]];
  content.forEach((b, index) => {
    const empty = b.type === 'text' ? { ...b, text: '' } : b.type === 'thinking' ? { ...b, thinking: '', signature: '' } : { ...b, input: {} };
    out.push(['content_block_start', { index, content_block: empty }]);
    const delta = b.type === 'text' ? { type: 'text_delta', text: b.text } : b.type === 'thinking' ? { type: 'signature_delta', signature: b.signature } : { type: 'input_json_delta', partial_json: JSON.stringify(b.input) };
    out.push(['content_block_delta', { index, delta }], ['content_block_stop', { index }]);
  });
  out.push(['message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 5 } }], ['message_stop', {}]);
  return new Response(out.map(([type, x]) => `event: ${type}\ndata: ${JSON.stringify({ type, ...(x as object) })}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } });
}
function answers(...replies: Array<Response | (() => Response)>) {
  const sent: Array<{ url: string; headers: Headers; body: Body }> = [];
  vi.stubGlobal('fetch', async (url: unknown, init: RequestInit) => {
    sent.push({ url: String(url), headers: new Headers(init.headers), body: JSON.parse(String(init.body)) });
    const r = replies.shift()!;
    return typeof r === 'function' ? r() : r;
  });
  return sent;
}
afterEach(() => vi.unstubAllGlobals());
const provider = (o: Partial<AnthropicOptions> = {}) =>
  new AnthropicProvider(() => ({ url: 'https://api.anthropic.com', service: 'Claude', key: async () => 'k', model: 'claude-opus-5-6', adaptive: true, effort: 'high', ...o }));
const ctx = () => ({ ops: [], replies: [], rules: [], modules: [], moduleLabel: (k: string) => k }) as any;

describe("Claude's own API", () => {
  it('runs tools, hands every block back unchanged and caches what stays', async () => {
    const thought = { type: 'thinking', thinking: '', signature: 'sig' };
    const calls = [{ type: 'tool_use', id: 't1', name: 'nope', input: { a: 1 } }, { type: 'tool_use', id: 't2', name: 'nope', input: {} }];
    const sent = answers(sse([thought, ...calls], 'tool_use'), sse([{ type: 'text', text: '好了' }], 'end_turn'));
    const live: string[] = [];
    const r = await runAgent({
      provider: provider(), ctx: ctx(), onStreamDelta: (d) => live.push(d),
      messages: [{ role: 'system', content: '规则' }, { role: 'assistant', content: '早' }, { role: 'user', content: '旧' }, { role: 'assistant', content: '嗯' }, { role: 'user', content: '新', situation: '此刻' }],
    });
    expect(r.text).toBe('好了');
    expect(live.join('')).toBe('好了');
    expect(r.usage).toEqual({ prompt: 200, completion: 10, total: 210, cached: 180 });
    const [one, two] = sent.map((s) => s.body) as [Body, Body];
    expect(sent[0]!.url).toBe('https://api.anthropic.com/v1/messages');
    expect(sent[0]!.headers.get('authorization')).toBe('Bearer k');
    expect(one).toMatchObject({ thinking: { type: 'adaptive' }, output_config: { effort: 'high' } });
    expect(one.messages.map((m: Body) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant', 'user']);
    expect(one.messages[3].content[0].cache_control).toBeTruthy(); // for the next turn
    expect(one.messages[4].content[0].text).toBe('<此刻的情况>\n此刻\n</此刻的情况>\n\n新');
    expect(two.messages[5].content).toEqual([thought, ...calls]);
    expect(two.messages[6].content.map((b: Body) => [b.type, b.tool_use_id])).toEqual([['tool_result', 't1'], ['tool_result', 't2']]);
    // Nothing sent before has changed, apart from where the cache ends.
    const plain = (x: unknown) => JSON.stringify(x, (k, v) => (k === 'cache_control' ? undefined : v));
    expect(plain(two.messages.slice(0, 5))).toBe(plain(one.messages));
    expect([plain(two.system), plain(two.tools)]).toEqual([plain(one.system), plain(one.tools)]);
    expect((JSON.stringify(two).match(/cache_control/g) ?? []).length).toBeLessThanOrEqual(4);
  });

  it('runs no call that was cut off, and says when the service declines', async () => {
    answers(sse([{ type: 'text', text: '写到' }, { type: 'tool_use', id: 't', name: 'f', input: {} }], 'max_tokens'), sse([], 'refusal'));
    const ask = () => provider().chat({ messages: [{ role: 'user', content: 'x' }] });
    expect(await ask()).toMatchObject({ content: '写到', toolCalls: [] });
    await expect(ask()).rejects.toMatchObject({ status: -2, service: 'Claude' });
  });

  it('gives the reason of a refused key', async () => {
    answers(() => new Response(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }), { status: 401, headers: { 'content-type': 'application/json' } }));
    await expect(provider().chat({ messages: [{ role: 'user', content: 'x' }] })).rejects.toMatchObject({ status: 401, message: 'invalid x-api-key' });
  });

  it('searches in a request of its own that holds only the query', async () => {
    const found = { type: 'web_search_tool_result', tool_use_id: 's', content: [{ type: 'web_search_result', url: 'https://a.example', title: 'A', page_age: 'June 1', encrypted_content: '' }] };
    const json = (c: unknown[], stop: string) => new Response(JSON.stringify(message(c, stop)), { headers: { 'content-type': 'application/json' } });
    const sent = answers(json([found], 'pause_turn'), json([{ type: 'text', text: '结论' }], 'end_turn'));
    const said = await provider({ small: { id: 'claude-haiku-5-5', adaptive: true } }).search!('海洋');
    expect(said).toMatch(/结论[\s\S]*A（June 1）[\s\S]*https:\/\/a\.example/);
    expect(sent[0]!.body).toMatchObject({ model: 'claude-haiku-5-5', tools: [{ type: 'web_search_20260318', allowed_callers: ['direct'] }] });
    expect(sent[0]!.body).not.toHaveProperty('system');
    expect(sent[1]!.body.messages[1].content).toEqual([found]);
  });

  it('sends pictures, or says they cannot be seen', () => {
    const m = [{ role: 'user' as const, content: '看', images: ['data:image/png;base64,AA'] }];
    expect(toClaudeMessages(m).messages[0]!.content).toMatchObject([{ type: 'image', source: { media_type: 'image/png', data: 'AA' } }, { text: '看' }]);
    expect(JSON.stringify(toClaudeMessages(m, true))).toContain('不支持查看图片');
  });

  it('reads what a model can do from the list', () => {
    const yes = { supported: true };
    const no = { supported: false };
    expect(fromClaude({ id: 'claude-x', display_name: 'Claude X', max_tokens: 64000, capabilities: { image_input: yes, effort: { supported: true, low: yes, medium: yes, high: yes, xhigh: null, max: no }, thinking: { types: { adaptive: yes } } } }))
      .toEqual({ id: 'claude-x', name: 'Claude X', images: true, adaptive: true, maxOutput: 64000, efforts: ['low', 'medium', 'high'] });
  });
});
