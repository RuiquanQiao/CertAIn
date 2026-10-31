import { useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_TIMER_PREFS, type TimerPrefs } from '@/types/prefs';
import { MATCH_PRESET_REV, type MatchTimelinePrefs } from '@/lib/matchTimeline';
import { loadPersisted, persistPersisted } from '@/lib/persistedPrefs';

const STORAGE_KEY = 'certain.timerPrefs.v1';

/**
 * Reconcile a stored match timeline with the one this build ships.
 *
 * These prefs are written on first render, so anyone who has opened the app
 * once is otherwise frozen on the preset that shipped that day — every later
 * correction (and there have been several: the objective times were wrong
 * twice, and the pre-game ramp was dropped) would silently never reach them.
 *
 * The rule, in one line: **a preset the user never touched follows the app; a
 * preset they edited is theirs.**
 *
 *   - `customized` → keep their list verbatim, only fill in newly-added keys.
 *   - stale `rev`  → re-seed both lists from the defaults, but KEEP `enabled`,
 *                    which is a real preference rather than preset data.
 *   - current `rev`→ ordinary shallow merge.
 */
function mergeMatchPrefs(stored: Partial<MatchTimelinePrefs> | undefined): MatchTimelinePrefs {
  const base = DEFAULT_TIMER_PREFS.match;
  if (!stored) return base;
  if (stored.customized || stored.rev === MATCH_PRESET_REV) {
    return { ...base, ...stored };
  }
  return { ...base, enabled: stored.enabled ?? base.enabled };
}

export function useTimerPrefs(): {
  prefs: TimerPrefs;
  update: (patch: Partial<TimerPrefs>) => void;
  reset: () => void;
} {
  // `loadOk` is the interlock: a value that came from a FAILED read is never
  // written back over the stored bytes (lib/persistedPrefs.ts).
  const [{ value: initial, ok: initialOk }] = useState(() =>
    loadPersisted(STORAGE_KEY, DEFAULT_TIMER_PREFS, (stored) => {
      const parsed = (stored ?? {}) as Partial<TimerPrefs>;
      return { ...DEFAULT_TIMER_PREFS, ...parsed, match: mergeMatchPrefs(parsed.match) };
    }),
  );
  const [prefs, setPrefs] = useState<TimerPrefs>(initial);
  const loadOk = useRef(initialOk);

  // Reconcile again on mount, against whatever is in state rather than what was
  // in localStorage.
  //
  // The initializer above only runs on a genuinely fresh mount. Under Vite HMR,
  // React Fast Refresh PRESERVES this hook's state across a code update — so a
  // build that ships a corrected preset kept rendering the old one in an
  // already-open window. Doing the same reconciliation here makes it idempotent
  // and independent of where the stale value came from.
  useEffect(() => {
    setPrefs((p) => {
      if (p.match.customized || p.match.rev === MATCH_PRESET_REV) return p;
      return { ...p, match: mergeMatchPrefs(p.match) };
    });
  }, []);

  useEffect(() => {
    persistPersisted(STORAGE_KEY, prefs, loadOk.current);
  }, [prefs]);

  const update = useCallback((patch: Partial<TimerPrefs>) => {
    setPrefs((prev) => ({ ...prev, ...patch }));
  }, []);

  // An explicit reset is a write the user asked for — clear the interlock.
  const reset = useCallback(() => {
    loadOk.current = true;
    setPrefs(DEFAULT_TIMER_PREFS);
  }, []);

  return { prefs, update, reset };
}
