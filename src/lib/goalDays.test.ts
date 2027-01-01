import { describe, expect, it } from 'vitest';
import type { Task, TaskRelation, TimeBlock } from '@/types/domain';
import { goalDays } from './goalDays';
import { buildTaskTreeIndex } from './taskTree';
import { planDayOf } from './today';

const DAY = 86_400_000;
const NOW = new Date(2026, 5, 10, 20, 0).getTime();
const today = planDayOf(NOW, 5);
const task = (id: string, o: Partial<Task> = {}): Task => ({ id, title: id, status: 'todo', createdAt: 0, updatedAt: 0, ...o });
const block = (taskId: string, at: number, min: number) => ({ id: `${taskId}${at}`, taskId, startedAt: at, endedAt: at + min * 60_000 }) as unknown as TimeBlock;

describe('what moved each goal on, day by day', () => {
  const tasks = [task('g'), task('a', { status: 'done', completedAt: NOW - DAY }), task('b'), task('idle'), task('rest'), task('alone', { status: 'done', completedAt: NOW })];
  const index = buildTaskTreeIndex(tasks, [['g', 'a'], ['g', 'b'], ['idle', 'rest']].map(([x, y]) => ({ id: x! + y!, fromTaskId: x, toTaskId: y, type: 'contains', createdAt: 0 }) as unknown as TaskRelation));
  const rows = goalDays({ tasks, index, blocks: [block('a', NOW - DAY - 3_600_000, 50), block('b', NOW - 7_200_000, 30), block('b', NOW - 3_600_000, 15), block('b', NOW - 20 * DAY, 90)], from: today - 6 * DAY, to: today, startHour: 5, now: NOW });
  it('under the goal it was for, what was finished apart from what was worked on', () => {
    expect(rows.map((r) => r.goal?.id)).toEqual(['g', undefined]);
    const g = rows[0]!.days;
    expect([...g.keys()].sort()).toEqual([today - DAY, today]);
    expect(g.get(today - DAY)).toMatchObject({ done: [{ id: 'a' }], worked: [], min: 50 });
    expect(g.get(today)!.worked).toMatchObject([{ task: { id: 'b' }, min: 45 }]);
  });
  it('a goal nothing happened to is not in it', () => expect(rows.some((r) => r.goal?.id === 'idle')).toBe(false));
});
