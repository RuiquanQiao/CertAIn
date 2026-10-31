import type { WeekStartDay } from '@/types/prefs';

/**
 * Reorder a 7-entry, Sunday-anchored array so that the entry at index
 * `weekStartsOn` becomes index 0.
 *
 * The i18n `datepicker.weekdays` string is authored in Sunday-first order
 * ("Sun,Mon,Tue,…" / "日,一,二,…") because that's the canonical 0..6
 * indexing date-fns also uses. The UI needs whichever rotation matches the
 * user's chosen start day; this helper does that rotation once.
 *
 * Returns a fresh array — does not mutate the input.
 */
export function rotateWeekdays<T>(sundayFirst: readonly T[], weekStartsOn: WeekStartDay): T[] {
  if (sundayFirst.length !== 7) return [...sundayFirst];
  return [...sundayFirst.slice(weekStartsOn), ...sundayFirst.slice(0, weekStartsOn)];
}

const STORAGE_KEY = 'certain.appPrefs.v1';
const VALID: ReadonlySet<number> = new Set([0, 1, 2, 3, 4, 5, 6]);

/**
 * Read the active `weekStartsOn` from localStorage (set by `useAppPrefs`).
 *
 * Sync, no React — for code paths outside the component tree (e.g. helpers
 * called from non-component contexts). Returns the existing default (1 =
 * Monday) when storage is empty / malformed.
 */
export function getStoredWeekStartsOn(): WeekStartDay {
  if (typeof window === 'undefined') return 1;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return 1;
    // The graph's time axis asks once per time block (thousands per layout),
    // and parsing the whole prefs blob each time showed up in every resize
    // frame. Re-parse only when the stored string actually changed.
    if (raw === lastRaw) return lastValue;
    const parsed = JSON.parse(raw) as { weekStartsOn?: unknown };
    const n = Number(parsed.weekStartsOn);
    lastRaw = raw;
    lastValue = VALID.has(n) ? (n as WeekStartDay) : 1;
    return lastValue;
  } catch {
    return 1;
  }
}
let lastRaw: string | null = null;
let lastValue: WeekStartDay = 1;
