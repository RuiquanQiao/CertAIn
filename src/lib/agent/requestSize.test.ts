import { describe, expect, it } from 'vitest';
import type { Task, TaskRelation, TaskTypeOption } from '@/types/domain';
import type { ChatMessage } from '@/lib/ai/provider';
import { buildTaskTreeIndex } from '@/lib/taskTree';
import { buildSystemPrompt, stampMessageTimes } from './loop';
import { TOOL_DEFS, createToolContext, executeTool } from './tools';

/**
 * Token budget of agent turns, measured offline (no API call).
 *
 * Simulates the requests the Agent view sends for a realistic library — 8
 * goals, ~200 tasks, most of them done — over two consecutive turns, each a
 * typical four-call tool run (list_tasks → get_task → create_task → final
 * prose), and counts what goes over the wire and how much of it a prefix cache
 * could serve. Prints a before/after table: `npx vitest run requestSize`.
 *
 * Token estimate: one CJK character ≈ 1 unit, any other character ≈ 0.3,
 * scaled by 0.75 — checked against DeepSeek's `usage.prompt_tokens` on a
 * mixed Chinese/English prompt (1329 real vs 1332 estimated, 2026-10-22).
 */

function estimateTokens(s: string): number {
  let cjk = 0;
  for (const ch of s) if (/[　-鿿＀-￯]/.test(ch)) cjk++;
  return Math.round((cjk + (s.length - cjk) * 0.3) * 0.75);
}

const T0 = new Date(2026, 9, 1, 9, 0, 0).getTime();
const types: TaskTypeOption[] = [
  { id: 'grind', label: '学习', color: '#eab308' },
  { id: 'build', label: '开发', color: '#3b82f6' },
];

function library() {
  const tasks: Task[] = [];
  const relations: TaskRelation[] = [];
  const add = (id: string, title: string, status: Task['status'], parent?: string, est?: number) => {
    tasks.push({
      id,
      title,
      status,
      type: est ? 'grind' : undefined,
      createdAt: T0,
      updatedAt: T0,
      ...(est ? { estimateMinutes: est } : {}),
    });
    if (parent) {
      relations.push({ id: `r-${id}`, fromTaskId: parent, toTaskId: id, type: 'contains', createdAt: T0 });
    }
  };
  for (let g = 0; g < 8; g++) {
    // Older goals are mostly finished — the shape of a library used for months.
    const goalDone = g < 4;
    add(`g${g}`, `目标 ${g}：完成课程项目与复习计划`, goalDone ? 'done' : 'doing');
    for (let m = 0; m < 5; m++) {
      const mid = `g${g}m${m}`;
      add(mid, `阶段 ${m}：阅读资料并整理笔记`, goalDone || m < 3 ? 'done' : 'todo', `g${g}`);
      for (let l = 0; l < 4; l++) {
        add(`${mid}l${l}`, `第 ${l} 步：写代码、跑实验、记录结果`, goalDone || m < 3 ? 'done' : 'todo', mid, 60);
      }
    }
  }
  return { tasks, relations };
}

/** A conversation that has been going for a while: 12 prose messages, one
 *  earlier screenshot and one earlier pasted file. */
function history(): ChatMessage[] {
  const msgs: ChatMessage[] = [];
  for (let i = 0; i < 6; i++) {
    msgs.push({
      role: 'user',
      content: '我这周要交作业还要准备面试，感觉事情太多了，帮我看看怎么排。'.repeat(2),
      ...(i === 1 ? { images: ['data:image/png;base64,AAAA'] } : {}),
      ...(i === 2
        ? { attachments: [{ name: 'syllabus.md', mime: 'text/markdown', size: 6000, text: '课程大纲第一周内容介绍。'.repeat(500) }] }
        : {}),
    });
    msgs.push({
      role: 'assistant',
      content: '好的，我先看了你现在的目标和截止日期，建议先把作业拆成三步，再把面试准备放到周末。'.repeat(3),
    });
  }
  msgs.push({ role: 'user', content: '帮我把“准备 agent 岗面试”拆成任务，挂到目标 5 下面。' });
  return msgs;
}

/** Image cost as most vision APIs bill it for a screenshot (OpenAI high-detail
 *  1024×768 ≈ 765 tokens); the data URL itself is not counted as text. */
const IMAGE_TOKENS = 765;

/** What one message looks like on the wire, for prefix comparison. */
function wireKey(m: ChatMessage): string {
  return JSON.stringify([m.role, m.content, m.attachments?.map((a) => a.text), m.images, m.toolCalls, m.toolCallId]);
}

function messageTokens(m: ChatMessage): number {
  let n = estimateTokens(m.content ?? '');
  for (const a of m.attachments ?? []) n += estimateTokens(a.text ?? '');
  n += (m.images?.length ?? 0) * IMAGE_TOKENS;
  if (m.toolCalls) n += estimateTokens(JSON.stringify(m.toolCalls));
  return n;
}

/**
 * How the request was built before 2026-10-22, for the before/after table:
 * the clock sat at the top of the system prompt and list_tasks printed every
 * finished subtree in full.
 */
const LEGACY = { clockInSystem: true, expandDone: true };
const CURRENT = { clockInSystem: false, expandDone: false };
type Mode = typeof LEGACY;

/**
 * Two consecutive turns five minutes apart, four model calls each. A request's
 * cached share = its longest run of leading messages identical to some earlier
 * request (providers cache by prefix; tool schemas lead every request).
 */
async function simulate(mode: Mode) {
  const { tasks, relations } = library();
  const index = buildTaskTreeIndex(tasks, relations);
  const toolsTokens = estimateTokens(JSON.stringify(TOOL_DEFS));
  const memory = ['- 在读 ANU Master of Computing', '- 想投 agent 岗'].join('\n');
  const sent: string[][] = [];
  let prompt = 0;
  let cached = 0;
  let listTasksTokens = 0;
  let transcript = history();
  const t0 = new Date(2026, 9, 22, 9, 0).getTime();
  transcript.forEach((m, i) => (m.at = t0 - (transcript.length - i) * 60_000));
  for (let turn = 0; turn < 2; turn++) {
    const now = t0 + turn * 5 * 60_000;
    if (turn > 0) {
      transcript = [
        ...transcript,
        { role: 'assistant', content: '已提议新建「准备 agent 岗面试」并挂到目标 5 下面。', at: now - 60_000 },
        { role: 'user', content: '再帮我把简历修改也加进去。', at: now },
      ];
    } else {
      transcript[transcript.length - 1]!.at = now;
    }
    const ctx = createToolContext({ tasks, index, typeOptions: types });
    const clock = mode.clockInSystem
      ? `当前时间：2026-10-22 09:${String(turn * 5).padStart(2, '0')}（周四）。\n`
      : '';
    const sys: ChatMessage = { role: 'system', content: clock + buildSystemPrompt(types, memory) };
    const msgs: ChatMessage[] = mode.clockInSystem ? [sys, ...transcript] : stampMessageTimes([sys, ...transcript], now);
    const script = [
      { name: 'list_tasks', arguments: { expandDone: mode.expandDone } },
      { name: 'get_task', arguments: { taskId: 'g5' } },
      { name: 'create_task', arguments: { title: '准备 agent 岗面试', parentRef: 'g5' } },
    ];
    for (let i = 0; i <= script.length; i++) {
      const keys = msgs.map(wireKey);
      const sizes = msgs.map(messageTokens);
      let shared = 0;
      for (const prev of sent) {
        let k = 0;
        while (k < keys.length && k < prev.length && keys[k] === prev[k]) k++;
        shared = Math.max(shared, k);
      }
      const total = toolsTokens + sizes.reduce((s, x) => s + x, 0);
      const hit = (sent.length > 0 ? toolsTokens : 0) + sizes.slice(0, shared).reduce((s, x) => s + x, 0);
      prompt += total;
      cached += hit;
      sent.push(keys);
      const call = script[i];
      if (!call) break;
      const tc = { id: `c${turn}-${i}`, ...call };
      msgs.push({ role: 'assistant', content: '', toolCalls: [tc] });
      const result = await executeTool(tc, ctx);
      if (call.name === 'list_tasks') listTasksTokens = estimateTokens(result);
      msgs.push({ role: 'tool', toolCallId: tc.id, content: result });
    }
  }
  return { prompt, cached, listTasksTokens };
}

describe('agent request size', () => {
  it('reports the token budget of two typical turns, before vs after', async () => {
    const before = await simulate(LEGACY);
    const after = await simulate(CURRENT);
    const row = (label: string, r: typeof before) =>
      `${label}: prompt ≈ ${r.prompt} tok, of which cached ≈ ${r.cached} (${Math.round((r.cached / r.prompt) * 100)}%), uncached ≈ ${r.prompt - r.cached}; list_tasks ≈ ${r.listTasksTokens}`;
    console.log([row('before', before), row('after ', after)].join('\n'));
    // Folding finished subtrees must shrink what the agent reads, and moving
    // the clock off the system prompt must raise the cacheable share.
    expect(after.listTasksTokens).toBeLessThan(before.listTasksTokens);
    expect(after.prompt - after.cached).toBeLessThan(before.prompt - before.cached);
  });
});
