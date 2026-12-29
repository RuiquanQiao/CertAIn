import { useEffect, useMemo, useRef, useState } from 'react';
import {
  addDays,
  addWeeks,
  endOfWeek,
  format,
  isSameDay,
  startOfWeek,
  subWeeks,
} from 'date-fns';
import { ChevronDown, ChevronLeft, ChevronRight, Palette } from 'lucide-react';
import clsx from 'clsx';
import type { Task } from '@/types/domain';
import { isTerminalStatus } from '@/types/domain';
import type { CalendarPrefs } from '@/types/prefs';
import { store } from '@/db';
import { useAppPrefs } from '@/hooks/useAppPrefs';
import { useTaskTypes } from '@/hooks/useTaskTypes';
import { useTaskStatuses } from '@/hooks/useTaskStatuses';
import { useDateFmt, useT } from '@/lib/i18n';
import { blockTintBackground, intensityRangeOf, resolveTitleColor } from '@/lib/colorScheme';
import { rollupSum } from '@/lib/taskTree';
import type { TaskTreeIndex } from '@/lib/taskTree';
import { StatusBadge } from '../StatusBadge';
import { ColorSchemePalette } from '../ui/ColorSchemePalette';
import { tip } from '@/components/ui/tip';
import { DropPanel } from '@/components/ui/DropPanel';
import { ICON } from '@/lib/iconSize';

/**
 * Planning calendar: 7 days × 3 five-hour blocks. The day is split into
 * Morning (06–11), Afternoon (11–16), Night (16–21) — five hours each,
 * matching the user's 15-productive-hour-day mental model (16 awake hours
 * minus 1 floating "down" hour, then partitioned into three chunky units).
 *
 * Tasks are placed on the grid by their `deadline` alone — the slot a
 * card lives in is wherever its deadline timestamp falls (with lenient
 * snapping for off-hours). Two contracts by `task.type`:
 *
 *   - **mission** (homework, exams, externally imposed): card renders
 *     dashed + locked, only editable from the detail panel.
 *   - **everything else** (self-imposed = "moving knife"): card is solid +
 *     draggable; dropping onto another slot re-stamps `deadline` to that
 *     slot's end, so re-planning never leaves the calendar.
 *
 * Bottom tray collects untriaged work (no deadline yet, not a mission,
 * worth a 5-hour block); dragging a chip from the tray onto a slot
 * promotes it to a card by stamping the slot's deadline.
 */
const BLOCKS = [
  { key: 'morning',   labelKey: 'calendar.block.morning',   startHour: 6,  endHour: 11 },
  { key: 'afternoon', labelKey: 'calendar.block.afternoon', startHour: 11, endHour: 16 },
  { key: 'night',     labelKey: 'calendar.block.night',     startHour: 16, endHour: 21 },
] as const;

type BlockKey = (typeof BLOCKS)[number]['key'];

/** Accent wash marking the current day's column so it reads at a glance.
 *  color-mix keeps it theme-aware (the accent var changes per theme). */
const TODAY_COL_BG = 'color-mix(in srgb, var(--color-accent) 9%, transparent)';
const TODAY_HEADER_BG = 'color-mix(in srgb, var(--color-accent) 16%, transparent)';

/** A deadline at any hour of the day belongs to *some* block on that day,
 *  so the user can see it. Pre-dawn (00:00–06:00) snaps to Morning
 *  (you'll work on it that morning); late night (21:00–24:00) snaps to
 *  Night (the day's last chance). */
function classifyDeadline(ts: number): { dayMs: number; block: BlockKey } {
  const d = new Date(ts);
  const h = d.getHours();
  let block: BlockKey;
  if (h < 11) block = 'morning';
  else if (h < 16) block = 'afternoon';
  else block = 'night';
  const dayStart = new Date(d);
  dayStart.setHours(0, 0, 0, 0);
  return { dayMs: dayStart.getTime(), block };
}

export function TaskCalendarView({
  tasks,
  index,
  onChange,
  onSelect,
}: {
  tasks: Task[];
  index: TaskTreeIndex;
  onChange: () => void;
  /** Clicking a card (planned, deadline reminder, or tray chip) opens the
   *  task detail panel — same as in the table / graph. Drag still works
   *  because `click` only fires when the pointer didn't move past the
   *  drag-start threshold. */
  onSelect: (taskId: string) => void;
}) {
  const t = useT();
  const { fmt, locale } = useDateFmt();
  // Colour scheme — independent per view, same shape as graph/table. Drives
  // PlannedTask / DeadlineMarker tint + title colour.
  // Read up here so `prefs.weekStartsOn` is available to the week-bound
  // memos below; the palette popover state still lives further down.
  const { prefs, update: updateAppPrefs } = useAppPrefs();
  const scheme = prefs.calendar;
  // Rolled-up estimate per task (own + every descendant), the app-wide rule
  // from `docs/relation-graph.md` S5. A parent whose hours all sit on its
  // children used to land at the lightest end of the band.
  const estimateByTaskId = useMemo(() => {
    const own = new Map(index.hiddenEstimates);
    for (const tk of tasks) if (tk.estimateMinutes !== undefined) own.set(tk.id, tk.estimateMinutes);
    const m = new Map<string, number>();
    for (const tk of tasks) m.set(tk.id, rollupSum(tk.id, own, index));
    return m;
  }, [tasks, index]);
  // Dynamic intensity range (estimate-driven here, since the calendar doesn't
  // plumb elapsed) — shortest task lightest, longest deepest.
  const intensityRange = useMemo(
    () =>
      intensityRangeOf(
        tasks.map((tk) => ({ elapsedMs: 0, estimateMin: estimateByTaskId.get(tk.id) ?? 0 })),
        scheme,
      ),
    [tasks, estimateByTaskId, scheme],
  );
  const [anchor, setAnchor] = useState(() => new Date());
  // Honour the user's chosen week-start day (default Monday) so the column
  // header lines up with the date picker and other week-based views.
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
  const today = new Date();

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

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 px-3 py-2.5 border-b border-[var(--color-border)]">
        <div className="flex items-center gap-2 whitespace-nowrap">
          <button
            onClick={() => setAnchor(subWeeks(anchor, 1))}
            className="p-1 rounded hover:bg-[var(--color-bg-hover)] text-[var(--color-fg-dim)]"
          >
            <ChevronLeft size={ICON.lg} />
          </button>
          <button
            onClick={() => setAnchor(new Date())}
            className="text-label text-[var(--color-fg-dim)] hover:text-[var(--color-fg)] px-2"
          >
            {t('common.today')}
          </button>
          <button
            onClick={() => setAnchor(addWeeks(anchor, 1))}
            className="p-1 rounded hover:bg-[var(--color-bg-hover)] text-[var(--color-fg-dim)]"
          >
            <ChevronRight size={ICON.lg} />
          </button>
          <div className="ml-3 text-body">
            {fmt(weekStart, 'fullDate')} — {fmt(weekEnd, 'monthDay')}
          </div>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <div className="text-label text-[var(--color-fg-dim)]">{t('calendar.hint')}</div>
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
                <ColorSchemePalette
                  scheme={scheme}
                  onChange={(patch) => updateAppPrefs({ calendar: patch })}
                  onUnify={() =>
                    updateAppPrefs({
                      graph: { ...scheme },
                      table: { ...scheme },
                      timeline: { ...scheme },
                      board: { ...scheme },
                    })
                  }
                />
              </DropPanel>
            )}
          </div>
        </div>
      </div>
      <div className="flex-1 overflow-auto">
        <div className="grid" style={{ gridTemplateColumns: 'max-content repeat(7, minmax(7rem, 1fr))', minWidth: 'calc(5rem + 49rem)' }}>
          {/* Day-of-week header row */}
          <div className="sticky left-0 z-10 bg-[var(--color-bg)]" />
          {days.map((d) => {
            const isToday = isSameDay(d, today);
            return (
              <div
                key={d.toISOString()}
                className={clsx(
                  'text-center py-2 border-b border-[var(--color-border)] text-label',
                  isToday
                    ? 'text-[var(--color-accent)] font-semibold'
                    : 'text-[var(--color-fg-dim)]',
                )}
                style={isToday ? { background: TODAY_HEADER_BG } : undefined}
              >
                <div>{format(d, 'EEE', { locale })}</div>
                <div className="text-heading text-[var(--color-fg)] mt-0.5">
                  {format(d, 'd', { locale })}
                </div>
              </div>
            );
          })}
          {/* Three block rows */}
          {BLOCKS.map((block) => (
            <BlockRow
              key={block.key}
              block={block}
              days={days}
              today={today}
              tasks={tasks}
              scheme={scheme}
              intensityRange={intensityRange}
              estimateByTaskId={estimateByTaskId}
              onChange={onChange}
              onSelect={onSelect}
            />
          ))}
        </div>
      </div>
      <PlanningTray tasks={tasks} index={index} onChange={onChange} onSelect={onSelect} />
    </div>
  );
}

function BlockRow({
  block,
  days,
  today,
  tasks,
  scheme,
  intensityRange,
  estimateByTaskId,
  onChange,
  onSelect,
}: {
  block: (typeof BLOCKS)[number];
  days: Date[];
  today: Date;
  tasks: Task[];
  scheme: CalendarPrefs;
  intensityRange: { min: number; max: number } | undefined;
  /** Rolled-up estimate (minutes) per task — feeds the card's colour depth. */
  estimateByTaskId: Map<string, number>;
  onChange: () => void;
  onSelect: (taskId: string) => void;
}) {
  const t = useT();
  const hoursLabel = `${String(block.startHour).padStart(2, '0')}–${String(block.endHour).padStart(2, '0')}`;
  return (
    <>
      <div className="sticky left-0 z-10 bg-[var(--color-bg)] text-micro text-[var(--color-fg-dim)] text-right px-2 pt-2 border-r border-[var(--color-border)] border-b">
        <div className="font-medium">{t(block.labelKey)}</div>
        <div className="tabular-nums opacity-70">{hoursLabel}</div>
      </div>
      {days.map((d) => {
        const cellDayMs = new Date(d).setHours(0, 0, 0, 0);
        const isToday = isSameDay(d, today);

        // Tasks whose deadline lands in this slot (lenient snapping so
        // 00:00–06:00 → Morning, 21:00–24:00 → Night). Includes terminal
        // ones (done / dropped) — a finished task still occupies its slot as
        // a record of that day; the card renders dimmer + strikethrough.
        const slotTasks = tasks.filter((t) => {
          if (t.deadline === undefined) return false;
          const c = classifyDeadline(t.deadline);
          return c.block === block.key && c.dayMs === cellDayMs;
        });

        return (
          <div
            key={d.toISOString() + block.key}
            onDragOver={(e) => {
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
            }}
            onDrop={async (e) => {
              e.preventDefault();
              const taskId = e.dataTransfer.getData('text/task-id');
              if (!taskId) return;
              const task = tasks.find((tk) => tk.id === taskId);
              // Mission tasks are immutable on the calendar — their
              // deadlines are externally imposed (exam dates, assignment
              // due times) and can only be changed from the detail panel.
              if (!task || task.type === 'mission') return;
              // Non-mission = self-imposed deadline = moving knife. Every
              // drop re-stamps `deadline` to the *last minute* of the
              // chosen slot — not the slot's exclusive endHour, because
              // `classifyDeadline` uses `h < endHour` and an exact
              // boundary timestamp (e.g. 16:00 for Afternoon's end)
              // would tip into the NEXT slot and the card would visibly
              // snap one row down on drop.
              const slotEnd = new Date(d);
              slotEnd.setHours(block.endHour - 1, 59, 0, 0);
              const nextDeadline = slotEnd.getTime();
              // Log the shift to DelayRecord so HISTORY surfaces every
              // self-imposed deadline move — matches what the Table and
              // detail-panel pickers already do. Without this, the
              // calendar (which is *the* place users actually re-shift)
              // leaves no trace, and downstream signal (delay count =
              // task difficulty, drift = optimism/pessimism, real-vs-
              // ideal gap) silently loses every drag.
              if (
                task.deadline !== undefined &&
                task.deadline !== nextDeadline
              ) {
                await store.recordDelay({
                  taskId,
                  previousDeadline: task.deadline,
                  newDeadline: nextDeadline,
                });
              }
              await store.updateTask(taskId, { deadline: nextDeadline });
              onChange();
            }}
            className={clsx(
              'border-r border-b border-[var(--color-border)] relative transition-colors min-h-[110px] p-1.5 flex flex-col gap-1',
              !isToday && 'hover:bg-[var(--color-bg-elev)]/40',
            )}
            style={isToday ? { background: TODAY_COL_BG } : undefined}
          >
            {slotTasks.map((t) => (
              <DeadlineCard
                key={t.id}
                task={t}
                scheme={scheme}
                intensityRange={intensityRange}
                estimateMin={estimateByTaskId.get(t.id) ?? 0}
                onSelect={onSelect}
              />
            ))}
          </div>
        );
      })}
    </>
  );
}

/**
 * Single card kind on the calendar — every task with a deadline shows up
 * in its deadline's slot, period. The card carries one of two contracts
 * driven solely by `task.type`:
 *
 *   - **mission**: deadline is externally imposed (exam date, homework due
 *     time). The card renders with a dashed border as a "you can't move
 *     this" cue, drag is disabled, and clicking opens the detail panel —
 *     the only legal way to change a mission's deadline.
 *
 *   - **everything else** (self-imposed = "moving knife"): solid border,
 *     draggable. Dropping onto another slot re-stamps `deadline` to that
 *     slot's end so the user adjusts their soft deadline without ever
 *     leaving the calendar.
 */
function DeadlineCard({
  task,
  scheme,
  intensityRange,
  estimateMin,
  onSelect,
}: {
  task: Task;
  scheme: CalendarPrefs;
  intensityRange: { min: number; max: number } | undefined;
  /** Rolled up: own + every descendant, in minutes. */
  estimateMin: number;
  onSelect: (taskId: string) => void;
}) {
  const { byId } = useTaskTypes();
  const { byId: byStatusId } = useTaskStatuses();
  const opt = byId(task.type);
  const statusColor = byStatusId(task.status)?.color;
  const typeColor = opt?.color ?? 'var(--color-accent)';
  // Calendar doesn't plumb elapsed-time today; the helper's `actual`
  // depth path simply sees 0 and falls back to estimate-driven tinting.
  const tintBg =
    scheme.blockColor === 'mono'
      ? `color-mix(in srgb, ${typeColor} 18%, transparent)`
      : blockTintBackground(
          { elapsedMs: 0, estimateMin },
          opt?.color,
          0,
          scheme,
          statusColor,
          intensityRange,
        );
  const titleColor = resolveTitleColor(task, opt?.color, scheme, statusColor);
  // Done AND Dropped are terminal — both render dimmed + struck through
  // (shipped or abandoned, the task is finished with either way).
  const finished = isTerminalStatus(task.status);
  const isMission = task.type === 'mission';
  return (
    <div
      draggable={!isMission}
      onDragStart={
        isMission
          ? undefined
          : (e) => {
              e.dataTransfer.setData('text/task-id', task.id);
              e.dataTransfer.effectAllowed = 'move';
            }
      }
      onClick={() => onSelect(task.id)}
      className={clsx(
        'rounded px-1.5 py-1 text-label border',
        // Dashed border on mission = "external / locked"; solid on
        // self-imposed = "you can move me".
        isMission ? 'border-dashed cursor-pointer' : 'cursor-grab active:cursor-grabbing',
        finished && 'opacity-60',
      )}
      style={{
        background: tintBg,
        borderColor: `color-mix(in srgb, ${typeColor} 45%, transparent)`,
      }}
      {...tip(task.title + ' · ddl ' + format(task.deadline!, 'MM-dd HH:mm'))}
    >
      <div className="flex items-center gap-1">
        <StatusBadge status={task.status} />
        <span
          className={clsx('truncate', finished && 'line-through')}
          style={titleColor ? { color: titleColor } : undefined}
        >
          {task.title}
        </span>
      </div>
      <div className="mt-0.5 text-micro text-[var(--color-fg-dim)] tabular-nums">
        ddl {format(task.deadline!, 'HH:mm')}
      </div>
    </div>
  );
}

function PlanningTray({
  tasks,
  index,
  onChange,
  onSelect,
}: {
  tasks: Task[];
  index: TaskTreeIndex;
  onChange: () => void;
  onSelect: (taskId: string) => void;
}) {
  const t = useT();
  const { byId } = useTaskTypes();
  // Collapsed state persists so the tray stays out of the way once tucked.
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.localStorage.getItem('certain.calendarTrayCollapsed.v1') === '1';
  });
  useEffect(() => {
    window.localStorage.setItem('certain.calendarTrayCollapsed.v1', collapsed ? '1' : '0');
  }, [collapsed]);
  // Eligible for the tray: not finished (done OR dropped — a terminal task
  // isn't worth planning into a block either way), no deadline yet, AND
  // worth a 5-hour block (has sub-items / estimate > 2h). A task with a
  // deadline is already on the grid as a draggable DeadlineCard, so
  // re-planning happens there rather than via the tray. Mission tasks are
  // intentionally excluded — their deadlines are externally imposed and
  // editable only from the detail panel, so showing them in the tray
  // would invite drags that the drop handler refuses anyway.
  const tray = tasks.filter((task) => {
    if (isTerminalStatus(task.status)) return false;
    if (task.deadline !== undefined) return false;
    if (task.type === 'mission') return false;
    const hasChildren = (index.childrenOf.get(task.id)?.length ?? 0) > 0;
    return hasChildren || (task.estimateMinutes ?? 0) > 120;
  });
  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
      }}
      onDrop={async (e) => {
        e.preventDefault();
        const taskId = e.dataTransfer.getData('text/task-id');
        if (!taskId) return;
        // Drop back onto the tray = "I don't want this on the calendar
        // anymore" → clear the deadline so it becomes untriaged again.
        // Missions refuse (their deadline is external, immutable here).
        const task = tasks.find((tk) => tk.id === taskId);
        if (!task || task.type === 'mission') return;
        await store.updateTask(taskId, { deadline: undefined });
        onChange();
      }}
      className="border-t border-[var(--color-border)] bg-[var(--color-bg-elev)] px-3 py-2"
    >
      <button
        onClick={() => setCollapsed((c) => !c)}
        className={clsx(
          'flex w-full items-center gap-1 text-micro text-[var(--color-fg-dim)] hover:text-[var(--color-fg)] transition-colors',
          !collapsed && 'mb-1.5',
        )}
        {...tip(t(collapsed ? 'calendar.trayExpand' : 'calendar.trayCollapse'))}
      >
        <ChevronDown
          size={ICON.sm}
          className={clsx('transition-transform', collapsed && '-rotate-90')}
        />
        {t('calendar.toPlan', { n: tray.length })}
      </button>
      {collapsed ? null : tray.length === 0 ? (
        <div className="text-label text-[var(--color-fg-dim)] py-1">{t('calendar.trayEmpty')}</div>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {tray.map((task) => {
            const opt = byId(task.type);
            const color = opt?.color;
            return (
              <div
                key={task.id}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData('text/task-id', task.id);
                  e.dataTransfer.effectAllowed = 'move';
                }}
                onClick={() => onSelect(task.id)}
                className="flex items-center gap-1.5 px-2 py-1 rounded bg-[var(--color-bg)] border text-label cursor-grab active:cursor-grabbing hover:opacity-90"
                style={{
                  borderColor: color
                    ? `color-mix(in srgb, ${color} 45%, transparent)`
                    : 'var(--color-border)',
                }}
              >
                <StatusBadge status={task.status} />
                <span style={color ? { color } : undefined}>{task.title}</span>
                {task.deadline !== undefined && (
                  <span className="text-micro text-[var(--color-fg-dim)] tabular-nums">
                    {format(task.deadline, 'MM-dd HH:mm')}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
