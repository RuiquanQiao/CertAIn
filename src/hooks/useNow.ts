import { useEffect, useState } from 'react';

/**
 * Returns the current time in ms, refreshed on the given interval.
 * Use for any UI that needs to "tick" — elapsed timers, clocks, etc.
 */
export function useNow(intervalMs: number = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    // Re-sync immediately whenever this effect (re)runs — not only on the first
    // interval tick. Views kept alive via React's <Activity mode="hidden"> have
    // their effects torn down while hidden and re-created when shown again, but
    // their state (this `now`) is preserved. Without this line `now` would stay
    // frozen at the value from when the view was last visible until the next
    // tick (up to `intervalMs` later), so a re-entered view (e.g. Analytics)
    // renders "today" data against a stale clock.
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}
