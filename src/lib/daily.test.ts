import { describe, expect, it } from 'vitest';
import type { Task, TaskRelation, TimeBlock } from '@/types/domain';
import { buildTaskTreeIndex } from '@/lib/taskTree';
import { computeDayDigest, computeMorningBrief } from './daily';

const H = 3_600_000;
const D = 24 * H;
const today = new Date(2026, 9, 20, 0, 0).getTime();
const now = today + 22 * H; // 22:00
const long = today - 30 * D;

function task(id: string, extra: Partial<Task> = {}): Task {
  return { id, title: id, status: 'todo', createdAt: long, updatedAt: long, ...extra };
}
const contains = (p: string, c: string): TaskRelation => ({ id: `${p}>${c}`, type: 'contains', fromTaskId: p, toTaskId: c, createdAt: 0 });
const precedes = (a: string, b: string): TaskRelation => ({ id: `${a}->${b}`, type: 'precedes', fromTaskId: a, toTaskId: b, createdAt: 0 });
const block = (taskId: string, start: number, minutes: number): TimeBlock => ({
  id: `${taskId}@${start}`,
  taskId,
  startedAt: start,
  endedAt: start + minutes * 60_000,
  source: 'manual',
  createdAt: start,
});

describe('computeDayDigest', () => {
  it("settles the day the swimlane's way: today's minutes over each goal's estimate", () => {
    const tasks = [
      task('A'),
      task('a1', { estimateMinutes: 600 }),
      task('a2', { estimateMinutes: 600, status: 'done', completedAt: today + 10 * H }),
      task('B'),
      task('b1', { estimateMinutes: 1200 }),
    ];
    const index = buildTaskTreeIndex(tasks, [contains('A', 'a1'), contains('A', 'a2'), contains('B', 'b1')]);
    const blocks = [block('a1', today + 9 * H, 120), block('b1', today + 14 * H, 60)];
    const d = computeDayDigest({ tasks, index, blocks, now });
    expect(d.totalMin).toBe(180);
    const A = d.goals.find((g) => g.goalId === 'A')!;
    expect(A.todayMin).toBe(120);
    expect(A.todayFrac).toBeCloseTo(120 / 1200);
    // done task counts its estimate; the 2h on a1 count too
    expect(A.doneMin).toBe(600 + 120);
    expect(d.frac).toBeCloseTo(0.1 + 60 / 1200);
    expect(d.oneOverN).toBe(7);
    expect(d.clearConscience).toBe(true);
    expect(d.completed.map((c) => c.taskId)).toEqual(['a2']);
  });

  it('flags a dated goal that has fallen short several days running and suggests an honest date', () => {
    const tasks = [task('G', { deadline: today + 4 * D + 23 * H }), task('g1', { estimateMinutes: 2000 })];
    const index = buildTaskTreeIndex(tasks, [contains('G', 'g1')]);
    // 30 min a day for the last 7 days; it needs ~400/day.
    const blocks = Array.from({ length: 7 }, (_, k) => block('g1', today - (k + 1) * D + 10 * H, 30));
    const d = computeDayDigest({ tasks, index, blocks, now, deviationDays: 3, buffer: 1 });
    const G = d.goals[0]!;
    expect(G.daysLeft).toBe(5);
    expect(G.shortDays).toBe(7);
    expect(G.state).toBe('behind');
    expect(G.suggestedPerDayMin).toBe(30);
    // (2000 − 210) / 30 → 60 days from today, end of that day
    expect(Math.floor((G.suggestedDeadline! - today) / D)).toBe(60);
  });

  it("doesn't count the days before a goal existed", () => {
    const tasks = [
      task('G', { deadline: today + 2 * D, createdAt: today - D + H }),
      task('g1', { estimateMinutes: 2000, createdAt: today - D + H }),
    ];
    const index = buildTaskTreeIndex(tasks, [contains('G', 'g1')]);
    const d = computeDayDigest({ tasks, index, blocks: [], now, deviationDays: 3 });
    expect(d.goals[0]!.shortDays).toBe(1);
    expect(d.goals[0]!.state).toBe('ahead');
  });
});

describe('computeMorningBrief', () => {
  it('takes stack and in-progress tasks first, then next doable tasks until each goal’s need is met', () => {
    const tasks = [
      task('G', { deadline: today + 9 * D }),
      task('s1', { estimateMinutes: 300 }),
      task('s2', { estimateMinutes: 300 }),
      task('s3', { estimateMinutes: 300 }),
      task('X'),
      task('x1', { status: 'doing' }),
    ];
    const index = buildTaskTreeIndex(tasks, [
      contains('G', 's1'),
      contains('G', 's2'),
      contains('G', 's3'),
      precedes('s1', 's2'),
      contains('X', 'x1'),
    ]);
    const digest = computeDayDigest({ tasks, index, blocks: [], now: today + 8 * H });
    // 900 left over 10 days → 90 a day: one task covers it.
    const brief = computeMorningBrief({ tasks, index, digest, blocks: [], now: today + 8 * H, fallbackMin: 45 });
    expect(brief.items.map((i) => [i.taskId, i.because])).toEqual([
      ['x1', 'doing'],
      ['s1', 'deadline'],
    ]);
    expect(brief.items[0]).toMatchObject({ imputed: true, minutes: 45 });
    // s2 must follow s1 → not doable yet; s3 is, but the need is covered.
    expect(brief.fracIfDone).toBeCloseTo(300 / 900);
  });
});
