import { describe, expect, it } from 'vitest';
import type { EstimateRecord, Task } from '@/types/domain';
import { buildEstimateHistory, estimateAsOf, ownEstimatesAsOf } from './estimateHistory';

const task = (id: string, estimateMinutes?: number): Task => ({
  id,
  title: id,
  status: 'todo',
  ...(estimateMinutes === undefined ? {} : { estimateMinutes }),
  createdAt: 0,
  updatedAt: 0,
});

const rec = (taskId: string, estimateMinutes: number, createdAt: number): EstimateRecord => ({
  id: `${taskId}@${createdAt}`,
  taskId,
  estimateMinutes,
  source: 'manual',
  createdAt,
});

describe('estimateAsOf', () => {
  it('returns the last value recorded at or before the moment asked about', () => {
    const h = buildEstimateHistory([rec('a', 60, 100), rec('a', 120, 200), rec('a', 90, 300)]);
    const t = task('a', 90);
    expect(estimateAsOf(h, t, 150)).toBe(60);
    expect(estimateAsOf(h, t, 200)).toBe(120);
    expect(estimateAsOf(h, t, 250)).toBe(120);
    expect(estimateAsOf(h, t, 999)).toBe(90);
  });

  it('is unmoved by an estimate recorded after that moment — the whole point', () => {
    // A campaign closed at 200. Re-estimating it up to 480 last night must not
    // make that campaign heavier in hindsight.
    const h = buildEstimateHistory([rec('a', 120, 100), rec('a', 480, 5_000)]);
    expect(estimateAsOf(h, task('a', 480), 200)).toBe(120);
  });

  it('reads a recorded 0 as CLEARED, not as an estimate of zero', () => {
    const h = buildEstimateHistory([rec('a', 120, 100), rec('a', 0, 200)]);
    expect(estimateAsOf(h, task('a'), 150)).toBe(120);
    expect(estimateAsOf(h, task('a'), 250)).toBeUndefined();
  });

  it('falls back to the current value when the task has no records at all', () => {
    // Tasks that predate the estimate log, or were created with an estimate and
    // never re-typed: today's value IS the historical one.
    const h = buildEstimateHistory([]);
    expect(estimateAsOf(h, task('a', 45), 1)).toBe(45);
    expect(estimateAsOf(h, task('a'), 1)).toBeUndefined();
  });

  it('reports NO estimate when every record post-dates the moment', () => {
    // Not a fallback to today's value: the number simply did not exist yet.
    const h = buildEstimateHistory([rec('a', 120, 500)]);
    expect(estimateAsOf(h, task('a', 120), 100)).toBeUndefined();
  });

  it('keeps each task on its own timeline', () => {
    const h = buildEstimateHistory([rec('a', 10, 100), rec('b', 20, 100), rec('a', 30, 300)]);
    expect(estimateAsOf(h, task('a', 30), 200)).toBe(10);
    expect(estimateAsOf(h, task('b', 20), 200)).toBe(20);
  });

  it('sorts records that arrive out of order', () => {
    const h = buildEstimateHistory([rec('a', 30, 300), rec('a', 10, 100)]);
    expect(estimateAsOf(h, task('a', 30), 200)).toBe(10);
  });
});

describe('ownEstimatesAsOf', () => {
  it('builds the same shape the live path builds, minus what had no estimate', () => {
    const tasks = [task('a', 90), task('b', 20), task('c')];
    const h = buildEstimateHistory([rec('a', 60, 100), rec('a', 90, 900), rec('b', 0, 100)]);
    const m = ownEstimatesAsOf(h, tasks, 500);
    expect(m.get('a')).toBe(60);
    // b's estimate was cleared before the moment asked about.
    expect(m.has('b')).toBe(false);
    // c never had one recorded and has none now.
    expect(m.has('c')).toBe(false);
  });
});
