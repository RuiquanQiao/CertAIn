import clsx from 'clsx';
import { useNow } from '@/hooks/useNow';

/**
 * Live ticking MM:SS (or HH:MM:SS) display for a task currently being timed.
 * Render only when the task is the active one — caller decides.
 */
export function TimerDisplay({
  startedAt,
  className,
}: {
  startedAt: number;
  className?: string;
}) {
  const now = useNow(1000);
  const elapsedSec = Math.max(0, Math.floor((now - startedAt) / 1000));
  const h = Math.floor(elapsedSec / 3600);
  const m = Math.floor((elapsedSec % 3600) / 60);
  const s = elapsedSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  const text = h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  return (
    <span
      className={clsx(
        'font-mono tabular-nums text-[var(--color-accent)] text-[10px]',
        className,
      )}
    >
      {text}
    </span>
  );
}

/**
 * A running TOTAL — `baseMs` (everything already recorded) plus the open block's
 * live portion. **This is the thing that ticks**: where a total is shown next to
 * a running timer, the total itself counts, rather than a second clock appearing
 * beside it. A separate stopwatch in the same row was rejected outright ("正在
 * 进行的任务直接在 actual 上面计时，你怎么还在左边多加一个").
 *
 * Shows seconds, because a figure that claims to be live has to visibly move —
 * the app's usual `formatDurationMs` rounds to minutes, so past an hour of work
 * it would sit still for a minute at a time and read as frozen. Minutes and
 * seconds are zero-padded once a larger unit is present so the width doesn't
 * jitter every tick.
 *
 * `useNow` stays local to this span, so the 1 Hz tick re-renders it and nothing
 * else — the rule `useTimeBlocks` documents at length, and the reason
 * `ownElapsedByTaskId` deliberately excludes the open block.
 *
 * Mount it only while a timer that rolls up here is actually running; render the
 * static total otherwise.
 */
export function LiveDuration({
  baseMs,
  startedAt,
  className,
}: {
  /** Recorded total, excluding the running block. */
  baseMs: number;
  /** `startedAt` of the running block. */
  startedAt: number;
  className?: string;
}) {
  const now = useNow(1000);
  const totalS = Math.max(0, Math.floor((baseMs + Math.max(0, now - startedAt)) / 1000));
  const h = Math.floor(totalS / 3600);
  const m = Math.floor((totalS % 3600) / 60);
  const s = totalS % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  const text = h > 0 ? `${h}h${pad(m)}m${pad(s)}s` : m > 0 ? `${m}m${pad(s)}s` : `${s}s`;
  return <span className={clsx('tabular-nums', className)}>{text}</span>;
}
