import { useCallback, useEffect, useState } from 'react';
import { loadPersisted, persistPersisted } from '@/lib/persistedPrefs';

/**
 * Per-column width state, persisted to localStorage. The default widths
 * fill in any missing keys (useful when adding new columns over time).
 */
export function useColumnWidths<K extends string>(
  defaults: Record<K, number>,
  storageKey: string,
  /** Defaults of an earlier version: a stored width equal to one of these was
   *  never set by hand, so today's default takes its place. */
  former: Partial<Record<K, number>> = {},
): {
  widths: Record<K, number>;
  setWidth: (key: K, width: number) => void;
  reset: () => void;
} {
  // Defaults fill in any key the stored blob is missing, so the result is
  // always complete — which is why this stays `Record`, not `Partial`.
  const [{ value: initial, ok: loadOk }] = useState(() =>
    loadPersisted<Record<K, number>>(storageKey, defaults, (stored) => ({
      ...defaults,
      ...(Object.fromEntries(
        Object.entries((stored ?? {}) as Partial<Record<K, number>>).filter(([k, w]) => former[k as K] !== w),
      ) as Partial<Record<K, number>>),
    })),
  );
  const [widths, setWidths] = useState<Record<K, number>>(initial);

  useEffect(() => {
    // Interlock: a value from a FAILED read is never written back over the
    // stored one (lib/persistedPrefs.ts).
    persistPersisted(storageKey, widths, loadOk);
  }, [storageKey, widths, loadOk]);

  const setWidth = useCallback((key: K, width: number) => {
    setWidths((prev) => (prev[key] === width ? prev : { ...prev, [key]: width }));
  }, []);

  const reset = useCallback(() => {
    setWidths(defaults);
  }, [defaults]);

  return { widths, setWidth, reset };
}
