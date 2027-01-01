import { afterEach, describe, expect, it, vi } from 'vitest';
import { OpenAICompatProvider, type ApiOptions } from './openaiProvider';
import { runAgent } from '@/lib/agent/loop';

const sse = (...deltas: unknown[]) =>
  new Response(deltas.map((delta) => `data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`).join('') + 'data: [DONE]\n\n');
type Pick = Omit<ApiOptions, 'url' | 'service' | 'key'>;
const provider = (o: Pick) => new OpenAICompatProvider(() => ({ url: 'https://x.test/v1', service: 'X', key: async () => 'k', ...o }));

function answers(...replies: Response[]) {
  const sent: any[] = [];
  vi.stubGlobal('fetch', async (_: string, init: RequestInit) => (sent.push(JSON.parse(init.body as string)), replies.shift()!));
  return sent;
}
afterEach(() => vi.unstubAllGlobals());

const call = { index: 0, id: 'c1', function: { name: 'nothing_like_this', arguments: '{}' } };

describe('the API provider', () => {
  it('hands a thinking model its thoughts back with the tool call (DeepSeek refuses otherwise)', async () => {
    const sent = answers(sse({ reasoning_content: '先' }, { reasoning_content: '查' }, { tool_calls: [call] }), sse({ content: '好了' }));
    const res = await runAgent({
      provider: provider({ model: 'm', thinks: true }),
      messages: [{ role: 'user', content: '你好' }],
      ctx: { ops: [], replies: [], rules: [], modules: [], moduleLabel: (k: string) => k } as any,
      onStreamDelta: () => {},
    });
    expect(res.text).toBe('好了');
    expect(sent[1].messages.find((m: any) => m.tool_calls).reasoning_content).toBe('先查');
  });

  it('hands back what the service attached to a tool call (Gemini)', async () => {
    const extra = { google: { thought_signature: 'sig' } };
    const sent = answers(sse({ tool_calls: [{ ...call, extra_content: extra }] }), sse({ content: '好了' }));
    await runAgent({ provider: provider({ model: 'm' }), messages: [{ role: 'user', content: '你好' }], ctx: { ops: [], replies: [], rules: [], modules: [], moduleLabel: (k: string) => k } as any, onStreamDelta: () => {} });
    expect(sent[1].messages.find((m: any) => m.tool_calls).tool_calls[0].extra_content).toEqual(extra);
  });

  it('says which service refused, and why', async () => {
    answers(new Response(JSON.stringify({ error: { message: 'Insufficient Balance' } }), { status: 402 }));
    await expect(provider({ model: 'm' }).chat({ messages: [{ role: 'user', content: 'x' }] })).rejects.toMatchObject({ status: 402, service: 'X', message: 'Insufficient Balance' });
  });

  it('sends the thoughts even when there were none, but never to a model that does not think', async () => {
    const messages = [
      { role: 'user' as const, content: 'a' },
      { role: 'assistant' as const, content: '', toolCalls: [{ id: 'c1', name: 'f', arguments: {} }] },
      { role: 'tool' as const, content: 'r', toolCallId: 'c1' },
    ];
    const reply = () => new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }));
    const sent = answers(reply(), reply());
    await provider({ model: 'm', thinks: true }).chat({ messages });
    await provider({ model: 'm' }).chat({ messages });
    expect(sent[0].messages[1].reasoning_content).toBe('');
    expect(sent[1].messages[1]).not.toHaveProperty('reasoning_content');
  });

  it('asks with the model and effort picked at that moment', async () => {
    const reply = () => new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }));
    const sent = answers(reply(), reply());
    const picked: Pick = { model: 'a' };
    const p = provider(picked);
    await p.chat({ messages: [{ role: 'user', content: 'x' }] });
    Object.assign(picked, { model: 'b', effort: 'none' });
    await p.chat({ messages: [{ role: 'user', content: 'x' }] });
    expect(sent[0].model).toBe('a');
    expect(sent[0]).not.toHaveProperty('reasoning_effort');
    expect(sent[1]).toMatchObject({ model: 'b', reasoning_effort: 'none' });
  });

  it('tells a model that cannot see that there were pictures', async () => {
    const sent = answers(new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] })));
    await provider({ model: 'm', noImages: true }).chat({ messages: [{ role: 'user', content: '看', images: ['data:image/png;base64,AA'] }] });
    expect(sent[0].messages[0].content).toBe('看\n\n（附有 1 张图片，当前模型不支持查看图片）');
  });

  it('asks again when the service was busy, but not when the quota is used up', async () => {
    const ok = () => new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }));
    vi.useFakeTimers();
    try {
      const sent = answers(new Response('busy', { status: 503 }), ok());
      const going = provider({ model: 'm' }).chat({ messages: [{ role: 'user', content: 'x' }] });
      await vi.advanceTimersByTimeAsync(1500);
      expect((await going).content).toBe('ok');
      expect(sent).toHaveLength(2);
      const spent = answers(new Response(JSON.stringify({ error: { message: 'You exceeded your current quota' } }), { status: 429 }), ok());
      await expect(provider({ model: 'm' }).chat({ messages: [{ role: 'user', content: 'x' }] })).rejects.toMatchObject({ status: 429 });
      expect(spent).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('tells the model when the arguments of a call were not JSON', async () => {
    const sent = answers(sse({ tool_calls: [{ ...call, function: { name: 'search_tasks', arguments: '{"query": "a' } }] }), sse({ content: '好了' }));
    await runAgent({ provider: provider({ model: 'm' }), messages: [{ role: 'user', content: '你好' }], ctx: { ops: [], replies: [], rules: [], modules: [], moduleLabel: (k: string) => k } as any, onStreamDelta: () => {} });
    expect(sent[1].messages.at(-1).content).toMatch(/不是有效的 JSON/);
  });
});
