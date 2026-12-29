import { Play, Square } from 'lucide-react';
import clsx from 'clsx';
import { useT } from '@/lib/i18n';
import { useAppPrefs } from '@/hooks/useAppPrefs';
import { tip } from '@/components/ui/tip';
import { ICON } from '@/lib/iconSize';

/** The play glyph drawn with CSS borders instead of an inline <svg>, sized to
 *  lucide's Play inside its 10-px box (fill + 2-unit stroke on a 24 grid:
 *  x 1.67–8.96, y 0.83–9.17). Only for when it's ≤ 5 px on screen, where
 *  lucide's rounded corners are sub-pixel and the two are indistinguishable.
 *  Why bother: every inline <svg> is its own little transform + clip in
 *  Chrome's paint, and a zoomed-out graph mounts hundreds of these buttons —
 *  they were half of a zoom frame's layer work (see TaskGraphView "Camera"). */
function LitePlay() {
  return (
    <span style={{ display: 'block', width: 10, height: 10 }}>
      <span
        style={{
          display: 'block',
          width: 0,
          height: 0,
          marginLeft: 1.67,
          marginTop: 0.83,
          borderLeft: '7.29px solid currentColor',
          borderTop: '4.17px solid transparent',
          borderBottom: '4.17px solid transparent',
        }}
      />
    </span>
  );
}

export function TimerCell({
  taskId,
  isActive,
  onStart,
  onStop,
  lite = false,
}: {
  taskId: string;
  isActive: boolean;
  onStart: (taskId: string) => void | Promise<void>;
  onStop: () => void | Promise<void>;
  /** Drawn tiny (the graph zoomed out below 50%): use the CSS play glyph. */
  lite?: boolean;
}) {
  const t = useT();
  // Not offered while the timer feature is off; one already running can be stopped.
  const offered = useAppPrefs().prefs.extras.includes('timer');
  if (!offered && !isActive) return null;
  // The running state is a still tint + ring — no `animate-pulse`. An endless
  // opacity animation repaints its layer every frame for as long as the timer
  // runs; inside the graph's big `will-change: transform` world that kept the
  // WebView2 GPU process at ~28% 3D with the app just sitting open.
  return (
    <div className="flex items-center justify-center" data-stop-row-click>
      <button
        onClick={(e) => {
          e.stopPropagation();
          if (isActive) void onStop();
          else void onStart(taskId);
        }}
        className={clsx(
          'inline-flex items-center justify-center w-6 h-6 rounded-md transition-all',
          isActive
            ? 'bg-[var(--color-accent)]/25 text-[var(--color-accent)] ring-1 ring-[var(--color-accent)]/40'
            : 'text-[var(--color-fg-dim)]/50 hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-accent)] group-hover:text-[var(--color-fg-dim)]',
        )}
        {...tip(isActive ? t('timerCell.stop') : t('timerCell.start'))}
      >
        {isActive ? (
          <Square size={ICON.xs} fill="currentColor" />
        ) : lite ? (
          <LitePlay />
        ) : (
          <Play size={ICON.xs} fill="currentColor" />
        )}
      </button>
    </div>
  );
}
