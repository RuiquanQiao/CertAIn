import { addDays } from 'date-fns';
import { atLocalMinute, localMinuteOfDay } from './calendarDays';
import type { TimeBlock } from '@/types/domain';

/**
 * The pace plan — the user's typical day, which the Analytics work / rest cards
 * measure against. Expressed in clock minutes from local midnight (V4).
 *
 * Until 2026-10-31 this was a constant in code. But which hours cannot be used at
 * all, which are desk hours, and how much of those is strict work rather than rest
 * differ from person to person. So it is now a user asset stored in
 * `AppPrefs.paceSegments`; `DEFAULT_PACE_SEGMENTS` is only the SEED (V2).
 *
 * Two kinds of time range:
 *   - `away`  — time that can't be used at all (meals, grooming). Accrues zero
 *               expected work; every minute of it is expected rest.
 *   - `desk`  — time at the desk, of which `strictPct` % is strict work and the
 *               rest is break. 12h desk at 83.3% → a 10h work target.
 *
 * The day runs from the first range's start to the last range's end (wake →
 * sleep). A gap between ranges counts like `away`. Everything else follows:
 *   work target   = Σ desk minutes × strictPct
 *   rest budget   = awake minutes − work target
 *   expected work by now = Σ ELAPSED desk minutes × strictPct
 *   expected rest by now = elapsed awake minutes − expected work by now
 *
 * ⚠️ Not the same thing as `lib/schedule.ts` (the timetable view's periods),
 * even though both are lists of time ranges: that one carries notes and never
 * feeds a number; this one feeds only the pace cards. Never merge them.
 */
export type PaceSegmentKind = 'desk' | 'away';

export interface PaceSegment {
  /** Stable id; survives renames and re-timing. */
  id: string;
  /** The user's own name. Once typed it wins over `labelKey` for good — the
   *  same rule as the timetable's periods (K3.1). */
  label?: string;
  /** i18n key of a seeded range, so the seed follows the interface language. */
  labelKey?: string;
  /** Clock minutes from local midnight, 0–1439. */
  startMin: number;
  /** Clock minutes, startMin+1 … 1440 (1440 = midnight at the end of the day). */
  endMin: number;
  kind: PaceSegmentKind;
  /** Share of a desk range that is strict work, 0–100. Kept on `away` ranges
   *  too (ignored there) so flipping the kind back restores what was set. */
  strictPct: number;
}

/** 50 minutes of every desk hour — a sixth of the hour is rest. A fraction,
 *  not 83, so 12h of desk lands on exactly 10h. */
export const DEFAULT_STRICT_PCT = (5 / 6) * 100;

const seg = (
  id: string,
  labelKey: string,
  start: [number, number],
  end: [number, number],
  kind: PaceSegmentKind,
): PaceSegment => ({
  id,
  labelKey,
  startMin: start[0] * 60 + start[1],
  endMin: end[0] * 60 + end[1],
  kind,
  strictPct: DEFAULT_STRICT_PCT,
});

/** The user's day as they described it on 2026-10-31: 12h of desk between four
 *  away ranges, 06:00–22:00. */
export const DEFAULT_PACE_SEGMENTS: PaceSegment[] = [
  seg('breakfast', 'schedule.breakfast', [6, 0], [7, 30], 'away'),
  seg('morning', 'schedule.morningStudy', [7, 30], [12, 0], 'desk'),
  seg('lunch', 'schedule.lunch', [12, 0], [12, 30], 'away'),
  seg('afternoon', 'schedule.afternoonStudy', [12, 30], [17, 0], 'desk'),
  seg('dinner', 'schedule.dinner', [17, 0], [18, 0], 'away'),
  seg('evening', 'schedule.eveningStudy', [18, 0], [21, 0], 'desk'),
  seg('grooming', 'schedule.eveningGrooming', [21, 0], [22, 0], 'away'),
];

/** Display name: the user's label, else the seed's translated key, else ''. */
export function paceSegmentLabel(s: PaceSegment, t: (key: string) => string): string {
  if (s.label !== undefined && s.label !== '') return s.label;
  return s.labelKey ? t(s.labelKey) : '';
}

/**
 * Clamp every range into the day, force a positive length, clamp the
 * percentage, sort by start and de-duplicate ids. Overlaps are KEPT (the user
 * may be mid-edit); the maths below counts every minute once, giving it to the
 * range that starts first.
 */
export function normalisePaceSegments(input: unknown): PaceSegment[] {
  if (!Array.isArray(input)) return DEFAULT_PACE_SEGMENTS;
  const seen = new Set<string>();
  const out: PaceSegment[] = [];
  for (const raw of input as Partial<PaceSegment>[]) {
    if (!raw || typeof raw !== 'object') continue;
    const startMin = Math.min(1439, Math.max(0, Math.round(Number(raw.startMin) || 0)));
    let endMin = Math.min(1440, Math.max(0, Math.round(Number(raw.endMin) || 0)));
    if (endMin <= startMin) endMin = Math.min(1440, startMin + 1);
    const pct = Number(raw.strictPct);
    let id = typeof raw.id === 'string' && raw.id ? raw.id : `seg-${out.length}`;
    while (seen.has(id)) id = `${id}-x`;
    seen.add(id);
    out.push({
      id,
      label: typeof raw.label === 'string' ? raw.label : undefined,
      labelKey: typeof raw.labelKey === 'string' ? raw.labelKey : undefined,
      startMin,
      endMin,
      kind: raw.kind === 'away' ? 'away' : 'desk',
      strictPct: Number.isFinite(pct) ? Math.min(100, Math.max(0, pct)) : DEFAULT_STRICT_PCT,
    });
  }
  return out.sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin);
}

/** Desk minutes × strict share, and away minutes, inside [0, uptoMin), each
 *  minute counted once (the earlier-starting range wins an overlap). */
function accrue(segments: PaceSegment[], uptoMin: number): { workMin: number; deskMin: number } {
  const sorted = [...segments].sort((a, b) => a.startMin - b.startMin);
  let cursor = 0;
  let workMin = 0;
  let deskMin = 0;
  for (const s of sorted) {
    const start = Math.max(s.startMin, cursor);
    const end = Math.min(s.endMin, uptoMin);
    cursor = Math.max(cursor, s.endMin);
    if (end <= start || s.kind !== 'desk') continue;
    deskMin += end - start;
    workMin += ((end - start) * s.strictPct) / 100;
  }
  return { workMin, deskMin };
}

export interface PacePlanTotals {
  /** First range's start / last range's end (clock minutes). */
  wakeMin: number;
  sleepMin: number;
  awakeMin: number;
  deskMin: number;
  workTargetMin: number;
  restBudgetMin: number;
}

/** Whole-day totals of a plan. An empty plan is an empty day: all zeros. */
export function pacePlanTotals(segments: PaceSegment[]): PacePlanTotals {
  if (segments.length === 0) {
    return { wakeMin: 0, sleepMin: 0, awakeMin: 0, deskMin: 0, workTargetMin: 0, restBudgetMin: 0 };
  }
  const wakeMin = Math.min(...segments.map((s) => s.startMin));
  const sleepMin = Math.max(...segments.map((s) => s.endMin));
  const { workMin, deskMin } = accrue(segments, 1440);
  const awakeMin = sleepMin - wakeMin;
  return {
    wakeMin,
    sleepMin,
    awakeMin,
    deskMin,
    workTargetMin: workMin,
    restBudgetMin: Math.max(0, awakeMin - workMin),
  };
}

/** Sum of TimeBlock durations that overlap today's window up to `nowMs`. */
export function workMinutesToday(
  blocks: TimeBlock[],
  nowMs: number,
  dayStartMs: number,
): number {
  // Next local midnight — 23 or 25 h away on a DST switch (lib/calendarDays.ts).
  const dayEndMs = addDays(dayStartMs, 1).getTime();
  let totalMs = 0;
  for (const b of blocks) {
    const start = Math.max(b.startedAt, dayStartMs);
    const end = Math.min(b.endedAt ?? nowMs, Math.min(nowMs, dayEndMs));
    if (end > start) totalMs += end - start;
  }
  return totalMs / 60_000;
}

export interface DailyPace extends PacePlanTotals {
  /** Minutes since wake (clamped to the plan's day). */
  awakeElapsedMin: number;
  /** Sum of TimeBlock minutes today. */
  workMin: number;
  /** Rest so far = awake minutes minus work minutes. Meals, grooming and any
   *  desk time between TimeBlocks all count as rest. */
  restMin: number;
  /** How far over the per-moment expected rest the user has gone. Positive =
   *  over budget. */
  restExcessMin: number;
  /** Elapsed desk minutes × each range's strict share. Away time adds nothing,
   *  so a meal never puts you "behind". */
  expectedWorkMin: number;
  /** Elapsed awake minutes − expected work: away time 1:1, plus the break
   *  share of elapsed desk time. */
  expectedRestMin: number;
}

export function computeDailyPace(
  blocks: TimeBlock[],
  nowMs: number,
  dayStartMs: number,
  segments: PaceSegment[],
): DailyPace {
  const totals = pacePlanTotals(segments);
  const wakeMs = atLocalMinute(dayStartMs, totals.wakeMin);
  const sleepMs = atLocalMinute(dayStartMs, totals.sleepMin);
  const awakeElapsedMin = Math.max(0, Math.min(sleepMs, nowMs) - wakeMs) / 60_000;
  // Wall-clock minutes: the ranges are clock times (V4).
  const nowMin = localMinuteOfDay(nowMs, dayStartMs);
  const expectedWorkMin = accrue(segments, nowMin).workMin;
  const expectedRestMin = Math.max(0, awakeElapsedMin - expectedWorkMin);
  const workMin = workMinutesToday(blocks, nowMs, dayStartMs);
  const restMin = Math.max(0, awakeElapsedMin - workMin);
  return {
    ...totals,
    awakeElapsedMin,
    workMin,
    restMin,
    restExcessMin: restMin - expectedRestMin,
    expectedWorkMin,
    expectedRestMin,
  };
}
