import { describe, expect, it } from 'vitest';
import type { Task, TaskRelation, TaskTypeOption } from '@/types/domain';
import type { ChatMessage } from '@/lib/ai/provider';
import { buildTaskTreeIndex } from '@/lib/taskTree';
import { buildSystemPrompt, stampMessageTimes } from './loop';
import { textForModel } from './attachments';
import { tasksNote, withSituation } from './situation';
import { TOOL_DEFS, createToolContext, executeTool, toolsFor } from './tools';
import { ALL_EXTRAS, ALL_VIEWS, BASIC_VIEWS, EVERYDAY_VIEWS, type FeatureKey } from '@/lib/modules';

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
  return JSON.stringify([m.role, textForModel(m), m.images, m.toolCalls, m.toolCallId]);
}

function messageTokens(m: ChatMessage): number {
  let n = estimateTokens(textForModel(m));
  n += (m.images?.length ?? 0) * IMAGE_TOKENS;
  if (m.toolCalls) n += estimateTokens(JSON.stringify(m.toolCalls));
  return n;
}

/** What changes with every message (notebook, permissions, work log…), about as
 *  long as it gets in everyday use. */
const notes = (turn: number) => `=== 你的记事本 ===\n第 ${turn} 次\n${'- [n1] 周五问面试进展（2026-10-23 18:00）\n'.repeat(25)}`;

/**
 * Two ways to build the request: `naive` with everything that changes at the
 * front of it, every tool offered and the finished tasks spelled out; `current`
 * as the app does it.
 */
type Mode = 'naive' | 'current';
const FEATURES: FeatureKey[] = [...EVERYDAY_VIEWS, 'timer'];

/**
 * Two consecutive turns five minutes apart, four model calls each. A request's
 * cached share = its longest run of leading messages identical to some earlier
 * request (providers cache by prefix; tool schemas lead every request).
 */
async function simulate(mode: Mode) {
  const { tasks, relations } = library();
  const index = buildTaskTreeIndex(tasks, relations);
  const naive = mode === 'naive';
  const toolsTokens = estimateTokens(JSON.stringify(naive ? TOOL_DEFS : toolsFor(FEATURES)));
  const memory = ['- 在读新闻传播专业硕士', '- 想投 agent 岗'].join('\n');
  const sent: string[][] = [];
  let prompt = 0;
  let cached = 0;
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
    const clock = naive ? `当前时间：2026-10-22 09:${String(turn * 5).padStart(2, '0')}（周四）。\n` : '';
    const sys: ChatMessage = { role: 'system', content: clock + buildSystemPrompt(types, memory, [], '助手', naive ? undefined : FEATURES) + (naive ? notes(turn) : '') };
    const msgs: ChatMessage[] = naive ? [sys, ...transcript] : withSituation(stampMessageTimes([sys, ...transcript], now), `${await tasksNote(ctx)}\n\n${notes(turn)}`);
    const script = [
      // Told how things stand, it need not look them up first.
      ...(naive ? [{ name: 'list_tasks', arguments: { expandDone: true } }] : []),
      { name: 'get_task', arguments: { taskId: 'g5' } },
      { name: 'create_task', arguments: { deadlineIso: '2030-01-31', title: '准备 agent 岗面试', parentRef: 'g5' } },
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
      msgs.push({ role: 'tool', toolCallId: tc.id, content: result });
    }
  }
  return { prompt, cached };
}

describe('agent request size', () => {
  it('keeps two typical turns to a fraction of what they could cost', async () => {
    const [naive, current] = [await simulate('naive'), await simulate('current')];
    // Cached tokens cost about a tenth.
    const price = (r: typeof naive) => Math.round(r.prompt - r.cached + r.cached / 10);
    const row = (label: string, r: typeof naive) => `${label}: prompt ≈ ${r.prompt}, cached ${Math.round((r.cached / r.prompt) * 100)}%, charged as ≈ ${price(r)}`;
    console.log([row('naive  ', naive), row('current', current)].join('\n'));
    expect(price(current)).toBeLessThan(price(naive) * 0.6);
    expect(price(current)).toBeLessThan(45_000);
  });

  it('keeps what every request carries within its budget', () => {
    const fixed = (f: FeatureKey[]) => estimateTokens(JSON.stringify(toolsFor(f))) + estimateTokens(buildSystemPrompt(types, '', [], '助手', f));
    const sizes = { basic: fixed(BASIC_VIEWS), everyday: fixed(FEATURES), all: fixed([...ALL_VIEWS, ...ALL_EXTRAS]) };
    console.log(JSON.stringify(sizes));
    // A new tool or rule has to earn its place: shorten something before
    // raising these.
    expect(sizes.basic).toBeLessThan(17_500);
    expect(sizes.everyday).toBeLessThan(18_500);
    expect(sizes.all).toBeLessThan(20_000);
  });

  it('offers a tool only with the feature it works on', () => {
    const names = (f: FeatureKey[]) => toolsFor(f).map((d) => d.name);
    expect(names(BASIC_VIEWS)).not.toEqual(expect.arrayContaining(['write_diary']));
    expect(names(BASIC_VIEWS).filter((n) => ['timer', 'log_game', 'engagements', 'get_schedule', 'get_stack'].includes(n))).toEqual([]);
    expect(names([...ALL_VIEWS, ...ALL_EXTRAS])).toHaveLength(TOOL_DEFS.length);
    expect(buildSystemPrompt(types, '', [], '助手', BASIC_VIEWS)).not.toMatch(/write_diary|log_game|get_stack|get_schedule/);
  });
});
