import { describe, expect, it } from 'vitest';
import type { Task, TaskRelation, TaskTypeOption } from '@/types/domain';
import { buildTaskTreeIndex } from '@/lib/taskTree';
import { createToolContext, executeTool, totalEstimateMin } from './tools';

/**
 * The estimating contract (2026-08-22): the agent estimates the way a person does,
 * breaking a big task into subtasks and estimating those; adding them up is the
 * app's job, never the agent's.
 *
 * So: one `estimateMinutes` = that task's OWN share, and the tools hand the
 * model the subtree total already summed. These tests pin the summing down —
 * a prompt can drift, arithmetic shouldn't.
 */

const T0 = new Date(2026, 2, 2, 9, 0, 0).getTime();

function task(id: string, title: string, estimateMinutes?: number): Task {
  return {
    id,
    title,
    status: 'todo',
    createdAt: T0,
    updatedAt: T0,
    ...(estimateMinutes !== undefined ? { estimateMinutes } : {}),
  };
}

function contains(parent: string, child: string): TaskRelation {
  return {
    id: `r-${parent}-${child}`,
    fromTaskId: parent,
    toTaskId: child,
    type: 'contains',
    createdAt: T0,
  };
}

const types: TaskTypeOption[] = [{ id: 'grind', label: '学习', color: '#eab308' }];

/** A goal with two children, one of which has a child of its own. Only the
 *  leaves carry estimates — the shape the agent is now told to produce.
 *  `branchOwn` gives the middle branch a share of its own (wrap-up work that
 *  belongs to no child). */
function fixture(branchOwn?: number) {
  const tasks = [
    task('goal', '系统学习 AI Agent'),
    task('c1', 'Agent 核心概念', 180),
    task('c2', 'ReAct 与 Tool Use', branchOwn),
    task('c2a', '读 ReAct 论文', 90),
    task('c2b', '手写一个 ReAct 循环', 150),
  ];
  const relations = [
    contains('goal', 'c1'),
    contains('goal', 'c2'),
    contains('c2', 'c2a'),
    contains('c2', 'c2b'),
  ];
  const index = buildTaskTreeIndex(tasks, relations);
  return createToolContext({ tasks, index, typeOptions: types });
}

describe('totalEstimateMin', () => {
  it('sums a leaf to its own estimate', () => {
    expect(totalEstimateMin(fixture(), 'c1')).toBe(180);
  });

  it('sums a branch that has no estimate of its own', () => {
    expect(totalEstimateMin(fixture(), 'c2')).toBe(240);
  });

  it('sums the whole tree at the goal', () => {
    expect(totalEstimateMin(fixture(), 'goal')).toBe(420);
  });

  it('adds a parent’s own share on top of its children', () => {
    const ctx = fixture(30);
    expect(totalEstimateMin(ctx, 'c2')).toBe(270);
    expect(totalEstimateMin(ctx, 'goal')).toBe(450);
  });

  it('is zero for a task nothing under it is estimated', () => {
    const ctx = createToolContext({
      tasks: [task('lone', '读一篇论文')],
      index: buildTaskTreeIndex([task('lone', '读一篇论文')], []),
      typeOptions: types,
    });
    expect(totalEstimateMin(ctx, 'lone')).toBe(0);
  });
});

describe('list_tasks hands the model the total, not the arithmetic', () => {
  it('shows a leaf’s own estimate plainly', async () => {
    const out = await executeTool({ id: '1', name: 'list_tasks', arguments: {} }, fixture());
    expect(out).toContain('估180m');
  });

  it('shows own AND total on a task with children', async () => {
    const out = await executeTool({ id: '1', name: 'list_tasks', arguments: {} }, fixture());
    // The goal itself has no own estimate but its subtree is 420m.
    expect(out).toContain('自估0m·合计420m');
    // The middle branch: no own estimate, 240m underneath.
    expect(out).toContain('自估0m·合计240m');
  });

  it('never prints a bare own-estimate for a parent, which would read as the total', async () => {
    const out = await executeTool({ id: '1', name: 'list_tasks', arguments: {} }, fixture(30));
    expect(out).toContain('自估30m·合计270m');
    // A bare `估30m` on a branch would look like the whole branch costs 30m.
    expect(out).not.toContain('(todo, 估30m)');
  });
});

/**
 * Finished subtrees fold to one line (token budget, 2026-10-22) — but only
 * when *everything* under them is finished: a live task anywhere below keeps
 * its whole path open, or the agent would plan blind.
 */
describe('list_tasks folds finished subtrees', () => {
  function withStatuses(statuses: Record<string, Task['status']>) {
    const ctx = fixture();
    for (const t of ctx.tasks) if (statuses[t.id]) t.status = statuses[t.id]!;
    return ctx;
  }

  it('folds a branch whose every task is done or dropped', async () => {
    const ctx = withStatuses({ c2: 'done', c2a: 'done', c2b: 'dropped' });
    const out = await executeTool({ id: '1', name: 'list_tasks', arguments: {} }, ctx);
    expect(out).toContain('已折叠 2 个子任务');
    expect(out).not.toContain('读 ReAct 论文');
  });

  it('keeps a done branch open while any task under it is still live', async () => {
    const ctx = withStatuses({ c2: 'done', c2a: 'done' });
    const out = await executeTool({ id: '1', name: 'list_tasks', arguments: {} }, ctx);
    expect(out).not.toContain('已折叠');
    expect(out).toContain('手写一个 ReAct 循环');
  });

  it('opens folded branches on request', async () => {
    const ctx = withStatuses({ c2: 'done', c2a: 'done', c2b: 'done' });
    const all = await executeTool({ id: '1', name: 'list_tasks', arguments: { expandDone: true } }, ctx);
    expect(all).toContain('读 ReAct 论文');
    const one = await executeTool({ id: '2', name: 'list_tasks', arguments: { rootId: 'c2' } }, ctx);
    expect(one).toContain('读 ReAct 论文');
    expect(one).not.toContain('Agent 核心概念');
  });
});

/** `ref` lets one model call build a whole tree: later calls in the same
 *  batch point at a task by the name the model gave it (2026-10-22). */
describe('create_task ref', () => {
  it('no task without a date: it is sent back, with what to do about it', async () => {
    const ctx = fixture();
    expect(await executeTool({ id: '1', name: 'create_task', arguments: { title: '调整作息' } }, ctx)).toMatch(/截止日期.*flexible/);
    expect(ctx.ops).toEqual([]);
  });
  it('uses the model-chosen ref as the tempId so later calls can point at it', async () => {
    const ctx = fixture();
    await executeTool({ id: '1', name: 'create_task', arguments: { deadlineIso: '2030-01-31', title: '学 LangGraph', ref: 'lg', parentRef: 'goal' } }, ctx);
    await executeTool({ id: '2', name: 'create_task', arguments: { deadlineIso: '2030-01-31', title: '读文档', ref: 'docs', parentRef: 'lg' } }, ctx);
    await executeTool({ id: '3', name: 'link_precedes', arguments: { fromRef: 'docs', toRef: 'lg' } }, ctx);
    expect(ctx.ops[0]).toMatchObject({ kind: 'createTask', tempId: 'lg' });
    expect(ctx.ops[1]).toMatchObject({ kind: 'createTask', tempId: 'docs', parentRef: 'lg' });
  });

  it('falls back to tmp_N when the ref is taken by a real task or an earlier ref', async () => {
    const ctx = fixture();
    const a = await executeTool({ id: '1', name: 'create_task', arguments: { deadlineIso: '2030-01-31', title: 'A', ref: 'c1' } }, ctx);
    await executeTool({ id: '2', name: 'create_task', arguments: { deadlineIso: '2030-01-31', title: 'B', ref: 'x' } }, ctx);
    const c = await executeTool({ id: '3', name: 'create_task', arguments: { deadlineIso: '2030-01-31', title: 'C', ref: 'x' } }, ctx);
    expect(a).toContain('tempId=tmp_1');
    expect(c).toContain('tempId=tmp_2');
  });
});

describe('get_task separates own from total', () => {
  it('reports both numbers for a parent', async () => {
    const out = await executeTool(
      { id: '1', name: 'get_task', arguments: { taskId: 'c2' } },
      fixture(),
    );
    const parsed = JSON.parse(out);
    expect(parsed.estimateOwnMin).toBeNull();
    expect(parsed.estimateTotalMin).toBe(240);
  });

  it('reports own === total for a leaf', async () => {
    const out = await executeTool(
      { id: '1', name: 'get_task', arguments: { taskId: 'c1' } },
      fixture(),
    );
    const parsed = JSON.parse(out);
    expect(parsed.estimateOwnMin).toBe(180);
    expect(parsed.estimateTotalMin).toBe(180);
  });
});

describe('module tools', () => {
  const ctxWith = () =>
    createToolContext({
      tasks: [],
      index: buildTaskTreeIndex([], []),
      typeOptions: [],
      modules: ['agent', 'graph'],
      moduleLabel: (k) => k,
    });

  it('several propose_setup calls make one card, the later one holding where they disagree', async () => {
    const ctx = ctxWith();
    await executeTool({ id: '1', name: 'propose_setup', arguments: { add: ['table'], reasons: [] } }, ctx);
    const out = await executeTool(
      { id: '2', name: 'propose_setup', arguments: { add: ['checklist', 'pace'], remove: ['graph'], reasons: [{ key: 'checklist', why: '你说只想知道今天干嘛' }] } },
      ctx,
    );
    expect(out).toContain('已加入提议');
    await executeTool({ id: '3', name: 'propose_setup', arguments: { remove: [], add: [], reasons: [] } }, ctx);
    expect(ctx.ops).toEqual([
      { kind: 'setModules', add: ['table', 'checklist', 'pace'], remove: ['graph'], reasons: [{ key: 'checklist', why: '你说只想知道今天干嘛' }] },
    ]);
  });

  it('propose_setup with reasons only says that nothing was proposed', async () => {
    const ctx = ctxWith();
    const out = await executeTool({ id: '1', name: 'propose_setup', arguments: { reasons: [{ key: 'table', why: '想看列表' }] } }, ctx);
    expect(out).toMatch(/^错误.*尚未提议/);
    expect(ctx.ops).toEqual([]);
  });

  it('propose_setup refuses unknown modules', async () => {
    const ctx = ctxWith();
    const out = await executeTool({ id: '1', name: 'propose_setup', arguments: { add: ['notion'], reasons: [] } }, ctx);
    expect(out).toContain('错误');
    expect(ctx.ops).toEqual([]);
  });
});
