import {
  addDays,
  addMonths,
  addWeeks,
  addYears,
  format as dfFormat,
  startOfDay,
  startOfMonth,
  startOfWeek,
  startOfYear,
  subMonths,
  subWeeks,
  subYears,
} from 'date-fns';
import type { Locale } from 'date-fns';
import { getStoredWeekStartsOn } from './weekStart';

/**
 * Timeline view's time-window machinery.
 *
 * The view supports six zoom levels — day / week / month / 3mo / 6mo / year.
 * Each level decides:
 *   - window bounds (`start`, `end` exclusive) given an anchor date
 *   - horizontal density (`dayPx`) used to project ms → x
 *   - tick granularity for the axis (`tickUnit` + `tickFormat`)
 *   - how prev/next buttons step the anchor
 *
 * Pulled into its own module so the view file stays focused on rendering.
 */

export type TimelineRangeKey = 'day' | 'week' | 'month' | '3mo' | '6mo' | 'year';

export type TickUnit = 'hour' | 'day' | 'week' | 'month';

export interface TimelineRangeSpec {
  key: TimelineRangeKey;
  /** i18n key for the chip label. */
  labelKey: string;
  /** Compute window bounds given the anchor date (end is exclusive). */
  bounds: (anchor: Date) => { start: Date; end: Date };
  /** Width per day in pixels. */
  dayPx: number;
  /** Axis tick granularity. */
  tickUnit: TickUnit;
  /** date-fns format for tick labels. */
  tickFormat: string;
  /** Shift the anchor for prev (-1) / next (+1). */
  step: (anchor: Date, dir: -1 | 1) => Date;
  /** Anchor that snaps the window to "now". */
  current: () => Date;
}

/** Always-positive ms gap between two days. */
const MS_PER_DAY = 86_400_000;

export const TIMELINE_RANGES: TimelineRangeSpec[] = [
  {
    key: 'day',
    labelKey: 'timeline.range.day',
    bounds: (a) => {
      const start = startOfDay(a);
      return { start, end: addDays(start, 1) };
    },
    dayPx: 24 * 60, // 60 px/hour → 1440 px total
    tickUnit: 'hour',
    tickFormat: 'HH:mm',
    step: (a, d) => addDays(a, d),
    current: () => startOfDay(new Date()),
  },
  {
    key: 'week',
    labelKey: 'timeline.range.week',
    bounds: (a) => {
      // Read at call time so the user's settings flip is reflected without
      // restarting; useMemo callers add `weekStartsOn` to deps to force
      // the bounds to recompute when the setting changes.
      const start = startOfWeek(a, { weekStartsOn: getStoredWeekStartsOn() });
      return { start, end: addDays(start, 7) };
    },
    dayPx: 200,
    tickUnit: 'day',
    tickFormat: 'EEE M/d',
    step: (a, d) => (d === -1 ? subWeeks(a, 1) : addWeeks(a, 1)),
    current: () => startOfWeek(new Date(), { weekStartsOn: getStoredWeekStartsOn() }),
  },
  {
    key: 'month',
    labelKey: 'timeline.range.month',
    bounds: (a) => {
      const start = startOfMonth(a);
      return { start, end: addMonths(start, 1) };
    },
    dayPx: 56,
    tickUnit: 'day',
    tickFormat: 'd',
    step: (a, d) => (d === -1 ? subMonths(a, 1) : addMonths(a, 1)),
    current: () => startOfMonth(new Date()),
  },
  {
    key: '3mo',
    labelKey: 'timeline.range.3mo',
    bounds: (a) => {
      const start = startOfMonth(subMonths(a, 2));
      const end = addMonths(start, 3);
      return { start, end };
    },
    dayPx: 20,
    tickUnit: 'week',
    tickFormat: 'M/d',
    step: (a, d) => (d === -1 ? subMonths(a, 3) : addMonths(a, 3)),
    current: () => new Date(),
  },
  {
    key: '6mo',
    labelKey: 'timeline.range.6mo',
    bounds: (a) => {
      const start = startOfMonth(subMonths(a, 5));
      const end = addMonths(start, 6);
      return { start, end };
    },
    dayPx: 10,
    tickUnit: 'month',
    tickFormat: 'MMM',
    step: (a, d) => (d === -1 ? subMonths(a, 6) : addMonths(a, 6)),
    current: () => new Date(),
  },
  {
    key: 'year',
    labelKey: 'timeline.range.year',
    bounds: (a) => {
      const start = startOfYear(a);
      return { start, end: addYears(start, 1) };
    },
    dayPx: 5,
    tickUnit: 'month',
    tickFormat: 'MMM',
    step: (a, d) => (d === -1 ? subYears(a, 1) : addYears(a, 1)),
    current: () => startOfYear(new Date()),
  },
];

export function getRange(key: TimelineRangeKey): TimelineRangeSpec {
  const r = TIMELINE_RANGES.find((r) => r.key === key);
  if (!r) throw new Error(`Unknown timeline range: ${key}`);
  return r;
}

export interface TimelineAxisTick {
  ms: number;
  px: number;
  label: string;
  /** Strong divider: midnight on day view, Monday on week-tick views,
   *  month-start on day/week-tick views. */
  emphasised: boolean;
}

/** Produce evenly-spaced axis ticks across `[start, end)`. */
export function buildTicks(
  range: TimelineRangeSpec,
  start: Date,
  end: Date,
  locale?: Locale,
): TimelineAxisTick[] {
  const startMs = start.getTime();
  const endMs = end.getTime();
  const ticks: TimelineAxisTick[] = [];
  const pxPerMs = range.dayPx / MS_PER_DAY;

  const push = (d: Date, emphasised: boolean) => {
    const ms = d.getTime();
    // Exclude the exclusive end boundary — its tick line would sit on the
    // strip's right edge and the label would overflow into the parent.
    if (ms < startMs || ms >= endMs) return;
    ticks.push({
      ms,
      px: (ms - startMs) * pxPerMs,
      label: dfFormat(d, range.tickFormat, locale ? { locale } : undefined),
      emphasised,
    });
  };

  if (range.tickUnit === 'hour') {
    for (let h = 0; h <= 24; h++) {
      const d = new Date(startMs + h * 3_600_000);
      push(d, h % 6 === 0);
    }
  } else if (range.tickUnit === 'day') {
    const ws = getStoredWeekStartsOn();
    let cur = startOfDay(start);
    while (cur.getTime() <= endMs) {
      // Emphasise the user's week-start day (default Monday) + the 1st of
      // the month. Same "stronger divider every week" visual cue, just
      // anchored to the user's chosen start.
      push(cur, cur.getDay() === ws || cur.getDate() === 1);
      cur = addDays(cur, 1);
    }
  } else if (range.tickUnit === 'week') {
    let cur = startOfWeek(start, { weekStartsOn: getStoredWeekStartsOn() });
    if (cur.getTime() < startMs) cur = addDays(cur, 7);
    while (cur.getTime() <= endMs) {
      push(cur, cur.getDate() <= 7);
      cur = addDays(cur, 7);
    }
  } else if (range.tickUnit === 'month') {
    let cur = startOfMonth(start);
    if (cur.getTime() < startMs) cur = startOfMonth(addMonths(cur, 1));
    while (cur.getTime() <= endMs) {
      push(cur, cur.getMonth() === 0);
      cur = addMonths(cur, 1);
    }
  }

  return ticks;
}
