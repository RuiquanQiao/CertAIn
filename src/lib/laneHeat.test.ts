import { describe, expect, it } from 'vitest';
import type { Task, TaskRelation, TimeBlock } from '@/types/domain';
import { blockTintAlpha, intensityRangeOf } from './colorScheme';
import { computeLayout } from './graphLayout';
import { settleGraphPositions } from './graphSettle';
import { computeTimeAxisLayout, startOfWeekMs } from './graphTimeLayout';
import { groundLevels, heatBackground, heatOfRow, timeByWeek } from './laneHeat';
import { buildTaskTreeIndex, rollupSum } from './taskTree';

/** The row of a goal is as deep in each week as what was put in then (docs/views/graph.md P3.1). */
const H = 3_600_000;
const SCHEME = { titleColor: 'type', blockColor: 'type', blockDepth: 'actual' } as const;

describe('how deep each week is', () => {
  it('is its hours, where nothing that stands there needs more', () => {
    expect(groundLevels([5, 0, 20], [5, 0, 12])).toEqual([5, 0, 20]);
  });
  it('a stage of several weeks deepens its last one, and no week with more hours is lighter than one with fewer', () => {
    // Thirty hours over three weeks; the box stands in the third. Then two hours on something else.
    expect(groundLevels([8, 12, 10, 2, 0], [0, 0, 30, 2, 0])).toEqual([8, 32, 30, 2, 0]);
  });
  it('holds for any row', () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let k = 0; k < 300; k++) {
      const put = Array.from({ length: 1 + rnd(12) }, () => (rnd(3) ? rnd(40) : 0));
      const standing = put.map((h) => (h ? rnd(60) : 0));
      const v = groundLevels(put, standing);
      put.forEach((h, i) => {
        expect(v[i]).toBeGreaterThanOrEqual(Math.max(h, standing[i]!));
        if (!h) expect(v[i]).toBe(0);
        put.forEach((g, j) => g > h && expect(v[j]).toBeGreaterThan(v[i]!));
      });
    }
  });
});

describe('with a whole goal', () => {
  const NOW = Date.now();
  const week = (n: number) => startOfWeekMs(startOfWeekMs(NOW) + 12 * H - n * 7 * 24 * H) + H;
  const T = (id: string, n: number) => ({ id, title: id, status: 'todo', createdAt: week(n), updatedAt: NOW }) as Task;
  const R = (from: string, to: string): TaskRelation => ({ id: `${from}-${to}`, fromTaskId: from, toTaskId: to, type: 'contains', createdAt: NOW });
  const B = (taskId: string, n: number, h: number): TimeBlock => ({ id: `${taskId}-${n}`, taskId, startedAt: week(n), endedAt: week(n) + h * H, source: 'auto', createdAt: NOW }) as TimeBlock;
  // `one` was worked on in weeks 5 and 3, `two` in this one; nothing in weeks 4, 2 and 1.
  const blocks = [B('a', 5, 9), B('a', 3, 6), B('b', 0, 2)];
  let tasks = [T('book', 6), T('one', 6), T('two', 1), T('a', 6), T('b', 1)];
  let rels = [R('book', 'one'), R('book', 'two'), R('one', 'a'), R('two', 'b')];
  for (let n = 0; n < 12; n++) {
    const { writes, railWrites } = settleGraphPositions(tasks, buildTaskTreeIndex(tasks, rels), rels, blocks);
    tasks = tasks.map((t) => ({ ...t, ...writes.get(t.id) }));
    rels = rels.map((r) => ({ ...r, ...railWrites.get(r.id) }));
  }
  const index = buildTaskTreeIndex(tasks, rels);
  const { weeks } = computeTimeAxisLayout(tasks, index, blocks);
  const box = computeLayout(tasks, index).byId;
  const own = new Map<string, number>();
  for (const b of blocks) own.set(b.taskId, (own.get(b.taskId) ?? 0) + b.endedAt! - b.startedAt);
  const metric = (id: string) => ({ elapsedMs: rollupSum(id, own, index), estimateMin: 0 });
  const time = timeByWeek(['book'], index, blocks, weeks).get('book')!;
  const heat = heatOfRow(box.get('book')!, time, ['one', 'two'].map((id) => ({ x: box.get(id)!.x, metric: metric(id) })), weeks);

  it('the row begins in the week the goal was first worked on, and no time is lost', () => {
    expect(heat).toHaveLength(6);
    expect(heat[0]!.x).toBeGreaterThan(box.get('book')!.x);
    expect(box.get('one')!.x).toBeGreaterThan(heat[1]!.x);
    expect(time.reduce((a, b) => a + b, 0)).toBeCloseTo(17 * H, -2);
  });
  it('the weeks without work are the lightest, and no stage is deeper than the ground under it', () => {
    const range = intensityRangeOf([...['one', 'two', 'a', 'b'].map(metric), ...heat.map((w) => w.metric)], SCHEME)!;
    const alpha = heat.map((w) => blockTintAlpha(w.metric, 0, SCHEME, range)!);
    expect(alpha[1]).toBe(0.18);
    expect(alpha[3]).toBe(0.18);
    expect(alpha[0]).toBeGreaterThan(alpha[2]!);
    for (const id of ['one', 'two']) {
      const under = alpha[heat.filter((w) => w.x <= box.get(id)!.x + 1).length - 1]!;
      expect(under).toBeGreaterThanOrEqual(blockTintAlpha(metric(id), 1, SCHEME, range)!);
    }
    expect(heatBackground(heat, box.get('book')!.x, 'red', SCHEME, range)).toMatch(/^linear-gradient\(to right, /);
  });
  it('time over midnight between two weeks is shared out', () => {
    const at = weeks[1]!.weekStartMs;
    const over = { ...B('a', 0, 1), startedAt: at - 2 * H, endedAt: at + H };
    expect(timeByWeek(['book'], index, [over], weeks).get('book')!.slice(0, 2)).toEqual([2 * H, H]);
  });
});

it('with the same hours a subtask is no deeper than its parent', () => {
  const m = { elapsedMs: 2 * H, estimateMin: 0 };
  expect(blockTintAlpha(m, 1, SCHEME)).toBe(blockTintAlpha(m, 0, SCHEME));
});
