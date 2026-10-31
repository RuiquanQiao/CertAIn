/**
 * Centralised duration formatters. Use these instead of ad-hoc local copies
 * so the unit cascade (seconds → minutes → h+m) is consistent across views.
 *
 * Two flavours:
 *   - `formatDurationMs(ms)` — for *measured* time (TimeBlock totals, Actual
 *     elapsed): the minimum unit is one second, so a 17-second block reads
 *     "17s" instead of being rounded away to "0m". Computation stays in ms
 *     all the way through so summing short blocks doesn't silently floor.
 *   - `formatDurationMin(min)` — for *user-entered* estimates (which the
 *     model stores as whole minutes, so going below minute granularity adds
 *     no information).
 */

/** Format a positive ms duration. Returns '—' for 0 (caller-friendly empty
 *  state). Sub-second durations show as '<1s' so they're visibly non-zero. */
export function formatDurationMs(ms: number): string {
  if (ms <= 0) return '—';
  const totalS = Math.round(ms / 1000);
  if (totalS < 1) return '<1s';
  if (totalS < 60) return `${totalS}s`;
  const totalM = Math.round(totalS / 60);
  if (totalM < 60) return `${totalM}m`;
  const h = Math.floor(totalM / 60);
  const m = totalM % 60;
  return m === 0 ? `${h}h` : `${h}h${m}m`;
}

/** Format a positive minute count. Sub-minute is impossible by construction
 *  (the field this drives is integer minutes). */
export function formatDurationMin(min: number): string {
  if (min <= 0) return '0m';
  if (min < 60) return `${min}m`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m === 0 ? `${h}h` : `${h}h${m}m`;
}
