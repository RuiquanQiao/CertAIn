import { describe, expect, it } from 'vitest';
import type { Task, TaskRelation, TimeBlock } from '@/types/domain';
import { dayCapacity, dueAt, planBroken, planDates } from './replan';
import { buildTaskTreeIndex } from './taskTree';
import { planDayOf } from './today';

const now = new Date(2026, 11, 29, 14).getTime();
const DAY = 86_400_000;
const today = planDayOf(now, 5);
const due = (n: number) => dueAt(today + n * DAY);
const task = (id: string, extra: Partial<Task> = {}): Task => ({ id, title: id, status: 'todo', createdAt: 0, updatedAt: 0, estimateMinutes: 120, ...extra });
const planned = (id: string, n: number, extra: Partial<Task> = {}) => task(id, { deadline: due(n), auto: { deadline: true }, ...extra });
const link = (a: string, b: string, type: TaskRelation['type'] = 'precedes'): TaskRelation => ({ id: a + b, fromTaskId: a, toTaskId: b, type, createdAt: 0 });
const run = (tasks: Task[], rels: TaskRelation[] = [], fresh?: Map<string, boolean>, perDayMin = 120) => {
  const p = planDates({ tasks, index: buildTaskTreeIndex(tasks, rels), now, startHour: 5, perDayMin, unsizedMin: 60, fresh });
  return { ...p, to: Object.fromEntries(p.moves.map((m) => [m.taskId, (planDayOf(m.to, 0) - today) / DAY])) };
};

describe('laying planned dates out again', () => {
  it('a missed day pushes the rest along in order, linked or not', () => {
    const tasks = [planned('a', -1), planned('b', 0), planned('c', 1), planned('far', 9)];
    expect(planBroken(tasks, now, 5)).toBe(true);
    const p = run(tasks);
    expect(p.to).toEqual({ a: 0, b: 1, c: 2 });
    // Laid out once, it holds: nothing moves a second time.
    const after = tasks.map((t) => ({ ...t, deadline: p.moves.find((m) => m.taskId === t.id)?.to ?? t.deadline }));
    expect(planBroken(after, now, 5)).toBe(false);
    expect(run(after).moves).toEqual([]);
  });
  it('fixed dates never move, and planned work makes way for them', () => {
    const p = run([planned('a', -1), planned('b', 0), task('exam', { deadline: due(1), estimateMinutes: 240 })]);
    expect(p.to).toEqual({ a: 2, b: 3 });
    expect(p.late).toEqual([]);
  });
  it('says which fixed date does not fit, instead of moving it', () => {
    const p = run([task('report', { deadline: due(0), estimateMinutes: 300 }), planned('a', 0)]);
    expect(p.late).toMatchObject([{ taskId: 'report', shortMin: 180 }]);
    expect(p.to).toEqual({ a: 1 });
  });
  it('a fixed date already past is not planned work: it stays as it is', () => {
    expect(run([task('old', { deadline: due(-5) })]).moves).toEqual([]);
  });
  it('keeps the order of what must come first, and survives a loop', () => {
    expect(run([planned('b', -1), planned('a', 0)], [link('a', 'b')]).to).toEqual({ b: 1 });
    expect(run([planned('b', -1), planned('a', -1)], [link('a', 'b'), link('b', 'a')]).moves).toHaveLength(2);
  });
  it('new tasks: the pressing one goes before the other, and neither displaces what is already planned', () => {
    const p = run([planned('a', 0), task('later'), task('soon')], [], new Map([['later', false], ['soon', true]]));
    expect(p.to).toEqual({ soon: 1, later: 2 });
  });
  it('a part has to be ready by the fixed date of the whole', () => {
    const tasks = [task('thesis', { deadline: due(0), estimateMinutes: undefined }), task('p1'), task('p2')];
    const p = run(tasks, [link('thesis', 'p1', 'contains'), link('thesis', 'p2', 'contains')], new Map([['p1', true], ['p2', true]]));
    expect(p.to).toEqual({ p1: 0, p2: 1 });
    expect(p.late.map((l) => l.taskId)).toEqual(['p2']);
  });
  it('new at one in the morning: dated ahead, and this evening stays as it was', () => {
    const night = new Date(2026, 11, 30, 1).getTime(); // still the 29th until five
    const tasks = [planned('tonight', 0), task('new')];
    const p = planDates({ tasks, index: buildTaskTreeIndex(tasks, []), now: night, startHour: 5, perDayMin: 120, unsizedMin: 60, fresh: new Map([['new', true]]) });
    expect(p.moves).toEqual([{ taskId: 'new', from: undefined, to: due(1) }]);
  });
  it('finished, abandoned and paused tasks are left alone', () => {
    expect(run([planned('a', -1, { status: 'done' }), planned('b', -1, { status: 'dropped' }), planned('c', -1, { status: 'onhold' })]).moves).toEqual([]);
  });
  it('a task far too big for the days available still ends', () => {
    expect(run([planned('huge', -1, { estimateMinutes: 10_000_000 })]).moves).toHaveLength(1);
    expect(run([planned('a', -1)], [], undefined, 0).moves).toHaveLength(1);
  });
  it('a day holds what this person has really been doing', () => {
    const block = (ago: number, min: number): TimeBlock => { const s = now - ago * DAY; return { id: `${ago}`, taskId: 'x', startedAt: s, endedAt: s + min * 60_000, source: 'auto', createdAt: s }; };
    expect(dayCapacity([], now, 0, 5)).toBe(180);
    expect(dayCapacity(Array.from({ length: 10 }, (_, i) => block(i + 1, 90)), now, 0, 5)).toBe(90);
    expect(dayCapacity(Array.from({ length: 10 }, (_, i) => block(i + 1, 900)), now, 0, 5)).toBe(720);
    // A number the user has set is that number, whatever the record says.
    expect(dayCapacity(Array.from({ length: 10 }, (_, i) => block(i + 1, 90)), now, 4, 5)).toBe(240);
  });
});
