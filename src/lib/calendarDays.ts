import { differenceInCalendarDays } from 'date-fns';

/**
 * Calendar-day arithmetic — the ONE place the app decides what "a day" is.
 * The law is docs/views/principles.md V4; this file is how it's kept.
 *
 * Three ways time zones bite, and the rule for each:
 *
 * 1. **A day is not 86 400 000 ms.** On a DST switch the local day is 23 or 25
 *    hours long, so `midnight − n × 24 h` stops landing on midnight once the
 *    walk crosses one. Any bucket keyed on such a value then never matches the
 *    `startOfDay(...)` of the data dropped into it — on 2026-10-05, the morning
 *    after the Sydney spring-forward, the ranked activity heatmap and the
 *    stack's daily bars both went blank for every day before the switch while
 *    their totals still read 368 games.
 *    → step days with `addDays` / `subDays` (weeks with `addWeeks`), turn a
 *      timestamp into a bucket index with `dayIndexIn`, never with `/ DAY_MS`.
 *      Plain elapsed durations ("3.2 days since", countdowns) are not buckets
 *      and can stay in milliseconds.
 *
 * 2. **"08:00" is a wall-clock time, not "8 h after midnight".** On the spring
 *    switch day 8 h after midnight is 09:00. Anything the user reads as a
 *    clock time — a schedule slot, a row of the time-blocks grid, the edge of
 *    "afternoon" — goes through `atLocalMinute` / `localMinuteOfDay`.
 *
 * 3. **A stored "which day" must survive a flight.** A local-midnight
 *    timestamp written in Sydney is 23:00 the day before in Tokyo, so storing
 *    one and later looking it up by `startOfDay` loses the record (and
 *    `format`s the wrong date) the moment the zone changes. Persist a
 *    `toDayKey` (the date's UTC midnight — the same number in every zone) and
 *    read with `fromDayKey`, which also understands the local-midnight values
 *    written before this rule existed.
 *
 * Live zone changes (landing with the app open) are handled by `useTimeZone`
 * remounting the app, so no memo keeps keys from the old zone.
 */

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/** Which calendar day of a window starting at `firstDayMs` (a local midnight)
 *  the timestamp `ms` falls on: 0 = that first day, negative = before it. */
export function dayIndexIn(ms: number, firstDayMs: number): number {
  return differenceInCalendarDays(ms, firstDayMs);
}

/** A stretch of time cut where the day turns over, `startHour` past midnight:
 *  work that ran past it belongs to both days. Never file a whole stretch
 *  under the day it began (docs/views/principles.md V4). */
export function daySlices(from: number, to: number, startHour = 0): { from: number; ms: number }[] {
  const out: { from: number; ms: number }[] = [];
  for (let s = from; s < to; ) {
    let turn = atLocalMinute(s, startHour * 60);
    if (turn <= s) turn = atLocalMinute(s, (startHour + 24) * 60);
    const e = Math.min(to, turn);
    out.push({ from: s, ms: e - s });
    s = e;
  }
  return out;
}

/** Whole calendar weeks from the week starting at `fromWeekStartMs` to the one
 *  starting at `toWeekStartMs` (both already week starts). */
export function weeksBetween(fromWeekStartMs: number, toWeekStartMs: number): number {
  return Math.round(differenceInCalendarDays(toWeekStartMs, fromWeekStartMs) / 7);
}

/** The instant the wall clock reads `minute` minutes past midnight on the day
 *  of `dayMs` (local). Minutes past 1440 roll into the next days. A time the
 *  spring switch skips (02:30) resolves forward, as clocks do. */
export function atLocalMinute(dayMs: number, minute: number): number {
  const d = new Date(dayMs);
  // Overflow in the ms field is added to the LOCAL time before it's converted
  // to an instant, so this is wall-clock arithmetic, fractional minutes kept.
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, Math.round(minute * 60_000)).getTime();
}

/** What the wall clock reads at `ms`, in minutes past the midnight that starts
 *  `dayStartMs`'s day — fractional, and past 1440 for later days. The inverse
 *  of `atLocalMinute`, and what a time-of-day grid positions things by. */
export function localMinuteOfDay(ms: number, dayStartMs: number): number {
  const d = new Date(ms);
  return (
    differenceInCalendarDays(ms, dayStartMs) * 1440 +
    d.getHours() * 60 +
    d.getMinutes() +
    d.getSeconds() / 60 +
    d.getMilliseconds() / 60_000
  );
}

/** The zone-independent key a stored "which day" is written as: the UTC
 *  midnight of the local calendar date of `ms`. */
export function toDayKey(ms: number): number {
  const d = new Date(ms);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
}

/**
 * A stored day → that date's local midnight in the CURRENT zone.
 *
 * Accepts both `toDayKey` values (UTC midnights) and the local-midnight
 * timestamps the app wrote before them. A local midnight in a zone UTC+o sits
 * at `date − o`; shifting by +14 h and flooring recovers the date for every
 * zone from UTC−9 to UTC+14 (all of Asia, Oceania, Europe, Africa and the
 * mainland Americas), and a UTC midnight is unaffected.
 */
export function fromDayKey(stored: number): number {
  const u = new Date(Math.floor((stored + 14 * HOUR_MS) / DAY_MS) * DAY_MS);
  return new Date(u.getUTCFullYear(), u.getUTCMonth(), u.getUTCDate()).getTime();
}

/** Today's (or `ms`'s) date as `yyyy-MM-dd` on the LOCAL calendar —
 *  `toISOString().slice(0, 10)` is the UTC date, a day behind in Sydney
 *  every morning before 10/11 am. */
export function localDateString(ms: number = Date.now()): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
