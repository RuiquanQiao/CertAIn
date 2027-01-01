import { Play, Square } from 'lucide-react';
import clsx from 'clsx';
import { useT } from '@/lib/i18n';
import { useAppPrefs } from '@/hooks/useAppPrefs';
import { ICON } from '@/lib/iconSize';
import { tip } from '../ui/tip';

export interface Timing {
  activeId: string | null;
  onStart: (taskId: string) => Promise<void> | void;
  onStop: () => Promise<void> | void;
}

/** On this page timing is what one comes for, so the button says what it does.
 *  `strong` is the one to begin with; `small` leaves the words out. */
export function StartTimer({ taskId, timing, strong, small, name }: { taskId: string; timing: Timing; strong?: boolean; small?: true; name: string }) {
  const t = useT();
  const offered = useAppPrefs().prefs.extras.includes('timer');
  const running = timing.activeId === taskId;
  if (!offered && !running) return null;
  const Icon = running ? Square : Play;
  const label = t(running ? 'timerCell.stop' : 'timerCell.start');
  return (
    <button
      type="button"
      data-start={running ? 'running' : 'idle'}
      aria-label={`${label}: ${name}`}
      {...(small ? tip(label) : {})}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={() => void (running ? timing.onStop() : timing.onStart(taskId))}
      className={clsx(
        'inline-flex h-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg text-label font-medium transition-colors',
        small ? 'w-8' : 'px-3',
        running || strong
          ? 'bg-[var(--color-accent-fill)] text-[var(--color-on-accent)] hover:opacity-90'
          : 'border border-[var(--color-accent)]/50 text-[var(--color-accent)] hover:bg-[var(--color-accent)]/12',
      )}
    >
      <Icon size={ICON.sm} fill="currentColor" />
      {!small && t(running ? 'today.stop' : 'today.start')}
    </button>
  );
}
