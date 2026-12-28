import { describe, expect, it } from 'vitest';
import type { Task } from '@/types/domain';
import { buildTaskTreeIndex } from '@/lib/taskTree';
import { bigLibrary } from './bigLibrary.testdata';
import { createToolContext, executeTool } from './tools';

/** In a library of 1,366 tasks the assistant could not say how many were
 *  unfinished (2026-12-28): the list stopped after 300 lines, all of them from
 *  the first goals, and nothing gave it a count. */
const NOW = new Date(2026, 11, 28, 11).getTime();
const types = [{ id: 'grind', label: '学习', color: '#000' }];
function ctxOf({ tasks, relations } = bigLibrary(), statusOptions?: Array<{ id: string; label: string; color: string }>) {
  return createToolContext({ tasks, index: buildTaskTreeIndex(tasks, relations), typeOptions: types, statusOptions, now: () => NOW });
}
const run = (name: string, args: Record<string, unknown>, ctx = ctxOf()) => executeTool({ id: '1', name, arguments: args }, ctx);
const count = (tasks: Task[], ...s: string[]) => tasks.filter((t) => s.includes(t.status)).length;
const OPEN = ['todo', 'doing', 'onhold'];

describe('a large library', () => {
  it('is counted in full', async () => {
    const { tasks } = bigLibrary();
    const s = JSON.parse(await run('get_task_stats', {}));
    expect(tasks).toHaveLength(1640);
    expect(s).toMatchObject({ total: 1640, unfinished: count(tasks, ...OPEN), done: count(tasks, 'done'), dropped: count(tasks, 'dropped'), topLevelTasks: 40 });
    expect(s.byStatus).toEqual({ 进行中: count(tasks, 'doing'), 待办: count(tasks, 'todo'), 搁置: count(tasks, 'onhold'), 已完成: count(tasks, 'done'), 已放弃: count(tasks, 'dropped') });
    const sum = (xs: Array<{ total: number; unfinished: number }>, k: 'total' | 'unfinished') => xs.reduce((n, x) => n + x[k], 0);
    for (const groups of [s.byGoal, s.byType]) {
      expect(sum(groups, 'total')).toBe(1640);
      expect(sum(groups, 'unfinished')).toBe(s.unfinished);
    }
  });

  it('is listed with every goal in sight, and nothing left out silently', async () => {
    const { tasks } = bigLibrary();
    const out = await run('list_tasks', {});
    const [head, ...lines] = out.split('\n');
    expect(head).toContain(`共 1640 个当前任务：未完成 ${count(tasks, ...OPEN)}（`);
    expect(lines).toHaveLength(300);
    for (let g = 0; g < 40; g++) expect(out).toContain(`[g${g}] `);
    const left = [...out.matchAll(/下有 (\d+) 个任务未列出，其中 (\d+) 个未完成/g)];
    expect(left.reduce((n, m) => n + Number(m[1]), 0)).toBe(1640 - 300);
    const listedOpen = lines.filter((l) => /\((todo|doing|onhold)/.test(l)).length;
    expect(listedOpen + left.reduce((n, m) => n + Number(m[2]), 0)).toBe(count(tasks, ...OPEN));
    // One tree can still be opened in full.
    const one = await run('list_tasks', { rootId: 'g39' });
    expect(one).toContain('此任务及其子孙共 41 个');
    expect(one.split('\n')).toHaveLength(42);
  });

  it('says how many top-level tasks are not shown', async () => {
    const { tasks } = bigLibrary();
    const loose = tasks.slice(0, 450).map((t) => ({ ...t, status: Number(t.id.length) % 2 ? 'done' : 'todo' }));
    const out = await run('list_tasks', {}, ctxOf({ tasks: loose, relations: [] }));
    expect(out).toContain('另有 150 个顶层任务未列出，连同子任务共 150 个');
    const s = JSON.parse(await run('get_task_stats', {}, ctxOf({ tasks: loose, relations: [] })));
    expect(s.byGoal.length + s.otherGoals.count).toBe(450);
  });

  it('gives totals where a search or a check shows only the first', async () => {
    const found = JSON.parse(await run('search_tasks', { query: '步骤' }));
    expect(found.total).toBe(1400);
    expect(found.items).toHaveLength(50);
    expect(found.items.every((t: Task) => OPEN.includes(t.status))).toBe(true);
    const audit = JSON.parse(await run('audit_tasks', {}));
    expect(audit.goalsWithoutDeadline.count).toBe(39);
    expect(audit.goalsWithoutDeadline.items).toHaveLength(39);
    expect(audit.leavesWithoutEstimate.count).toBeGreaterThan(audit.leavesWithoutEstimate.items.length);
  });

  it('stays quick', async () => {
    const ctx = ctxOf();
    const t0 = performance.now();
    await run('list_tasks', {}, ctx);
    await run('get_task_stats', {}, ctx);
    expect(performance.now() - t0).toBeLessThan(1000);
  });
});

describe('get_task_stats', () => {
  const at = NOW - 9e8;
  const t = (id: string, status: string, extra: Partial<Task> = {}): Task => ({ id, title: id, status, createdAt: at, updatedAt: at, ...extra });
  const DAY = 86_400_000;

  it('keeps archived tasks apart, counts by date, and uses the user’s own status names', async () => {
    const tasks = [
      t('late', 'todo', { deadline: NOW - DAY }), t('soon', 'x-review', { deadline: NOW + 2 * DAY }), t('far', 'todo', { deadline: NOW + 30 * DAY }),
      t('was late', 'done', { deadline: NOW - DAY }), t('away', 'todo', { archivedAt: NOW, deadline: NOW - DAY }),
    ];
    const ctx = ctxOf({ tasks, relations: [] }, [{ id: 'x-review', label: '待复核', color: '#000' }]);
    const s = JSON.parse(await run('get_task_stats', {}, ctx));
    expect(s).toMatchObject({ total: 4, unfinished: 3, done: 1, archivedNotCounted: 1, unfinishedPastDeadline: 1, unfinishedDueIn7Days: 1 });
    expect(s.byStatus).toEqual({ 待办: 2, 待复核: 1, 已完成: 1 });
    expect(await run('list_tasks', {}, ctx)).toContain('共 4 个当前任务：未完成 3（待办 2、待复核 1）、已完成 1、已放弃 0');
  });

  it('counts one tree or one type, and refuses a type that does not exist', async () => {
    const one = JSON.parse(await run('get_task_stats', { rootId: 'g0' }));
    expect(one.total).toBe(41);
    const typed = JSON.parse(await run('get_task_stats', { typeLabel: '学习' }));
    expect(typed.total).toBe(820);
    expect(await run('get_task_stats', { typeLabel: '没有' })).toContain('错误');
  });

  it('answers for an empty library', async () => {
    const s = JSON.parse(await run('get_task_stats', {}, ctxOf({ tasks: [], relations: [] })));
    expect(s).toMatchObject({ total: 0, unfinished: 0, byGoal: [] });
  });
});
