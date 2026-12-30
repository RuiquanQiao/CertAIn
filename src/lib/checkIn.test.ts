import { describe, expect, it } from 'vitest';
import type { Task, TimeBlock } from '@/types/domain';
import { NO_CHECK_IN, answered, checkIn, shown, type CheckInState } from './checkIn';
import { buildTaskTreeIndex } from './taskTree';

const now = new Date(2026, 11, 30, 15).getTime(), H = 3_600_000, DAY = 24 * H;
const task = (id: string, x: Partial<Task> = {}): Task => ({ id, title: id, status: 'todo', createdAt: 0, updatedAt: now - 5 * DAY, ...x });
const waiting = task('contract', { status: 'onhold' });
const done = task('report', { status: 'done', completedAt: now - 5 * 60_000 });
const block = (from: number, to?: number): TimeBlock => ({ id: 'b', taskId: 'report', startedAt: now + from, ...(to === undefined ? {} : { endedAt: now + to }), source: 'auto', createdAt: 0 });
const ask = (tasks: Task[], blocks: TimeBlock[] = [], state: CheckInState = NO_CHECK_IN, at = now) =>
  checkIn({ tasks, index: buildTaskTreeIndex(tasks, []), blocks, state, now: at, startHour: 5 });

describe('one small question at a good moment', () => {
  it('after something was finished, or a good stretch; not on opening the app', () => {
    expect(ask([waiting, done])).toMatchObject({ task: { id: 'contract' }, after: { id: 'report' } });
    expect(ask([waiting], [block(-H, -60_000)])).toMatchObject({ task: { id: 'contract' }, after: undefined });
    expect(ask([waiting])).toBeUndefined();
    expect(ask([waiting], [block(-10 * 60_000, -60_000)])).toBeUndefined();
    expect(ask([waiting, { ...done, completedAt: now - 2 * H }])).toBeUndefined();
  });
  it('not while a timer is running', () => expect(ask([waiting, done], [block(-H)])).toBeUndefined());
  it('only small things left alone for some days, the nearest date first', () => {
    expect(ask([task('new', { status: 'onhold', updatedAt: now - DAY }), done])).toBeUndefined();
    expect(ask([task('thesis', { status: 'doing', estimateMinutes: 600 }), task('plain'), done])).toBeUndefined();
    expect(ask([waiting, task('form', { status: 'doing', estimateMinutes: 30, deadline: now + DAY }), done])!.task.id).toBe('form');
  });
  it('one a day, not the same one within a week, and gone once answered', () => {
    const s = shown(NO_CHECK_IN, 'contract', now);
    const other = task('letter', { status: 'onhold' });
    expect(ask([waiting, other, done], [], s)!.task.id).toBe('contract');
    expect(ask([waiting, other, done], [], answered(s))).toBeUndefined();
    const next = now + DAY, d = { ...done, completedAt: next };
    expect(ask([waiting, d], [], answered(s), next)).toBeUndefined();
    expect(ask([waiting, other, d], [], answered(s), next)!.task.id).toBe('letter');
    expect(ask([waiting, { ...done, completedAt: now + 8 * DAY }], [], s, now + 8 * DAY)!.task.id).toBe('contract');
  });
});
