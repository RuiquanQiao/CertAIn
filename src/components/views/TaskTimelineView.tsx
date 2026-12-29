import { Dot } from '@/components/ui/Dot';
import { memo, useEffect, useMemo, useState } from 'react';
import { addDays, format } from 'date-fns';
import { ChevronLeft, ChevronRight, ListEnd, Palette, Target } from 'lucide-react';
import clsx from 'clsx';
import type { Task, TimeBlock } from '@/types/domain';
import type { TaskTreeIndex } from '@/lib/taskTree';
import { store } from '@/db';
import { useNow } from '@/hooks/useNow';
import { useAppPrefs } from '@/hooks/useAppPrefs';
import { useTaskTypes } from '@/hooks/useTaskTypes';
import { useTaskStatuses } from '@/hooks/useTaskStatuses';
import { useDateFmt, useT } from '@/lib/i18n';
import { formatDurationMs } from '@/lib/duration';
import { resolveTitleColor } from '@/lib/colorScheme';
import type { GraphPrefs } from '@/types/prefs';
import {
  TIMELINE_RANGES,
  buildTicks,
  getRange,
  type TimelineRangeKey,
  type TimelineAxisTick,
} from '@/lib/timelineRange';
import { Tooltip } from '../ui/Tooltip';
import { TimerCell } from '../TimerCell';
import { ColorSchemePalette } from '../ui/ColorSchemePalette';
import { tip } from '@/components/ui/tip';
import { ICON } from '@/lib/iconSize';

/** Two lines of text, at whatever text size is set. */
const ROW_HEIGHT = 'calc(12px + var(--text-body) * 1.5 + var(--text-micro) * 1.5)';
const TASK_COL_W = 220;

export function TaskTimelineView({
  tasks,
  index,
  activeTimerTaskId,
  refreshKey,
  onSelect,
  onStartTimer,
  onStopTimer,
}: {
  tasks: Task[];
  /** Containment tree — used by "collapse to goals" to roll every block up to
   *  its root (goal) ancestor. */
  index: TaskTreeIndex;
  activeTimerTaskId: string | null;
  /** Bump to force a reload of TimeBlocks (e.g. after start/stop). */
  refreshKey: number;
  onSelect: (taskId: string) => void;
  onStartTimer: (taskId: string) => Promise<void> | void;
  onStopTimer: () => Promise<void> | void;
}) {
  const t = useT();
  const { locale } = useDateFmt();
  const { prefs: appPrefs, update: updateAppPrefs } = useAppPrefs();
  const { byId: byTypeId } = useTaskTypes();
  const { byId: byStatusId } = useTaskStatuses();
  const scheme = appPrefs.timeline;
  // Range picker + "collapse to goals" are PERSISTED view state (localStorage,
  // via useAppPrefs) so the view reopens the way the user left it — same store
  // the palette uses. The navigation `anchor` stays ephemeral on purpose: it's
  // a transient position that should snap back to "now" on reopen.
  const rangeKey = appPrefs.timelineView.rangeKey;
  const collapseToGoals = appPrefs.timelineView.collapseToGoals;
  const [anchor, setAnchor] = useState<Date>(() => new Date());
  const [blocks, setBlocks] = useState<TimeBlock[]>([]);
  const [showPalette, setShowPalette] = useState(false);
  // "Collapse to goals": show ONE row per goal (a parent-less root task) and
  // attribute every descendant's block to it — the OBJECTIVE record of where
  // time actually went, per goal. (Distinct from Goal lanes, which is the
  // user's SUBJECTIVE plan.)
  const now = useNow(1000);

  // Click-away + Escape to close the palette popover. Both the trigger button
  // and the popover share a `data-timeline-palette` attribute so clicks on
  // either are treated as "inside".
  useEffect(() => {
    if (!showPalette) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (!target?.closest('[data-timeline-palette]')) setShowPalette(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowPalette(false);
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [showPalette]);

  const range = useMemo(() => getRange(rangeKey), [rangeKey]);
  // `range.bounds` and the tick generator read the user's chosen
  // weekStartsOn at call time. Including it in the dep array forces the
  // memo to re-run when the setting flips so the bar / tick lines snap.
  const { start, end } = useMemo(
    () => range.bounds(anchor),
    // `range.bounds` reads weekStartsOn from storage at call time, so
    // listing it as a dep forces a recompute on settings change.
    [range, anchor, appPrefs.weekStartsOn],
  );
  const startMs = start.getTime();
  const endMs = end.getTime();
  const totalPx = useMemo(
    () => ((endMs - startMs) / 86_400_000) * range.dayPx,
    [endMs, startMs, range.dayPx],
  );

  // Load all blocks once per range change / refresh.
  useEffect(() => {
    let alive = true;
    void store.listTimeBlocks().then((all) => {
      if (!alive) return;
      const visible = all.filter((b) => {
        const bStart = b.startedAt;
        const bEnd = b.endedAt ?? Date.now();
        return bStart < endMs && bEnd > startMs;
      });
      setBlocks(visible);
    });
    return () => {
      alive = false;
    };
  }, [startMs, endMs, refreshKey]);

  // Resolve a task's goal (root ancestor). Memoised per index; cached per id.
  const goalOf = useMemo(() => {
    const cache = new Map<string, string>();
    return (id: string): string => {
      const hit = cache.get(id);
      if (hit) return hit;
      let cur = id;
      for (let p = index.parentOf.get(cur); p !== undefined; p = index.parentOf.get(cur)) cur = p;
      cache.set(id, cur);
      return cur;
    };
  }, [index]);

  // Group blocks by their OWN task, or (collapsed) by their goal — so every
  // subtask session lands on the goal's row.
  const grouped = useMemo(() => {
    const map = new Map<string, TimeBlock[]>();
    for (const b of blocks) {
      const key = collapseToGoals ? goalOf(b.taskId) : b.taskId;
      const arr = map.get(key);
      if (arr) arr.push(b);
      else map.set(key, [b]);
    }
    return map;
  }, [blocks, collapseToGoals, goalOf]);

  // The rows (tasks or goals) that have activity in this window, sorted by
  // earliest start.
  const rowsWithActivity = useMemo(() => {
    const tasksById = new Map(tasks.map((t) => [t.id, t] as const));
    return Array.from(grouped.entries())
      .map(([rowId, rowBlocks]) => ({
        task: tasksById.get(rowId),
        firstStart: Math.min(...rowBlocks.map((b) => b.startedAt)),
      }))
      .filter((x): x is { task: Task; firstStart: number } => !!x.task)
      .sort((a, b) => a.firstStart - b.firstStart)
      .map((x) => x.task);
  }, [tasks, grouped]);

  // Collapsed mode: the real owning subtask title for each block, so its
  // tooltip still says WHICH subtask logged the session (the row is the goal).
  const blockOwnerTitle = useMemo(() => {
    if (!collapseToGoals) return null;
    const tasksById = new Map(tasks.map((t) => [t.id, t] as const));
    const m = new Map<string, string>();
    for (const b of blocks) {
      const owner = tasksById.get(b.taskId);
      if (owner) m.set(b.id, owner.title);
    }
    return m;
  }, [collapseToGoals, blocks, tasks]);

  // Whether the current window contains "now".
  const isCurrent = now >= startMs && now <= endMs;

  // Project a ms into the timeline strip's x-coord (clamped).
  const toPx = useMemo(() => {
    const pxPerMs = range.dayPx / 86_400_000;
    return (ms: number): number => {
      const clamped = Math.max(startMs, Math.min(endMs, ms));
      return (clamped - startMs) * pxPerMs;
    };
  }, [startMs, endMs, range.dayPx]);

  const nowX = isCurrent ? toPx(now) : null;

  const ticks = useMemo(
    () => buildTicks(range, start, end, locale),
    [range, start, end, locale],
  );

  // Top-bar range label — different format per zoom level.
  const rangeLabel = useMemo(() => formatRangeLabel(range.key, start, end, locale), [range.key, start, end, locale]);

  // The "back to now" button is dimmed when the visible window already
  // contains the present moment — same signal we use to draw the now-line.

  return (
    <div className="relative flex h-full flex-col">
      {/* Top bar: range picker + navigator */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 whitespace-nowrap border-b border-[var(--color-border)] px-3 py-2">
        {/* Left + right groups take equal flex weight (`flex-1 basis-0`) so the
         *  space on each side of the range picker is always split evenly. This
         *  pins the picker to the toolbar's true centre — it no longer drifts
         *  when the date label (left) or goals summary (right) change length. */}
        <div className="flex min-w-72 flex-1 basis-0 items-center gap-1.5">
          <button
            onClick={() => setAnchor(range.step(anchor, -1))}
            className="p-1 rounded hover:bg-[var(--color-bg-hover)] text-[var(--color-fg-dim)]"
            {...tip(t('timeline.prev'))}
          >
            <ChevronLeft size={ICON.lg} />
          </button>
          <button
            onClick={() => setAnchor(new Date())}
            className={clsx(
              'text-label px-2 py-1 rounded',
              isCurrent
                ? 'text-[var(--color-fg-dim)] cursor-default'
                : 'text-[var(--color-fg-dim)] hover:text-[var(--color-fg)] hover:bg-[var(--color-bg-hover)]',
            )}
            {...tip(t('timeline.gotoCurrent'))}
          >
            {t('common.today')}
          </button>
          <button
            onClick={() => setAnchor(range.step(anchor, 1))}
            className="p-1 rounded hover:bg-[var(--color-bg-hover)] text-[var(--color-fg-dim)]"
            {...tip(t('timeline.next'))}
          >
            <ChevronRight size={ICON.lg} />
          </button>
          <div className="ml-3 text-body font-medium truncate">{rangeLabel}</div>
          {isCurrent && (
            <span className="ml-1 text-micro px-1.5 py-0.5 rounded bg-[var(--color-accent)]/15 text-[var(--color-accent)] shrink-0">
              {t('timeline.nowBadge')}
            </span>
          )}
        </div>

        {/* Range picker — `shrink-0` keeps it at its natural width; the two
         *  equal-weight side groups then centre it in the toolbar. */}
        <div className="flex shrink-0 items-center gap-0.5 rounded-md border border-[var(--color-border)] p-0.5 bg-[var(--color-bg-elev)]">
          {TIMELINE_RANGES.map((r) => (
            <button
              key={r.key}
              onClick={() => {
                updateAppPrefs({ timelineView: { rangeKey: r.key } });
                // Snap anchor to the current window of the new range so the
                // jump feels intentional rather than landing on stale dates.
                setAnchor(r.current());
              }}
              className={clsx(
                'text-caption px-2 py-0.5 rounded transition-colors',
                rangeKey === r.key
                  ? 'bg-[var(--color-accent)]/15 text-[var(--color-accent)] font-medium'
                  : 'text-[var(--color-fg-dim)] hover:text-[var(--color-fg)] hover:bg-[var(--color-bg-hover)]',
              )}
            >
              {t(r.labelKey)}
            </button>
          ))}
        </div>

        <div className="flex min-w-44 flex-1 basis-0 items-center justify-end gap-2">
          {/* `min-w-0` + a truncating text span let the summary ellipsise when
           *  the window is narrow, so it shrinks rather than shoving the picker
           *  off-centre. The icon and toggle buttons stay fixed (`shrink-0`). */}
          <div className="text-label text-[var(--color-fg-dim)] flex items-center gap-1.5 min-w-0">
            <ListEnd size={ICON.sm} className="shrink-0" />
            <span className="truncate">
              {rowsWithActivity.length > 0
                ? t(collapseToGoals ? 'timeline.summaryGoals' : 'timeline.summary', {
                    n: rowsWithActivity.length,
                  })
                : t('timeline.noRecords')}
            </span>
          </div>
          <button
            onClick={() => updateAppPrefs({ timelineView: { collapseToGoals: !collapseToGoals } })}
            className={clsx(
              'p-1.5 rounded-md transition-colors shrink-0',
              collapseToGoals
                ? 'text-[var(--color-accent)] bg-[var(--color-bg-hover)]'
                : 'text-[var(--color-fg-dim)] hover:text-[var(--color-fg)] hover:bg-[var(--color-bg-hover)]',
            )}
            {...tip(t('timeline.collapseToGoals'))}
            aria-pressed={collapseToGoals}
          >
            <Target size={ICON.md} />
          </button>
          <button
            data-timeline-palette
            onClick={() => setShowPalette((v) => !v)}
            className={clsx(
              'p-1.5 rounded-md transition-colors shrink-0',
              showPalette
                ? 'text-[var(--color-accent)] bg-[var(--color-bg-hover)]'
                : 'text-[var(--color-fg-dim)] hover:text-[var(--color-fg)] hover:bg-[var(--color-bg-hover)]',
            )}
            {...tip(t('graph.palette'))}
          >
            <Palette size={ICON.md} />
          </button>
        </div>
      </div>

      {/* Palette popover — anchored to the view root (not the toolbar button)
       *  so the wrap-friendly `flex-wrap` header can move the trigger around
       *  without dragging the popover off-screen into the parent's
       *  `overflow:hidden` clip on narrow widths. */}
      {showPalette && (
        <div
          data-timeline-palette
          className="absolute right-3 top-12 z-50 max-h-[calc(100%-3.5rem)] w-56 overflow-y-auto rounded-md border border-[var(--color-border)] bg-[var(--color-bg-elev)] p-3 shadow-xl text-label"
        >
          <ColorSchemePalette
            scheme={scheme}
            onChange={(patch) => updateAppPrefs({ timeline: patch })}
            onUnify={() =>
              updateAppPrefs({
                graph: { ...scheme },
                table: { ...scheme },
                board: { ...scheme },
              })
            }
          />
        </div>
      )}

      {/* Scrollable timeline area */}
      <div className="flex-1 overflow-auto">
        {/* `position: relative` so the absolute now-marker below resolves its
         *  `left` against this inner content (which is wider than the
         *  viewport and scrolls), not the timeline root. Without it the
         *  line stays viewport-pinned and slides over the wrong time as the
         *  user pans. */}
        <div className="relative" style={{ width: TASK_COL_W + totalPx, minHeight: '100%' }}>
          {/* Sticky-top time axis */}
          <div className="sticky top-0 z-20 bg-[var(--color-bg)] border-b border-[var(--color-border)] flex">
            {/* Corner placeholder — sticky on BOTH axes so it stays pinned
             *  during horizontal scroll too (above the ticks that slide
             *  beneath it). z-30 keeps it above the task-label cells, which
             *  share `sticky left-0`. */}
            <div
              className="sticky left-0 z-30 shrink-0 border-r border-[var(--color-border)] bg-[var(--color-bg)]"
              style={{ width: TASK_COL_W }}
            />
            <div className="relative h-8" style={{ width: totalPx }}>
              {ticks.map((tk) => (
                <div
                  key={tk.ms}
                  className={clsx(
                    'absolute top-0 bottom-0 border-l',
                    tk.emphasised
                      ? 'border-[var(--color-border)]'
                      : 'border-[var(--color-border)]/50',
                  )}
                  style={{ left: tk.px }}
                >
                  <div className="text-micro text-[var(--color-fg-dim)] ml-1 mt-1 tabular-nums whitespace-nowrap">
                    {tk.label}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Task rows (one per goal in collapsed mode) */}
          {rowsWithActivity.length === 0 ? (
            <div className="flex items-center justify-center py-20 text-[var(--color-fg-dim)] text-body">
              {t('timeline.empty')}
            </div>
          ) : (
            rowsWithActivity.map((task) => {
              const taskBlocks = grouped.get(task.id) ?? [];
              // Only a row holding the open block changes with the clock; every
              // other row gets a frozen `now` so its memo holds and the 1 Hz
              // tick re-renders one row instead of the whole chart.
              const rowNow = taskBlocks.some((b) => b.endedAt === undefined) ? now : FROZEN_NOW;
              return (
                <TimelineRow
                  key={task.id}
                  task={task}
                  blocks={taskBlocks}
                  blockOwnerTitleById={blockOwnerTitle}
                  startMs={startMs}
                  endMs={endMs}
                  totalPx={totalPx}
                  taskColWidth={TASK_COL_W}
                  rowHeight={ROW_HEIGHT}
                  ticks={ticks}
                  toPx={toPx}
                  now={rowNow}
                  isLive={task.id === activeTimerTaskId}
                  scheme={scheme}
                  typeColor={byTypeId(task.type)?.color}
                  statusColor={byStatusId(task.status)?.color}
                  onSelect={onSelect}
                  onStartTimer={onStartTimer}
                  onStopTimer={onStopTimer}
                />
              );
            })
          )}

          {/* Now marker (vertical accent line across all rows). Drawn inside
           *  the scrollable area so it scrolls with content. */}
          {nowX !== null && rowsWithActivity.length > 0 && (
            <div
              className="absolute pointer-events-none"
              style={{
                left: TASK_COL_W + nowX,
                top: 0,
                bottom: 0,
                width: 1,
                background: 'var(--color-accent)',
                opacity: 0.5,
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
}

// — Row ————————————————————————————————————————————————————————————

/** `now` handed to rows with no open block: they never read it (every block
 *  has an `endedAt`), so a constant keeps their memo from breaking each tick. */
const FROZEN_NOW = 0;

const TimelineRow = memo(function TimelineRow({
  task,
  blocks,
  blockOwnerTitleById,
  startMs,
  endMs,
  totalPx,
  taskColWidth,
  rowHeight,
  ticks,
  toPx,
  now,
  isLive,
  scheme,
  typeColor,
  statusColor,
  onSelect,
  onStartTimer,
  onStopTimer,
}: {
  task: Task;
  blocks: TimeBlock[];
  /** Collapsed mode: blockId → the real owning subtask's title, so a rolled-up
   *  block's tooltip names the subtask (the row itself is the goal). Null when
   *  not collapsed. */
  blockOwnerTitleById: Map<string, string> | null;
  startMs: number;
  endMs: number;
  totalPx: number;
  taskColWidth: number;
  rowHeight: string;
  ticks: TimelineAxisTick[];
  toPx: (ms: number) => number;
  now: number;
  isLive: boolean;
  scheme: GraphPrefs;
  typeColor: string | undefined;
  statusColor: string | undefined;
  onSelect: (taskId: string) => void;
  onStartTimer: (taskId: string) => Promise<void> | void;
  onStopTimer: () => Promise<void> | void;
}) {
  const t = useT();
  // Clip blocks to the window; treat the still-running block as ending at now.
  const clipped = useMemo(
    () =>
      blocks
        .map((b) => {
          const s = Math.max(startMs, b.startedAt);
          const e = Math.min(endMs, b.endedAt ?? now);
          return {
            id: b.id,
            start: s,
            end: e,
            isOpen: b.endedAt === undefined,
            realStart: b.startedAt,
            realEnd: b.endedAt,
          };
        })
        .filter((b) => b.end > b.start)
        .sort((a, b) => a.start - b.start),
    [blocks, startMs, endMs, now],
  );

  if (clipped.length === 0) return null;

  const spanStart = clipped[0]!.start;
  const spanEnd = Math.max(...clipped.map((b) => b.end));
  const totalActiveMs = clipped.reduce((acc, b) => acc + (b.end - b.start), 0);

  // Colour scheme application — title text follows `titleColor`; solid block
  // hue follows `blockColor`; the translucent Gantt-span tint also derives
  // from `blockColor` but its alpha is modulated by `blockDepth` so longer
  // total work reads as a deeper span (and 'off' keeps it at a minimum).
  const titleColor = resolveTitleColor(task, typeColor, scheme, statusColor);
  const blockRgb = resolveBlockRgb(typeColor, scheme, statusColor);
  const { bg: spanBg, border: spanBorder } = spanTint(
    blockRgb,
    scheme.blockDepth,
    totalActiveMs,
    task.estimateMinutes ?? 0,
  );
  const blockSolid = blockRgb ? `rgb(${blockRgb[0]}, ${blockRgb[1]}, ${blockRgb[2]})` : null;

  return (
    <div className="group flex border-b border-[var(--color-border)]/60 hover:bg-[var(--color-bg-elev)]/40 transition-colors">
      {/* Task label cell — timer on the left (matches Table view), then a
       *  click-anywhere-to-open button carrying the status dot, title, and
       *  per-row session summary.
       *
       *  `sticky left-0` freezes the column during horizontal scroll; the
       *  solid background occludes the timeline strip that slides beneath.
       *  z-10 keeps it above the strip but below the sticky-top axis (z-20)
       *  and the top-left corner (z-30). */}
      <div
        className="sticky left-0 z-10 shrink-0 border-r border-[var(--color-border)] flex items-center bg-[var(--color-bg)] hover:bg-[var(--color-bg-hover)]"
        style={{ width: taskColWidth, height: rowHeight }}
      >
        <div className="pl-2 pr-1 shrink-0">
          <TimerCell
            taskId={task.id}
            isActive={isLive}
            onStart={onStartTimer}
            onStop={onStopTimer}
          />
        </div>
        <button
          onClick={() => onSelect(task.id)}
          className="flex-1 min-w-0 h-full pr-3 text-left flex flex-col justify-center gap-0.5"
        >
          <div className="flex items-center gap-1.5">
            <Dot color={statusColor ?? 'var(--color-fg-dim)'} size="0.375rem" />
            <span className="truncate text-body" style={titleColor ? { color: titleColor } : undefined}>
              {task.title}
            </span>
          </div>
          <div className="text-micro text-[var(--color-fg-dim)] tabular-nums">
            {t('timeline.rowSummary', { n: clipped.length, dur: formatDurationMs(totalActiveMs) })}
          </div>
        </button>
      </div>

      {/* Timeline strip */}
      <div className="relative" style={{ width: totalPx, height: rowHeight }}>
        {/* Tick background — light vertical guides aligned with axis ticks. */}
        {ticks.map((tk) => (
          <div
            key={tk.ms}
            className={clsx(
              'absolute top-0 bottom-0 border-l',
              tk.emphasised
                ? 'border-[var(--color-border)]/40'
                : 'border-[var(--color-border)]/20',
            )}
            style={{ left: tk.px }}
          />
        ))}

        {/* Semi-transparent Gantt span: first start → last end */}
        <div
          className="absolute rounded-md"
          style={{
            left: toPx(spanStart),
            width: Math.max(2, toPx(spanEnd) - toPx(spanStart)),
            top: 4,
            bottom: 4,
            background: spanBg,
            border: `1px solid ${spanBorder}`,
          }}
          {...tip(t('timeline.spanTitle', {
            a: format(spanStart, 'M/d HH:mm'),
            b: format(spanEnd, 'M/d HH:mm'),
          }))}
        />

        {/* Solid fragmented blocks (actual work sessions) */}
        {clipped.map((b) => (
          <Tooltip
            key={b.id}
            content={
              <div className="space-y-0.5">
                <div className="font-medium">{blockOwnerTitleById?.get(b.id) ?? task.title}</div>
                <div className="text-[var(--color-fg-dim)] tabular-nums">
                  {blockTooltip(b.realStart, b.realEnd, b.isOpen, t('common.inProgress'))}
                </div>
              </div>
            }
          >
            <div
              className="absolute rounded-sm"
              style={{
                left: toPx(b.start),
                width: Math.max(2, toPx(b.end) - toPx(b.start)),
                top: 10,
                bottom: 10,
                background: b.isOpen
                  ? 'var(--color-accent)'
                  : blockSolid ?? `color-mix(in srgb, var(--color-accent) 85%, transparent)`,
                boxShadow: b.isOpen
                  ? `0 0 0 1px color-mix(in srgb, var(--color-accent) 40%, transparent), 0 0 8px color-mix(in srgb, var(--color-accent) 50%, transparent)`
                  : undefined,
              }}
            />
          </Tooltip>
        ))}
      </div>
    </div>
  );
});

// — utilities ——————————————————————————————————————————————————————

/** Resolve the block hue (status / type / mono) to an [r,g,b] triple, or
 *  null for mono — callers fall back to the legacy indigo when null so the
 *  default look is unchanged. The status / type option colours are resolved
 *  by the caller (both are user-editable) and passed in as hex strings. */
function resolveBlockRgb(
  typeColor: string | undefined,
  scheme: GraphPrefs,
  statusColor: string | undefined,
): [number, number, number] | null {
  if (scheme.blockColor === 'status') {
    return hexToRgb(statusColor) ?? null;
  }
  if (scheme.blockColor === 'type') {
    return hexToRgb(typeColor) ?? null;
  }
  return null;
}

/** Build the translucent span fill + border, scaling intensity by `depth`.
 *  'actual' uses elapsed-hours, 'estimate' uses estimated-hours, 'off' stays
 *  at a constant minimum so the span is still visible but uniform. */
function spanTint(
  rgb: [number, number, number] | null,
  depth: GraphPrefs['blockDepth'],
  elapsedMs: number,
  estimateMin: number,
): { bg: string; border: string } {
  let hours = 0;
  if (depth === 'actual') hours = Math.max(0, elapsedMs) / 3_600_000;
  else if (depth === 'estimate') hours = Math.max(0, estimateMin) / 60;
  const a = Math.min(0.32, 0.08 + 0.025 * hours);
  const borderA = Math.min(0.6, a + 0.14);
  if (!rgb) {
    // No semantic colour for this span (mono scheme / deleted option) → fall
    // back to the theme's accent. It used to fall back to a literal indigo,
    // which stayed indigo in the sepia and mint themes.
    const mix = (alpha: number) =>
      `color-mix(in srgb, var(--color-accent) ${Math.round(alpha * 100)}%, transparent)`;
    return { bg: mix(a), border: mix(borderA) };
  }
  const [r, g, b] = rgb;
  return {
    bg: `rgba(${r}, ${g}, ${b}, ${a.toFixed(3)})`,
    border: `rgba(${r}, ${g}, ${b}, ${borderA.toFixed(3)})`,
  };
}

/** Minimal #rrggbb / #rgb parser — types ship colours as hex literals, so
 *  this covers every typeColor we see. Anything else (oklch, css var, etc.)
 *  yields null and the caller falls back to mono. */
function hexToRgb(hex: string | undefined): [number, number, number] | null {
  if (!hex) return null;
  const m = hex.trim().match(/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (!m) return null;
  let h = m[1]!;
  if (h.length === 3) h = h[0]! + h[0]! + h[1]! + h[1]! + h[2]! + h[2]!;
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}


function blockTooltip(
  startMs: number,
  endMs: number | undefined,
  isOpen: boolean,
  inProgressLabel: string,
): string {
  const start = format(startMs, 'M/d HH:mm:ss');
  if (isOpen) return `${start} → ${inProgressLabel}`;
  if (endMs === undefined) return start;
  return `${start} → ${format(endMs, 'M/d HH:mm:ss')} (${formatDurationMs(endMs - startMs)})`;
}

/** Top-bar label that describes the visible window. Format varies by range:
 *   day    → "Tuesday, May 26, 2026"
 *   week   → "May 25 – May 31, 2026"
 *   month  → "May 2026"
 *   3mo/6mo → "Mar 2026 – May 2026"
 *   year   → "2026"
 */
function formatRangeLabel(
  key: TimelineRangeKey,
  start: Date,
  end: Date,
  locale: import('date-fns').Locale,
): string {
  // `end` is exclusive: the displayed window ends at `end - 1ms`. Subtract a
  // day to land on the visually-last day, which is what users expect to see.
  const inclusiveEnd = addDays(end, -1);
  if (key === 'day') {
    return format(start, 'EEEE, MMM d, yyyy', { locale });
  }
  if (key === 'week') {
    return `${format(start, 'MMM d', { locale })} – ${format(inclusiveEnd, 'MMM d, yyyy', { locale })}`;
  }
  if (key === 'month') {
    return format(start, 'MMMM yyyy', { locale });
  }
  if (key === 'year') {
    return format(start, 'yyyy', { locale });
  }
  // 3mo / 6mo
  return `${format(start, 'MMM yyyy', { locale })} – ${format(inclusiveEnd, 'MMM yyyy', { locale })}`;
}
