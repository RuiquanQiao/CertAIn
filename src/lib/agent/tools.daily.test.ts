import { planDayOf } from '@/lib/today';
import { describe, expect, it } from 'vitest';
import type { Task, TaskRelation, TimeBlock } from '@/types/domain';
import { buildTaskTreeIndex } from '@/lib/taskTree';
import { createToolContext, executeTool, TOOL_DEFS } from './tools';
import type { ChangeOp } from './changeset';

/**
 * The daily-loop tools (docs/ai-agent.md C4 / C5): the numbers come from code,
 * the model only narrates — these pin the code side down.
 */

const H = 3_600_000;
const D = 24 * H;
const today = new Date(2026, 9, 20).getTime();
const now = today + 21 * H;
const long = today - 40 * D;

const task = (id: string, extra: Partial<Task> = {}): Task => ({
  id,
  title: id,
  status: 'todo',
  createdAt: long,
  updatedAt: long,
  ...extra,
});
const rel = (type: 'contains' | 'precedes', from: string, to: string): TaskRelation => ({
  id: `${type}:${from}:${to}`,
  type,
  fromTaskId: from,
  toTaskId: to,
  createdAt: 0,
});
const block = (taskId: string, start: number, min: number): TimeBlock => ({
  id: `${taskId}@${start}`,
  taskId,
  startedAt: start,
  endedAt: start + min * 60_000,
  source: 'manual',
  createdAt: start,
});

function setup() {
  const tasks = [
    task('G', { title: '期末复习', deadline: today + 3 * D + 23 * H + 59 * 60_000 }),
    task('g1', { title: '第一章', estimateMinutes: 600 }),
    task('g2', { title: '第二章', estimateMinutes: 600, deadline: today + 5 * D }),
    task('g3', { title: '第三章', estimateMinutes: 600, deadline: today + 7 * D }),
    task('loose', { title: '买牛奶' }),
  ];
  const relations = [
    rel('contains', 'G', 'g1'),
    rel('contains', 'G', 'g2'),
    rel('contains', 'G', 'g3'),
    rel('precedes', 'g1', 'g2'),
    rel('precedes', 'g2', 'g3'),
  ];
  const index = buildTaskTreeIndex(tasks, relations);
  const blocks = [block('g1', today + 9 * H, 90), ...[1, 2, 3, 4].map((k) => block('g1', today - k * D + 9 * H, 20))];
  const ctx = createToolContext({
    tasks,
    index,
    typeOptions: [],
    blocks,
    now: () => now,
    tuning: { deviationDays: 3, paceDays: 7 },
  });
  return { ctx, tasks };
}

const call = (name: string, args: Record<string, unknown> = {}) => ({ id: name, name, arguments: args });

describe('daily-loop tools', () => {
  it('every new tool is advertised', () => {
    const names = TOOL_DEFS.map((d) => d.name);
    for (const n of ['get_day_summary', 'get_today_plan', 'get_time_blocks', 'get_stack', 'update_stack', 'get_schedule', 'get_journals', 'get_calibration', 'audit_tasks', 'plan_cascade', 'suggest_replies']) {
      expect(names).toContain(n);
    }
  });

  it('get_day_summary reports today in the code’s numbers, and flags the goal falling behind', async () => {
    const { ctx } = setup();
    const out = JSON.parse(await executeTool(call('get_day_summary'), ctx));
    expect(out.totalMin).toBe(90);
    const g = out.goals.find((x: { goalId: string }) => x.goalId === 'G');
    expect(g.todayMin).toBe(90);
    // Minutes are never turned into a share of the goal (2026-12-28).
    expect(JSON.stringify(out)).not.toMatch(/≈1\/|大事|问心无愧|todayShare/);
    expect(g.shortDaysInARow).toBeGreaterThanOrEqual(3);
    expect(g.state).toBe('behind');
    expect(g.suggestedDeadline).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('get_today_plan picks the next doable step, not one that must wait for it', async () => {
    const { ctx } = setup();
    const out = JSON.parse(await executeTool(call('get_today_plan'), ctx));
    expect(out.candidates.map((i: { id: string }) => i.id)).toEqual(['g1']);
    expect(out.fallingBehind.length).toBe(1);
  });

  it('plan_cascade moves the chain in code and groups it under the task moved', async () => {
    const { ctx } = setup();
    const msg = await executeTool(call('plan_cascade', { taskId: 'g2', delayDays: 4, why: '第一章拖了' }), ctx);
    expect(msg).toContain('级联顺延');
    const ups = ctx.ops.filter((o): o is Extract<ChangeOp, { kind: 'updateTask' }> => o.kind === 'updateTask');
    expect(ups.map((o) => o.taskId)).toEqual(['g2', 'g3', 'G']);
    expect(ups.every((o) => o.cascadeOf === 'g2')).toBe(true);
    expect(ups[0]!.why).toBe('第一章拖了');
    expect(ups[1]!.why).toContain('保持原来的 2 天间隔');
    // Planning the same task again replaces the chain instead of stacking it.
    await executeTool(call('plan_cascade', { taskId: 'g2', delayDays: 1 }), ctx);
    const again = ctx.ops.filter((o): o is Extract<ChangeOp, { kind: 'updateTask' }> => o.kind === 'updateTask');
    expect(again).toHaveLength(3);
    expect(again[0]!.deadline).toBe(today + 6 * D);
  });

  it('audit_tasks leaves standalone tasks alone and asks for done criteria and smaller pieces', async () => {
    const { ctx } = setup();
    const out = JSON.parse(await executeTool(call('audit_tasks'), ctx));
    expect(out).not.toHaveProperty('looseTopLevel');
    expect(JSON.stringify(out)).not.toContain('挂进');
    expect(out.goalsWithoutDeadline.items.join()).not.toContain('买牛奶');
    expect(out.tooLongForOneSitting.count).toBe(3);
    expect(out.goalsNotJudged.items.join()).toContain('期末复习');
  });

  it('update_today takes new tasks and other days, warns past three, and refuses finished ones', async () => {
    const { ctx, tasks } = setup();
    await executeTool(call('create_task', { deadlineIso: '2030-01-31', title: '交实验报告', ref: 'lab', doneWhen: '已提交并收到回执' }), ctx);
    expect(ctx.ops[0]).toMatchObject({ kind: 'createTask', doneWhen: '已提交并收到回执' });
    expect(await executeTool(call('update_today', { add: ['lab', 'g1'] }), ctx)).toContain('交实验报告');
    expect(await executeTool(call('update_today', { add: ['g2', 'g3'] }), ctx)).toContain('多于默认的 3 件');
    expect(ctx.ops.filter((o) => o.kind === 'todayAdd')).toHaveLength(4);
    expect(await executeTool(call('update_today', { add: ['loose'], date: '2026-10-23' }), ctx)).toContain('2026-10-23 加入 买牛奶');
    expect(ctx.ops.at(-1)).toMatchObject({ kind: 'todayAdd', taskId: 'loose', later: true });
    expect(await executeTool(call('update_today', { add: ['loose'], date: '2026-10-01' }), ctx)).toContain('错误');
    tasks.find((t) => t.id === 'loose')!.status = 'done';
    expect(await executeTool(call('update_today', { remove: ['g1'], add: ['loose'] }), ctx)).toContain('错误');
  });

  it('a task carries the project it belongs to, written as it already is; its parts go with it', async () => {
    const { ctx, tasks } = setup();
    tasks.find((t) => t.id === 'G')!.project = 'Moss';
    await executeTool(call('create_task', { deadlineIso: '2030-01-31', title: '重做首页', project: ' moss ' }), ctx);
    expect(ctx.ops.at(-1)).toMatchObject({ kind: 'createTask', project: 'Moss' });
    expect(await executeTool(call('get_task', { taskId: 'g1' }), ctx)).toContain('"project":"Moss"');
  });

  it('get_today_plan says what the coming days hold and what today changes', async () => {
    const { ctx } = setup();
    const plan = JSON.parse(await executeTool(call('get_today_plan'), ctx));
    expect(plan.comingDays).toHaveLength(6);
    // A chapter of ten hours is no day's work: it is to be broken down first.
    expect(plan.comingDays.flatMap((d: { tasks: { title: string }[] }) => d.tasks.map((x) => x.title))).toEqual([]);
    expect(plan.toBreakDown.tasks.map((x: { title: string }) => x.title)).toEqual(['第一章', '第二章', '第三章']);
    const g = plan.effects.find((x: { goal: string }) => x.goal === '期末复习');
    expect(g.ifNotToday >= g.ifDone).toBe(true);
    expect(g.due).toBe('2026-10-23');
  });

  it('once today’s picks are done, the plan says to stop', async () => {
    const { ctx, tasks } = setup();
    const day = planDayOf(now, 5);
    Object.assign(tasks.find((t) => t.id === 'loose')!, { plannedFor: [{ day, at: 1 }], status: 'done', completedAt: now });
    const plan = JSON.parse(await executeTool(call('get_today_plan'), ctx));
    expect(plan.picks).toMatchObject({ done: 1, total: 1, allDone: true });
    expect(plan.note).toContain('不要再推荐任务');
    const sum = JSON.parse(await executeTool(call('get_day_summary'), ctx));
    expect(sum.picks.allDone).toBe(true);
    const list = await executeTool(call('list_tasks'), ctx);
    expect(list).toMatch(/期末复习 \([^)]*⭐目标/);
    expect(list).not.toMatch(/买牛奶 \([^)]*⭐目标/);
  });

  it('write tools carry the why; suggest_replies and update_stack land on the context', async () => {
    const { ctx } = setup();
    await executeTool(call('create_task', { deadlineIso: '2030-01-31', title: '第四章', parentRef: 'G', why: '大纲里还有一章' }), ctx);
    expect(ctx.ops[0]).toMatchObject({ kind: 'createTask', why: '大纲里还有一章' });
    await executeTool(call('suggest_replies', { options: ['补任务', '挪截止', '砍范围'] }), ctx);
    expect(ctx.replies).toEqual(['补任务', '挪截止', '砍范围']);
    await executeTool(call('update_stack', { push: ['g1'] }), ctx);
    expect(ctx.ops.at(-1)).toMatchObject({ kind: 'stackPush', taskId: 'g1' });
  });

  it('get_calibration falls back to the rule of thumb without history', async () => {
    const { ctx } = setup();
    const out = await executeTool(call('get_calibration'), ctx);
    expect(out).toContain('通常 ×1.0');
    expect(out).toContain('×1.20');
  });
});
