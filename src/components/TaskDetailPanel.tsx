import { dateLocked } from '@/lib/lockedDates';
import { useEffect, useMemo, useRef, useState } from 'react';
import { format, formatDistanceToNow } from 'date-fns';
import {
  CalendarSync,
  Lock,
  WandSparkles,
  Archive,
  ArrowDownToLine,
  ArrowLeftToLine,
  ArrowRightToLine,
  ArrowUpFromLine,
  CalendarCheck,
  ChevronsRight,
  CornerLeftUp,
  FolderGit2,
  Flag,
  ListTree,
  Loader2,
  MoreHorizontal,
  NotebookPen,
  Sparkles,
} from 'lucide-react';
import clsx from 'clsx';
import { useNotebook } from '@/lib/agent/notebook';
import ReactMarkdown from 'react-markdown';
import type { TodayControl } from '@/hooks/useToday';
import { AddToCalendar } from './AddToCalendar';
import { ProjectInput } from './ProjectInput';
import { projectNames, projectOf } from '@/lib/projects';
import { DoneWhenInput } from './today/DoneWhenInput';
import { MarkdownLink } from './MarkdownLink';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { normaliseDisplayMath } from '@/lib/markdownMath';
import type {
  DelayRecord,
  EstimateRecord,
  Task,
  TaskRelation,
  TimeBlock,
} from '@/types/domain';
import { store } from '@/db';
import {
  descendantsOf,
  inheritedChildType,
  rollupSum,
  type TaskTreeIndex,
} from '@/lib/taskTree';
import { aiProvider, buildEstimateContext } from '@/lib/ai';
import { aiErrorText } from '@/lib/ai/errors';
import { useAiSource } from '@/lib/ai/source';
import { formatTokens, tokensBreakdown, type TokenUsage } from '@/lib/ai/provider';
import {
  proposeNeighborhoodEstimates,
  formatCalibration,
  formatTypeAcceleration,
} from '@/lib/agent/estimate';
import {
  buildEstimationProfile,
  computeAccelerationByType,
  estimateRange,
  ratioQuantiles,
} from '@/lib/estimateStats';
import { isOutOfPlay, isTerminalStatus } from '@/types/domain';
import { applyChangeSet, type ChangeOp } from '@/lib/agent/changeset';
import { useTaskTypes } from '@/hooks/useTaskTypes';
import { ChangeSetReview } from './agent/ChangeSetReview';
import { F, type FieldDef } from '@/lib/taskFields';
import { useDateFmt, useT } from '@/lib/i18n';
import { formatDurationMin, formatDurationMs } from '@/lib/duration';
import { useNow } from '@/hooks/useNow';
import { StatusBadge } from './StatusBadge';
import { TimerCell } from './TimerCell';
import { RelationCell } from './RelationCell';
import { StatusPicker } from './ui/StatusPicker';
import { TypePicker } from './ui/TypePicker';
import { DateTimePicker } from './ui/DateTimePicker';
import { tip } from '@/components/ui/tip';
import { DropPanel } from '@/components/ui/DropPanel';
import { NotesEditor } from './NotesEditor';
import { ICON } from '@/lib/iconSize';

/** The panel's width is a FRACTION of the main area, not pixels — so it
 *  grows when the window is maximised and shrinks when it's narrowed, keeping
 *  the same share of the screen. (Until 2026-10-21 it was stored in px under
 *  `…v1`, which made it look identical in a small window and a maximised one.)
 *  The v1 px value, if present, is converted once against the current width. */
const PANEL_RATIO_KEY = 'certain.taskDetailPanelRatio.v2';
const LEGACY_PANEL_WIDTH_KEY = 'certain.taskDetailPanelWidth.v1';
/** Floor in px so the fields stay usable in a narrow window (never wider
 *  than the main area itself). */
const PANEL_WIDTH_MIN_PX = 320;
/** Ceiling as a share — always leave a strip of the view visible to click. */
const PANEL_RATIO_MAX = 0.9;
const PANEL_RATIO_DEFAULT = 0.4;

/** Read the persisted ratio (migrating the old px value). `mainWidth` is a
 *  best guess of the main area's width, used only for that migration. */
export function readDetailPanelRatio(mainWidth: number): number {
  if (typeof window === 'undefined') return PANEL_RATIO_DEFAULT;
  try {
    const r = Number(window.localStorage.getItem(PANEL_RATIO_KEY));
    if (Number.isFinite(r) && r > 0 && r <= PANEL_RATIO_MAX) return r;
    const px = Number(window.localStorage.getItem(LEGACY_PANEL_WIDTH_KEY));
    if (Number.isFinite(px) && px > 0 && mainWidth > 0) {
      return Math.min(PANEL_RATIO_MAX, px / mainWidth);
    }
  } catch {
    /* swallow */
  }
  return PANEL_RATIO_DEFAULT;
}

export function TaskDetailPanel({
  task,
  allTasks,
  relations,
  index,
  ownElapsedByTaskId,
  activeTimerTaskId,
  activeStartedAt,
  onStartTimer,
  onStopTimer,
  onClose,
  onChange,
  onSelectTask,
  onWidthChange,
  onToggleStack,
  onToggleArchive,
  today,
  stackMemberOf,
  onAskAgent,
}: {
  task: Task;
  allTasks: Task[];
  relations: TaskRelation[];
  index: TaskTreeIndex;
  ownElapsedByTaskId: Map<string, number>;
  /** ID of the task currently being timed (any view), or null. */
  activeTimerTaskId: string | null;
  /** startedAt of the running TimeBlock (or null). Lets the Actual field tick
   *  live for the timed task + its ancestors without an app-wide 1 Hz clock —
   *  `ownElapsedByTaskId` deliberately excludes the open block (see useTimeBlocks). */
  activeStartedAt: number | null;
  onStartTimer: (taskId: string) => Promise<void> | void;
  onStopTimer: () => Promise<void> | void;
  onClose: () => void;
  onChange: () => Promise<void> | void;
  /** Click a chip in the panel to navigate to that task's detail. */
  onSelectTask: (taskId: string) => void;
  /** Reports the panel's current width (px) so the parent can offset graph
   *  centring for the panel overlay. Fires on mount and on every resize. */
  onWidthChange?: (width: number) => void;
  /** Pick this task up for the current campaign, or put it back down. The
   *  panel is the one place that shows the state as a labelled button rather
   *  than a menu row — it's where you land when you're deciding. */
  onToggleStack?: (taskId: string) => void;
  /** Archive the task with its subtree, or bring it back. */
  onToggleArchive: (taskId: string) => void;
  today: TodayControl;
  /** The stack member this task belongs to (itself / an ancestor / none). */
  stackMemberOf?: (taskId: string) => string | undefined;
  /** Hand a one-tap question to the assistant (a goal's way-out buttons). */
  onAskAgent?: (text: string) => void;
}) {
  const [estimates, setEstimates] = useState<EstimateRecord[]>([]);
  const [delays, setDelays] = useState<DelayRecord[]>([]);
  const [timeBlocks, setTimeBlocks] = useState<TimeBlock[]>([]);
  const [version, setVersion] = useState(0);
  const bump = () => setVersion((v) => v + 1);

  // The "…" header menu hosts the History timeline (out of the main scroll so
  // properties + notes stay front-and-centre, like Notion's peek panel).
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  // Estimate cell, like the table: shows the rolled-up value, click to edit
  // the task's own estimate. Reset to display mode when the task changes.
  const [editingEstimate, setEditingEstimate] = useState(false);
  useEffect(() => {
    setMenuOpen(false);
    setEditingEstimate(false);
  }, [task.id]);
  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [menuOpen]);

  // ── User-resizable panel width ──────────────────────────────────────────
  // The panel slides in from the right of the main view; dragging the
  // left edge widens/narrows it. Width is a share of the main area (CSS %),
  // so resizing / maximising the window scales it with no JS involved; the
  // chosen share persists in localStorage.
  const asideRef = useRef<HTMLElement>(null);
  const [panelRatio, setPanelRatio] = useState<number>(() =>
    readDetailPanelRatio(typeof window === 'undefined' ? 0 : window.innerWidth),
  );
  useEffect(() => {
    try {
      window.localStorage.setItem(PANEL_RATIO_KEY, String(panelRatio));
    } catch {
      /* swallow */
    }
  }, [panelRatio]);
  // Report the rendered px width up so the graph can centre a focused task in
  // the remaining (non-panel) area — on mount, on drag, and on window resize.
  useEffect(() => {
    const el = asideRef.current;
    if (!el || !onWidthChange) return;
    const report = () => onWidthChange(el.offsetWidth);
    report();
    const ro = new ResizeObserver(report);
    ro.observe(el);
    return () => ro.disconnect();
  }, [onWidthChange]);
  const resizeRef = useRef<{ startX: number; startWidth: number; mainWidth: number } | null>(null);
  const onResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const aside = asideRef.current;
    const mainWidth = aside?.parentElement?.clientWidth ?? 0;
    if (!aside || mainWidth <= 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    resizeRef.current = { startX: e.clientX, startWidth: aside.offsetWidth, mainWidth };
  };
  const onResizePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const op = resizeRef.current;
    if (!op) return;
    // Dragging left → panel grows (negative deltaX adds width).
    const next = op.startWidth + (op.startX - e.clientX);
    const minRatio = Math.min(1, PANEL_WIDTH_MIN_PX / op.mainWidth);
    setPanelRatio(Math.max(minRatio, Math.min(PANEL_RATIO_MAX, next / op.mainWidth)));
  };
  const onResizePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!resizeRef.current) return;
    e.currentTarget.releasePointerCapture(e.pointerId);
    resizeRef.current = null;
  };

  // Local draft for the title input. Decouples the controlled value from the
  // async store-roundtrip — if the input read `task.title` directly, every
  // keystroke triggered a brief window where React's controlled value (still
  // the old title) differed from the DOM (the user's edit), and React would
  // snap the DOM back to the old value, which collapses the cursor to the
  // end. Local state always matches the DOM, so React never has to "correct"
  // it. The store still saves on every keystroke; we just don't trigger a
  // full parent refresh until blur, so other views catch up when the user
  // tabs away.
  const [titleDraft, setTitleDraft] = useState(task.title);
  const titleSyncedFor = useRef(task.id);
  useEffect(() => {
    if (titleSyncedFor.current !== task.id) {
      setTitleDraft(task.title);
      titleSyncedFor.current = task.id;
    }
  }, [task.id, task.title]);

  useEffect(() => {
    let alive = true;
    void Promise.all([
      store.listEstimates(task.id),
      store.listDelays(task.id),
      store.listTimeBlocks({ taskId: task.id }),
    ]).then(([e, d, t]) => {
      if (!alive) return;
      setEstimates(e);
      setDelays(d);
      setTimeBlocks(t);
    });
    return () => {
      alive = false;
    };
  }, [task.id, version]);

  const tasksById = useMemo(
    () => new Map(allTasks.map((t) => [t.id, t] as const)),
    [allTasks],
  );

  const childIds = index.childrenOf.get(task.id) ?? [];
  const predecessorIds = index.predecessorsOf.get(task.id) ?? [];
  const successorIds = index.successorsOf.get(task.id) ?? [];
  const parentId = index.parentOf.get(task.id);
  const parent = parentId ? tasksById.get(parentId) : undefined;
  const children = useMemo(
    () => childIds.map((id) => tasksById.get(id)).filter((t): t is Task => !!t),
    [childIds, tasksById],
  );
  const predecessors = useMemo(
    () => predecessorIds.map((id) => tasksById.get(id)).filter((t): t is Task => !!t),
    [predecessorIds, tasksById],
  );
  const successors = useMemo(
    () => successorIds.map((id) => tasksById.get(id)).filter((t): t is Task => !!t),
    [successorIds, tasksById],
  );

  // Eligible candidates for new relations
  const descendantSet = useMemo(() => descendantsOf(task.id, index), [task.id, index]);
  const ancestorSet = useMemo(() => {
    const out = new Set<string>();
    let cur: string | undefined = index.parentOf.get(task.id);
    while (cur !== undefined) {
      if (out.has(cur)) break;
      out.add(cur);
      cur = index.parentOf.get(cur);
    }
    return out;
  }, [task.id, index]);

  // contains ⇎ precedes: a pair of tasks may have ONE of the two relations,
  // never both. So the containment pickers also exclude this task's precedence
  // partners, and the precedence pickers also exclude its whole containment
  // chain (ancestors + descendants — intra-subtree precedence is meaningless,
  // the layout skips it). See docs/views/graph.md.
  const parentExcludes = new Set<string>([
    task.id,
    ...descendantSet,
    ...predecessorIds,
    ...successorIds,
  ]);
  const subItemExcludes = new Set<string>([
    task.id,
    ...childIds,
    ...ancestorSet,
    ...predecessorIds,
    ...successorIds,
  ]);
  const predExcludes = new Set<string>([
    task.id,
    ...predecessorIds,
    ...successorIds,
    ...ancestorSet,
    ...descendantSet,
  ]);
  const succExcludes = new Set<string>([
    task.id,
    ...successorIds,
    ...predecessorIds,
    ...ancestorSet,
    ...descendantSet,
  ]);

  const rolledUpElapsedMs = useMemo(
    () => rollupSum(task.id, ownElapsedByTaskId, index),
    [task.id, ownElapsedByTaskId, index],
  );
  // Derive "Started" — the earliest TimeBlock start for this task. Survives
  // status flips: even if the user marks Done then re-opens to Doing, the
  // original first-start moment is preserved (we never delete TimeBlocks).
  const startedAt = useMemo<number | null>(() => {
    let min: number | null = null;
    for (const b of timeBlocks) if (min === null || b.startedAt < min) min = b.startedAt;
    return min;
  }, [timeBlocks]);
  const ownElapsedMs = ownElapsedByTaskId.get(task.id) ?? 0;
  const hasChildrenElapsed = childIds.length > 0 && rolledUpElapsedMs > ownElapsedMs;

  // Live Actual: the running block is timing THIS task or a descendant, so its
  // in-progress duration rolls up here. `activeStartedAt` (not the excluded
  // open-block contribution) is the tick anchor; null when nothing relevant runs,
  // which keeps the ticking span below unmounted so the panel stays idle.
  const liveStartedAt =
    activeStartedAt !== null &&
    activeTimerTaskId !== null &&
    (activeTimerTaskId === task.id || descendantSet.has(activeTimerTaskId))
      ? activeStartedAt
      : null;

  // Rolled-up estimate (own + every descendant), mirroring the table's
  // Estimate column. The editable input below holds only this task's *own*
  // estimate; this total surfaces the children's contribution so a parent
  // (own estimate unset) still shows a value instead of an empty field.
  const ownEstimateMin = task.estimateMinutes ?? 0;
  const rolledUpEstimateMin = useMemo(() => {
    const ownMap = new Map<string, number>();
    for (const tk of allTasks) {
      if (tk.estimateMinutes !== undefined) ownMap.set(tk.id, tk.estimateMinutes);
    }
    return rollupSum(task.id, ownMap, index);
  }, [task.id, allTasks, index]);
  const hasChildrenEstimate = childIds.length > 0 && rolledUpEstimateMin > ownEstimateMin;
  // The user's own spread of actual ÷ estimate (lib/estimateStats), for the
  // range shown next to the estimate.
  const spread = useMemo(
    () => ratioQuantiles(buildEstimationProfile({ allTasks, index, ownElapsedByTaskId }).samples),
    [allTasks, index, ownElapsedByTaskId],
  );
  const range = estimateRange(rolledUpEstimateMin, spread);
  // A goal's intrinsic progress, the swimlane's way (docs/views/swimlane.md G4).
  const isGoal = !index.parentOf.has(task.id);
  const goalProgress = useMemo(() => {
    if (!isGoal) return null;
    const ids = [task.id, ...descendantSet];
    let est = 0;
    let done = 0;
    for (const id of ids) {
      const tk = allTasks.find((x) => x.id === id);
      if (!tk || tk.status === 'dropped') continue;
      const e = tk.estimateMinutes ?? 0;
      if (e <= 0) continue;
      est += e;
      done += tk.status === 'done' ? e : Math.min((ownElapsedByTaskId.get(id) ?? 0) / 60_000, e);
    }
    return est > 0 ? { est, done } : null;
  }, [isGoal, task.id, descendantSet, allTasks, ownElapsedByTaskId]);

  const reload = async () => {
    await onChange();
    bump();
  };

  const t = useT();

  // — Relation mutators (mirrors TaskTableView) —————————————————
  const setParent = async (newParentId: string | null) => {
    const existing = relations.find((r) => r.type === 'contains' && r.toTaskId === task.id);
    if (existing) await store.deleteRelation(existing.id);
    // Reparenting from outside the graph changes the frame of reference for
    // this task's stored graph coords (root-absolute ⇄ parent-relative), so the
    // old values are meaningless — clear them and let autoSeedPositions place
    // the node afresh (docs/views/graph.md P4). Without this the container
    // balloons to wrap the child at its stale absolute coords.
    const inherit = newParentId
      ? inheritedChildType(task, allTasks.find((t) => t.id === newParentId))
      : null;
    await store.updateTask(task.id, {
      graphX: undefined,
      graphY: undefined,
      ...(inherit ? { type: inherit } : {}),
    });
    if (newParentId) {
      await store.createRelation({
        fromTaskId: newParentId,
        toTaskId: task.id,
        type: 'contains',
      });
    }
    await reload();
  };
  const linkChild = async (childId: string) => {
    const existing = relations.find((r) => r.type === 'contains' && r.toTaskId === childId);
    if (existing && existing.fromTaskId !== task.id) await store.deleteRelation(existing.id);
    await store.createRelation({ fromTaskId: task.id, toTaskId: childId, type: 'contains' });
    const child = allTasks.find((t) => t.id === childId);
    const inherit = child && inheritedChildType(child, task);
    // Clear the child's stale graph coords (see setParent) so it seeds tidily
    // inside this container instead of stretching it.
    await store.updateTask(childId, {
      graphX: undefined,
      graphY: undefined,
      ...(inherit ? { type: inherit } : {}),
    });
    await reload();
  };
  const unlinkChild = async (childId: string) => {
    const rel = relations.find(
      (r) => r.type === 'contains' && r.fromTaskId === task.id && r.toTaskId === childId,
    );
    if (rel) await store.deleteRelation(rel.id);
    await reload();
  };
  const linkPredecessor = async (predId: string) => {
    await store.createRelation({ fromTaskId: predId, toTaskId: task.id, type: 'precedes' });
    await reload();
  };
  const unlinkPredecessor = async (predId: string) => {
    const rel = relations.find(
      (r) => r.type === 'precedes' && r.fromTaskId === predId && r.toTaskId === task.id,
    );
    if (rel) await store.deleteRelation(rel.id);
    await reload();
  };
  const linkSuccessor = async (sid: string) => {
    await store.createRelation({ fromTaskId: task.id, toTaskId: sid, type: 'precedes' });
    await reload();
  };
  const unlinkSuccessor = async (sid: string) => {
    const rel = relations.find(
      (r) => r.type === 'precedes' && r.fromTaskId === task.id && r.toTaskId === sid,
    );
    if (rel) await store.deleteRelation(rel.id);
    await reload();
  };

  return (
    <aside
      ref={asideRef}
      data-task-detail
      className="@container absolute inset-y-0 right-0 z-40 border-l border-[var(--color-border)] bg-[var(--color-bg)] flex flex-col shadow-2xl"
      style={{
        width: `${panelRatio * 100}%`,
        minWidth: `min(${PANEL_WIDTH_MIN_PX}px, 100%)`,
      }}
    >
      {/* Resize handle: a 6px-wide invisible strip straddling the left edge,
       *  with a hairline that fades in on hover. Drag left to widen, right
       *  to narrow. Clamps to [PANEL_WIDTH_MIN_PX, PANEL_RATIO_MAX × main]. */}
      <div
        onPointerDown={onResizePointerDown}
        onPointerMove={onResizePointerMove}
        onPointerUp={onResizePointerUp}
        onPointerCancel={onResizePointerUp}
        className="absolute top-0 bottom-0 -left-1 w-2 cursor-ew-resize z-50 group select-none"
        {...tip(t('detail.resizeHandle'))}
      >
        <div className="absolute top-0 bottom-0 left-1/2 -translate-x-1/2 w-px bg-transparent group-hover:bg-[var(--color-accent)] transition-colors" />
      </div>

      {/* Top bar — Notion-style peek chrome: a "«"-style collapse arrow on the
       *  left to dismiss the panel, and a "…" menu on the right that holds the
       *  History timeline. */}
      <div className="flex items-center justify-between px-2 py-1.5">
        <button
          onClick={onClose}
          className="flex h-7 w-7 items-center justify-center rounded text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
          {...tip(t('detail.collapse'))}
        >
          <ChevronsRight size={ICON.xl} />
        </button>
        <div className="flex items-center gap-1">
          {/* Pick up / put down. Labelled rather than icon-only: this is the
           *  place you're deciding what the next few days are for, so the
           *  action reads as a sentence, and its lit state tells you at a
           *  glance whether this task is already on your back. */}
          {onToggleStack &&
            (() => {
              // Three states — see `taskMenuEntries`. On the stack through an
              // ancestor there is nothing to toggle, so the control becomes a
              // read-only marker instead of a button that would quietly take a
              // whole subtree down with it.
              const member = stackMemberOf?.(task.id);
              const isMember = member === task.id;
              const viaParent = member !== undefined && !isMember;
              if (viaParent) {
                return (
                  <span
                    className="flex h-7 items-center gap-1.5 rounded px-2 text-label text-[var(--color-accent)]/70"
                    {...tip(t('stack.viaParentTip'))}
                  >
                    <ArrowUpFromLine size={ICON.md} strokeWidth={3.2} />
                    {t('stack.viaParent')}
                  </span>
                );
              }
              return (
                <button
                  onClick={() => onToggleStack(task.id)}
                  className={clsx(
                    'flex h-7 items-center gap-1.5 rounded px-2 text-label transition-colors',
                    isMember
                      ? 'text-[var(--color-accent)] hover:bg-[var(--color-bg-hover)]'
                      : 'text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]',
                  )}
                  {...tip(t(isMember ? 'stack.dropTip' : 'stack.pushTip'))}
                >
                  {isMember ? (
                    <ArrowUpFromLine size={ICON.md} strokeWidth={3.2} />
                  ) : (
                    <ArrowDownToLine size={ICON.md} strokeWidth={3.2} />
                  )}
                  {t(isMember ? 'stack.drop' : 'stack.push')}
                </button>
              );
            })()}
          {(today.ids.has(task.id) || !isOutOfPlay(task)) && (
            <button
              onClick={() => today.toggle(task.id)}
              aria-label={t(today.ids.has(task.id) ? 'today.remove' : 'today.add')}
              aria-pressed={today.ids.has(task.id)}
              className={clsx(
                'flex h-7 w-7 shrink-0 items-center justify-center rounded transition-colors hover:bg-[var(--color-bg-hover)] disabled:opacity-40',
                today.ids.has(task.id) ? 'text-[var(--color-accent)]' : 'text-[var(--color-fg-dim)] hover:text-[var(--color-fg)]',
              )}
              {...tip(t(today.ids.has(task.id) ? 'today.remove' : 'today.add'))}
            >
              <CalendarCheck size={ICON.lg} />
            </button>
          )}
          <button
            onClick={() => onToggleArchive(task.id)}
            aria-label={t(task.archivedAt !== undefined ? 'archive.restore' : 'archive.archive')}
            className={clsx(
              'flex h-7 items-center gap-1.5 whitespace-nowrap rounded px-2 text-label transition-colors hover:bg-[var(--color-bg-hover)]',
              task.archivedAt !== undefined
                ? 'text-[var(--color-accent)]'
                : 'text-[var(--color-fg-dim)] hover:text-[var(--color-fg)]',
            )}
            {...tip(task.archivedAt !== undefined ? t('archive.stateTip') : undefined)}
          >
            <Archive size={ICON.md} />
            {t(task.archivedAt !== undefined ? 'archive.state' : 'archive.archive')}
          </button>
          {/* Start/stop timer — same icon-only control as the table rows,
           *  sitting just left of the "…" menu. The live countdown lives in
           *  the floating timer widget, so we deliberately keep this a bare
           *  toggle with no inline elapsed text. */}
          <TimerCell
            taskId={task.id}
            isActive={activeTimerTaskId === task.id}
            onStart={onStartTimer}
            onStop={onStopTimer}
          />
          <div className="relative" ref={menuRef}>
            <button
              onClick={() => setMenuOpen((o) => !o)}
              className={clsx(
                'flex h-7 w-7 items-center justify-center rounded transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]',
                menuOpen ? 'text-[var(--color-fg)]' : 'text-[var(--color-fg-dim)]',
              )}
              data-detail-menu
              {...tip(t('detail.menu'))}
            >
              <MoreHorizontal size={ICON.xl} />
            </button>
            {menuOpen && (
              <DropPanel align="end" className="w-[320px] rounded-md border border-[var(--color-border)] bg-[var(--color-bg-elev)] p-3 shadow-xl">
                <div className="mb-2 text-label font-medium text-[var(--color-fg-dim)]">
                  {t(F.history.labelKey)}
                </div>
                <HistoryList estimates={estimates} delays={delays} timeBlocks={timeBlocks} />
              </DropPanel>
            )}
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto pb-4 pl-[3.25rem] pr-4 @max-[21rem]:pr-2">
        {/* Everything on the page starts on one line, the notes included; what
         *  belongs beside it (the state here, a block's handle there) hangs in
         *  the margin to the left. Textarea so long titles wrap and grow. */}
        <div className="note-title look-title relative mt-2">
          <span className="absolute right-full mr-2">
            <StatusBadge status={task.status} size="0.5em" />
          </span>
          <textarea
            value={titleDraft}
            rows={1}
            placeholder={t('detail.titlePlaceholder')}
            onChange={(e) => {
              const v = e.target.value;
              setTitleDraft(v);
              void store.updateTask(task.id, { title: v });
            }}
            onBlur={() => void reload()}
            onKeyDown={(e) => {
              // Enter shouldn't insert a newline into a title — commit + blur.
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault();
                (e.target as HTMLTextAreaElement).blur();
              }
            }}
            className="note-title-input"
          />
        </div>
        <dl className="mt-3 grid grid-cols-[clamp(7.25rem,34%,9.5rem)_minmax(0,1fr)] gap-x-1 text-body">
          <Prop icon={Flag} label={t('today.doneWhen')}>
            <DoneWhenInput
              key={`${task.id}:${task.doneWhen ?? ''}`}
              value={task.doneWhen ?? ''}
              placeholder={t('detail.empty')}
              className="min-h-[1.875rem] flex-1 rounded border border-transparent px-2 py-1 hover:bg-[var(--color-bg-hover)] focus:bg-[var(--color-bg-hover)]"
              onCommit={async (v) => {
                await store.updateTask(task.id, { doneWhen: v || undefined });
                await reload();
              }}
            />
            {task.auto?.doneWhen && task.doneWhen && <FilledMark />}
          </Prop>
          <Prop field={F.status}>
            <StatusPicker
              value={task.status}
              size="md"
              onChange={async (next) => {
                const patch: Partial<Task> = { status: next };
                // completedAt = the *last* moment Status flipped to Done.
                // Clearing on any non-done transition lets a subsequent Done
                // overwrite it again, matching the user's mental model.
                if (next === 'done') patch.completedAt = Date.now();
                if (next !== 'done' && task.completedAt) patch.completedAt = undefined;
                await store.updateTask(task.id, patch);
                await reload();
              }}
            />
          </Prop>
          <Prop field={F.type}>
            <TypePicker
              value={task.type}
              size="md"
              onChange={async (next) => {
                await store.updateTask(task.id, { type: next });
                await reload();
              }}
            />
          </Prop>
          <Prop field={F.estimate}>
            {/* Same as the table's Estimate cell: the displayed value is the
             *  rolled-up estimate (own + sub-tasks); click it to edit this
             *  task's *own* estimate. Uncontrolled input saves on blur / Enter
             *  so we don't record one history row per keystroke. */}
            {editingEstimate ? (
              <input
                key={task.id + ':' + (task.estimateMinutes ?? '')}
                autoFocus
                inputMode="decimal"
                placeholder={t('common.minutes')}
                defaultValue={task.estimateMinutes ?? ''}
                onBlur={async (e) => {
                  setEditingEstimate(false);
                  const raw = e.target.value.trim();
                  const v = raw === '' ? undefined : Math.max(0, Number(raw));
                  if (Number.isNaN(v)) return;
                  if (v === task.estimateMinutes) return;
                  await store.updateTask(task.id, { estimateMinutes: v });
                  // Clearing is logged too, as a 0 — see `lib/estimateHistory`.
                  // A campaign that closed while this task was unestimated has
                  // to keep reading that way, and only a recorded clear can say
                  // so.
                  await store.recordEstimate({
                    taskId: task.id,
                    estimateMinutes: v ?? 0,
                    source: 'manual',
                  });
                  await reload();
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) (e.target as HTMLInputElement).blur();
                  if (e.key === 'Escape') {
                    (e.target as HTMLInputElement).value = String(task.estimateMinutes ?? '');
                    (e.target as HTMLInputElement).blur();
                  }
                }}
                className="h-[1.875rem] w-28 rounded border border-transparent bg-[var(--color-bg-hover)] px-2 text-body outline-none"
              />
            ) : (
              <button
                onClick={() => setEditingEstimate(true)}
                {...tip(hasChildrenEstimate ? t('detail.estimateRollup') : t('table.dblEdit'))}
                className={clsx(VALUE, 'text-left tabular-nums hover:bg-[var(--color-bg-hover)]')}
              >
                {rolledUpEstimateMin > 0 ? (
                  <>
                    {formatDurationMin(rolledUpEstimateMin)}
                    {hasChildrenEstimate && (
                      <span className="ml-1 text-[var(--color-fg-dim)]">∑</span>
                    )}
                  </>
                ) : (
                  <Unset />
                )}
              </button>
            )}
            {task.estimateWas !== undefined && task.estimateWas !== task.estimateMinutes && !editingEstimate && (
              <span data-estimate-was className="whitespace-nowrap text-body tabular-nums text-[var(--color-fg-dim)]" {...tip(t('detail.estimateWas.tip'))}>
                {t('detail.estimateWas', { d: formatDurationMin(task.estimateWas) })}
              </span>
            )}
            {/* The estimate as a range, from the user's own spread (2.2): what
             *  it usually takes, and what nine in ten finish within. */}
            {!editingEstimate && rolledUpEstimateMin > 0 && !isTerminalStatus(task.status) && (
              <span
                className="order-last basis-full whitespace-nowrap px-2 pb-1 text-body tabular-nums text-[var(--color-fg-dim)] @md:order-none @md:basis-auto @md:px-0 @md:pb-0"
                {...tip(
                  `${t('detail.range', { a: formatDurationMin(range.p50), b: formatDurationMin(range.p90) })} ${
                    spread.sampleCount ? t('detail.rangeMine', { n: spread.sampleCount }) : t('detail.rangeDefault')
                  }`,
                )}
              >
                ≈{formatDurationMin(range.p50)}–{formatDurationMin(range.p90)}
              </span>
            )}
            {task.auto?.estimate && !hasChildrenEstimate && task.estimateMinutes !== undefined && <FilledMark />}
            <AIEstimateButton
              // Keyed on the selected task so in-flight `busy` / `proposal` /
              // `error` state from another task can't leak when the user
              // switches the detail panel to a new task (which happens
              // without unmounting in the graph view's panel).
              key={task.id}
              task={task}
              allTasks={allTasks}
              index={index}
              ownElapsedByTaskId={ownElapsedByTaskId}
              onApplied={reload}
            />
          </Prop>
          <Prop field={F.actual}>
            {rolledUpElapsedMs > 0 || liveStartedAt !== null ? (
              <ActualValue
                baseMs={rolledUpElapsedMs}
                liveStartedAt={liveStartedAt}
                showRollupMark={hasChildrenElapsed}
                rollupTitle={hasChildrenElapsed ? t('detail.actualRollup') : undefined}
              />
            ) : (
              <span className={VALUE}><Unset /></span>
            )}
          </Prop>
          <Prop field={F.deadline}>
            <DateTimePicker
              size="md"
              value={task.deadline}
              placeholder={t('detail.empty')}
              onChange={async (next) => {
                if (next !== undefined && task.deadline !== undefined && task.deadline !== next) {
                  await store.recordDelay({
                    taskId: task.id,
                    previousDeadline: task.deadline,
                    newDeadline: next,
                  });
                }
                await store.updateTask(task.id, { deadline: next });
                await reload();
              }}
            />
            {task.deadline !== undefined && !isOutOfPlay(task) && dateLocked(task) && (
              <span
                tabIndex={0}
                data-deadline-kind="locked"
                {...tip(t('deadline.locked.tip'))}
                className="inline-flex h-[1.875rem] items-center gap-1 whitespace-nowrap rounded px-2 text-label text-[var(--color-fg-dim)]"
              >
                <Lock size={ICON.sm} />
                {t('deadline.fixed')}
              </span>
            )}
            {task.deadline !== undefined && !isOutOfPlay(task) && !dateLocked(task) && (
              <button
                data-deadline-kind={task.auto?.deadline ? 'planned' : 'fixed'}
                onClick={async () => {
                  await store.updateTask(task.id, { auto: { ...task.auto, deadline: !task.auto?.deadline } });
                  await reload();
                }}
                {...tip(t(task.auto?.deadline ? 'deadline.planned.tip' : 'deadline.fixed.tip'))}
                aria-label={t(task.auto?.deadline ? 'deadline.planned' : 'deadline.fixed')}
                className="inline-flex h-[1.875rem] items-center gap-1 whitespace-nowrap rounded px-2 text-label text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
              >
                {task.auto?.deadline ? <CalendarSync size={ICON.sm} /> : <Lock size={ICON.sm} />}
                {t(task.auto?.deadline ? 'deadline.planned' : 'deadline.fixed')}
              </button>
            )}
            {task.deadline !== undefined && !isOutOfPlay(task) && <AddToCalendar task={task} />}
          </Prop>
          {task.planStartAt !== undefined && (
            <Prop field={F.planStart}>
              <DateTimePicker
                size="md"
                value={task.planStartAt}
                placeholder={t('detail.empty')}
                onChange={async (next) => {
                  await store.updateTask(task.id, { planStartAt: next });
                  await reload();
                }}
              />
            </Prop>
          )}
          <Prop field={F.startedAt}>
            <span className={clsx(VALUE, 'tabular-nums')}>
              {startedAt !== null
                ? format(startedAt, 'yyyy-MM-dd HH:mm')
                : <Unset />}
            </span>
          </Prop>
          <Prop field={F.completedAt}>
            <span className={clsx(VALUE, 'tabular-nums')}>
              {task.completedAt
                ? format(task.completedAt, 'yyyy-MM-dd HH:mm')
                : <Unset />}
            </span>
          </Prop>
          <Prop field={F.createdAt}>
            <span className={clsx(VALUE, 'tabular-nums')}>
              {format(task.createdAt, 'yyyy-MM-dd HH:mm')}
            </span>
          </Prop>
          <OwnNotes taskId={task.id} />
          <Prop icon={FolderGit2} label={t('project.label')}>
            <ProjectInput
              key={`${task.id}:${task.project ?? ''}`}
              value={task.project ?? ''}
              inherited={parent && projectOf(parent.id, new Map(allTasks.map((x) => [x.id, x])), index)}
              known={projectNames(allTasks)}
              onCommit={async (v) => {
                await store.updateTask(task.id, { project: v || undefined });
                await reload();
              }}
            />
            {task.auto?.project && task.project && <FilledMark />}
          </Prop>
          <Prop icon={CornerLeftUp} label={t(F.parent.labelKey)}>
            <RelationCell
              linked={parent ? [parent] : []}
              allTasks={allTasks}
              excludeIds={parentExcludes}
              onLink={(pid) => setParent(pid)}
              onUnlink={() => setParent(null)}
              onCreate={async (title) => {
                const created = await store.createTask({ title, status: 'todo' });
                await setParent(created.id);
              }}
              onSelectTask={onSelectTask}
              multi={false}
              variant="property"
              placeholder={t('detail.parentPlaceholder')}
            />
          </Prop>
          <Prop icon={ListTree} label={t(F.subItems.labelKey)}>
            <RelationCell
              linked={children}
              allTasks={allTasks}
              excludeIds={subItemExcludes}
              onLink={(cid) => linkChild(cid)}
              onUnlink={(cid) => unlinkChild(cid)}
              onCreate={async (title) => {
                const created = await store.createTask({ title, status: 'todo' });
                await linkChild(created.id);
              }}
              onSelectTask={onSelectTask}
              variant="property"
              placeholder={t('detail.subItemPlaceholder')}
            />
          </Prop>
          <Prop icon={ArrowLeftToLine} label={t(F.predecessor.labelKey)}>
            <RelationCell
              linked={predecessors}
              allTasks={allTasks}
              excludeIds={predExcludes}
              onLink={(pid) => linkPredecessor(pid)}
              onUnlink={(pid) => unlinkPredecessor(pid)}
              onCreate={async (title) => {
                const created = await store.createTask({ title, status: 'todo' });
                await linkPredecessor(created.id);
              }}
              onSelectTask={onSelectTask}
              variant="property"
              placeholder={t('detail.predPlaceholder')}
            />
          </Prop>
          <Prop icon={ArrowRightToLine} label={t(F.successor.labelKey)}>
            <RelationCell
              linked={successors}
              allTasks={allTasks}
              excludeIds={succExcludes}
              onLink={(sid) => linkSuccessor(sid)}
              onUnlink={(sid) => unlinkSuccessor(sid)}
              onCreate={async (title) => {
                const created = await store.createTask({ title, status: 'todo' });
                await linkSuccessor(created.id);
              }}
              onSelectTask={onSelectTask}
              variant="property"
              placeholder={t('detail.succPlaceholder')}
            />
          </Prop>
        </dl>

        {/* A goal: how far along, in hours — and when it won't make it, the
         *  three ways out, one tap each (docs/ai-agent.md C3). */}
        {goalProgress && !isTerminalStatus(task.status) && (
          <div className="mt-4 space-y-2 rounded-md bg-[var(--color-bg-hover)]/60 px-3 py-2.5 text-body">
            <div className="flex items-center gap-2">
              <span className="text-[var(--color-fg-dim)]">
                {t('detail.goalProgress', {
                  a: formatDurationMin(Math.round(goalProgress.done)),
                  b: formatDurationMin(Math.round(goalProgress.est)),
                })}
              </span>
              <span className="ml-auto tabular-nums">{Math.round((goalProgress.done / goalProgress.est) * 100)}%</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-[var(--color-border)]/50">
              <div
                className="h-full rounded-full bg-[var(--color-accent)]"
                style={{ width: `${Math.round((goalProgress.done / goalProgress.est) * 100)}%` }}
              />
            </div>
            {onAskAgent && !isOutOfPlay(task) &&
              (task.goalFeasibility?.verdict === 'tight' ||
                task.goalFeasibility?.verdict === 'overdue' ||
                (task.deadline !== undefined && task.deadline < Date.now())) && (
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  <span className="text-[var(--color-fg-dim)]">{t('detail.wayOut.title')}</span>
                  {(['more', 'later', 'cut'] as const).map((k) => (
                    <button
                      key={k}
                      onClick={() =>
                        onAskAgent(
                          t(k === 'more' ? 'agent.ask.goalMore' : k === 'later' ? 'agent.ask.goalLater' : 'agent.ask.goalCut', {
                            t: task.title,
                          }),
                        )
                      }
                      className="rounded-full border border-[var(--color-border)] px-2 py-0.5 hover:border-[var(--color-accent)]/60 hover:bg-[var(--color-bg-hover)]"
                    >
                      {t(`detail.wayOut.${k}`)}
                    </button>
                  ))}
                </div>
              )}
          </div>
        )}

        {/* Finished: a passive one-liner, never a popup (2.2 完成时结算问答) —
         *  "faster / about right / slower than you thought?", ignorable
         *  forever. The answer feeds the assistant's calibration. */}
        {task.status === 'done' && (task.estimateMinutes ?? 0) > 0 && (
          <CompletionNote task={task} onSaved={reload} />
        )}

        <hr className="my-5 border-[var(--color-border)]" />

        {/* The rest of the page is the note (src/blockmd). Stored as one Markdown
         *  string in `task.description`, which is what the assistant reads. */}
        <section aria-label={t(F.description.labelKey)}>
          <NotesEditor
            key={task.id}
            markdown={task.description ?? ''}
            placeholder={t('detail.descPlaceholder')}
            onWrite={(md) => store.updateTask(task.id, { description: md }).then(() => undefined)}
            onCommit={() => void reload()}
          />
        </section>
      </div>
    </aside>
  );
}

// — Sub-components ——————————————————————————————————————————————

function CompletionNote({ task, onSaved }: { task: Task; onSaved: () => Promise<void> | void }) {
  const t = useT();
  const cur = task.completionNote;
  const [why, setWhy] = useState(cur?.note ?? '');
  useEffect(() => setWhy(task.completionNote?.note ?? ''), [task.id, task.completionNote?.note]);
  const save = async (pace: NonNullable<Task['completionNote']>['pace'], note?: string) => {
    await store.updateTask(task.id, {
      completionNote: { pace, ...(note?.trim() ? { note: note.trim() } : {}), at: Date.now() },
    });
    await onSaved();
  };
  return (
    <div className="mt-4 flex flex-wrap items-center gap-1.5 text-body text-[var(--color-fg-dim)]">
      <span>{t('detail.completion.ask')}</span>
      {(['faster', 'asExpected', 'slower'] as const).map((p) => (
        <button
          key={p}
          onClick={() => void save(p, why)}
          className={clsx(
            'rounded-full border px-2 py-0.5 transition-colors',
            cur?.pace === p
              ? 'border-[var(--color-accent)] bg-[var(--color-accent)]/10 text-[var(--color-accent)]'
              : 'border-[var(--color-border)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]',
          )}
        >
          {t(`detail.completion.${p}`)}
        </button>
      ))}
      {cur && (
        <input
          value={why}
          onChange={(e) => setWhy(e.target.value)}
          onBlur={() => {
            if ((cur.note ?? '') !== why.trim()) void save(cur.pace, why);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) (e.target as HTMLInputElement).blur();
          }}
          placeholder={t('detail.completion.why')}
          className="min-w-[8rem] flex-1 rounded border border-transparent bg-transparent px-1 py-0.5 text-[var(--color-fg)] outline-none placeholder:text-[var(--color-fg-dim)] hover:border-[var(--color-border)] focus:border-[var(--color-accent)]"
        />
      )}
    </div>
  );
}

/** A property's value that is plain text. */
const VALUE = 'flex min-h-[1.875rem] items-center rounded border border-transparent px-2 text-body';

/** What the assistant has written down about this task (lib/agent/notebook.ts). */
function OwnNotes({ taskId }: { taskId: string }) {
  const t = useT();
  const mine = useNotebook().filter((e) => e.taskId === taskId && !e.doneAt);
  if (!mine.length) return null;
  return (
    <Prop icon={NotebookPen} label={t('assistant.notes.onTask')}>
      <ul data-own-notes className="min-w-0 space-y-1 px-2 py-1 text-body [overflow-wrap:anywhere]">
        {mine.map((e) => (
          <li key={e.id}>
            {e.text}
            {e.due && <span className="ml-1.5 whitespace-nowrap text-label tabular-nums text-[var(--color-fg-dim)]">{format(e.due, 'yyyy-MM-dd HH:mm')}</span>}
          </li>
        ))}
      </ul>
    </Prop>
  );
}

/** Beside a value the app filled in by itself. */
function FilledMark() {
  const t = useT();
  return (
    <span data-filled {...tip(t('detail.filled'))} className="inline-flex h-[1.875rem] shrink-0 items-center px-1 text-[var(--color-fg-dim)]">
      <WandSparkles size={ICON.sm} aria-label={t('detail.filled')} />
    </span>
  );
}

function Unset() {
  return <span className="text-[var(--color-fg-dim)]/75">{useT()('detail.empty')}</span>;
}

/** Actual-time value. Static when nothing relevant is running; when the timed
 *  task is this one (or a descendant), it delegates to a self-ticking child so
 *  ONLY this small span re-renders each second — the surrounding panel and the
 *  rest of the app stay idle (mirrors TimerDisplay; see useTimeBlocks note). */
function ActualValue({
  baseMs,
  liveStartedAt,
  showRollupMark,
  rollupTitle,
}: {
  baseMs: number;
  /** startedAt of the running block if it rolls up here, else null (static). */
  liveStartedAt: number | null;
  showRollupMark: boolean;
  rollupTitle: string | undefined;
}) {
  const mark = showRollupMark ? (
    <span className="ml-1 text-[var(--color-fg-dim)]">∑</span>
  ) : null;
  if (liveStartedAt === null) {
    return (
      <span className={clsx(VALUE, 'tabular-nums')} {...tip(rollupTitle)}>
        {formatDurationMs(baseMs)}
        {mark}
      </span>
    );
  }
  return <TickingActual baseMs={baseMs} startedAt={liveStartedAt} title={rollupTitle} mark={mark} />;
}

/** Mounted only while a relevant timer runs — its local `useNow` confines the
 *  1 Hz re-render to this span. `baseMs` already excludes the open block (its
 *  live portion is `now − startedAt`). */
function TickingActual({
  baseMs,
  startedAt,
  title,
  mark,
}: {
  baseMs: number;
  startedAt: number;
  title: string | undefined;
  mark: React.ReactNode;
}) {
  const now = useNow(1000);
  const liveMs = baseMs + Math.max(0, now - startedAt);
  return (
    <span className={clsx(VALUE, 'tabular-nums')} {...tip(title)}>
      {formatDurationMs(liveMs)}
      {mark}
    </span>
  );
}

/** One property: what it is on the left, its value on the right. */
function Prop({
  children,
  ...of
}: { children: React.ReactNode } & ({ field: FieldDef } | { icon: FieldDef['icon']; label: string })) {
  const t = useT();
  const { icon: Icon, label } = 'field' in of ? { icon: of.field.icon, label: t(of.field.labelKey) } : of;
  return (
    <>
      <dt className="flex h-[1.875rem] min-w-0 items-center gap-1.5 text-[var(--color-fg-dim)]">
        <span className="shrink-0">
          <Icon size={ICON.lg} />
        </span>
        <span className="truncate">{label}</span>
      </dt>
      <dd className="flex min-w-0 flex-wrap items-center">{children}</dd>
    </>
  );
}

function HistoryList({
  estimates,
  delays,
  timeBlocks,
}: {
  estimates: EstimateRecord[];
  delays: DelayRecord[];
  timeBlocks: TimeBlock[];
}) {
  const t = useT();
  const { locale } = useDateFmt();
  const events = useMemo(() => {
    const all: Array<{ at: number; node: React.ReactNode; key: string }> = [];
    for (const e of estimates) {
      all.push({
        at: e.createdAt,
        key: 'e' + e.id,
        node: (
          <span>
            {e.source === 'ai' ? t('detail.history.aiEstimate') : t('detail.history.manualEstimate')}{' '}
            <span className="text-[var(--color-fg)]">{formatDurationMin(e.estimateMinutes)}</span>
            {e.rationale && (
              <span className="text-[var(--color-fg-dim)] italic"> · {e.rationale}</span>
            )}
          </span>
        ),
      });
    }
    for (const d of delays) {
      all.push({
        at: d.createdAt,
        key: 'd' + d.id,
        node: (
          <span>
            {t('detail.history.reschedule')}{' '}
            <span className="text-[var(--color-fg)]">
              {format(d.newDeadline, 'MM-dd HH:mm')}
            </span>
            <span className="text-[var(--color-fg-dim)]">
              {t('detail.history.rescheduleFrom', {
                from: format(d.previousDeadline, 'MM-dd HH:mm'),
              })}
            </span>
            {d.reason && <span className="text-[var(--color-fg-dim)]"> · {d.reason}</span>}
          </span>
        ),
      });
    }
    for (const b of timeBlocks) {
      all.push({
        at: b.startedAt,
        key: 'b' + b.id,
        node: (
          <span>
            {t('detail.history.execute', { start: format(b.startedAt, 'MM-dd HH:mm') })}
            {b.endedAt
              ? ` → ${format(b.endedAt, 'HH:mm')} (${formatDurationMs(b.endedAt - b.startedAt)})`
              : ` · ${t('common.inProgress')}`}
          </span>
        ),
      });
    }
    return all.sort((a, b) => b.at - a.at);
  }, [estimates, delays, timeBlocks, t]);

  if (events.length === 0) {
    return <div className="text-label text-[var(--color-fg-dim)]">{t('detail.history.empty')}</div>;
  }
  return (
    <ol className="space-y-1 text-label">
      {events.map((ev) => (
        <li key={ev.key} className="flex items-baseline gap-2 text-[var(--color-fg-dim)]">
          <span className="w-20 shrink-0 text-micro">
            {formatDistanceToNow(ev.at, { addSuffix: true, locale })}
          </span>
          <span>{ev.node}</span>
        </li>
      ))}
    </ol>
  );
}


function AIEstimateButton({
  task,
  allTasks,
  index,
  ownElapsedByTaskId,
  onApplied,
}: {
  task: Task;
  allTasks: Task[];
  index: TaskTreeIndex;
  ownElapsedByTaskId: Map<string, number>;
  onApplied: () => Promise<void> | void;
}) {
  const t = useT();
  const { options: typeOptions } = useTaskTypes();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [proposal, setProposal] = useState<{
    ops: ChangeOp[];
    text: string;
    status: 'accepted' | 'rejected' | null;
    /** Token cost of the agent run that produced this proposal. */
    usage?: TokenUsage;
  } | null>(null);
  useAiSource();
  const available = aiProvider.isAvailable();

  // The estimate now runs through the agent: it walks the task's neighbourhood
  // (parents / children / predecessors / successors) and proposes an estimate
  // for every involved task, which the user reviews before anything is written.
  const run = async () => {
    if (busy) return;
    setError(null);
    setProposal(null);
    setBusy(true);
    try {
      // Lifetime/recent global bias + the per-type acceleration block —
      // glued together so the agent sees one calibration block but reads
      // both the "are they a chronic under/overestimator?" and the "is
      // their Grind speeding up while Forge stalls?" signal.
      const accelRows = computeAccelerationByType({
        allTasks,
        index,
        ownElapsedByTaskId,
      });
      const typeLabel = (id?: string) => typeOptions.find((o) => o.id === id)?.label;
      const accelText = formatTypeAcceleration(accelRows, typeLabel);
      const calibration = [
        formatCalibration(buildEstimateContext({ task, allTasks, index, ownElapsedByTaskId })),
        accelText,
      ]
        .filter(Boolean)
        .join('\n\n');
      const { ops, text, usage } = await proposeNeighborhoodEstimates({
        provider: aiProvider,
        task,
        tasks: allTasks,
        index,
        typeOptions,
        calibration,
      });
      if (ops.length === 0) {
        setError(t('detail.ai.noProposal'));
      } else {
        setProposal({ ops, text, status: null, usage });
      }
    } catch (e) {
      setError(aiErrorText(t, e));
    } finally {
      setBusy(false);
    }
  };

  const apply = async (ops: ChangeOp[]) => {
    setBusy(true);
    try {
      await applyChangeSet(ops);
      await onApplied();
      setProposal((p) => (p ? { ...p, status: 'accepted' } : p));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button
        onClick={run}
        disabled={!available || busy}
        className={clsx(
          'inline-flex h-[1.875rem] items-center gap-1 whitespace-nowrap rounded px-1.5 text-label transition-colors',
          available
            ? 'text-[var(--color-accent)] hover:bg-[var(--color-bg-hover)] disabled:opacity-50'
            : 'cursor-not-allowed text-[var(--color-fg-dim)]/75',
        )}
        {...tip(available ? t('detail.ai.titleAvailable') : t('detail.ai.titleUnavailable'))}
      >
        {busy ? <Loader2 size={ICON.md} className="animate-spin" /> : <Sparkles size={ICON.md} />}
        {t('detail.ai.button')}
      </button>
      {(proposal || error) && (
        <div className="my-1 flex w-full min-w-0 flex-col items-start gap-1.5 px-2">
          {proposal?.text && proposal.status !== 'rejected' && (
            <div className="markdown-body w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-elev)]/60 px-3 py-2 text-label leading-relaxed text-[var(--color-fg)]">
              <ReactMarkdown
                remarkPlugins={[remarkGfm, remarkMath]}
                rehypePlugins={[rehypeKatex]}
                components={{ a: MarkdownLink }}
              >
                {normaliseDisplayMath(proposal.text)}
              </ReactMarkdown>
              {proposal.usage && (
                <div
                  className="mt-1.5 inline-flex items-center gap-1 rounded border border-[var(--color-border)] bg-[var(--color-bg)] px-1.5 py-0.5 text-micro text-[var(--color-fg-dim)] tabular-nums"
                  {...tip(tokensBreakdown(t, proposal.usage))}
                >
                  {t('agent.tokensChip', { n: formatTokens(proposal.usage.total) })}
                </div>
              )}
            </div>
          )}
          {proposal && !proposal.text && proposal.usage && proposal.status !== 'rejected' && (
            <div
              className="inline-flex items-center gap-1 rounded border border-[var(--color-border)] bg-[var(--color-bg)] px-1.5 py-0.5 text-micro text-[var(--color-fg-dim)] tabular-nums"
              {...tip(tokensBreakdown(t, proposal.usage))}
            >
              {t('agent.tokensChip', { n: formatTokens(proposal.usage.total) })}
            </div>
          )}
          {proposal && (
            <ChangeSetReview
              ops={proposal.ops}
              tasks={allTasks}
              applied={proposal.status}
              busy={busy}
              onApply={apply}
              onReject={() => setProposal((p) => (p ? { ...p, status: 'rejected' } : p))}
            />
          )}
          {error && (
            <div className="text-label text-[var(--color-blocked-text)]">
              {error}
            </div>
          )}
        </div>
      )}
    </>
  );
}
