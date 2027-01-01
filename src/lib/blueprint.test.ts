import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task, TaskRelation, TimeBlock } from '@/types/domain';

const kv = new Map<string, unknown>();
vi.mock('@/db', () => ({ store: { getKV: async (k: string) => structuredClone(kv.get(k)), setKV: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)) } }));

const { daysLate, diff, drift, missesNow, outlook, roomToSpare, slipDays, snapshot } = await import('./blueprint');
const { keepLedger, resetLedgerForTest, theLedger } = await import('./ledger');
const { buildTaskTreeIndex } = await import('./taskTree');
const { dueAt } = await import('./replan');
const { planDayOf } = await import('./today');

const DAY = 86_400_000;
const NOW = new Date(2026, 5, 10, 9, 0).getTime();
const today = planDayOf(NOW, 0);
const task = (id: string, o: Partial<Task> = {}): Task => ({ id, title: id, status: 'todo', createdAt: NOW - 5 * DAY, updatedAt: 0, ...o });
const due = (n: number) => dueAt(today + n * DAY);
const rel = (a: string, b: string, type: 'contains' | 'precedes' = 'contains') => ({ id: a + b, fromTaskId: a, toTaskId: b, type, createdAt: 0 }) as unknown as TaskRelation;
const block = (taskId: string, daysAgo: number, min: number) => ({ id: taskId + daysAgo, taskId, startedAt: NOW - daysAgo * DAY, endedAt: NOW - daysAgo * DAY + min * 60_000, kind: 'stopwatch' }) as unknown as TimeBlock;
/** Two hours a day, on record. */
const pace = Array.from({ length: 28 }, (_, i) => block('old', i + 1, 120));
const look = (tasks: Task[], rels: TaskRelation[] = [], blocks = pace, now = NOW) => outlook({ tasks, index: buildTaskTreeIndex(tasks, rels), blocks, now, startHour: 0, dailyHours: 0, unsizedMin: 60 });
const day = (x: number) => Math.round((x - today) / DAY);

describe('when each goal is likely to be done', () => {
  it('works through the nearest date first at the pace on record', () => {
    const o = look([task('b', { estimateMinutes: 240, deadline: due(9) }), task('a', { estimateMinutes: 360, deadline: due(1) })]);
    expect(o.perDayMin).toBeCloseTo(120, 0);
    expect(o.basis).toBe('measured');
    expect(o.goals.map((g) => [g.id, day(g.end), daysLate(g)])).toEqual([['a', 2, 1], ['b', 4, -5]]);
  });
  it('a goal is as long as what is open in it, and waits for what comes before', () => {
    const o = look(
      [task('g'), task('x', { estimateMinutes: 120 }), task('y', { estimateMinutes: 120 }), task('done', { estimateMinutes: 600, status: 'done' }), task('z')],
      [rel('g', 'x'), rel('g', 'y'), rel('g', 'done'), rel('g', 'z'), rel('y', 'x', 'precedes')],
    );
    expect(o.goals).toHaveLength(1);
    expect(o.goals[0]).toMatchObject({ id: 'g', leftMin: 300, unsized: 1 });
    expect(day(o.ends.get('y')!)).toBeLessThan(day(o.ends.get('x')!));
    expect(day(o.goals[0]!.end)).toBe(2);
  });
  it('says so where nothing is known, sums up small tasks, and leaves out what is paused', () => {
    const o = look([task('vague'), task('small', { estimateMinutes: 30 }), task('paused', { estimateMinutes: 600, status: 'onhold' }), task('old', { estimateMinutes: 200, status: 'done', completedAt: NOW - DAY })]);
    expect(o.unknown.map((x) => x.id)).toEqual(['vague']);
    expect(o.small).toEqual({ n: 1, leftMin: 30 });
    expect(o.goals).toEqual([]);
    expect(o.finished.map((x) => x.id)).toEqual(['old']);
  });
  it('counts what is left, and marks work already over its estimate', () => {
    const o = look([task('a', { estimateMinutes: 240 }), task('b', { estimateMinutes: 120 })], [], [...pace, block('a', 1, 120), block('b', 1, 180)]);
    expect(o.goals.find((g) => g.id === 'a')).toMatchObject({ spentMin: 120, leftMin: 120 });
    expect(o.goals.find((g) => g.id === 'b')).toMatchObject({ leftMin: 15, over: true });
  });
  it('a date the app planned itself is no date to be late for', () => {
    expect(look([task('a', { estimateMinutes: 600, deadline: due(1), auto: { deadline: true } })]).goals[0]!.due).toBeUndefined();
  });
  it('put on a day, a task has that day; what is left of it goes by the dates like the rest', () => {
    const o = look([task('big', { estimateMinutes: 600, plannedFor: [{ day: today, at: 1 }] }), task('soon', { estimateMinutes: 120, deadline: due(2) })]);
    const on = (n: number) => o.days.get(today + n * DAY)?.map((x) => x.id);
    expect([on(0), on(1), on(2)]).toEqual([['big'], ['soon'], ['big']]);
    expect(o.days.get(today)![0]!.pinned).toBe(true);
    const later = look([task('a', { estimateMinutes: 240 }), task('b', { estimateMinutes: 120, plannedFor: [{ day: today + DAY, at: 1 }] })]);
    expect([0, 1, 2].map((n) => later.days.get(today + n * DAY)!.map((x) => x.id))).toEqual([['a'], ['b'], ['a']]);
  });
  it('leaves no scraps: five minutes over is still the same day, and none are begun with', () => {
    const o = look([task('a', { estimateMinutes: 130, deadline: due(3) }), task('b', { estimateMinutes: 115, deadline: due(4) }), task('c', { estimateMinutes: 60, deadline: due(5) })]);
    expect([0, 1, 2].map((n) => o.days.get(today + n * DAY)?.map((x) => `${x.id} ${x.min}`))).toEqual([['a 130'], ['b 115'], ['c 60']]);
  });
  it('what takes days and has no steps is on none of them, yet counts towards when', () => {
    const big = (o: Partial<Task> = {}) => look([task('big', { estimateMinutes: 2400, ...o }), task('small', { estimateMinutes: 60 })]);
    const o = big();
    expect([...o.days.values()].flat().map((x) => x.id)).toEqual(['small']);
    expect(o.whole).toMatchObject([{ id: 'big', leftMin: 2400 }]);
    expect(day(o.ends.get('big')!)).toBeGreaterThan(5);
    // Put on a day by hand, it stays there.
    expect(big({ plannedFor: [{ day: today + DAY, at: 1 }] }).days.get(today + DAY)?.map((x) => x.id)).toContain('big');
  });
  it('waits for what comes before, and says which day was wanted', () => {
    const o = look([task('first', { estimateMinutes: 360 }), task('then', { estimateMinutes: 60, plannedFor: [{ day: today + DAY, at: 1 }] })], [rel('first', 'then', 'precedes')]);
    const [d, shares] = [...o.days].find(([, l]) => l.some((x) => x.id === 'then'))!;
    expect(day(d)).toBeGreaterThan(1);
    expect(shares.find((x) => x.id === 'then')!.wanted).toBe(today + DAY);
  });
  it('says how many days can pass before each date is missed', () => {
    const tasks = [task('a', { estimateMinutes: 240, deadline: due(5) }), task('b', { estimateMinutes: 6000, deadline: due(6) }), task('c', { estimateMinutes: 200 })];
    const room = roomToSpare({ tasks, index: buildTaskTreeIndex(tasks, []), blocks: pace, now: NOW, startHour: 0, dailyHours: 0, unsizedMin: 60 });
    expect([...room]).toEqual(expect.arrayContaining([['a', 4], ['b', -1]]));
    expect(room.has('c')).toBe(false);
  });
  it('an empty library, a loop and no pace at all do not hang', () => {
    expect(look([]).goals).toEqual([]);
    const loop = look([task('a', { estimateMinutes: 200 }), task('b', { estimateMinutes: 200 })], [rel('a', 'b', 'precedes'), rel('b', 'a', 'precedes')]);
    expect(loop.goals).toHaveLength(2);
    expect(look([task('a', { estimateMinutes: 200_000 })], [], []).goals[0]!.end).toBeGreaterThan(today);
  });
});

describe('what changed, and what came of it', () => {
  const plan = (est: number) => [task('a', { estimateMinutes: est, deadline: due(2) }), task('b', { estimateMinutes: 240, deadline: due(5) })];
  it('names the estimate that grew and every goal it pushes back', () => {
    const c = diff(snapshot(look(plan(240))), snapshot(look(plan(600))))!;
    expect(c.causes).toEqual([{ kind: 'estimate', taskId: 'a', goalId: 'a', from: 240, to: 600 }]);
    expect(c.effects.map((e) => [e.goalId, slipDays(e), missesNow(e)])).toEqual([['a', 3, true], ['b', 3, true]]);
  });
  it('is silent when no expected day moves', () => {
    expect(diff(snapshot(look(plan(240))), snapshot(look(plan(240))))).toBeNull();
    expect(diff(snapshot(look(plan(230))), snapshot(look(plan(240))))).toBeNull();
  });
  it('days with too little work are a cause of their own', () => {
    const c = diff(snapshot(look(plan(240))), snapshot(look(plan(240), [], pace, NOW + 2 * DAY)), 30)!;
    expect(c.causes[0]).toEqual({ kind: 'idle', days: 2, min: 30, expected: 240 });
    // The average falls with it, so by at least as many days.
    expect(c.effects.every((e) => slipDays(e) >= 2)).toBe(true);
  });
  it('new work, finished work', () => {
    const was = snapshot(look(plan(240)));
    const c = diff(was, snapshot(look([...plan(240), task('c', { estimateMinutes: 240, deadline: due(1) })])))!;
    expect(c.causes).toEqual([{ kind: 'added', goalId: 'c', n: 1, min: 240 }]);
    expect(diff(was, snapshot(look([plan(240)[1]!])))!.causes[0]).toMatchObject({ kind: 'less', goalId: 'a', n: 1 });
  });
});

describe('where an end has stood', () => {
  const moved = (d: number, from: number, to: number, goalId = 'g') => ({ day: today - d * DAY, causes: [], effects: [{ goalId, title: '', from: today + from * DAY, to: today + to * DAY }] });
  it('from the first place it stood at to the present one, other goals left out', () => {
    const past = [moved(2, 8, 12), moved(9, 5, 8), moved(3, 1, 2, 'x'), moved(60, 1, 5)];
    expect(drift('g', today + 13 * DAY, past, today - 30 * DAY).map((p) => [day(p.day), day(p.end)])).toEqual([[-10, 5], [-9, 8], [-2, 13]]);
    expect(drift('y', today, past, today - 30 * DAY)).toEqual([]);
  });
});

describe('the record of the days', () => {
  beforeEach(() => {
    kv.clear();
    resetLedgerForTest();
  });
  it('one entry a day against the evening before; an undone change leaves none', async () => {
    const keep = (est: number, n = 0) => keepLedger(look([task('a', { estimateMinutes: est, deadline: due(3) })], [], pace, NOW + n * DAY), pace, 0, NOW + n * DAY);
    expect(await keep(240)).toBeNull();
    expect((await keep(480))!.effects).toHaveLength(1);
    expect((await keep(720))!.causes).toHaveLength(1);
    expect(await keep(240)).toBeNull();
    expect(theLedger()!.today).toBeUndefined();
    await keep(480);
    const next = await keep(480, 1);
    expect(theLedger()!.past).toHaveLength(1);
    expect(next!.causes[0]).toMatchObject({ kind: 'idle' });
    // Kept across a restart.
    resetLedgerForTest();
    await keep(480, 1);
    expect(theLedger()!.past).toHaveLength(1);
  });
});
