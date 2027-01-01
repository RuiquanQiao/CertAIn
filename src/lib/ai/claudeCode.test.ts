import { describe, expect, it } from 'vitest';
import { buildTaskTreeIndex } from '@/lib/taskTree';
import { runAgent } from '@/lib/agent/loop';
import { createToolContext } from '@/lib/agent/tools';
import { ClaudeCodeProvider, ClaudeError, toClaudeInput, type OpenClaude } from './claudeCode';
import type { ChatMessage } from './provider';

type Msg = Record<string, any>;
/** A stand-in for the `claude` process: `reply` sees each line we send. */
function fake(reply: (m: Msg, emit: (o: unknown) => void, exit: () => void) => void) {
  const log = { sent: [] as Msg[], stopped: 0, opened: null as null | { model: string; effort: string; web: boolean } };
  const open: OpenClaude = async ({ onEvent, ...o }) => {
    log.opened = o;
    return {
      send: async (line) => {
        const m = JSON.parse(line) as Msg;
        log.sent.push(m);
        reply(m, (x) => onEvent({ kind: 'line', text: JSON.stringify(x) }), () => onEvent({ kind: 'exit', code: 1, stderr: 'boom' }));
      },
      stop: () => void log.stopped++,
    };
  };
  return { log, provider: new ClaudeCodeProvider(() => ({ model: 'opus', effort: '' }), open) };
}
const rpc = (id: number, method: string, params: unknown = {}) => ({
  type: 'control_request', request_id: `r${id}`, request: { subtype: 'mcp_message', message: { jsonrpc: '2.0', id, method, params } },
});
const ok = (result: string) => ({
  type: 'result', subtype: 'success', is_error: false, result,
  usage: { input_tokens: 10, cache_creation_input_tokens: 20, cache_read_input_tokens: 70, output_tokens: 5 },
});
const ctx = () => createToolContext({ tasks: [], index: buildTaskTreeIndex([], []), typeOptions: [] });
const ask: ChatMessage[] = [{ role: 'system', content: '规则' }, { role: 'user', content: '你好' }];

describe('Claude Code as the assistant', () => {
  it('runs our tools in the order asked and returns the proposals', async () => {
    const answers: string[] = [];
    const { log, provider } = fake((m, emit) => {
      if (m.type === 'user') {
        // Both at once: the second points at the task the first proposes.
        emit(rpc(1, 'tools/call', { name: 'create_task', arguments: { deadlineIso: '2030-01-31', title: '目标', ref: 'g', why: 'x' } }));
        emit(rpc(2, 'tools/call', { name: 'create_task', arguments: { deadlineIso: '2030-01-31', title: '步骤', parentRef: 'g', why: 'x' } }));
        emit(rpc(3, 'tools/call', { name: 'create_task', arguments: {} }));
      }
      if (m.type === 'control_response') {
        answers.push(m.response.response.mcp_response.result.content[0].text);
        if (answers.length === 3) emit(ok('好了'));
      }
    });
    const r = await runAgent({ provider, messages: ask, ctx: ctx() });
    expect(r.ops.filter((o) => o.kind === 'createTask').map((o) => (o as { title: string }).title)).toEqual(['目标', '步骤']);
    expect(answers[1]).not.toContain('错误');
    expect(answers[2]).toContain('错误'); // the argument check of the API path applies here too
    expect(r.text).toBe('好了');
    expect(r.usage).toEqual({ prompt: 100, completion: 5, total: 105, cached: 70 });
    expect(log.opened).toEqual({ model: 'opus', effort: '', web: true });
    expect(log.stopped).toBe(1);
  });

  it('offers exactly the tools of the run, minus our own web tools', async () => {
    let names: string[] = [];
    const { provider } = fake((m, emit) => {
      if (m.type === 'user') emit(rpc(1, 'tools/list'));
      if (m.type === 'control_response') {
        names = m.response.response.mcp_response.result.tools.map((t: { name: string }) => t.name);
        emit(ok(''));
      }
    });
    await runAgent({ provider, messages: ask, ctx: ctx() });
    expect(names).toContain('create_task');
    expect(names).not.toContain('web_search');
  });

  it('sends earlier turns, images and files along with the message', () => {
    const { system, content } = toClaudeInput(
      [
        { role: 'system', content: '规则' },
        { role: 'user', content: '看图', images: ['data:image/png;base64,AAAA'] },
        { role: 'assistant', content: '看到了' },
        { role: 'user', content: '继续', attachments: [{ name: 'a.md', mime: '', size: 2, text: '附件正文' }] },
      ],
      false,
    );
    expect(system).toBe('规则');
    expect(content.map((b) => b.type)).toEqual(['text', 'image', 'text']);
    const tail = (content[2] as { text: string }).text;
    expect(tail).toContain('看到了');
    expect(tail.indexOf('附件正文')).toBeGreaterThan(tail.indexOf('</此前的对话>'));
  });

  const failsWith = async (lines: unknown[]) => {
    const { provider, log } = fake((m, emit, exit) => m.type === 'user' && (lines.length ? lines.forEach(emit) : exit()));
    const e = await provider.chat({ messages: ask }).then(() => null, (x: unknown) => x);
    expect(log.stopped).toBe(1);
    return e;
  };
  it('tells a lost sign-in, a used-up plan and a crash apart', async () => {
    const res = (result: string) => ({ type: 'result', subtype: 'success', is_error: true, result });
    expect(await failsWith([{ type: 'assistant', error: 'authentication_failed' }, res('Please run /login')])).toMatchObject({ code: 'login' });
    expect(await failsWith([{ type: 'assistant', error: 'rate_limit' }, res('resets 3pm')])).toMatchObject({ code: 'limit', message: 'resets 3pm' });
    expect(await failsWith([])).toBeInstanceOf(ClaudeError);
  });

  it('stops the process when the user stops', async () => {
    const abort = new AbortController();
    const { provider, log } = fake((m) => m.type === 'user' && abort.abort());
    await expect(provider.chat({ messages: ask, signal: abort.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(log.stopped).toBe(1);
  });
});
