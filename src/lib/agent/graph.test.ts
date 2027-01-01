import { describe, expect, it } from 'vitest';
import type { Task, TaskRelation, TaskTypeOption } from '@/types/domain';
import type { AIProvider, ChatMessage, ChatResult, ToolCall } from '@/lib/ai/provider';
import { buildTaskTreeIndex } from '@/lib/taskTree';
import { runAgentLoop, type AgentRunResult } from './loop';
import { runAgentGraph } from './graph';
import { TOOL_DEFS, createToolContext } from './tools';
import { fromLangChain, toLangChain } from './lcMessages';

/**
 * The LangGraph graph (graph.ts) replaced the hand-written loop (loop.ts
 * `runAgentLoop`) on 2026-10-22, and moved onto LangChain messages, a
 * `BaseChatModel` and `tool()`s the same day. These tests drive both with the
 * same scripted model and demand identical results: transcript, proposed ops,
 * final text, summed token usage, every request the model was sent, and the
 * streaming callbacks the UI sees.
 */

const T0 = new Date(2026, 9, 1, 9, 0).getTime();
const types: TaskTypeOption[] = [{ id: 'grind', label: '学习', color: '#eab308' }];

function freshCtx() {
  const tasks: Task[] = [
    { id: 'goal', title: '准备 agent 岗秋招', status: 'doing', createdAt: T0, updatedAt: T0 },
    { id: 'c1', title: '改简历', status: 'todo', createdAt: T0, updatedAt: T0, estimateMinutes: 90 },
  ];
  const relations: TaskRelation[] = [
    { id: 'r1', fromTaskId: 'goal', toTaskId: 'c1', type: 'contains', createdAt: T0 },
  ];
  return createToolContext({ tasks, index: buildTaskTreeIndex(tasks, relations), typeOptions: types });
}

/** A model that replays a fixed list of replies, one per call, and records
 *  what it was sent. Streams each reply's prose in two chunks. */
function scripted(replies: ChatResult[]) {
  const seen: ChatMessage[][] = [];
  let i = 0;
  const provider: AIProvider = {
    isAvailable: () => true,
    describe: () => 'scripted',
    async chat({ messages, onContentDelta }) {
      seen.push(messages.map((m) => ({ ...m })));
      const r = replies[Math.min(i++, replies.length - 1)]!;
      if (onContentDelta && r.content) {
        onContentDelta(r.content.slice(0, 2));
        onContentDelta(r.content.slice(2));
      }
      return r;
    },
  };
  return { provider, seen };
}

const call = (id: string, name: string, args: Record<string, unknown> = {}): ToolCall => ({
  id,
  name,
  arguments: args,
});

async function runBoth(replies: ChatResult[], maxSteps?: number) {
  const input: ChatMessage[] = [
    { role: 'system', content: 'sys' },
    { role: 'user', content: '帮我把秋招拆一下' },
  ];
  const out: { result: AgentRunResult; seen: ChatMessage[][]; stream: string[] }[] = [];
  for (const run of [runAgentLoop, runAgentGraph]) {
    const { provider, seen } = scripted(replies);
    const stream: string[] = [];
    const result = await run({
      provider,
      messages: input,
      ctx: freshCtx(),
      maxSteps,
      onStreamReset: () => stream.push('|reset|'),
      onStreamDelta: (d) => stream.push(d),
    });
    out.push({ result, seen, stream });
  }
  return { loop: out[0]!, graph: out[1]! };
}

describe('LangGraph agent matches the hand-written loop', () => {
  it('read → write → prose: same transcript, ops, text, usage, stream', async () => {
    const { loop, graph } = await runBoth([
      { content: '', toolCalls: [call('a', 'list_tasks')], usage: { prompt: 100, completion: 5, total: 105, cached: 0 } },
      {
        content: '',
        toolCalls: [
          call('b', 'create_task', { deadlineIso: '2030-01-31', title: '刷 LangGraph 文档', parentRef: 'goal', estimateMinutes: 120 }),
          call('c', 'create_task', { deadlineIso: '2030-01-31', title: '写一个 demo', parentRef: 'goal', estimateMinutes: 180 }),
          call('d', 'link_precedes', { fromRef: 'tmp_1', toRef: 'tmp_2' }),
        ],
        usage: { prompt: 160, completion: 40, total: 200, cached: 96 },
      },
      { content: '已提议两个子任务。', toolCalls: [], usage: { prompt: 220, completion: 12, total: 232, cached: 160 } },
    ]);
    expect(graph.result.messages).toEqual(loop.result.messages);
    expect(graph.result.ops).toEqual(loop.result.ops);
    expect(graph.result.text).toBe('已提议两个子任务。');
    expect(graph.result.text).toBe(loop.result.text);
    expect(graph.result.usage).toEqual({ prompt: 480, completion: 57, total: 537, cached: 256 });
    expect(graph.result.usage).toEqual(loop.result.usage);
    expect(graph.seen).toEqual(loop.seen);
    expect(graph.stream).toEqual(loop.stream);
    // The batch's tempIds resolved in order: the link points at both new tasks.
    expect(graph.result.ops.map((o) => o.kind)).toEqual(['createTask', 'createTask', 'linkPrecedes']);
  });

  it('answers with what it has once the steps are used up', async () => {
    const look: ChatResult = { content: '', toolCalls: [call('x', 'search_tasks', { query: '简历' })] };
    const { loop, graph } = await runBoth([look, look, look, { content: '目前查到这些。', toolCalls: [call('y', 'search_tasks', { query: '又' })] }], 3);
    expect(graph.seen).toHaveLength(4);
    expect(graph.seen).toEqual(loop.seen);
    expect(graph.seen[3]!.at(-1)).toMatchObject({ role: 'user', content: expect.stringContaining('次数已用完') });
    expect(graph.result.text).toBe('目前查到这些。');
    expect(graph.result.messages).toEqual(loop.result.messages);
  });

  it('answers in one call when the model needs no tools', async () => {
    const { loop, graph } = await runBoth([{ content: '你好，今天想推进哪件事？', toolCalls: [] }]);
    expect(graph.seen).toHaveLength(1);
    expect(graph.result).toEqual(loop.result);
  });
});

describe('LangChain wiring', () => {
  it('sends the model exactly the tool list it had before (same schemas, same tokens)', async () => {
    let sent: unknown;
    const provider: AIProvider = {
      isAvailable: () => true,
      describe: () => 'spy',
      async chat({ tools }) {
        sent = tools;
        return { content: '好', toolCalls: [] };
      },
    };
    await runAgentGraph({ provider, messages: [{ role: 'user', content: 'hi' }], ctx: freshCtx() });
    expect(sent).toEqual(TOOL_DEFS);
  });

  it('answers a call with malformed arguments with an error the model can act on', async () => {
    const { provider, seen } = scripted([
      { content: '', toolCalls: [call('a', 'update_task', { taskId: 'c1', status: 'finished' })] },
      { content: '改好了', toolCalls: [] },
    ]);
    const r = await runAgentGraph({ provider, messages: [{ role: 'user', content: '标记完成' }], ctx: freshCtx() });
    const toolMsg = seen[1]!.find((m) => m.role === 'tool')!;
    expect(toolMsg.toolCallId).toBe('a');
    expect(toolMsg.content).toContain('update_task 的参数不符合格式要求');
    expect(r.ops).toEqual([]);
    expect(r.text).toBe('改好了');
  });

  it('converts stored messages to LangChain and back without losing anything', () => {
    const msgs: ChatMessage[] = [
      { role: 'system', content: 'sys' },
      {
        role: 'user',
        content: '看图',
        images: ['data:image/png;base64,AAAA'],
        attachments: [{ name: 'a.md', mime: 'text/markdown', size: 3, text: 'abc' }],
        at: T0,
      },
      { role: 'assistant', content: '', ops: [{ kind: 'remember', text: 'x' }], opsStatus: 'accepted', at: T0 + 1 },
      { role: 'assistant', content: '', toolCalls: [call('t', 'list_tasks')] },
      { role: 'tool', toolCallId: 't', content: 'ok' },
    ];
    expect(msgs.map(toLangChain).map(fromLangChain)).toEqual(msgs);
    // The LangChain side is the standard shape, not just a wrapper.
    const human = toLangChain(msgs[1]!);
    expect(human.content).toEqual([
      { type: 'text', text: '看图' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } },
    ]);
  });
});
