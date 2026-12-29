import { useMemo } from 'react';
import clsx from 'clsx';
import type { Task } from '@/types/domain';
import type { TimeBlocksPrefs } from '@/types/prefs';
import type { TaskTreeIndex } from '@/lib/taskTree';
import {
  DAY_PART_LABEL_KEY,
  dayPartVerdict,
  type DayPartSummary,
  type MainTaskSlice,
} from '@/lib/dayParts';
import { blockTintAlpha, resolveTitleColor } from '@/lib/colorScheme';
import { windowGoalBreakdown } from '@/lib/sessions';
import { formatDurationMs } from '@/lib/duration';
import { useT } from '@/lib/i18n';
import { SessionTree } from '@/components/ui/SessionTree';
import { Tooltip } from '@/components/ui/Tooltip';

/**
 * One third of one day, drawn as a panel ON THE HOUR GRID.
 *
 * WHY IT LIVES ON THE GRID (user, 2026-08-17, after I got it wrong once): the
 * reason to put this in Time Blocks rather than Calendar is precisely that Time
 * Blocks HAS the hour canvas. Pinning the thirds to it gives each one the
 * vertical space its own hours are worth — a morning of 00:00–11:00 is ~440px
 * tall — which is room for real content. My first attempt threw the axis away
 * and rebuilt a Calendar-shaped 3x7 table, which both duplicated the Calendar
 * and squeezed every third into ~86px, where nothing useful fits.
 *
 * THE CARD IS THE SESSION CARD. Clicking pins `SessionTree` in a `<Tooltip
 * pinnable>` — the same component, the same pin/unpin/click-away/Escape
 * behaviour that was already tuned for sessions mode (docs B1/B2). The first
 * attempt hand-rolled a popover with local `open` state, which meant clicking
 * elsewhere didn't close it. There is one card in this view, not two.
 */
export function DayPartPanel({
  summary,
  top,
  height,
  tasksById,
  index,
  now,
  typeColorOf,
  statusColorOf,
  scheme,
  intensityRange,
  estimateByTaskId,
  onSelectTask,
}: {
  summary: DayPartSummary;
  top: number;
  height: number;
  tasksById: Map<string, Task>;
  index: TaskTreeIndex;
  now: number;
  typeColorOf: (task: Task) => string | undefined;
  /** Status colour per task — needed when the scheme tints by status. */
  statusColorOf: (task: Task) => string | undefined;
  /** This view's colour scheme (title colour / block colour / intensity /
   *  depth) — the same knobs every other view honours. */
  scheme: TimeBlocksPrefs;
  /** Week-wide intensity range over main-task lines, for the dynamic tint. */
  intensityRange: { min: number; max: number } | undefined;
  /** Rolled-up estimate (minutes) per task — own + every descendant, the
   *  app-wide rule (`docs/relation-graph.md` S5). The depth of a bar has to
   *  mean the same thing here as it does in the table and the graph. */
  estimateByTaskId: Map<string, number>;
  onSelectTask: (taskId: string) => void;
}) {
  const t = useT();
  const deletedLabel = t('common.deletedTask');
  const empty = summary.totalMs === 0;

  // A third of a day is a WINDOW, same as the whole day behind the date header —
  // both go through `windowGoalBreakdown` so "where did this stretch go" is
  // answered by one function everywhere (`summary.blocks` are already clipped to
  // the span, so the clip inside is a no-op here).
  const groups = useMemo(
    () =>
      empty
        ? []
        : windowGoalBreakdown({
            blocks: summary.blocks,
            startMs: summary.startMs,
            endMs: summary.endMs,
            tasksById,
            index,
            typeColorOf,
            nowMs: now,
            deletedLabel,
          }),
    [empty, summary, tasksById, index, typeColorOf, now, deletedLabel],
  );

  /** One bar row for a slice, colours resolved from the current scheme. */
  const line = (slice: MainTaskSlice) => {
    const task = tasksById.get(slice.taskId);
    return (
      <MainTaskLine
        key={slice.taskId}
        slice={slice}
        task={task}
        estimateMin={estimateByTaskId.get(slice.taskId) ?? 0}
        typeColor={task ? typeColorOf(task) : undefined}
        statusColor={task ? statusColorOf(task) : undefined}
        scheme={scheme}
        intensityRange={intensityRange}
      />
    );
  };

  // A part that's OVER and under the 2h bar while closing nothing out is 荒废 —
  // a passive, after-the-fact verdict, never a nag. `dayPartVerdict` owns the
  // thresholds; the panel only decides how each verdict is PAINTED:
  //
  //   • `dead` (<1h, an empty past part included) → grey frame, grey word.
  //   • `thin` (1h–2h) → the part keeps its dominant-type COLOUR on the frame,
  //     because real work happened here; it just lists nothing. The breakdown is
  //     one click away, and it's short by definition — that's the user's point.
  //   • `open` / `met` → the normal panel with its task bars.
  const verdict = dayPartVerdict(summary, now);
  const squandered = verdict === 'thin' || verdict === 'dead';
  const dead = verdict === 'dead';
  const clickable = summary.totalMs > 0; // only a part with blocks has a breakdown

  // Any task CLOSED in this part is surfaced regardless of how much time it took
  // — finishing something is the point of the third even when the minutes were
  // few (user, 2026-08-20). Rendered as ordinary bars: a redeemer already worked
  // into `display` stays there (never twice), so only the closed tasks MISSING
  // from it are appended, and even a 0-time part that just got something marked
  // done shows it. (This is also what spares a thin part the "squandered"
  // verdict — `dayPartVerdict` exempts `finishedHere`, so a part with any
  // `extraFinished` is never `thin`/`dead` and always gets to draw its bars.)
  const shownIds = new Set<string>();
  for (const n of summary.display) {
    shownIds.add(n.taskId);
    for (const c of n.children ?? []) shownIds.add(c.taskId);
  }
  const extraFinished = summary.finishedHere
    ? summary.finishedSlices.filter((s) => !shownIds.has(s.taskId))
    : [];

  // Frame + label take the span's dominant-type colour: a 2px solid border in
  // that colour (like a Session frame's border), over the panel's own neutral
  // fill — no colour wash inside. Falls back to a neutral 1px border / dim label
  // when nothing typed was worked (or the span is empty).
  // Only a DEAD part loses its colour. A `thin` one still had a dominant type,
  // so it keeps the coloured frame and label and only drops the bars.
  const frame = dead ? undefined : summary.dominantColor;
  const panel = (
    <div
      className={clsx(
        'absolute left-1 right-1 overflow-hidden rounded-md px-1.5 py-1',
        clickable && 'cursor-pointer transition-[filter] hover:brightness-105',
        dead && 'bg-[var(--color-bg-elev)]/30',
        !dead && !empty && 'bg-[var(--color-bg-elev)]/40',
        !dead && empty && 'border border-dashed border-[var(--color-border)]/60',
        !dead && !empty && !frame && 'border border-[var(--color-border)]',
      )}
      style={{
        top,
        height,
        ...(dead
          ? { border: '1.5px solid color-mix(in srgb, var(--color-fg-dim) 45%, transparent)' }
          : frame && !empty
            ? { border: `2px solid ${frame}` }
            : {}),
      }}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-1">
        <span
          className="text-micro uppercase tracking-wide text-[var(--color-fg-dim)]"
          style={frame ? { color: frame } : undefined}
        >
          {t(DAY_PART_LABEL_KEY[summary.key])}
        </span>
        {!empty && (
          <span className="font-mono text-micro tabular-nums text-[var(--color-fg-dim)]">
            {formatDurationMs(summary.totalMs)}
          </span>
        )}
      </div>
      {squandered ? (
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <span className="text-caption tracking-[0.15em] text-[var(--color-fg-dim)]/55">
            {t('dayParts.squandered')}
          </span>
        </div>
      ) : !empty || extraFinished.length > 0 ? (
        <div className="mt-1 space-y-[3px]">
          {summary.display.map((node) =>
            node.children && node.children.length > 0 ? (
              // A header with its worked children indented beneath it.
              <div key={node.taskId}>
                {line(node)}
                <div className="ml-2 mt-[3px] space-y-[3px]">
                  {node.children.map((c) => line(c))}
                </div>
              </div>
            ) : (
              line(node)
            ),
          )}
          {/* The redeeming completed task(s) as ordinary bars — only those not
              already worked above — so a thin part shows what closed it out. */}
          {extraFinished.map((s) => line(s))}
        </div>
      ) : null}
    </div>
  );

  if (empty) return panel;
  return (
    <Tooltip pinnable content={<DayPartCard summary={summary} groups={groups} onSelectTask={onSelectTask} />}>
      {panel}
    </Tooltip>
  );
}

/**
 * A main task drawn as a HORIZONTAL BAR, with the name laid over it.
 *
 * The user first designed this as "the name IS the track" (darken the 30%→50%
 * stretch of the letters). They reversed it (2026-08-18): colour inside the
 * glyphs read badly, so the whole row is now a bar and progress is a fill on the
 * bar, with the name sitting on top in a plain readable colour.
 *
 * Two signals share the bar, on SEPARATE channels so they never fight:
 *   • The full-width TRACK is tinted by the block-colour axis (type / status /
 *     mono → accent) at the intensity/depth the scheme dictates — so every row,
 *     finished or not, carries its colour and weight (deeper = more time).
 *   • A FINISHED task gets two BRIGHT rules (top + bottom) bracketing exactly the
 *     `[startPct, endPct]` stretch this third of the day covered — the progress.
 *     It's a MIDDLE segment, not a 0→x fill, because the datum is "this session
 *     did the 30–50% chunk of the task's life". It used to be a deeper fill of
 *     the same hue, but on a heavy task the track is already near-max depth and
 *     swallowed it (user, 2026-08-18); bright sharp-edged rules are a channel of
 *     their own, so they read at any track weight. An unfinished task has no
 *     honest stretch, so it shows only the flat track — that absence is the "not
 *     settled yet" signal.
 */
function MainTaskLine({
  slice,
  task,
  estimateMin,
  typeColor,
  statusColor,
  scheme,
  intensityRange,
}: {
  slice: MainTaskSlice;
  task: Task | undefined;
  /** Rolled up: own + every descendant, in minutes. */
  estimateMin: number;
  typeColor: string | undefined;
  statusColor: string | undefined;
  scheme: TimeBlocksPrefs;
  intensityRange: { min: number; max: number } | undefined;
}) {
  // Name colour follows the scheme's title axis (type / status / mono → fg),
  // exactly like every other view's title.
  const nameColor = (task ? resolveTitleColor(task, typeColor, scheme, statusColor) : typeColor) ?? 'var(--color-fg)';

  // Bar hue = the block-colour axis; mono still needs *a* colour to fill with,
  // so it falls back to the accent (matching the mono block chips).
  const hue =
    scheme.blockColor === 'mono'
      ? 'var(--color-accent)'
      : (scheme.blockColor === 'status' ? statusColor : typeColor) ?? 'var(--color-fg-dim)';
  // Track depth = the scheme's intensity/depth on this part's credited time
  // (`slice.ms`). `null` (mono / depth off) falls back to a flat mid alpha.
  const trackAlpha =
    (task ? blockTintAlpha({ elapsedMs: slice.ms, estimateMin }, 0, scheme, intensityRange) : null) ??
    0.28;
  const trackBg = `color-mix(in srgb, ${hue} ${Math.round(trackAlpha * 100)}%, transparent)`;
  // Progress marker: a VERY DEEP rule — the hue pushed hard toward the
  // foreground colour, so it lands near-black in light mode (near-white in dark),
  // always high-contrast against the track whatever its depth. (Brightening it
  // instead washed out; user, 2026-08-18.) Two rules bracket the covered stretch.
  const progressMark = `color-mix(in srgb, ${hue} 30%, var(--color-fg))`;

  return (
    <div className="flex items-baseline gap-1.5">
      <span className="relative min-w-0 flex-1 overflow-hidden rounded">
        {/* full-width track (depth = intensity) */}
        <span className="absolute inset-0" style={{ background: trackBg }} />
        {/* progress — the [startPct, endPct] stretch bracketed by two BRIGHT
            rules, top and bottom (finished tasks only). Sharp bright edges are a
            channel of their own: they read at any track depth, so a heavy task's
            already-deep track no longer swallows the progress a deeper fill did. */}
        {slice.span && (
          <>
            <span
              className="absolute top-0 h-[2px] rounded-full"
              style={{
                left: `${slice.span.startPct * 100}%`,
                right: `${(1 - slice.span.endPct) * 100}%`,
                background: progressMark,
              }}
            />
            <span
              className="absolute bottom-0 h-[2px] rounded-full"
              style={{
                left: `${slice.span.startPct * 100}%`,
                right: `${(1 - slice.span.endPct) * 100}%`,
                background: progressMark,
              }}
            />
          </>
        )}
        {/* name, laid over the bar */}
        <span
          className="relative block truncate px-1 text-caption leading-tight"
          style={{ color: nameColor }}
        >
          {slice.title}
        </span>
      </span>
      {/* Fixed-width, right-aligned duration column so every bar in the panel
       *  ends at the same x — bars stay the same length regardless of how wide
       *  the number is. */}
      <span className="w-10 shrink-0 text-right font-mono text-micro tabular-nums text-[var(--color-fg-dim)]">
        {formatDurationMs(slice.ms)}
      </span>
    </div>
  );
}

/** The pinned card: the same indented breakdown sessions mode shows. */
function DayPartCard({
  summary,
  groups,
  onSelectTask,
}: {
  summary: DayPartSummary;
  groups: ReturnType<typeof windowGoalBreakdown>;
  onSelectTask: (taskId: string) => void;
}) {
  const t = useT();
  return (
    <div className="w-60">
      <div className="mb-1 flex items-baseline justify-between gap-2 border-b border-[var(--color-border)] pb-1 text-micro text-[var(--color-fg-dim)]">
        <span>{t(DAY_PART_LABEL_KEY[summary.key])}</span>
        <span className="font-mono tabular-nums">{formatDurationMs(summary.totalMs)}</span>
      </div>
      <SessionTree groups={groups} onSelectTask={onSelectTask} className="text-caption" />
    </div>
  );
}
