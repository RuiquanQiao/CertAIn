import { useEffect, useState } from 'react';

/** The zone the runtime is computing local dates in, e.g. `Australia/Sydney`. */
function currentZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone ?? '';
  } catch {
    return '';
  }
}

/**
 * The current IANA time zone, re-read every 30 s and whenever the window comes
 * back into focus — so a laptop that lands in another zone with the app open
 * (Windows' automatic zone, or a manual change) is noticed.
 *
 * `main.tsx` keys the whole app on it: a zone change REMOUNTS the tree, so no
 * memo anywhere is left holding day keys computed in the old zone next to
 * lookups computed in the new one — the exact mismatch that blanks a chart
 * (docs/views/principles.md V4). Every number is stored as an absolute instant
 * or a zone-independent day key, so a remount loses nothing.
 *
 * A DST switch is NOT a zone change (the zone's rules already include it), so
 * this never fires at 2 am in October.
 */
export function useTimeZone(): string {
  const [zone, setZone] = useState(currentZone);
  useEffect(() => {
    const check = () => setZone(currentZone());
    const t = setInterval(check, 30_000);
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      clearInterval(t);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);
  return zone;
}
