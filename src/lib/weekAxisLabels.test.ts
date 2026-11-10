import { describe, expect, it } from 'vitest';
import { planWeekLabels, WEEK_LABEL_GAP, WEEK_TICK_INSET, type WeekLabelInput } from './weekAxisLabels';

/** Text widths roughly as rendered: "WK" 16, "11/9 – 11/15" 90, "11/9" 30. */
const W = { wkW: 16, rangeW: 90, startW: 30 };

function weeks(colWs: number[], currentIdx = -1): WeekLabelInput[] {
  let x = 0;
  return colWs.map((colW, i) => {
    const w = { colX: x, colW, isCurrent: i === currentIdx, ...W };
    x += colW;
    return w;
  });
}

/** Screen intervals of the placed labels, recomputed the way the view draws them. */
function intervals(ws: WeekLabelInput[], k: number) {
  const tiers = planWeekLabels(ws, k);
  const out: Array<[number, number]> = [];
  tiers.forEach((t, i) => {
    const w = ws[i]!;
    const left = w.colX * k;
    const cw = w.colW * k;
    const width = t === 'full' ? Math.max(w.wkW, w.rangeW) : w.startW;
    if (t === 'none') return;
    if (t === 'tick') out.push([left + WEEK_TICK_INSET, left + WEEK_TICK_INSET + width]);
    else out.push([left + (cw - width) / 2, left + (cw + width) / 2]);
  });
  return { tiers, out };
}

function assertNoOverlap(iv: Array<[number, number]>) {
  const s = [...iv].sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < s.length; i++) expect(s[i]![0]).toBeGreaterThanOrEqual(s[i - 1]![1] + WEEK_LABEL_GAP);
}

describe('planWeekLabels', () => {
  it('shows every full label at 100% when columns are roomy', () => {
    const ws = weeks([130, 130, 400]);
    expect(planWeekLabels(ws, 1)).toEqual(['full', 'full', 'full']);
  });

  it('shortens to the start date before dropping to a tick', () => {
    // 130 px column: at 0.8 → 104 px (full fits in 96), 0.4 → 52 px (start), 0.2 → 26 px (tick)
    expect(planWeekLabels(weeks([130]), 0.8)).toEqual(['full']);
    expect(planWeekLabels(weeks([130]), 0.4)).toEqual(['start']);
    expect(planWeekLabels(weeks([130]), 0.2)).toEqual(['tick']);
  });

  it('never overlaps at 3% zoom with a run of tiny empty weeks (the 2026-11-10 screenshot)', () => {
    // 40 empty weeks of 130 px between two content-heavy weeks, like Aug–Oct in the user's graph.
    const ws = weeks([6000, ...Array(40).fill(130), 11000], 41);
    const { tiers, out } = intervals(ws, 0.03);
    assertNoOverlap(out);
    // The big weeks keep their labels; the tiny run still gets some dates, not none, not all.
    expect(tiers[0]).not.toBe('none');
    expect(tiers[41]).not.toBe('none');
    const ticks = tiers.filter((t) => t === 'tick').length;
    expect(ticks).toBeGreaterThan(0);
    expect(ticks).toBeLessThan(40);
  });

  it('never overlaps at any zoom from 2% to 200%', () => {
    const ws = weeks([130, 900, 130, 130, 130, 2400, 130, 300, 130, 130, 130, 130, 5000, 130], 12);
    for (let k = 0.02; k <= 2; k *= 1.07) assertNoOverlap(intervals(ws, k).out);
  });

  it('always names the current week, even when it is a tiny column in a crowded run', () => {
    const ws = weeks(Array(30).fill(130), 17);
    const tiers = planWeekLabels(ws, 0.03);
    expect(tiers[17]).not.toBe('none');
    assertNoOverlap(intervals(ws, 0.03).out);
  });

  it('handles no weeks', () => {
    expect(planWeekLabels([], 1)).toEqual([]);
  });
});
