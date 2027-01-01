import { describe, expect, it } from 'vitest';
import type { Task, TaskRelation } from '@/types/domain';
import { buildTaskTreeIndex, isGoalTask } from './taskTree';
import { carriedOver, dayResult, donePatch, finishedByGoal, givesWay, picksOf, planDayOf, stillOurs, toLayOut, withPick, withoutPick } from './today';

const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();
const day = (d: number) => planDayOf(at(d, 12), 5);
const task = (id: string, extra: Partial<Task> = {}): Task => ({ id, title: id, status: 'todo', createdAt: 0, updatedAt: 0, ...extra });
const on = (...ds: number[]) => ds.map((d, i) => ({ day: day(d), at: i }));

describe('Today', () => {
  it('turns over at the chosen hour, not at midnight', () => {
    expect(planDayOf(at(29, 1), 5)).toBe(day(28));
    expect(planDayOf(at(29, 4, 59), 5)).toBe(day(28));
    expect(planDayOf(at(29, 5), 5)).toBe(day(29));
    expect(planDayOf(at(29, 0), 0)).toBe(planDayOf(at(29, 23), 0));
  });

  it('is done when every pick is done, however long that took', () => {
    const a = task('a', { plannedFor: on(28), status: 'done', completedAt: at(28, 10) });
    const b = task('b', { plannedFor: on(28) });
    expect(dayResult([a, b], day(28), 5)).toMatchObject({ done: 1, total: 2, complete: false });
    const b2 = { ...b, status: 'done', completedAt: at(29, 2) }; // 2 am still counts
    expect(dayResult([a, b2], day(28), 5)).toMatchObject({ done: 2, total: 2, complete: true });
    expect(dayResult([a, { ...b, status: 'dropped' }], day(28), 5)).toMatchObject({ total: 1, complete: true });
    expect(dayResult([], day(28), 5).complete).toBe(false);
  });

  it('something finished a day later does not rewrite the earlier day', () => {
    const a = task('a', { plannedFor: on(27, 28), status: 'done', completedAt: at(28, 15) });
    expect(dayResult([a], day(27), 5).done).toBe(0);
    expect(dayResult([a], day(28), 5).done).toBe(1);
  });

  it('keeps picks in the order chosen, and offers what the last planned day left', () => {
    const a = task('a', { plannedFor: [{ day: day(25), at: 2 }] });
    const b = task('b', { plannedFor: [{ day: day(25), at: 1 }] });
    const c = task('c', { plannedFor: on(24) });
    expect(picksOf([a, b, c], day(25)).map((t) => t.id)).toEqual(['b', 'a']);
    expect(carriedOver([a, b, c], day(28)).map((t) => t.id)).toEqual(['b', 'a']);
    expect(carriedOver([{ ...a, status: 'done' }, { ...b, archivedAt: 1 }, c], day(28))).toEqual([]);
    const again = { ...a, plannedFor: withPick(a, day(28), 9) };
    expect(again.plannedFor).toHaveLength(2);
    expect(withoutPick(again, day(28))).toEqual(a.plannedFor);
    expect(withoutPick(a, day(25))).toBeUndefined();
  });

  it('lays out at most three, one goal before the next, and leaves room for what was chosen', () => {
    const tasks = ['a1', 'b1', 'a2', 'a3', 'p'].map((id) => task(id));
    const shares = ['a1', 'b1', 'a2', 'a3'].map((id) => ({ id, min: 30, last: true }));
    expect(toLayOut(tasks, day(28), shares, (id) => id[0]!)).toEqual(['a1', 'a2', 'b1']);
    tasks[4] = task('p', { plannedFor: on(28) });
    expect(toLayOut(tasks, day(28), shares, (id) => id[0]!)).toHaveLength(2);
    expect(toLayOut(tasks, day(28), undefined, (id) => id)).toEqual([]);
  });

  it('what the app put there gives way once split or too big for a day; what the user put there stays', () => {
    const auto = (id: string, o: Partial<Task> = {}) => task(id, { plannedFor: [{ day: day(28), at: 1, auto: true }], ...o });
    const tasks = [auto('split'), task('part'), auto('big'), auto('fine'), task('mine', { plannedFor: on(28) })];
    const index = buildTaskTreeIndex(tasks, [{ id: 'r', type: 'contains', fromTaskId: 'split', toTaskId: 'part', createdAt: 0 }]);
    expect(givesWay(tasks, day(28), index, [{ id: 'big' }, { id: 'mine' }])).toEqual(['split', 'big']);
  });

  it('the app sees to the day until the user has touched it', () => {
    const auto = (id: string, o: Partial<Task> = {}) => task(id, { plannedFor: [{ day: day(28), at: 1, auto: true }], ...o });
    const was = { day: day(28), ids: ['a'] };
    expect(stillOurs([auto('a'), task('new')], was)).toBe(true);
    expect(stillOurs([task('a')], was)).toBe(false);
    expect(stillOurs([auto('a'), task('mine', { plannedFor: on(28) })], was)).toBe(false);
    expect(stillOurs([auto('a', { status: 'done' })], was)).toBe(false);
  });

  it('what the app put on a past day and was not done is no debt', () => {
    const a = task('a', { plannedFor: [{ day: day(28), at: 1, auto: true }] });
    const b = task('b', { plannedFor: on(28), status: 'done', completedAt: at(28, 9) });
    expect(dayResult([a, b], day(28), 5, true)).toMatchObject({ done: 1, total: 1, complete: true });
    expect(dayResult([a, b], day(28), 5)).toMatchObject({ done: 1, total: 2 });
  });

  it('groups what was finished by what it was for; standalone tasks last', () => {
    const rel: TaskRelation = { id: 'r', type: 'contains', fromTaskId: 'G', toTaskId: 'g1', createdAt: 0 };
    const tasks = [task('G'), task('g1', { status: 'done', completedAt: at(28, 9) }), task('x', { status: 'done', completedAt: at(28, 8) }), task('old', { status: 'done', completedAt: at(1, 8) })];
    const index = buildTaskTreeIndex(tasks, [rel]);
    expect(finishedByGoal(tasks, index, day(22), day(28), 5).map((g) => [g.goal?.id, g.tasks.map((t) => t.id)])).toEqual([['G', ['g1']], [undefined, ['x']]]);
  });

  it('a goal holds other tasks, or was put on the lanes by hand', () => {
    const tasks = [task('G'), task('g1'), task('x'), task('lane', { planStartAt: 1 })];
    const index = buildTaskTreeIndex(tasks, [{ id: 'r', type: 'contains', fromTaskId: 'G', toTaskId: 'g1', createdAt: 0 }]);
    expect(tasks.filter((t) => isGoalTask(t, index)).map((t) => t.id)).toEqual(['G', 'lane']);
  });

  it('ticking stamps the moment; reopening clears it', () => {
    expect(donePatch(task('a'), true, 5)).toEqual({ status: 'done', completedAt: 5 });
    expect(donePatch(task('a', { status: 'done', completedAt: 5 }), false, 9)).toEqual({ status: 'todo', completedAt: undefined });
  });
});
