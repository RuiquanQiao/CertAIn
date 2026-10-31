import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PACE_SEGMENTS,
  computeDailyPace,
  normalisePaceSegments,
  pacePlanTotals,
  type PaceSegment,
} from './dailySchedule';
import { migrateAppPrefs } from '@/hooks/useAppPrefs';

const day = new Date(2026, 9, 31).getTime(); // a plain (non-DST) local day
const at = (h: number, m = 0) => new Date(2026, 9, 31, h, m).getTime();

describe('pace plan (user-owned, 2026-10-31)', () => {
  it('the seed is the user’s day: 12h desk at 5/6 = 10h work, 6h rest, 06:00–22:00', () => {
    const tot = pacePlanTotals(DEFAULT_PACE_SEGMENTS);
    expect(tot.wakeMin).toBe(6 * 60);
    expect(tot.sleepMin).toBe(22 * 60);
    expect(tot.deskMin).toBe(12 * 60);
    expect(tot.workTargetMin).toBeCloseTo(600, 6);
    expect(tot.restBudgetMin).toBeCloseTo(360, 6);
  });

  it('the full 10h is expected by 21:00, when the last desk range ends — not 21:30', () => {
    const p = computeDailyPace([], at(21), day, DEFAULT_PACE_SEGMENTS);
    expect(p.expectedWorkMin).toBeCloseTo(600, 6);
    // 15h awake − 10h work = 5h of rest so far.
    expect(p.expectedRestMin).toBeCloseTo(300, 6);
    // During the away range after it, expected work no longer moves.
    expect(computeDailyPace([], at(21, 45), day, DEFAULT_PACE_SEGMENTS).expectedWorkMin).toBeCloseTo(600, 6);
  });

  it('an away range adds no expected work; a desk range adds its strict share', () => {
    // 07:30 → 12:00 is 4.5h desk = 3h45m work; lunch 12:00–12:30 adds nothing.
    expect(computeDailyPace([], at(12), day, DEFAULT_PACE_SEGMENTS).expectedWorkMin).toBeCloseTo(225, 6);
    expect(computeDailyPace([], at(12, 30), day, DEFAULT_PACE_SEGMENTS).expectedWorkMin).toBeCloseTo(225, 6);
  });

  it('the percentage is per range', () => {
    const plan: PaceSegment[] = [
      { id: 'a', startMin: 8 * 60, endMin: 10 * 60, kind: 'desk', strictPct: 100 },
      { id: 'b', startMin: 10 * 60, endMin: 12 * 60, kind: 'desk', strictPct: 50 },
    ];
    expect(pacePlanTotals(plan).workTargetMin).toBe(180);
    expect(pacePlanTotals(plan).restBudgetMin).toBe(60);
  });

  it('a gap between ranges counts as away, and overlapping minutes count once', () => {
    const gap: PaceSegment[] = [
      { id: 'a', startMin: 8 * 60, endMin: 9 * 60, kind: 'desk', strictPct: 100 },
      { id: 'b', startMin: 10 * 60, endMin: 11 * 60, kind: 'desk', strictPct: 100 },
    ];
    expect(pacePlanTotals(gap)).toMatchObject({ awakeMin: 180, workTargetMin: 120, restBudgetMin: 60 });
    const overlap: PaceSegment[] = [
      { id: 'a', startMin: 8 * 60, endMin: 10 * 60, kind: 'desk', strictPct: 100 },
      { id: 'b', startMin: 9 * 60, endMin: 11 * 60, kind: 'desk', strictPct: 100 },
    ];
    expect(pacePlanTotals(overlap).workTargetMin).toBe(180);
  });

  it('an empty plan is an empty day, not the seed', () => {
    expect(normalisePaceSegments([])).toEqual([]);
    expect(pacePlanTotals([]).workTargetMin).toBe(0);
  });

  it('normalise clamps, sorts and keeps the user’s values', () => {
    const out = normalisePaceSegments([
      { id: 'x', startMin: 900, endMin: 800, kind: 'desk', strictPct: 140 },
      { id: 'y', startMin: -5, endMin: 2000, kind: 'away', strictPct: 70 },
    ]);
    expect(out.map((s) => s.id)).toEqual(['y', 'x']);
    expect(out[0]).toMatchObject({ startMin: 0, endMin: 1440, kind: 'away', strictPct: 70 });
    expect(out[1]).toMatchObject({ startMin: 900, endMin: 901, strictPct: 100 });
  });

  it('prefs: missing → seed; stored plan survives a reload', () => {
    expect(migrateAppPrefs({}).paceSegments).toEqual(DEFAULT_PACE_SEGMENTS);
    const mine: PaceSegment[] = [
      { id: 'm', label: 'Deep work', startMin: 480, endMin: 600, kind: 'desk', strictPct: 90 },
    ];
    expect(migrateAppPrefs({ paceSegments: mine }).paceSegments).toEqual([
      { ...mine[0], labelKey: undefined },
    ]);
  });
});
