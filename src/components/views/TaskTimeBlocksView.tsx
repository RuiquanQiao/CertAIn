import { digits } from '../ui/digits';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  addDays,
  addWeeks,
  endOfWeek,
  format,
  isSameDay,
  startOfWeek,
  subWeeks,
} from 'date-fns';
import { Check, ChevronLeft, ChevronRight, Database, Layers, Palette, Pencil, Rows3, SunMoon, Trash2, X } from 'lucide-react';
import clsx from 'clsx';
import type { Task, TimeBlock } from '@/types/domain';
import type { TimeBlocksMode, TimeBlocksPrefs } from '@/types/prefs';
import { rollupSum, type TaskTreeIndex } from '@/lib/taskTree';
import {
  clipBlocksToWindow,
  groupIntoSessions,
  sessionGoalBreakdown,
  windowGoalBreakdown,
  type SessionGoalGroup,
} from '@/lib/sessions';
import { store } from '@/db';
import { useAppPrefs } from '@/hooks/useAppPrefs';
import { useNow } from '@/hooks/useNow';
import { useTaskTypes } from '@/hooks/useTaskTypes';
import { useTaskStatuses } from '@/hooks/useTaskStatuses';
import { useDateFmt, useT } from '@/lib/i18n';
import { blockTintBackground, intensityRangeOf, resolveTitleColor } from '@/lib/colorScheme';
import { formatDurationMs } from '@/lib/duration';
import { StatusBadge } from '../StatusBadge';
import { Tooltip } from '../ui/Tooltip';
import { useConfirm } from '../ui/ConfirmProvider';
import { SessionTree } from '../ui/SessionTree';
import { Modal } from '../ui/Modal';
import { Select } from '../ui/Select';
import { ColorSchemePalette } from '../ui/ColorSchemePalette';
import { DayPartPanel } from './DayPartsGrid';
import {
  dayPartDrawHours,
  normaliseBounds,
  summariseDayParts,
  type DayPartBounds,
  type DayPartSummary,
} from '@/lib/dayParts';
import { tip } from '@/components/ui/tip';
import { localMinuteOfDay } from '@/lib/calendarDays';
import { DropPanel } from '@/components/ui/DropPanel';
import { ICON } from '@/lib/iconSize';

const HOUR_PX = 40;
const DAY_HOURS = 24;
const TIME_COL_W = 52;
const DAY_PX = DAY_HOURS * HOUR_PX;

/** Where `ms` sits on a day column, in px from its top: by what the WALL CLOCK
 *  reads, so the 09:00 row holds 09:00 even on a DST switch day (whose
 *  "midnight + 9 h" is 08:00 or 10:00). Clamped to the column. The day itself
 *  ends at the next midnight (`addDays`), never at `+ 24 h` (docs V4). */
function clockPx(ms: number, dayStartMs: number): number {
  return Math.min(DAY_PX, Math.max(0, (localMinuteOfDay(ms, dayStartMs) / 60) * HOUR_PX));
}
/** Height of `[startMs, endMs)` on a day column — never negative (in the hour
 *  the autumn switch repeats, the clock runs backwards for a moment). */
function clockSpanPx(startMs: number, endMs: number, dayStartMs: number): number {
  return Math.max(0, clockPx(endMs, dayStartMs) - clockPx(startMs, dayStartMs));
}

/** A continuous session enriched for rendering: the frame's colour (dominant
 *  type by time), an ongoing flag, the wall-clock span, and a goal → task
 *  breakdown for the hover card. */
interface EnrichedSession {
  id: string;
  blocks: TimeBlock[];
  startedAt: number;
  endedAt: number;
  isOpen: boolean;
  frameColor: string;
  dominantTypeLabel?: string;
  totalMs: number;
  goalGroups: SessionGoalGroup[];
}

export function TaskTimeBlocksView({
  tasks,
  index,
  activeTimerTaskId,
  refreshKey,
  onSelect,
  onMutation,
}: {
  tasks: Task[];
  /** Task tree — used to roll each worked task up to its goal (root) for the
   *  session hover card's goal → task breakdown. */
  index: TaskTreeIndex;
  activeTimerTaskId: string | null;
  refreshKey: number;
  onSelect: (taskId: string) => void;
  /** Called after the raw-data inspector deletes a block — bumps the global
   *  time-blocks version so analytics / timeline / timer widget all refresh. */
  onMutation?: () => void;
}) {
  const t = useT();
  const { fmt } = useDateFmt();
  const [anchor, setAnchor] = useState<Date>(() => new Date());
  const [blocks, setBlocks] = useState<TimeBlock[]>([]);
  /** Every block ever recorded. Day-parts mode measures a finished task's
   *  progress stretch against its whole life, which the week slice can't show. */
  const [allBlocks, setAllBlocks] = useState<TimeBlock[]>([]);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const now = useNow(1000);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Per-view colour scheme — drives the block tint + title colour just like
  // the calendar / graph / table palettes.
  const { prefs, update: updateAppPrefs } = useAppPrefs();
  const scheme = prefs.timeBlocks;
  const [paletteOpen, setPaletteOpen] = useState(false);
  const paletteRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!paletteOpen) return;
    const onDown = (e: PointerEvent) => {
      if (!paletteRef.current?.contains(e.target as Node)) setPaletteOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPaletteOpen(false);
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [paletteOpen]);

  // Follow the user's chosen week-start day (default Monday) instead of
  // pinning to ISO Monday — keeps this view aligned with the date picker
  // and the Calendar view.
  const weekStartsOn = prefs.weekStartsOn;
  const weekStart = useMemo(
    () => startOfWeek(anchor, { weekStartsOn }),
    [anchor, weekStartsOn],
  );
  const weekEnd = useMemo(
    () => endOfWeek(anchor, { weekStartsOn }),
    [anchor, weekStartsOn],
  );
  const days = useMemo(
    () => Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)),
    [weekStart],
  );

  const weekStartMs = weekStart.getTime();
  const weekEndMs = weekEnd.getTime() + 1;

  // Load blocks overlapping this week (client-side overlap filter)
  useEffect(() => {
    let alive = true;
    void store.listTimeBlocks().then((all) => {
      if (!alive) return;
      const visible = all.filter((b) => {
        const start = b.startedAt;
        const end = b.endedAt ?? Date.now();
        return start < weekEndMs && end > weekStartMs;
      });
      setAllBlocks(all);
      setBlocks(visible);
    });
    return () => {
      alive = false;
    };
  }, [weekStartMs, weekEndMs, refreshKey]);

  // Auto-scroll to current hour when viewing the current week
  const isCurrentWeek = useMemo(
    () => now >= weekStartMs && now < weekEndMs,
    [now, weekStartMs, weekEndMs],
  );
  useLayoutEffect(() => {
    if (!isCurrentWeek || !scrollRef.current) return;
    const hour = new Date(now).getHours();
    // Scroll so current hour sits ~1/3 down the visible area
    scrollRef.current.scrollTop = Math.max(0, hour * HOUR_PX - scrollRef.current.clientHeight / 3);
    // Only on initial mount / week change, not every tick
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isCurrentWeek, weekStartMs]);

  const tasksById = useMemo(() => new Map(tasks.map((t) => [t.id, t] as const)), [tasks]);

  // Group blocks by day index (0–6), clipped to that day, with a stable lane assignment
  // for visual overlaps. For MVP we don't compute proper lanes — overlaps just stack
  // on top of each other since timer mutations enforce non-overlap.
  const blocksByDay = useMemo(() => {
    const byDay: Array<TimeBlock[]> = Array.from({ length: 7 }, () => []);
    for (const b of blocks) {
      for (let i = 0; i < 7; i++) {
        const dayStart = days[i]!.getTime();
        const dayEnd = addDays(dayStart, 1).getTime();
        const start = b.startedAt;
        const end = b.endedAt ?? Date.now();
        if (start < dayEnd && end > dayStart) byDay[i]!.push(b);
      }
    }
    return byDay;
  }, [blocks, days]);

  // Day totals (only counting time inside this day). Kept in ms so the
  // formatter can pick the right unit cascade (seconds for short days).
  const dayTotals = useMemo(
    () =>
      blocksByDay.map((dayBlocks, i) => {
        const dayStart = days[i]!.getTime();
        const dayEnd = addDays(dayStart, 1).getTime();
        let totalMs = 0;
        for (const b of dayBlocks) {
          const start = Math.max(dayStart, b.startedAt);
          const end = Math.min(dayEnd, b.endedAt ?? Date.now());
          if (end > start) totalMs += end - start;
        }
        return totalMs;
      }),
    [blocksByDay, days],
  );

  // Sessions display mode: group the week's blocks into continuous sessions and
  // enrich each with a frame colour (dominant type by time) + per-task totals.
  const { byId: typeById } = useTaskTypes();
  const mode = prefs.timeBlocksMode;
  const groupBySessions = mode === 'sessions';
  // Day-parts mode: cut each day into thirds. `allBlocks` is the full history —
  // a finished task's progress stretch is measured against its whole life, not
  // just this week's slice.
  const dayPartsByDay = useMemo<DayPartSummary[][]>(() => {
    if (mode !== 'dayParts') return [];
    return days.map((d, i) =>
      summariseDayParts({
        dayStartMs: d.getTime(),
        blocks: blocksByDay[i] ?? [],
        allBlocks,
        tasksById,
        index,
        bounds: prefs.dayPartBounds,
        nowMs: now,
        typeColorOf: (task) => typeById(task.type)?.color,
        deletedLabel: t('common.deletedTask'),
      }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, days, blocksByDay, allBlocks, tasksById, index, prefs.dayPartBounds, now, typeById, t]);

  const enrichedSessions = useMemo<EnrichedSession[]>(() => {
    if (!groupBySessions) return [];
    return groupIntoSessions(blocks, now).map((s) => {
      const perType = new Map<string, number>();
      let isOpen = false;
      for (const b of s.blocks) {
        if (b.endedAt === undefined) isOpen = true;
        const ms = (b.endedAt ?? now) - b.startedAt;
        const task = tasksById.get(b.taskId);
        if (task?.type) perType.set(task.type, (perType.get(task.type) ?? 0) + ms);
      }
      let domType: string | undefined;
      let domMs = -1;
      for (const [tid, ms] of perType) {
        if (ms > domMs) {
          domMs = ms;
          domType = tid;
        }
      }
      const typeMeta = domType ? typeById(domType) : undefined;

      // Goal → task breakdown, shared with the Analytics ranked queue so both
      // surfaces show the same tree (see `sessionGoalBreakdown`).
      const goalGroups = sessionGoalBreakdown(s, {
        tasksById,
        index,
        typeColorOf: (task) => typeById(task.type)?.color,
        nowMs: now,
        deletedLabel: t('common.deletedTask'),
      });

      return {
        ...s,
        isOpen,
        frameColor: typeMeta?.color ?? 'var(--color-accent)',
        dominantTypeLabel: typeMeta?.label,
        totalMs: s.endedAt - s.startedAt,
        goalGroups,
      };
    });
  }, [groupBySessions, blocks, now, tasksById, typeById, index, t]);

  // Rolled-up estimate per task (own + every descendant) — S5's app-wide rule.
  // Only `blockDepth: 'estimate'` reads it; the 'actual' path keeps using each
  // block's own duration, which is this view's honest local meaning of "how
  // much work is this rectangle".
  const estimateByTaskId = useMemo(() => {
    const own = new Map<string, number>();
    for (const tk of tasks) if (tk.estimateMinutes !== undefined) own.set(tk.id, tk.estimateMinutes);
    const m = new Map<string, number>();
    for (const tk of tasks) m.set(tk.id, rollupSum(tk.id, own, index));
    return m;
  }, [tasks, index]);

  // Dynamic intensity across this week's blocks (metric = each block's own
  // duration), so the shortest block is lightest and the longest is deepest.
  const intensityRange = useMemo(() => {
    const items: Array<{ elapsedMs: number; estimateMin: number }> = [];
    for (const b of blocks) {
      const task = tasksById.get(b.taskId);
      if (task) {
        items.push({
          elapsedMs: (b.endedAt ?? now) - b.startedAt,
          estimateMin: estimateByTaskId.get(task.id) ?? 0,
        });
      }
    }
    return intensityRangeOf(items, scheme);
  }, [blocks, tasksById, now, scheme, estimateByTaskId]);

  // Day-parts mode has its own intensity range: the "block" is a main-task line
  // and its metric is the time THIS part credited to it (`slice.ms`), not a raw
  // block's duration. Measured across the whole visible week so the deepest tint
  // means the same thing in every cell.
  const dayPartIntensityRange = useMemo(() => {
    if (mode !== 'dayParts') return undefined;
    const items: Array<{ elapsedMs: number; estimateMin: number }> = [];
    for (const day of dayPartsByDay) {
      for (const part of day) {
        for (const m of part.mains) {
          const task = tasksById.get(m.taskId);
          if (task) items.push({ elapsedMs: m.ms, estimateMin: estimateByTaskId.get(task.id) ?? 0 });
        }
      }
    }
    return intensityRangeOf(items, scheme);
  }, [mode, dayPartsByDay, tasksById, scheme, estimateByTaskId]);

  return (
    <div className="flex h-full flex-col">
      {/* Top bar: week navigator */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 whitespace-nowrap px-3 py-2.5 border-b border-[var(--color-border)]">
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setAnchor(subWeeks(anchor, 1))}
            aria-label={t('common.earlier')}
            className="p-1 rounded hover:bg-[var(--color-bg-hover)] text-[var(--color-fg-dim)]"
          >
            <ChevronLeft size={ICON.lg} />
          </button>
          <button
            onClick={() => setAnchor(new Date())}
            className="text-label px-2 py-1 rounded text-[var(--color-fg-dim)] hover:text-[var(--color-fg)] hover:bg-[var(--color-bg-hover)]"
          >
            {t('common.today')}
          </button>
          <button
            onClick={() => setAnchor(addWeeks(anchor, 1))}
            aria-label={t('common.later')}
            className="p-1 rounded hover:bg-[var(--color-bg-hover)] text-[var(--color-fg-dim)]"
          >
            <ChevronRight size={ICON.lg} />
          </button>
          <div className="ml-3 text-body font-medium">
            {fmt(weekStart, 'fullDate')} — {fmt(weekEnd, 'monthDay')}
          </div>
        </div>
        <div className="flex min-w-0 max-w-full items-center gap-2">
          <div className="min-w-0 truncate text-label text-[var(--color-fg-dim)]">
            {t(
              mode === 'dayParts'
                ? 'dayParts.summary'
                : mode === 'sessions'
                  ? 'timeBlocks.summarySessions'
                  : 'timeBlocks.summary',
              { dur: formatDurationMs(dayTotals.reduce((a, b) => a + b, 0)) },
            )}
          </div>
          {/* Display mode: loose blocks / session frames / day thirds. */}
          <div className="inline-flex shrink-0 rounded-md border border-[var(--color-border)] p-0.5">
            {(
              [
                ['blocks', Rows3],
                ['sessions', Layers],
                ['dayParts', SunMoon],
              ] as const
            ).map(([key, Icon]) => (
              <button
                key={key}
                onClick={() => updateAppPrefs({ timeBlocksMode: key })}
                className={clsx(
                  'flex min-h-6 items-center gap-1 rounded px-1.5 py-0.5 text-label transition-colors',
                  mode === key
                    ? 'bg-[var(--color-bg-hover)] text-[var(--color-fg)]'
                    : 'text-[var(--color-fg-dim)] hover:text-[var(--color-fg)]',
                )}
                {...tip(t(`timeBlocks.mode.${key}`))}
              >
                <Icon size={ICON.md} />
                {t(`timeBlocks.mode.${key}`)}
              </button>
            ))}
          </div>
          <div className="relative" ref={paletteRef}>
            <button
              onClick={() => setPaletteOpen((o) => !o)}
              className={clsx(
                'flex items-center justify-center h-7 min-w-7 px-1.5 rounded-md transition-colors',
                paletteOpen
                  ? 'text-[var(--color-accent)] bg-[var(--color-accent)]/10'
                  : 'text-[var(--color-fg-dim)] hover:text-[var(--color-fg)] hover:bg-[var(--color-bg-hover)]',
              )}
              {...tip(t('graph.palette'))}
            >
              <Palette size={ICON.lg} />
            </button>
            {paletteOpen && (
              <DropPanel align="end" className="w-56 rounded-md border border-[var(--color-border)] bg-[var(--color-bg-elev)] p-3 shadow-xl text-label">
                {mode === 'dayParts' && (
                  <div className="mb-3 space-y-1.5 border-b border-[var(--color-border)] pb-3">
                    <div className="text-micro text-[var(--color-fg-dim)]">
                      {t('dayParts.bounds')}
                    </div>
                    {/* Outer bound: where the morning panel is painted from
                     *  (visual only — earlier time still credits to morning). */}
                    <BoundInput
                      label={t('dayParts.boundMorning')}
                      value={normaliseBounds(prefs.dayPartBounds).morningStart!}
                      min={0}
                      max={22}
                      onCommit={(h) =>
                        updateAppPrefs({
                          dayPartBounds: normaliseBounds({ ...prefs.dayPartBounds, morningStart: h }),
                        })
                      }
                    />
                    <BoundInput
                      label={t('dayParts.boundAfternoon')}
                      value={prefs.dayPartBounds.afternoonStart}
                      onCommit={(h) =>
                        updateAppPrefs({
                          dayPartBounds: normaliseBounds({ ...prefs.dayPartBounds, afternoonStart: h }),
                        })
                      }
                    />
                    <BoundInput
                      label={t('dayParts.boundEvening')}
                      value={prefs.dayPartBounds.eveningStart}
                      onCommit={(h) =>
                        updateAppPrefs({
                          dayPartBounds: normaliseBounds({ ...prefs.dayPartBounds, eveningStart: h }),
                        })
                      }
                    />
                    {/* Outer bound: where the evening panel is painted to
                     *  (visual only — later time still credits to evening). */}
                    <BoundInput
                      label={t('dayParts.boundNightEnd')}
                      value={normaliseBounds(prefs.dayPartBounds).eveningEnd!}
                      min={1}
                      max={24}
                      onCommit={(h) =>
                        updateAppPrefs({
                          dayPartBounds: normaliseBounds({ ...prefs.dayPartBounds, eveningEnd: h }),
                        })
                      }
                    />
                    <div className="text-micro leading-snug text-[var(--color-fg-dim)]/80">
                      {t('dayParts.boundsHint')}
                    </div>
                  </div>
                )}
                <ColorSchemePalette
                  scheme={scheme}
                  onChange={(patch) => updateAppPrefs({ timeBlocks: patch })}
                  onUnify={() =>
                    updateAppPrefs({
                      graph: { ...scheme },
                      table: { ...scheme },
                      timeline: { ...scheme },
                      board: { ...scheme },
                      calendar: { ...scheme },
                    })
                  }
                />
              </DropPanel>
            )}
          </div>
          <button
            onClick={() => setInspectorOpen(true)}
            className="p-1.5 rounded-md text-[var(--color-fg-dim)] hover:text-[var(--color-fg)] hover:bg-[var(--color-bg-hover)]"
            {...tip(t('timeBlocks.inspector.open'))}
          >
            <Database size={ICON.md} />
          </button>
        </div>
      </div>

      {inspectorOpen && (
        <TimeBlockInspector
          tasksById={tasksById}
          activeTimerTaskId={activeTimerTaskId}
          onClose={() => setInspectorOpen(false)}
          onSelect={(id) => {
            setInspectorOpen(false);
            onSelect(id);
          }}
          onMutation={onMutation}
        />
      )}

      <div ref={scrollRef} className="flex-1 overflow-auto">
        <div className="grid" style={{ gridTemplateColumns: `${TIME_COL_W}px repeat(7, minmax(${mode === 'dayParts' ? 10 : 7}rem, 1fr))`, minWidth: `calc(${TIME_COL_W}px + ${mode === 'dayParts' ? 70 : 49}rem)` }}>
          {/* Sticky day header row */}
          <div className="sticky left-0 top-0 z-30 bg-[var(--color-bg)] border-b border-[var(--color-border)]" />
          {days.map((d, i) => (
            <DayHeader
              key={d.toISOString()}
              day={d}
              totalMs={dayTotals[i] ?? 0}
              blocks={blocksByDay[i] ?? []}
              tasksById={tasksById}
              index={index}
              onSelectTask={onSelect}
            />
          ))}

          {/* Time labels column + 7 day columns (rendered as 7 absolute-positioned strips) */}
          <div className="sticky left-0 z-[15] bg-[var(--color-bg)]" style={{ height: DAY_PX }}>
            {Array.from({ length: DAY_HOURS }).map((_, h) => (
              <div
                key={h}
                className="absolute right-1 text-micro text-[var(--color-fg-dim)] tabular-nums"
                style={{ top: h * HOUR_PX + 2 }}
              >
                {String(h).padStart(2, '0')}:00
              </div>
            ))}
          </div>
          {days.map((d, dayIndex) => (
            <DayColumn
              key={d.toISOString()}
              day={d}
              dayIndex={dayIndex}
              blocks={blocksByDay[dayIndex] ?? []}
              index={index}
              mode={mode}
              dayParts={dayPartsByDay[dayIndex] ?? []}
              dayPartBounds={prefs.dayPartBounds}
              dayPartIntensityRange={dayPartIntensityRange}
              groupBySessions={groupBySessions}
              sessions={enrichedSessions}
              tasksById={tasksById}
              now={now}
              activeTimerTaskId={activeTimerTaskId}
              scheme={scheme}
              intensityRange={intensityRange}
              estimateByTaskId={estimateByTaskId}
              onSelect={onSelect}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

/** One boundary hour. Commits on blur / Enter and only when it parses, so a
 *  half-typed value can't collapse a third of the day to nothing. */
function BoundInput({
  label,
  value,
  onCommit,
  min = 1,
  max = 23,
}: {
  label: string;
  value: number;
  onCommit: (hour: number) => void;
  /** Spinner hints only — `normaliseBounds` is the real clamp. Morning-from
   *  allows 0 and evening-to allows 24, so these vary per input. */
  min?: number;
  max?: number;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const n = Number(draft);
    if (Number.isFinite(n)) onCommit(n);
    setDraft(null);
  };
  return (
    <label className="flex items-center gap-2 text-caption text-[var(--color-fg-dim)]">
      <span className="min-w-0 flex-1">{label}</span>
      <input
        type="number"
        min={min}
        max={max}
        value={draft ?? value}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            commit();
            (e.target as HTMLInputElement).blur();
          }
          if (e.key === 'Escape') setDraft(null);
        }}
        style={digits(24)}
        className="num-field shrink-0 rounded border border-[var(--color-border)] bg-[var(--color-bg)] py-0.5 text-[var(--color-fg)] outline-none focus:border-[var(--color-accent)]"
      />
      <span>:00</span>
    </label>
  );
}

// — Day header: the date, and a press-to-open card for the WHOLE day ————————
//
// B4 (docs/views/time-blocks.md): a day is a window like a session is a window, so
// pressing the date opens the SAME card a session does — same `windowGoal-
// Breakdown` numbers, same `<SessionTree>` indentation, same pin / press-again /
// press-away / Escape behaviour. The only difference is the span it covers.
//
// It works in every display mode (blocks / sessions / day parts): the question
// "where did this day go" doesn't depend on how the grid below is drawn.
function DayHeader({
  day,
  totalMs,
  blocks,
  tasksById,
  index,
  onSelectTask,
}: {
  day: Date;
  /** Time credited to this day (already clipped to it by the parent). */
  totalMs: number;
  /** Blocks overlapping this day — clipped to it inside the card. */
  blocks: TimeBlock[];
  tasksById: Map<string, Task>;
  index: TaskTreeIndex;
  onSelectTask: (taskId: string) => void;
}) {
  const t = useT();
  const { locale } = useDateFmt();
  const isToday = isSameDay(day, new Date());
  // A day with nothing logged has no breakdown to open, so it stays inert —
  // same rule as an empty day-part panel.
  const clickable = totalMs > 0;

  const label = (
    <>
      <div
        className={clsx(
          'text-label',
          isToday ? 'text-[var(--color-accent)] font-semibold' : 'text-[var(--color-fg-dim)]',
        )}
      >
        {format(day, 'EEE', { locale })}
      </div>
      <div className="text-heading mt-0.5 text-[var(--color-fg)]">
        {format(day, 'd', { locale })}
      </div>
      <div className="text-micro text-[var(--color-fg-dim)] tabular-nums">
        {totalMs > 0 ? formatDurationMs(totalMs) : '—'}
      </div>
    </>
  );

  return (
    <div className="sticky top-0 z-20 bg-[var(--color-bg)] border-b border-l border-[var(--color-border)]">
      {clickable ? (
        <Tooltip
          // Pinnable, exactly like a session frame: hover never opens this card
          // (B1 — the two triggers are mutually exclusive), so the button says
          // "I'm pressable" with a hover tint and a plain `tip` hint instead.
          pinnable
          content={
            <DayCard
              day={day}
              totalMs={totalMs}
              blocks={blocks}
              tasksById={tasksById}
              index={index}
              onSelectTask={onSelectTask}
            />
          }
        >
          <button
            type="button"
            className="w-full py-2 text-center cursor-pointer transition-colors hover:bg-[var(--color-bg-hover)]"
            {...tip(t('timeBlocks.day.open'))}
          >
            {label}
          </button>
        </Tooltip>
      ) : (
        <div className="w-full py-2 text-center">{label}</div>
      )}
    </div>
  );
}

/** The day's card body. Lives in its own component so the breakdown is computed
 *  only while the card is actually OPEN — `<Tooltip>` mounts its content on
 *  pin, and this view re-renders every second, so seven eager day breakdowns a
 *  second would be pure waste. */
function DayCard({
  day,
  totalMs,
  blocks,
  tasksById,
  index,
  onSelectTask,
}: {
  day: Date;
  totalMs: number;
  blocks: TimeBlock[];
  tasksById: Map<string, Task>;
  index: TaskTreeIndex;
  onSelectTask: (taskId: string) => void;
}) {
  const t = useT();
  const { fmt } = useDateFmt();
  const { byId: typeById } = useTaskTypes();
  const now = useNow(1000);
  const deletedLabel = t('common.deletedTask');
  const dayStartMs = day.getTime();
  const dayEndMs = addDays(dayStartMs, 1).getTime();

  // Everything below reads the SAME clipped blocks, so the tree's numbers add
  // up to the total in the header line even when a session crosses midnight.
  const clipped = useMemo(
    () => clipBlocksToWindow(blocks, dayStartMs, dayEndMs, now),
    [blocks, dayStartMs, dayEndMs, now],
  );
  const groups = useMemo(
    () =>
      windowGoalBreakdown({
        blocks: clipped,
        startMs: dayStartMs,
        endMs: dayEndMs,
        tasksById,
        index,
        typeColorOf: (task) => typeById(task.type)?.color,
        nowMs: now,
        deletedLabel,
      }),
    [clipped, dayStartMs, dayEndMs, tasksById, index, typeById, now, deletedLabel],
  );
  // Sittings, not raw laps: a day is read as "how many times did I sit down",
  // which is the same grouping the sessions mode draws frames for. A session
  // carried across midnight counts once in each day it touches — inside this
  // card the day is the whole world.
  const sittings = useMemo(() => groupIntoSessions(clipped, now).length, [clipped, now]);
  const firstMs = clipped.length > 0 ? Math.min(...clipped.map((b) => b.startedAt)) : dayStartMs;
  const lastMs = clipped.length > 0 ? Math.max(...clipped.map((b) => b.endedAt ?? now)) : dayStartMs;
  const isOpen = blocks.some((b) => b.endedAt === undefined);

  return (
    <div className="min-w-[190px] space-y-1">
      <div className="font-medium">{fmt(day, 'fullDate')}</div>
      <div className="text-[var(--color-fg-dim)] tabular-nums">
        {format(firstMs, 'HH:mm')}
        {' → '}
        {isOpen ? t('common.inProgress') : format(lastMs, 'HH:mm')}
        {' · '}
        {formatDurationMs(totalMs)}
      </div>
      <div className="text-[var(--color-fg-dim)]">
        {t('timeBlocks.day.sittings', {
          n: String(sittings),
          m: String(clipped.length),
        })}
      </div>
      <SessionTree
        groups={groups}
        onSelectTask={onSelectTask}
        className="mt-1 border-t border-[var(--color-border)] pt-1"
      />
    </div>
  );
}

// — Day column with absolute-positioned blocks ———————————————————————————

function DayColumn({
  day,
  dayIndex,
  blocks,
  index,
  mode,
  dayParts,
  dayPartBounds,
  dayPartIntensityRange,
  groupBySessions,
  sessions,
  tasksById,
  now,
  activeTimerTaskId,
  scheme,
  intensityRange,
  estimateByTaskId,
  onSelect,
}: {
  day: Date;
  dayIndex: number;
  blocks: TimeBlock[];
  /** Task tree — the day-part card rolls worked tasks up to their goals. */
  index: TaskTreeIndex;
  /** Which grouping the view is in. */
  mode: TimeBlocksMode;
  /** Day-parts mode: this day's three thirds, already summarised. */
  dayParts: DayPartSummary[];
  /** Day-parts mode: where each panel is PAINTED (crops the empty night). */
  dayPartBounds: DayPartBounds;
  /** Day-parts mode: intensity range over main-task lines across the week, so
   *  the scheme's block tint reads consistently cell to cell. */
  dayPartIntensityRange: { min: number; max: number } | undefined;
  /** Sessions display mode: wrap blocks into session frames. */
  groupBySessions: boolean;
  /** All week sessions (each clipped to this day at render time). */
  sessions: EnrichedSession[];
  tasksById: Map<string, Task>;
  now: number;
  activeTimerTaskId: string | null;
  scheme: TimeBlocksPrefs;
  intensityRange: { min: number; max: number } | undefined;
  /** Rolled-up estimate (minutes) per task — the depth metric for
   *  `blockDepth: 'estimate'` (own + descendants, S5). */
  estimateByTaskId: Map<string, number>;
  onSelect: (taskId: string) => void;
}) {
  const { byId: typeById } = useTaskTypes();
  const { byId: statusById } = useTaskStatuses();
  void dayIndex; // intentionally unused — kept for future per-day styling
  const dayStartMs = day.getTime();
  const dayEndMs = addDays(dayStartMs, 1).getTime();
  const isToday = isSameDay(day, new Date());

  // Now marker in this column (only on today's column)
  const nowOffsetPx =
    isToday && now >= dayStartMs && now < dayEndMs
      ? clockPx(now, dayStartMs)
      : null;

  return (
    <div
      className="relative border-l border-[var(--color-border)]"
      style={{ height: DAY_PX }}
    >
      {/* hour grid lines */}
      {Array.from({ length: DAY_HOURS }).map((_, h) => (
        <div
          key={h}
          className="absolute left-0 right-0 border-t border-[var(--color-border)]/40"
          style={{ top: h * HOUR_PX }}
        />
      ))}

      {/* now line */}
      {nowOffsetPx !== null && (
        <div
          className="absolute left-0 right-0 pointer-events-none"
          style={{ top: nowOffsetPx }}
        >
          <div className="h-px bg-[var(--color-accent)]" />
          <div
            className="absolute left-0 h-1.5 w-1.5 rounded-full bg-[var(--color-accent)]"
            style={{ top: -3 }}
          />
        </div>
      )}

      {/* Blocks — strictly proportional height, single column, no lanes. Time
          blocks represent "what I was doing at this instant", so by definition
          they can't overlap; an on-screen overlap is a data bug, not something
          to paper over with lanes. In SESSIONS mode the same blocks (same
          detailed colours) are instead wrapped in per-session frames. */}
      {mode === 'dayParts'
        ? dayParts.map((p) => {
            // Paint only the working window (`dayPartDrawHours`), not the full
            // credited span — crops the empty night off morning/evening. The
            // summary's totals still include the cropped-out time.
            const { startHour, endHour } = dayPartDrawHours(p.key, dayPartBounds);
            return (
              <DayPartPanel
                key={p.key}
                summary={p}
                top={startHour * HOUR_PX}
                height={(endHour - startHour) * HOUR_PX}
                tasksById={tasksById}
                index={index}
                now={now}
                typeColorOf={(task) => typeById(task.type)?.color}
                statusColorOf={(task) => statusById(task.status)?.color}
                scheme={scheme}
                intensityRange={dayPartIntensityRange}
                estimateByTaskId={estimateByTaskId}
                onSelectTask={onSelect}
              />
            );
          })
        : groupBySessions
        ? (() => {
            // Ordinal = "the Nth sitting of THIS day". A session that STARTED on
            // an earlier day and only spills into today (no Stop across midnight)
            // is a continuation of yesterday's session — it takes no new ordinal
            // here (ordinal = null → shown as a ↑ continuation), and the first
            // session that actually starts today is #1.
            let ord = 0;
            return sessions
              .filter((s) => s.startedAt < dayEndMs && s.endedAt > dayStartMs)
              .sort((a, b) => a.startedAt - b.startedAt)
              .map((s) => {
                const cStart = Math.max(dayStartMs, s.startedAt);
                const cEnd = Math.min(dayEndMs, s.endedAt);
                if (cEnd <= cStart) return null;
                const isContinuation = s.startedAt < dayStartMs;
                const ordinal = isContinuation ? null : ++ord;
                return (
                  <SessionFrame
                    key={s.id}
                    session={s}
                    ordinal={ordinal}
                    frameStartMs={cStart}
                    frameTop={clockPx(cStart, dayStartMs)}
                    frameHeight={clockSpanPx(cStart, cEnd, dayStartMs)}
                    dayStartMs={dayStartMs}
                    dayEndMs={dayEndMs}
                    now={now}
                    activeTimerTaskId={activeTimerTaskId}
                    scheme={scheme}
                    intensityRange={intensityRange}
                    estimateByTaskId={estimateByTaskId}
                    tasksById={tasksById}
                    typeById={typeById}
                    statusById={statusById}
                    onSelect={onSelect}
                  />
                );
              });
          })()
        : blocks.map((b) => {
            const task = tasksById.get(b.taskId);
            const start = Math.max(dayStartMs, b.startedAt);
            const end = Math.min(dayEndMs, b.endedAt ?? now);
            if (end <= start) return null;
            return (
              <BlockChip
                key={b.id}
                block={b}
                task={task}
                top={clockPx(start, dayStartMs)}
                height={clockSpanPx(start, end, dayStartMs)}
                dayStartMs={dayStartMs}
                dayEndMs={dayEndMs}
                now={now}
                isLive={b.endedAt === undefined && b.taskId === activeTimerTaskId}
                scheme={scheme}
                intensityRange={intensityRange}
                estimateMin={task ? (estimateByTaskId.get(task.id) ?? 0) : 0}
                typeColor={task ? typeById(task.type)?.color : undefined}
                statusColor={task ? statusById(task.status)?.color : undefined}
                showTooltip
                insetClass="left-1 right-1"
                onSelect={onSelect}
              />
            );
          })}
    </div>
  );
}

// — One session's frame: outer box coloured by the dominant type, inner blocks
//   keep their detailed colours, and hovering shows the SESSION card (not the
//   individual block). Inner blocks are positioned relative to the frame. ———
function SessionFrame({
  session,
  ordinal,
  frameStartMs,
  frameTop,
  frameHeight,
  dayStartMs,
  dayEndMs,
  now,
  activeTimerTaskId,
  scheme,
  intensityRange,
  estimateByTaskId,
  tasksById,
  typeById,
  statusById,
  onSelect,
}: {
  session: EnrichedSession;
  /** 1-based index within its day, or null for a cross-midnight continuation. */
  ordinal: number | null;
  frameStartMs: number;
  frameTop: number;
  frameHeight: number;
  dayStartMs: number;
  dayEndMs: number;
  now: number;
  activeTimerTaskId: string | null;
  scheme: TimeBlocksPrefs;
  intensityRange: { min: number; max: number } | undefined;
  /** Rolled-up estimate (minutes) per task. See `DayColumn`. */
  estimateByTaskId: Map<string, number>;
  tasksById: Map<string, Task>;
  typeById: (id: string | undefined) => { color: string } | undefined;
  statusById: (id: string | undefined) => { color: string } | undefined;
  onSelect: (taskId: string) => void;
}) {
  return (
    <Tooltip
      // Sessions mode: clicking a session PINS its card open (click again, click
      // away, or Escape to close) instead of opening whichever lap happened to
      // be under the cursor — that behaviour made sessions mode indistinguish-
      // able from blocks mode. The way to a task's detail page isn't lost, it's
      // widened: every row in the pinned card is a link to that task, so you can
      // reach any task in the sitting by name rather than by hitting its stripe.
      pinnable
      content={
        <SessionTooltip session={session} ordinal={ordinal} onSelectTask={onSelect} />
      }
    >
      {/* One cohesive frame: a thick dominant-type border with the same corner
       *  radius as the laps (rounded-sm). `overflow-hidden` clips the flush,
       *  borderless inner laps to those corners, so the top/bottom laps'
       *  outer corners are exactly the frame's — no double outline, no side
       *  gap. Sits at the same `left-1 right-1` as a loose block. */}
      {/* `cursor-pointer` + a hover brightening are the ONLY hover feedback in
       *  sessions mode now: hovering no longer opens the card, so the frame has
       *  to say "I'm pressable" some other way. */}
      <div
        className="absolute left-1 right-1 overflow-hidden rounded-sm cursor-pointer transition-[filter] hover:brightness-110"
        style={{
          top: frameTop,
          height: frameHeight,
          border: `2px solid ${session.frameColor}`,
          background: `color-mix(in srgb, ${session.frameColor} 8%, transparent)`,
        }}
      >
        {session.blocks.map((b) => {
          const task = tasksById.get(b.taskId);
          const start = Math.max(dayStartMs, b.startedAt);
          const end = Math.min(dayEndMs, b.endedAt ?? now);
          if (end <= start) return null;
          return (
            <BlockChip
              key={b.id}
              block={b}
              task={task}
              top={clockSpanPx(frameStartMs, start, dayStartMs)}
              height={clockSpanPx(start, end, dayStartMs)}
              dayStartMs={dayStartMs}
              dayEndMs={dayEndMs}
              now={now}
              isLive={b.endedAt === undefined && b.taskId === activeTimerTaskId}
              scheme={scheme}
              intensityRange={intensityRange}
              estimateMin={estimateByTaskId.get(b.taskId) ?? 0}
              typeColor={task ? typeById(task.type)?.color : undefined}
              statusColor={task ? statusById(task.status)?.color : undefined}
              showTooltip={false}
              insetClass="inset-x-0"
              showBorder={false}
              roundedClass="rounded-none"
              // The frame owns the click in sessions mode (it pins the card);
              // a lap that also fired `onSelect` would race it and navigate.
              onSelect={undefined}
            />
          );
        })}
        {/* Ordinal tab — which sitting of the day this is (↑ = a session carried
         *  over from the previous day). Neutral dark chip so it stays legible
         *  over any type colour (the frame border already carries the type hue). */}
        <div className="pointer-events-none absolute left-0 top-0 z-10 rounded-br-sm bg-black/55 px-1 text-micro font-semibold leading-tight text-white">
          {ordinal ?? '↑'}
        </div>
      </div>
    </Tooltip>
  );
}

function SessionTooltip({
  session,
  ordinal,
  onSelectTask,
}: {
  session: EnrichedSession;
  /** null = this is a cross-midnight continuation of the previous day's session. */
  ordinal: number | null;
  /** Open a task's detail page. Only reachable once the card is PINNED (a hover
   *  card is `pointer-events-none`), which is exactly the intent: hover to read,
   *  click to pin, then click the task you actually want. */
  onSelectTask?: (taskId: string) => void;
}) {
  const t = useT();
  return (
    <div className="min-w-[190px] space-y-1">
      <div className="font-medium">
        {t('timeBlocks.session.title')}
        {ordinal === null ? ` ${t('timeBlocks.session.continued')}` : ` ${ordinal}`}
        {session.dominantTypeLabel ? ` · ${session.dominantTypeLabel}` : ''}
      </div>
      <div className="text-[var(--color-fg-dim)] tabular-nums">
        {format(session.startedAt, 'HH:mm')}
        {' → '}
        {session.isOpen ? t('common.inProgress') : format(session.endedAt, 'HH:mm')}
        {' · '}
        {formatDurationMs(session.totalMs)}
      </div>
      <div className="text-[var(--color-fg-dim)]">
        {t('timeBlocks.session.laps', { n: String(session.blocks.length) })}
      </div>
      {/* Goal → task tree: level 1 = goal (own + descendants), level 2 = the
       *  worked tasks, each coloured by its OWN type. Same component as the
       *  Analytics ranked queue's expanded row. */}
      <SessionTree
        groups={session.goalGroups}
        onSelectTask={onSelectTask}
        className="mt-1 border-t border-[var(--color-border)] pt-1"
      />
    </div>
  );
}

// — One block chip: the detailed, scheme-tinted rectangle. Shared by both the
//   loose-blocks layout and the inner blocks of a session frame (the latter
//   drops the per-block tooltip since the frame owns the hover). ————————————
function BlockChip({
  block: b,
  task,
  top,
  height,
  dayStartMs,
  dayEndMs,
  now,
  isLive,
  scheme,
  intensityRange,
  estimateMin,
  typeColor,
  statusColor,
  showTooltip,
  insetClass,
  showBorder = true,
  roundedClass = 'rounded-sm',
  onSelect,
}: {
  block: TimeBlock;
  task: Task | undefined;
  top: number;
  height: number;
  dayStartMs: number;
  dayEndMs: number;
  now: number;
  isLive: boolean;
  scheme: TimeBlocksPrefs;
  intensityRange: { min: number; max: number } | undefined;
  /** The task's ROLLED-UP estimate in minutes (own + descendants). */
  estimateMin: number;
  typeColor: string | undefined;
  statusColor: string | undefined;
  showTooltip: boolean;
  insetClass: string;
  /** Loose-blocks mode draws each block's own border; inside a session frame
   *  the frame owns the border, so inner laps drop theirs (`false`). */
  showBorder?: boolean;
  /** Loose blocks are `rounded-sm`; a session's inner laps are square
   *  (`rounded-none`) and clipped by the frame's rounded corners. */
  roundedClass?: string;
  /** Omitted inside a session frame — there the FRAME owns the click (it pins
   *  the session card), so the laps must not navigate out from under it. */
  onSelect?: ((taskId: string) => void) | undefined;
}) {
  const t = useT();
  const isOpen = b.endedAt === undefined;
  const start = Math.max(dayStartMs, b.startedAt);
  const end = Math.min(dayEndMs, b.endedAt ?? now);
  const durMs = end - start;
  const startedAtIsInDay = b.startedAt >= dayStartMs;
  const endedAtIsInDay = (b.endedAt ?? Date.now()) <= dayEndMs;
  // Tiered detail based on available height
  const showTitle = height >= 18;
  const showTime = height >= 36;
  // Scheme-driven tint + title colour. The block's own duration drives the
  // alpha (depth='actual'), so the colour-mix tier reflects how long the user
  // actually sat on this task. Deleted tasks fall back to the accent so they
  // still read as "something was here".
  const tintBg = task
    ? scheme.blockColor === 'mono'
      ? 'var(--color-accent)'
      : blockTintBackground(
          { elapsedMs: durMs, estimateMin },
          typeColor,
          0,
          scheme,
          statusColor,
          intensityRange,
        )
    : 'color-mix(in srgb, var(--color-accent) 30%, transparent)';
  const titleColor = task ? resolveTitleColor(task, typeColor, scheme, statusColor) : undefined;
  const borderColor = typeColor
    ? `color-mix(in srgb, ${typeColor} 55%, transparent)`
    : 'var(--color-accent)';

  const button = (
    <button
      onClick={onSelect && task ? () => onSelect(task.id) : undefined}
      // Inside a frame the lap is inert: let the press fall through to the
      // frame so the whole session reads as one click target.
      tabIndex={onSelect ? undefined : -1}
      className={clsx(
        'absolute text-left text-caption overflow-hidden transition-shadow hover:z-10 hover:brightness-110',
        !onSelect && 'pointer-events-none',
        insetClass,
        roundedClass,
        showBorder && 'border',
        showTitle ? 'px-1.5 py-0.5' : '',
      )}
      style={{
        top,
        height,
        background: tintBg,
        borderColor: showBorder ? borderColor : undefined,
        boxShadow: isLive ? `0 0 0 1px color-mix(in srgb, var(--color-accent) 60%, transparent)` : undefined,
      }}
    >
      {showTitle && (
        <div className="flex items-center gap-1">
          {task && <StatusBadge status={task.status} />}
          <span
            className="truncate font-medium"
            style={titleColor ? { color: titleColor } : undefined}
          >
            {task?.title ?? t('common.deletedTask')}
          </span>
        </div>
      )}
      {showTime && (
        <div className="text-micro text-[var(--color-fg)]/80 mt-0.5 tabular-nums truncate">
          {startedAtIsInDay ? format(b.startedAt, 'HH:mm') : '↑'}
          {' → '}
          {isOpen ? '…' : endedAtIsInDay ? format(b.endedAt!, 'HH:mm') : '↓'}
          {' · '}
          {formatDurationMs(durMs)}
        </div>
      )}
    </button>
  );

  if (!showTooltip) return button;
  return (
    <Tooltip
      content={
        <div className="space-y-0.5">
          <div className="font-medium">{task?.title ?? t('common.deletedTask')}</div>
          <div className="text-[var(--color-fg-dim)] tabular-nums">
            {format(start, 'HH:mm:ss')}
            {' → '}
            {isOpen ? t('common.inProgress') : format(end, 'HH:mm:ss')}
            {' · '}
            {formatDurationMs(durMs)}
          </div>
        </div>
      }
    >
      {button}
    </Tooltip>
  );
}

// — Raw-data inspector ————————————————————————————————————————————
//
// A no-fluff list of every TimeBlock in the database, newest first. Used as
// an escape hatch for accidental sessions (e.g. the user hit ▶ on a wrong
// task and didn't notice for 30 minutes), since the calendar grid above
// shows blocks contextually but offers no way to nuke one.
//
// Loads its own copy via `store.listTimeBlocks()` because the parent's
// `blocks` state is filtered to the visible week — the user might need to
// delete something from a prior week. Deletions go through `store.delete-
// TimeBlock(id)` and re-fetch the list locally; `onMutation` notifies the
// parent so the calendar / analytics / timeline refresh too.
//
// Each row can also be edited in place (pencil): which task it belongs to,
// start and end, typed as `yyyy-MM-dd HH:mm:ss`. Saved via
// `store.updateTimeBlock`; nothing is clamped or re-chained — the user's
// numbers go in as typed, only "unparseable" and "end ≤ start" are refused.
// The live block is locked like delete is: the running timer holds its own
// copy of it, so editing underneath would be overwritten on Stop.
const RAW_TS_FMT = 'yyyy-MM-dd HH:mm:ss';

/** Parse the inspector's `yyyy-MM-dd HH:mm[:ss]` text as local time; anything
 *  else (or an impossible date like 02-30) is undefined so it isn't saved. */
function parseRawTs(s: string): number | undefined {
  const m = /^\s*(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?\s*$/.exec(s);
  if (!m) return undefined;
  const [y, mo, d, h, mi, se] = [m[1], m[2], m[3], m[4], m[5], m[6] ?? '0'].map(Number) as [
    number, number, number, number, number, number,
  ];
  const date = new Date(y, mo - 1, d, h, mi, se);
  if (
    date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d ||
    date.getHours() !== h || date.getMinutes() !== mi || date.getSeconds() !== se
  ) return undefined;
  return date.getTime();
}

function TimeBlockInspector({
  tasksById,
  activeTimerTaskId,
  onClose,
  onSelect,
  onMutation,
}: {
  tasksById: Map<string, Task>;
  activeTimerTaskId: string | null;
  onClose: () => void;
  onSelect: (taskId: string) => void;
  onMutation?: () => void;
}) {
  const t = useT();
  const confirm = useConfirm();
  const [items, setItems] = useState<TimeBlock[] | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const reload = async () => {
    const all = await store.listTimeBlocks();
    // Newest first by `startedAt` — that's what the user actually scans by.
    setItems([...all].sort((a, b) => b.startedAt - a.startedAt));
  };

  useEffect(() => {
    void reload();
    // Initial load only — subsequent reloads happen after a delete.
  }, []);

  // Row editor. Only one row is edited at a time; the draft keeps the typed
  // text (not parsed timestamps) so a half-typed time never jumps around.
  const [editing, setEditing] = useState<{
    id: string;
    taskId: string;
    start: string;
    end: string;
  } | null>(null);

  // Task picker order: tasks the user has timed, most recent first (the usual
  // fix is "this belonged to the task I switched to a minute later"), then
  // every other task alphabetically. Deleted tasks are not offered.
  const taskOptions = useMemo(() => {
    const seen = new Set<string>();
    const recent: Task[] = [];
    for (const b of items ?? []) {
      if (seen.has(b.taskId)) continue;
      seen.add(b.taskId);
      const task = tasksById.get(b.taskId);
      if (task) recent.push(task);
    }
    const rest = [...tasksById.values()]
      .filter((task) => !seen.has(task.id))
      .sort((a, b) => a.title.localeCompare(b.title));
    return [...recent, ...rest].map((task) => ({ value: task.id, label: task.title || '—' }));
  }, [items, tasksById]);

  const startEdit = (b: TimeBlock) =>
    setEditing({
      id: b.id,
      taskId: b.taskId,
      start: format(b.startedAt, RAW_TS_FMT),
      end: b.endedAt !== undefined ? format(b.endedAt, RAW_TS_FMT) : '',
    });

  const draftStart = editing ? parseRawTs(editing.start) : undefined;
  const draftEnd = editing && editing.end !== '' ? parseRawTs(editing.end) : undefined;
  const editingBlock = editing ? items?.find((b) => b.id === editing.id) : undefined;
  const endRequired = editingBlock?.endedAt !== undefined;
  const draftError: string | null = !editing
    ? null
    : draftStart === undefined
      ? t('timeBlocks.inspector.badTime')
      : endRequired && draftEnd === undefined
        ? t('timeBlocks.inspector.badTime')
        : draftEnd !== undefined && draftEnd <= draftStart
          ? t('timeBlocks.inspector.endBeforeStart')
          : null;

  const saveEdit = async () => {
    if (!editing || draftError || draftStart === undefined) return;
    setBusyId(editing.id);
    try {
      await store.updateTimeBlock(editing.id, {
        taskId: editing.taskId,
        startedAt: draftStart,
        ...(draftEnd !== undefined ? { endedAt: draftEnd } : {}),
      });
      setEditing(null);
      await reload();
      onMutation?.();
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (b: TimeBlock) => {
    const task = tasksById.get(b.taskId);
    const startStr = format(b.startedAt, 'yyyy-MM-dd HH:mm:ss');
    const endStr = b.endedAt
      ? format(b.endedAt, 'yyyy-MM-dd HH:mm:ss')
      : t('timeBlocks.inspector.running');
    const durMs = (b.endedAt ?? Date.now()) - b.startedAt;
    const ok = await confirm({
      message: t('timeBlocks.inspector.confirmDelete'),
      detail: t('timeBlocks.inspector.confirmDeleteDetail', {
        task: task?.title ?? t('common.deletedTask'),
        start: startStr,
        end: endStr,
        dur: formatDurationMs(durMs),
      }),
      confirmLabel: t('common.delete'),
      danger: true,
    });
    if (!ok) return;
    setBusyId(b.id);
    try {
      await store.deleteTimeBlock(b.id);
      await reload();
      onMutation?.();
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Modal
      open
      title={t('timeBlocks.inspector.title')}
      onClose={onClose}
      widthClass="w-[860px]"
    >
      <div className="px-4 py-3 text-label text-[var(--color-fg-dim)] border-b border-[var(--color-border)]">
        {items === null
          ? '…'
          : t('timeBlocks.inspector.total', { n: String(items.length) })}
      </div>
      {items === null ? null : items.length === 0 ? (
        <div className="px-4 py-8 text-center text-body text-[var(--color-fg-dim)]">
          {t('timeBlocks.inspector.empty')}
        </div>
      ) : (
        <table className="w-full text-label">
          <thead className="sticky top-0 bg-[var(--color-bg-elev)] text-[var(--color-fg-dim)]">
            <tr className="border-b border-[var(--color-border)]">
              <th className="text-left font-normal px-3 py-2">{t('timeBlocks.inspector.col.task')}</th>
              <th className="text-left font-normal px-3 py-2 whitespace-nowrap">{t('timeBlocks.inspector.col.started')}</th>
              <th className="text-left font-normal px-3 py-2 whitespace-nowrap">{t('timeBlocks.inspector.col.ended')}</th>
              <th className="text-right font-normal px-3 py-2 whitespace-nowrap">{t('timeBlocks.inspector.col.duration')}</th>
              <th className="text-left font-normal px-3 py-2">{t('timeBlocks.inspector.col.source')}</th>
              <th className="text-left font-normal px-3 py-2">{t('timeBlocks.inspector.col.id')}</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {items.map((b) => {
              const task = tasksById.get(b.taskId);
              const isOpen = b.endedAt === undefined;
              const isLive = isOpen && b.taskId === activeTimerTaskId;
              const durMs = (b.endedAt ?? Date.now()) - b.startedAt;
              if (editing?.id === b.id) {
                const inputCls = (bad: boolean) =>
                  clsx(
                    'w-[150px] rounded-md border bg-[var(--color-bg)] px-1.5 py-0.5 tabular-nums outline-none',
                    bad
                      ? 'border-[var(--color-blocked)]'
                      : 'border-[var(--color-border)] focus:border-[var(--color-accent)]',
                  );
                const onKey = (e: React.KeyboardEvent) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) void saveEdit();
                  if (e.key === 'Escape') {
                    // Esc cancels the row edit, not the whole modal.
                    e.stopPropagation();
                    e.nativeEvent.stopImmediatePropagation();
                    setEditing(null);
                  }
                };
                return (
                  <tr
                    key={b.id}
                    className="border-b border-[var(--color-border)]/50 bg-[var(--color-bg-hover)]/60"
                  >
                    <td className="px-3 py-1.5 min-w-[160px] max-w-[220px]">
                      <Select
                        compact
                        value={editing.taskId}
                        options={
                          tasksById.has(editing.taskId)
                            ? taskOptions
                            : [{ value: editing.taskId, label: t('common.deletedTask') }, ...taskOptions]
                        }
                        onChange={(taskId) => setEditing({ ...editing, taskId })}
                      />
                    </td>
                    <td className="px-3 py-1.5 whitespace-nowrap">
                      <input
                        autoFocus
                        value={editing.start}
                        onChange={(e) => setEditing({ ...editing, start: e.target.value })}
                        onKeyDown={onKey}
                        className={inputCls(draftStart === undefined)}
                      />
                    </td>
                    <td className="px-3 py-1.5 whitespace-nowrap">
                      {endRequired ? (
                        <input
                          value={editing.end}
                          onChange={(e) => setEditing({ ...editing, end: e.target.value })}
                          onKeyDown={onKey}
                          className={inputCls(
                            draftEnd === undefined ||
                              (draftStart !== undefined && draftEnd <= draftStart),
                          )}
                        />
                      ) : (
                        <span className="text-[var(--color-accent)]">{t('timeBlocks.inspector.running')}</span>
                      )}
                    </td>
                    <td className="px-3 py-1.5 text-right tabular-nums whitespace-nowrap">
                      {draftStart !== undefined && !draftError
                        ? formatDurationMs((draftEnd ?? Date.now()) - draftStart)
                        : '—'}
                    </td>
                    <td colSpan={2} className="px-3 py-1.5 text-[var(--color-blocked-text)]">
                      {draftError}
                    </td>
                    <td className="px-3 py-1.5 text-right whitespace-nowrap">
                      <button
                        onClick={() => void saveEdit()}
                        disabled={!!draftError || busyId === b.id}
                        className="p-1.5 rounded-md text-[var(--color-fg-dim)] hover:text-[var(--color-accent)] hover:bg-[var(--color-bg-hover)] disabled:opacity-40 disabled:cursor-not-allowed"
                        {...tip(t('common.save'))}
                      >
                        <Check size={ICON.md} />
                      </button>
                      <button
                        onClick={() => setEditing(null)}
                        className="p-1.5 rounded-md text-[var(--color-fg-dim)] hover:text-[var(--color-fg)] hover:bg-[var(--color-bg-hover)]"
                        {...tip(t('common.cancel'))}
                      >
                        <X size={ICON.md} />
                      </button>
                    </td>
                  </tr>
                );
              }
              return (
                <tr
                  key={b.id}
                  className={clsx(
                    'border-b border-[var(--color-border)]/50',
                    isLive && 'bg-[var(--color-accent)]/8',
                  )}
                >
                  <td className="px-3 py-1.5">
                    <button
                      onClick={() => task && onSelect(task.id)}
                      className="flex items-center gap-1.5 max-w-full hover:text-[var(--color-accent)]"
                      {...tip(t('timeBlocks.inspector.openTask'))}
                      disabled={!task}
                    >
                      {task && <StatusBadge status={task.status} />}
                      <span className="truncate">
                        {task?.title ?? t('common.deletedTask')}
                      </span>
                    </button>
                  </td>
                  <td className="px-3 py-1.5 tabular-nums whitespace-nowrap">
                    {format(b.startedAt, 'yyyy-MM-dd HH:mm:ss')}
                  </td>
                  <td className="px-3 py-1.5 tabular-nums whitespace-nowrap">
                    {isOpen ? (
                      <span className="text-[var(--color-accent)]">{t('timeBlocks.inspector.running')}</span>
                    ) : (
                      format(b.endedAt!, 'yyyy-MM-dd HH:mm:ss')
                    )}
                  </td>
                  <td className="px-3 py-1.5 text-right tabular-nums whitespace-nowrap">
                    {formatDurationMs(durMs)}
                  </td>
                  <td className="px-3 py-1.5 whitespace-nowrap text-[var(--color-fg-dim)]">{t(`timeBlocks.inspector.source.${b.source}`)}</td>
                  <td className="px-3 py-1.5 text-micro text-[var(--color-fg-dim)] truncate max-w-[120px]">
                    {b.id}
                  </td>
                  <td className="px-3 py-1.5 text-right whitespace-nowrap">
                    <button
                      onClick={() => startEdit(b)}
                      disabled={busyId === b.id || isLive}
                      className="p-1.5 rounded-md text-[var(--color-fg-dim)] hover:text-[var(--color-fg)] hover:bg-[var(--color-bg-hover)] disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-[var(--color-fg-dim)]"
                      {...tip(isLive
                          ? t('timeBlocks.inspector.cantEditActive')
                          : t('timeBlocks.inspector.edit'))}
                    >
                      <Pencil size={ICON.md} />
                    </button>
                    <button
                      onClick={() => void handleDelete(b)}
                      disabled={busyId === b.id || isLive}
                      className="p-1.5 rounded-md text-[var(--color-fg-dim)] hover:text-[var(--color-blocked)] hover:bg-[var(--color-bg-hover)] disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-[var(--color-fg-dim)]"
                      {...tip(isLive
                          ? t('timeBlocks.inspector.cantDeleteActive')
                          : t('timeBlocks.inspector.delete'))}
                    >
                      <Trash2 size={ICON.md} />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Modal>
  );
}
