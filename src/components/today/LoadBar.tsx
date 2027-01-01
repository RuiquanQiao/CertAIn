import clsx from 'clsx';
import type { DayShare } from '@/lib/blueprint';

/** A day's work against what a day usually holds, a piece for each task in the
 *  colour of its goal. The whole width is an ordinary day, or the work itself
 *  where that is more; a mark then shows where the ordinary day ends. */
export function LoadBar({ shares, perDayMin, color, label, className }: {
  shares: readonly DayShare[];
  perDayMin: number;
  color: (id: string) => string | undefined;
  label: string;
  className?: string;
}) {
  const sum = shares.reduce((n, x) => n + x.min, 0);
  const whole = Math.max(perDayMin, sum, 1);
  return (
    <div role="img" aria-label={label} data-load className={clsx('relative flex gap-px overflow-hidden rounded-full bg-[var(--color-fg)]/10', className)}>
      {shares.map((x) => <i key={x.id} className="h-full min-w-0.5" style={{ width: `${(x.min / whole) * 100}%`, background: color(x.id) ?? 'var(--color-fg-dim)' }} />)}
      {sum > perDayMin + 1 && <i className="absolute inset-y-0 w-0.5 bg-[var(--color-bg)]" style={{ left: `${(perDayMin / whole) * 100}%` }} />}
    </div>
  );
}
/** Which goal something is for, by its colour; its name always stands beside it. */
export const GoalMark = ({ color }: { color?: string }) => (color ? <i aria-hidden data-goal-mark className="inline-block h-2 w-2 shrink-0 rounded-[2px]" style={{ background: color }} /> : null);
