import { planDayOf } from '@/lib/today';

/**
 * When the user was last here: looking at the app, or using it (docs/ai-agent.md
 * 2.19). On days nobody comes the assistant writes nothing and tells nothing,
 * so there is never a pile to come back to; it takes stock when they return.
 */
let at = 0;
const AWAY_MS = 30 * 60_000;
export const hereAt = () => at;
/** They have been here on the day `now` belongs to. */
export const hereToday = (now: number, startHour: number): boolean => at > 0 && planDayOf(at, startHour) >= planDayOf(now, startHour);

/** `back`: called the moment they return after a while. */
export function watchPresence(back: () => void): () => void {
  const looking = () => document.visibilityState !== 'hidden' && document.hasFocus();
  const here = () => {
    const now = Date.now();
    const away = at > 0 && now - at > AWAY_MS;
    at = now;
    if (away) back();
  };
  const look = () => looking() && here();
  look();
  const used = ['pointerdown', 'pointermove', 'keydown', 'wheel'] as const;
  for (const e of used) window.addEventListener(e, here, { passive: true, capture: true });
  window.addEventListener('focus', look);
  document.addEventListener('visibilitychange', look);
  return () => {
    for (const e of used) window.removeEventListener(e, here, { capture: true });
    window.removeEventListener('focus', look);
    document.removeEventListener('visibilitychange', look);
  };
}
