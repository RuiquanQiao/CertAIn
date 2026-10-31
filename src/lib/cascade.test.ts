import { describe, expect, it } from 'vitest';
import type { Task, TaskRelation } from '@/types/domain';
import { buildTaskTreeIndex } from '@/lib/taskTree';
import { followOnShifts, planCascade } from './cascade';

const DAY = 86_400_000;
const T0 = new Date(2026, 9, 1, 23, 59).getTime();

function task(id: string, extra: Partial<Task> = {}): Task {
  return { id, title: id, status: 'todo', createdAt: 0, updatedAt: 0, ...extra };
}
function rel(type: 'contains' | 'precedes', from: string, to: string): TaskRelation {
  return { id: `${type}-${from}-${to}`, type, fromTaskId: from, toTaskId: to, createdAt: 0 };
}

describe('planCascade', () => {
  it('keeps every follower the same number of days after the task it follows', () => {
    const tasks = [
      task('a', { deadline: T0 }),
      task('b', { deadline: T0 + 2 * DAY }),
      task('c', { deadline: T0 + 5 * DAY }),
    ];
    const index = buildTaskTreeIndex(tasks, [rel('precedes', 'a', 'b'), rel('precedes', 'b', 'c')]);
    const out = planCascade({ tasks, index, changes: [{ taskId: 'a', newDeadline: T0 + 4 * DAY }], dailyHours: 7 });
    expect(out.map((s) => [s.taskId, (s.to - T0) / DAY])).toEqual([
      ['a', 4],
      ['b', 6],
      ['c', 9],
    ]);
    expect(out[1]).toMatchObject({ reason: 'after', causeId: 'a', gapDays: 2 });
  });

  it('never pulls anything earlier and leaves tasks with room alone', () => {
    const tasks = [task('a', { deadline: T0 }), task('b', { deadline: T0 + 30 * DAY })];
    const index = buildTaskTreeIndex(tasks, [rel('precedes', 'a', 'b')]);
    // b still has 29 days after a's new date, and needs one → it stays.
    const out = planCascade({ tasks, index, changes: [{ taskId: 'a', newDeadline: T0 + DAY }], dailyHours: 7 });
    expect(out.map((s) => s.taskId)).toEqual(['a']);
    // Pushed past b's room, b moves AND keeps its planned 30-day gap.
    const far = planCascade({ tasks, index, changes: [{ taskId: 'a', newDeadline: T0 + 30 * DAY }], dailyHours: 7 });
    expect(far.find((s) => s.taskId === 'b')?.to).toBe(T0 + 60 * DAY);
    const back = planCascade({ tasks, index, changes: [{ taskId: 'a', newDeadline: T0 - DAY }], dailyHours: 7 });
    expect(back.map((s) => s.taskId)).toEqual(['a']);
  });

  it('stretches a container that would end before its child', () => {
    const tasks = [task('goal', { deadline: T0 + 3 * DAY }), task('leaf', { deadline: T0 + DAY })];
    const index = buildTaskTreeIndex(tasks, [rel('contains', 'goal', 'leaf')]);
    const out = planCascade({ tasks, index, changes: [{ taskId: 'leaf', newDeadline: T0 + 5 * DAY }], dailyHours: 7 });
    expect(out.find((s) => s.taskId === 'goal')).toMatchObject({ reason: 'parent', to: T0 + 5 * DAY });
  });

  it('skips finished tasks and passes the push through a task with no date', () => {
    const tasks = [
      task('a', { deadline: T0 }),
      task('mid', { estimateMinutes: 7 * 60 * 2 }), // two working days, no deadline
      task('c', { deadline: T0 + DAY }),
      task('done', { deadline: T0 + DAY, status: 'done' }),
    ];
    const index = buildTaskTreeIndex(tasks, [
      rel('precedes', 'a', 'mid'),
      rel('precedes', 'mid', 'c'),
      rel('precedes', 'a', 'done'),
    ]);
    const out = planCascade({ tasks, index, changes: [{ taskId: 'a', newDeadline: T0 + 3 * DAY }], dailyHours: 7 });
    expect(out.map((s) => s.taskId)).toEqual(['a', 'c']);
    // c had no gap to keep against a dateless predecessor → its own 1 day after
    // mid, which ends 2 days after a.
    expect((out[1]!.to - T0) / DAY).toBe(6);
  });

  it('terminates on a precedes cycle', () => {
    const tasks = [task('a', { deadline: T0 }), task('b', { deadline: T0 + DAY })];
    const index = buildTaskTreeIndex(tasks, [rel('precedes', 'a', 'b'), rel('precedes', 'b', 'a')]);
    expect(() => planCascade({ tasks, index, changes: [{ taskId: 'a', newDeadline: T0 + DAY }], dailyHours: 7 })).not.toThrow();
  });
});

describe('followOnShifts', () => {
  it('after a hand move, offers the followers with their original gaps kept', () => {
    // The user already moved a from T0 to T0+3d; b was 2 days after a.
    const tasks = [task('a', { deadline: T0 + 3 * DAY }), task('b', { deadline: T0 + 2 * DAY })];
    const index = buildTaskTreeIndex(tasks, [rel('precedes', 'a', 'b')]);
    const out = followOnShifts({ tasks, index, moves: [{ taskId: 'a', previousDeadline: T0 }], dailyHours: 7 });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ taskId: 'b', from: T0 + 2 * DAY, to: T0 + 5 * DAY });
  });

  it('offers nothing for a move earlier, or for tasks the user moved in the same burst', () => {
    const tasks = [task('a', { deadline: T0 }), task('b', { deadline: T0 + 5 * DAY })];
    const index = buildTaskTreeIndex(tasks, [rel('precedes', 'a', 'b')]);
    expect(followOnShifts({ tasks, index, moves: [{ taskId: 'a', previousDeadline: T0 + DAY }], dailyHours: 7 })).toEqual([]);
    expect(
      followOnShifts({
        tasks,
        index,
        moves: [
          { taskId: 'a', previousDeadline: T0 - DAY },
          { taskId: 'b', previousDeadline: T0 + 4 * DAY },
        ],
        dailyHours: 7,
      }),
    ).toEqual([]);
  });
});
