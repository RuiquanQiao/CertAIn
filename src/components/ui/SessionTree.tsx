import clsx from 'clsx';
import type { SessionGoalGroup } from '@/lib/sessions';
import { formatDurationMs } from '@/lib/duration';
import { tip } from './tip';

/**
 * "What this sitting actually went into" — a session's goal → task tree.
 *
 * The goal heads its group; under it the worked tasks sit at their REAL depth in
 * the containment tree (see `sessionGoalBreakdown`), each row coloured by its
 * own task type. Nested rows get a hairline rail so the indent reads as
 * structure rather than a stray margin — same treatment as the completion
 * block's forest.
 *
 * Shared by the Time Blocks session card and the Analytics ranked queue's
 * expanded row, because those two must look identical: the queue exists to
 * answer "what was that session?", and answering it in a different visual
 * language than the view the sessions come from would just be a second thing to
 * learn.
 *
 * Rows become buttons when `onSelectTask` is given. In the hover card that only
 * has an effect once the card is pinned (an unpinned tooltip is
 * `pointer-events-none`), which is the intended flow: hover to read, click to
 * pin, then click the task you want.
 */
export function SessionTree({
  groups,
  onSelectTask,
  className,
}: {
  groups: SessionGoalGroup[];
  onSelectTask?: (taskId: string) => void;
  className?: string;
}) {
  return (
    <div className={clsx('space-y-1', className)}>
      {groups.map((g) => (
        <div key={g.goalId}>
          <SessionTreeRow
            title={g.title}
            color={g.color}
            ms={g.totalMs}
            bold
            onSelect={onSelectTask ? () => onSelectTask(g.goalId) : undefined}
          />
          {g.tasks.map((tk) => (
            <SessionTreeRow
              key={tk.taskId}
              title={tk.title}
              color={tk.color}
              ms={tk.ms}
              depth={tk.depth + 1}
              onSelect={onSelectTask ? () => onSelectTask(tk.taskId) : undefined}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

/** Indent per level. Small on purpose: a session can nest three or four deep,
 *  and the card is narrow. */
const DEPTH_PX = 12;

function SessionTreeRow({
  title,
  color,
  ms,
  bold = false,
  depth = 0,
  onSelect,
}: {
  title: string;
  color: string;
  ms: number;
  bold?: boolean;
  /** 0 = the goal row itself; 1+ = nested under it. */
  depth?: number;
  onSelect?: () => void;
}) {
  const body = (
    <>
      {/* Rail: marks the nested rows so the shift reads as structure. One per
          level, so a depth-3 row shows the three ancestors it sits under. */}
      {depth > 0 && (
        <span className="flex shrink-0 items-stretch self-stretch" aria-hidden>
          {Array.from({ length: depth }, (_, i) => (
            <span
              key={i}
              className="border-l border-[var(--color-border)]"
              style={{ width: DEPTH_PX }}
            />
          ))}
        </span>
      )}
      <span className="min-w-0 flex-1 truncate" style={{ color }}>
        {title}
      </span>
      <span className="ml-2 tabular-nums shrink-0 text-[var(--color-fg-dim)]">
        {formatDurationMs(ms)}
      </span>
    </>
  );
  // NO gap between the rail block and the title: the gap belongs to
  // "title ↔ duration" only. A flex `gap` here would be added once (between the
  // rails and the title) but not per level, which makes the first step wider
  // than the rest (0 → 20 → 32 …) AND pushes every title one gap right of the
  // rail its children draw — so only the depth-1 rail lands under its parent's
  // first glyph, deeper ones sit a gap to its left. With the gap gone the step
  // is a flat DEPTH_PX and every rail is exactly under the parent's first
  // character.
  const shape = clsx(
    'flex w-full items-baseline text-left',
    bold && 'font-medium',
  );
  if (!onSelect) return <div className={shape}>{body}</div>;
  return (
    <button
      type="button"
      onClick={onSelect}
      {...tip(title)}
      className={clsx(
        shape,
        'rounded-sm -mx-1 px-1 hover:bg-[var(--color-bg-hover)] transition-colors',
      )}
    >
      {body}
    </button>
  );
}
