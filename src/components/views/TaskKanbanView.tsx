import { memo, useEffect, useMemo, useState } from 'react';
import { Palette } from 'lucide-react';
import clsx from 'clsx';
import type { Task } from '@/types/domain';
import { STATUS_DONE } from '@/types/domain';
import type { BoardPrefs } from '@/types/prefs';
import { store } from '@/db';
import { useT } from '@/lib/i18n';
import { formatDurationMin } from '@/lib/duration';
import { useAppPrefs } from '@/hooks/useAppPrefs';
import { useTaskTypes } from '@/hooks/useTaskTypes';
import { useTaskStatuses } from '@/hooks/useTaskStatuses';
import { blockTintBackground, intensityRangeOf, resolveTitleColor } from '@/lib/colorScheme';
import { rollupSum, type TaskTreeIndex } from '@/lib/taskTree';
import { StatusBadge } from '../StatusBadge';
import { TimerCell } from '../TimerCell';
import { ColorSchemePalette } from '../ui/ColorSchemePalette';
import { tip } from '@/components/ui/tip';
import { ICON } from '@/lib/iconSize';

/** One board card, memoised so the app's 1 Hz elapsed-time tick only re-renders
 *  the card whose `elapsed` actually changed (the running timer) instead of all
 *  N cards. `content-visibility:auto` lets the browser skip layout + paint for
 *  cards scrolled out of a column, so revealing the board (Activity display
 *  flip) or first-mounting it paints only the handful on screen, not every card.
 *  `contain-intrinsic-size` reserves each skipped card's height so the column's
 *  scrollbar stays honest. Colours are derived here from scalar props so the
 *  memo comparison stays cheap (strings/numbers, not fresh objects). */
const KanbanCard = memo(function KanbanCard({
  card,
  typeColor,
  statusColor,
  scheme,
  elapsedMs,
  estimateMin,
  intensityRange,
  isActive,
  estimateLabel,
  onStart,
  onStop,
}: {
  card: Task;
  typeColor: string | undefined;
  statusColor: string | undefined;
  scheme: BoardPrefs;
  /** Rolled up: own + every descendant (see `docs/relation-graph.md` S5). */
  elapsedMs: number;
  /** Rolled up the same way, in minutes. */
  estimateMin: number;
  intensityRange: { min: number; max: number } | undefined;
  isActive: boolean;
  estimateLabel: string | null;
  onStart: (taskId: string) => Promise<void> | void;
  onStop: () => Promise<void> | void;
}) {
  const titleColor = resolveTitleColor(card, typeColor, scheme, statusColor);
  const cardBg =
    scheme.blockColor === 'mono'
      ? undefined
      : blockTintBackground(
          { elapsedMs, estimateMin },
          typeColor,
          0,
          scheme,
          statusColor,
          intensityRange,
        );
  return (
    <div
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData('text/task-id', card.id);
        e.dataTransfer.effectAllowed = 'move';
      }}
      className="group relative rounded-md bg-[var(--color-bg)] border border-[var(--color-border)] px-2.5 py-2 text-body cursor-grab active:cursor-grabbing hover:border-[var(--color-accent)]/40 [content-visibility:auto] [contain-intrinsic-size:0_52px]"
      style={cardBg ? { background: cardBg } : undefined}
    >
      <div className="truncate pr-7" style={titleColor ? { color: titleColor } : undefined}>
        {card.title}
      </div>
      {estimateLabel && (
        <div className="text-micro text-[var(--color-fg-dim)] mt-1">{estimateLabel}</div>
      )}
      <div className="absolute top-1.5 right-1.5">
        <TimerCell taskId={card.id} isActive={isActive} onStart={onStart} onStop={onStop} />
      </div>
    </div>
  );
});

export function TaskKanbanView({
  tasks,
  index,
  onChange,
  activeTimerTaskId,
  ownElapsedByTaskId,
  onStartTimer,
  onStopTimer,
}: {
  tasks: Task[];
  index: TaskTreeIndex;
  onChange: () => void;
  activeTimerTaskId: string | null;
  /** Per-task OWN elapsed time in ms. Rolled up here (own + descendants)
   *  before it feeds `blockDepth: 'actual'`, so a card reads as deep as the
   *  work it actually carries. */
  ownElapsedByTaskId: Map<string, number>;
  onStartTimer: (taskId: string) => Promise<void> | void;
  onStopTimer: () => Promise<void> | void;
}) {
  const t = useT();
  const { prefs: appPrefs, update: updateAppPrefs } = useAppPrefs();
  const { byId: byTypeId } = useTaskTypes();
  const { options: statusOptions, byId: byStatusId } = useTaskStatuses();
  const scheme = appPrefs.board;
  // Rolled-up metrics, own + every descendant — the app's standing rule (S5).
  // A card for a purely organisational parent used to read as untouched and
  // unestimated because both of its numbers lived on its children.
  const rolledElapsedByTask = useMemo(() => {
    const m = new Map<string, number>();
    for (const tk of tasks) m.set(tk.id, rollupSum(tk.id, ownElapsedByTaskId, index));
    return m;
  }, [tasks, ownElapsedByTaskId, index]);
  const rolledEstimateByTask = useMemo(() => {
    const own = new Map(index.hiddenEstimates);
    for (const tk of tasks) if (tk.estimateMinutes !== undefined) own.set(tk.id, tk.estimateMinutes);
    const m = new Map<string, number>();
    for (const tk of tasks) m.set(tk.id, rollupSum(tk.id, own, index));
    return m;
  }, [tasks, index]);
  const intensityRange = useMemo(
    () =>
      intensityRangeOf(
        tasks.map((tk) => ({
          elapsedMs: rolledElapsedByTask.get(tk.id) ?? 0,
          estimateMin: rolledEstimateByTask.get(tk.id) ?? 0,
        })),
        scheme,
      ),
    [tasks, rolledElapsedByTask, rolledEstimateByTask, scheme],
  );
  const [showPalette, setShowPalette] = useState(false);

  // Click-away + Escape close the popover. The trigger and the popover share
  // a `data-board-palette` marker so clicks on either count as "inside".
  useEffect(() => {
    if (!showPalette) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (!target?.closest('[data-board-palette]')) setShowPalette(false);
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

  return (
    <div className="relative flex h-full flex-col">
      {/* Palette button — top-right, floats above the columns so the layout
       *  isn't shifted when toggled. */}
      <button
        data-board-palette
        onClick={() => setShowPalette((v) => !v)}
        className={clsx(
          'absolute top-2 right-2 z-20 p-1.5 rounded-md transition-colors',
          showPalette
            ? 'text-[var(--color-accent)] bg-[var(--color-bg-hover)]'
            : 'text-[var(--color-fg-dim)] hover:text-[var(--color-fg)] hover:bg-[var(--color-bg-hover)]',
        )}
        {...tip(t('graph.palette'))}
      >
        <Palette size={ICON.md} />
      </button>

      {showPalette && (
        <div
          data-board-palette
          className="absolute right-3 top-10 z-30 max-h-[calc(100%-3rem)] w-56 overflow-y-auto rounded-md border border-[var(--color-border)] bg-[var(--color-bg-elev)] p-3 shadow-xl text-label"
        >
          <ColorSchemePalette
            scheme={scheme}
            onChange={(patch) => updateAppPrefs({ board: patch })}
            onUnify={() =>
              updateAppPrefs({
                graph: { ...scheme },
                table: { ...scheme },
                timeline: { ...scheme },
              })
            }
          />
        </div>
      )}

      <div className="mr-10 flex h-full gap-3 overflow-x-auto p-3 pr-0">
        {statusOptions.map((col) => {
          const colTasks = tasks.filter((task) => task.status === col.id);
          return (
            <div
              key={col.id}
              onDragOver={(e) => {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
              }}
              onDrop={async (e) => {
                e.preventDefault();
                const taskId = e.dataTransfer.getData('text/task-id');
                if (!taskId) return;
                const task = tasks.find((task) => task.id === taskId);
                if (!task || task.status === col.id) return;
                const patch: Partial<Task> = { status: col.id };
                if (col.id === STATUS_DONE && !task.completedAt) patch.completedAt = Date.now();
                if (col.id !== STATUS_DONE && task.completedAt) patch.completedAt = undefined;
                await store.updateTask(taskId, patch);
                onChange();
              }}
              className="flex flex-col w-72 shrink-0 rounded-lg bg-[var(--color-bg-elev)] border border-[var(--color-border)]"
            >
              <div className="flex items-center gap-2 px-3 py-2.5 border-b border-[var(--color-border)]">
                <StatusBadge status={col.id} />
                <span className="text-body font-medium">{col.label || col.id}</span>
                <span className="ml-auto text-label text-[var(--color-fg-dim)]">{colTasks.length}</span>
              </div>
              <div className="flex-1 overflow-auto p-2 space-y-1.5">
                {colTasks.map((card) => {
                  const typeOption = byTypeId(card.type);
                  return (
                    <KanbanCard
                      key={card.id}
                      card={card}
                      typeColor={typeOption?.color}
                      statusColor={byStatusId(card.status)?.color}
                      scheme={scheme}
                      elapsedMs={rolledElapsedByTask.get(card.id) ?? 0}
                      estimateMin={rolledEstimateByTask.get(card.id) ?? 0}
                      intensityRange={intensityRange}
                      isActive={card.id === activeTimerTaskId}
                      estimateLabel={
                        (rolledEstimateByTask.get(card.id) ?? 0) > 0
                          ? t('kanban.estimate', {
                              dur: formatDurationMin(rolledEstimateByTask.get(card.id) ?? 0),
                            })
                          : null
                      }
                      onStart={onStartTimer}
                      onStop={onStopTimer}
                    />
                  );
                })}
                {colTasks.length === 0 && (
                  <div className="text-center text-label text-[var(--color-fg-dim)] py-4">
                    {t('kanban.dropHere')}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
