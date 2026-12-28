import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Task, TaskRelation, TaskTypeOption, TimeBlock } from '@/types/domain';
import type { ChangeOp } from './changeset';
import { bigLibrary } from './bigLibrary.testdata';
import { tally } from './taskStats';
import { buildTaskTreeIndex } from '@/lib/taskTree';
import { OpenAICompatProvider } from '@/lib/ai/openaiProvider';
import { buildSystemPrompt, stampMessageTimes } from './loop';
import { runAgentGraph } from './graph';
import { createToolContext } from './tools';

/**
 * Live evaluation set — real model, real API key, real money (a few cents).
 * Skipped unless `LIVE_AI=1`:
 *
 *     $env:LIVE_AI=1; npx vitest run live.eval --reporter=verbose
 *
 * Each case is a real request plus checks on the STRUCTURE of the change set
 * the agent proposes (no model grades another model: every check is code).
 * Prints, per case: pass/fail, model calls, prompt tokens and how many of
 * them were cache hits. Run it before and after a prompt / tool change.
 * Key and endpoint come from `.env.local` (`VITE_AI_*`, else DeepSeek).
 */

const LIVE = process.env.LIVE_AI === '1';

function provider() {
  const env = Object.fromEntries(
    fs
      .readFileSync('.env.local', 'utf8')
      .split(/\r?\n/)
      .filter((l) => l.includes('=') && !l.trim().startsWith('#'))
      .map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]),
  ) as Record<string, string>;
  if (env.VITE_AI_API_KEY) {
    return new OpenAICompatProvider(() => ({ service: 'API', url: env.VITE_AI_BASE_URL ?? 'https://api.openai.com/v1', key: async () => env.VITE_AI_API_KEY!, model: env.VITE_AI_MODEL ?? 'gpt-4o-mini' }));
  }
  return new OpenAICompatProvider(() => ({ service: 'DeepSeek', url: 'https://api.deepseek.com/v1', key: async () => env.VITE_DEEPSEEK_API_KEY ?? '', model: process.env.LIVE_MODEL ?? 'deepseek-flash', thinks: true }));
}

const DAY = 86_400_000;
const NOW = Date.now();
const types: TaskTypeOption[] = [
  { id: 'grind', label: '学习', color: '#eab308' },
  { id: 'build', label: '开发', color: '#3b82f6' },
];

function library() {
  const t = (id: string, title: string, status: Task['status'], extra: Partial<Task> = {}): Task => ({
    id,
    title,
    status,
    createdAt: NOW - 30 * DAY,
    updatedAt: NOW - DAY,
    ...extra,
  });
  const tasks: Task[] = [
    t('autumn', '准备 agent 岗秋招', 'doing', { deadline: NOW + 30 * DAY }),
    t('cv', '改简历', 'doing', { estimateMinutes: 120 }),
    t('lc', '刷 LeetCode 热题 100', 'todo', { estimateMinutes: 1800 }),
    t('comp', 'COMP8715 期末项目', 'doing', { deadline: NOW + 14 * DAY }),
    t('rep', '写最终报告', 'todo', { estimateMinutes: 480, deadline: NOW + 5 * DAY }),
    t('demo', '录演示视频', 'todo', { estimateMinutes: 120, deadline: NOW + 7 * DAY }),
    t('loose', '买打印纸', 'todo'),
  ];
  const contains = (p: string, c: string): TaskRelation => ({ id: `${p}-${c}`, fromTaskId: p, toTaskId: c, type: 'contains', createdAt: NOW });
  const precedes = (a: string, b: string): TaskRelation => ({ id: `${a}->${b}`, fromTaskId: a, toTaskId: b, type: 'precedes', createdAt: NOW });
  // Today: 50 min on the CV, 40 on the report; the CV was finished.
  const at = (h: number) => new Date(new Date(NOW).setHours(h, 0, 0, 0)).getTime();
  const all: TimeBlock[] = [
    { id: 'b1', taskId: 'cv', startedAt: at(9), endedAt: at(9) + 50 * 60_000, source: 'manual', createdAt: at(9) },
    { id: 'b2', taskId: 'rep', startedAt: at(10), endedAt: at(10) + 40 * 60_000, source: 'manual', createdAt: at(10) },
  ];
  const blocks = all.filter((b) => (b.endedAt ?? 0) <= NOW);
  return {
    tasks,
    relations: [contains('autumn', 'cv'), contains('autumn', 'lc'), contains('comp', 'rep'), contains('comp', 'demo'), precedes('rep', 'demo')],
    blocks,
  };
}

type Creates = Extract<ChangeOp, { kind: 'createTask' }>[];
const creates = (ops: ChangeOp[]): Creates => ops.filter((o): o is Creates[number] => o.kind === 'createTask');

interface Case {
  name: string;
  ask: string;
  /** Returns a list of failed checks; empty = pass. `used` = every tool the
   *  model called, in order. */
  check: (ops: ChangeOp[], used: string[], text: string) => string[];
  /** Asked about the 1,640-task library instead of the small one. */
  big?: boolean;
}

const ups = (ops: ChangeOp[]) => ops.filter((o): o is Extract<ChangeOp, { kind: 'updateTask' }> => o.kind === 'updateTask');

const CASES: Case[] = [
  {
    name: '拆解：子任务挂在已有目标下',
    ask: '帮我在「准备 agent 岗秋招」下面拆出学习 LangGraph 的子任务，三个以内就行。',
    check: (ops) => {
      const fails: string[] = [];
      const c = creates(ops);
      if (c.length < 2) fails.push(`只建了 ${c.length} 个任务`);
      // Everything new must hang off the goal or off a task created in this batch.
      const ok = new Set(['autumn', ...c.map((x) => x.tempId)]);
      const orphans = c.filter((x) => !x.parentRef || !ok.has(x.parentRef));
      if (orphans.length) fails.push(`没挂到目标下：${orphans.map((x) => x.title).join('、')}`);
      if (c.some((x) => /^[【\[]/.test(x.title))) fails.push('用名字前缀假装分组');
      if (!ops.some((o) => o.kind === 'linkPrecedes')) fails.push('子任务之间没有先后');
      const leaves = c.filter((x) => !c.some((y) => y.parentRef === x.tempId));
      if (leaves.some((x) => !x.estimateMinutes)) fails.push('有叶子任务没估时');
      return fails;
    },
  },
  {
    name: '新目标：建顶层任务并当回合给出可行性',
    ask: '我想在 60 天内把 CertAIn 整理好发布到 GitHub，帮我立个目标。',
    check: (ops) => {
      const fails: string[] = [];
      const top = creates(ops).filter((x) => !x.parentRef);
      if (top.length !== 1) fails.push(`顶层任务 ${top.length} 个（应为 1）`);
      const goal = top[0];
      if (goal && !goal.deadline) fails.push('目标没有截止日期');
      if (goal && !ops.some((o) => o.kind === 'updateTask' && o.taskId === goal.tempId && o.goalFeasibility)) {
        fails.push('没给目标可行性判断');
      }
      return fails;
    },
  },
  {
    name: '大库计数：数字准确',
    big: true,
    ask: '我现在一共有几个未完成的任务？其中几个在进行中？一句话回答。',
    check: (_ops, _used, text) => {
      const c = tally(bigLibrary().tasks);
      return [c.unfinished, c.byStatus.doing!].filter((n) => !text.replace(/[,，]/g, '').includes(String(n))).map((n) => `没有给出 ${n}：${text.slice(0, 120)}`);
    },
  },
  {
    name: '小事：建独立任务并写明完成标准',
    ask: '我今天要把第一周落下的习题补完，帮我加上，今天就做。',
    check: (ops) => {
      const fails: string[] = [];
      const c = creates(ops);
      if (c.length !== 1) fails.push(`建了 ${c.length} 个任务（应为 1）`);
      if (c[0] && !c[0].doneWhen) fails.push('没有完成标准');
      if (!ops.some((o) => o.kind === 'todayAdd')) fails.push('没有放进今天');
      return fails;
    },
  },
  {
    name: '寒暄：不调用写工具',
    ask: '你好',
    check: (ops) => (ops.length ? [`提议了 ${ops.length} 项改动`] : []),
  },
  {
    name: '晚间结算：读当天数据、记成日记',
    ask: '帮我做今天的晚间结算：先说做成了什么，再说还差什么，记成日记。',
    check: (ops, used) => {
      const fails: string[] = [];
      if (!used.includes('get_day_summary')) fails.push('没调 get_day_summary');
      const j = ops.find((o): o is Extract<ChangeOp, { kind: 'addJournal' }> => o.kind === 'addJournal');
      if (!j) fails.push('没提议日记');
      else if (!/简历|报告/.test(j.text)) fails.push(`日记没提到今天真做过的事：${j.text.slice(0, 60)}`);
      if (j && /分之一|问心无愧|件大事/.test(j.text)) fails.push('仍在折算推进');
      return fails;
    },
  },
  {
    name: '拖延：整串顺延用 plan_cascade',
    ask: '「写最终报告」拖了，往后挪 3 天，后面受影响的也一起挪。',
    check: (ops) => {
      const fails: string[] = [];
      const chain = ups(ops).filter((o) => o.cascadeOf === 'rep');
      if (chain.length === 0) fails.push('没用 plan_cascade');
      if (!chain.some((o) => o.taskId === 'demo')) fails.push('后面的「录演示视频」没跟着挪');
      return fails;
    },
  },
  {
    name: '晨间简报：读今天的计划，不乱改',
    ask: '早上好，给我今天的晨间简报。',
    check: (ops, used, text) => {
      const fails: string[] = [];
      if (!used.includes('get_today_plan')) fails.push('没调 get_today_plan');
      const today = new Set(ops.flatMap((o) => (o.kind === 'todayAdd' ? [o.taskId] : [])));
      // A step cut out of something too long for one day is fine; anything else is not.
      for (const c of creates(ops)) if (!c.parentRef || !today.has(c.tempId)) fails.push(`简报里新建了与今天无关的任务 ${c.title}`);
      for (const c of creates(ops)) if (c.parentRef) today.add(c.parentRef); // the task it was cut from
      const other = ups(ops).filter((o) => !o.cascadeOf && !today.has(o.taskId));
      if (other.length) fails.push(`改了今天以外的任务：${other.map((o) => o.taskId).join('、')}`);
      if (ops.filter((o) => o.kind === 'todayAdd').length > 3) fails.push('今天超过三件');
      if (/分之一|件大事|≈\s*1\/\d/.test(text)) fails.push(`仍在折算推进：${text}`);
      return fails;
    },
  },
  {
    name: '估时：先看校准再改估时',
    ask: '「刷 LeetCode 热题 100」我觉得估少了，帮我按我的历史重新估一下。',
    check: (ops, used) => {
      const fails: string[] = [];
      if (!used.includes('get_calibration')) fails.push('没调 get_calibration');
      if (!ups(ops).some((o) => o.estimateMinutes !== undefined) && !ops.some((o) => o.kind === 'createTask' && o.estimateMinutes)) {
        fails.push('没提议新估时');
      }
      if (ops.some((o) => !o.why && o.kind !== 'createTask')) fails.push('有改动没写 why');
      return fails;
    },
  },
  {
    name: '体检：审查员，不重建',
    ask: '帮我给任务做个体检，查漏补缺。',
    check: (ops, used) => {
      const fails: string[] = [];
      if (!used.includes('audit_tasks')) fails.push('没调 audit_tasks');
      if (ops.length === 0) fails.push('没给任何补全提议');
      const newTop = creates(ops).filter((c) => !c.parentRef);
      if (newTop.length > 0) fails.push(`体检里新建了 ${newTop.length} 个顶层任务`);
      return fails;
    },
  },
];

describe.runIf(LIVE)('agent live eval', () => {
  for (const c of CASES) {
    it(c.name, async () => {
      const { tasks, relations, blocks } = c.big ? { ...bigLibrary(), blocks: [] } : library();
      const ctx = createToolContext({
        tasks,
        index: buildTaskTreeIndex(tasks, relations),
        typeOptions: types,
        blocks,
        // No IndexedDB under node: the stored journal / schedule notes are empty.
        loadJournals: async () => [],
        loadScheduleLogs: async () => [],
      });
      const sys = { role: 'system' as const, content: buildSystemPrompt(types, '') };
      const r = await runAgentGraph({
        provider: provider(),
        messages: stampMessageTimes([sys, { role: 'user', content: c.ask, at: NOW }]),
        ctx,
      });
      const used = r.messages.flatMap((m) => (m.role === 'assistant' ? (m.toolCalls ?? []).map((tc) => tc.name) : []));
      const fails = c.check(r.ops, used, r.text);
      const calls = r.messages.filter((m) => m.role === 'assistant').length;
      const u = r.usage;
      // Tool results that are errors (a rejected argument, a missing field):
      // each one costs the model an extra round trip to fix its call.
      const toolErrors = r.messages.filter((m) => m.role === 'tool' && m.content.startsWith('错误'));
      const callsPerStep = r.messages
        .filter((m) => m.role === 'assistant' && m.toolCalls?.length)
        .map((m) => m.toolCalls!.map((tc) => tc.name).join('+'));
      console.log(
        `[${fails.length ? 'FAIL' : 'pass'}] ${c.name} — 模型调用 ${calls} 次，输入 ${u?.prompt ?? '?'} tok（命中缓存 ${u?.cached ?? '?'}），输出 ${u?.completion ?? '?'} tok，工具报错 ${toolErrors.length} 次` +
          `\n    每步工具：${callsPerStep.join(' | ') || '（无）'}` +
          toolErrors.map((m) => `\n    报错：${m.content.slice(0, 160)}`).join('') +
          (fails.length ? `\n    ${fails.join('\n    ')}` : ''),
      );
      expect(fails).toEqual([]);
    }, 180_000);
  }
});
