import { describe, expect, it } from 'vitest';
import {
  accuracyByMonth,
  estimateRange,
  personalBuffer,
  ratioQuantiles,
  type CompletedSample,
} from './estimateStats';

const sample = (ratio: number, completedAt: number, i = 0): CompletedSample => ({
  taskId: `t${i}`,
  title: `t${i}`,
  estimateMin: 100,
  actualMin: Math.round(100 * ratio),
  completedAt,
});

describe('interval estimates', () => {
  it('falls back to the rule-of-thumb range without enough history', () => {
    const q = ratioQuantiles([sample(2, 1), sample(2, 2)]);
    expect(q).toEqual({ p50: 1, p90: 1.5, sampleCount: 0 });
    expect(personalBuffer(q)).toBe(1.2);
  });

  it('reads the median and the 90th percentile of actual ÷ estimate', () => {
    const ratios = [1, 1.2, 1.4, 1.5, 1.6, 2, 3, 1.3, 1.1, 1.8];
    const q = ratioQuantiles(ratios.map((r, i) => sample(r, 100 - i, i)));
    expect(q.sampleCount).toBe(10);
    expect(q.p50).toBeCloseTo(1.45);
    expect(q.p90).toBeCloseTo(2.1);
    expect(estimateRange(60, q)).toEqual({ p50: 87, p90: 126 });
    expect(personalBuffer(q)).toBeCloseTo(1.45);
  });

  it('never pads a deadline below the estimate for a habitual early finisher', () => {
    const q = ratioQuantiles([0.5, 0.6, 0.7, 0.8, 0.6].map((r, i) => sample(r, i, i)));
    expect(personalBuffer(q)).toBe(1);
  });
});

describe('accuracyByMonth', () => {
  it('buckets by calendar month and reports the typical miss', () => {
    const sep = new Date(2026, 8, 10).getTime();
    const oct = new Date(2026, 9, 10).getTime();
    const pts = accuracyByMonth([sample(2, sep, 1), sample(1.6, sep, 2), sample(1.1, oct, 3), sample(0.9, oct, 4)]);
    expect(pts).toHaveLength(2);
    expect(pts[0]!.medianError).toBeCloseTo(0.8);
    expect(pts[1]!.medianError).toBeCloseTo(0.1);
    expect(pts[1]!.count).toBe(2);
  });
});
