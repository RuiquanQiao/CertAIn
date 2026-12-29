import { useEffect, useMemo, useRef, useState } from 'react';
import { format, formatDistanceToNow } from 'date-fns';
import {
  Archive,
  CalendarCheck,
  ArrowDownToLine,
  ArrowUpFromLine,
  ChevronsRight,
  Code,
  Copy,
  GripVertical,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  Lightbulb,
  List,
  ListChecks,
  ListOrdered,
  Loader2,
  Minus,
  MoreHorizontal,
  Plus,
  Quote,
  Replace,
  Sparkles,
  Trash2,
  Type as TypeIcon,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import clsx from 'clsx';
import { nanoid } from 'nanoid';
import ReactMarkdown from 'react-markdown';
import type { TodayControl } from '@/hooks/useToday';
import { DoneWhenInput } from './views/TaskTodayView';
import { MarkdownLink } from './MarkdownLink';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { normaliseDisplayMath } from '@/lib/markdownMath';
import {
  INDENT_PX,
  MAX_INDENT,
  isEmptyListItem,
  leadingMarkerLen,
  listContinuation,
  parseBlocks,
  parseEditableMarker,
  pasteIntoBlock,
  serializeBlocks,
  stripBlockMarker,
  toggleCheckboxText,
  type Block,
} from '@/lib/noteBlocks';
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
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
import { F } from '@/lib/taskFields';
import { useT } from '@/lib/i18n';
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
  // the layout skips it). See docs/relation-graph.md.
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
  // A goal's intrinsic progress, the swimlane's way (docs/ai-agent.md 2.3).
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
    // the node afresh (docs/relation-graph.md P4). Without this the container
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
      className="absolute inset-y-0 right-0 z-40 border-l border-[var(--color-border)] bg-[var(--color-bg-elev)] flex flex-col shadow-2xl"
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
          <ChevronsRight size={18} />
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
                    <ArrowUpFromLine size={14} strokeWidth={3.2} />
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
                    <ArrowUpFromLine size={14} strokeWidth={3.2} />
                  ) : (
                    <ArrowDownToLine size={14} strokeWidth={3.2} />
                  )}
                  {t(isMember ? 'stack.drop' : 'stack.push')}
                </button>
              );
            })()}
          {(today.ids.has(task.id) || !isOutOfPlay(task)) && (
            <button
              onClick={() => today.toggle(task.id)}
              disabled={!today.ids.has(task.id) && today.full}
              aria-label={t(today.ids.has(task.id) ? 'today.remove' : 'today.add')}
              aria-pressed={today.ids.has(task.id)}
              className={clsx(
                'flex h-7 w-7 shrink-0 items-center justify-center rounded transition-colors hover:bg-[var(--color-bg-hover)] disabled:opacity-40',
                today.ids.has(task.id) ? 'text-[var(--color-accent)]' : 'text-[var(--color-fg-dim)] hover:text-[var(--color-fg)]',
              )}
              {...tip(t(today.ids.has(task.id) ? 'today.remove' : today.full ? 'today.full' : 'today.add'))}
            >
              <CalendarCheck size={15} />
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
            <Archive size={14} />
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
              {...tip(t('detail.menu'))}
            >
              <MoreHorizontal size={18} />
            </button>
            {menuOpen && (
              <DropPanel align="end" className="w-[320px] rounded-md border border-[var(--color-border)] bg-[var(--color-bg-elev)] p-3 shadow-xl">
                <div className="mb-2 text-caption uppercase tracking-wide text-[var(--color-fg-dim)]">
                  {t(F.history.labelKey)}
                </div>
                <HistoryList estimates={estimates} delays={delays} timeBlocks={timeBlocks} />
              </DropPanel>
            )}
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-auto px-4 pb-4 space-y-5">
        {/* Title — big, bold, sitting at the top of the content like a Notion
         *  page heading. Small status dot at the left edge keeps the at-a-glance
         *  state. Textarea (not input) so long titles wrap and grow. */}
        <div className="flex items-start gap-2.5 pt-1">
          <span className="pt-[0.55rem]">
            <StatusBadge status={task.status} />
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
        <Field label={t('today.doneWhen')}>
          <DoneWhenInput
            key={`${task.id}:${task.doneWhen ?? ''}`}
            value={task.doneWhen ?? ''}
            onCommit={async (v) => {
              await store.updateTask(task.id, { doneWhen: v || undefined });
              await reload();
            }}
          />
        </Field>

        {/* Meta grid */}
        <Section>
          <Field label={t(F.status.labelKey)}>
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
          </Field>
          <Field label={t(F.type.labelKey)}>
            <TypePicker
              value={task.type}
              size="md"
              onChange={async (next) => {
                await store.updateTask(task.id, { type: next });
                await reload();
              }}
            />
          </Field>
          <Field label={t(F.estimate.labelKey)}>
            {/* Same as the table's Estimate cell: the displayed value is the
             *  rolled-up estimate (own + sub-tasks); click it to edit this
             *  task's *own* estimate. Uncontrolled input saves on blur / Enter
             *  so we don't record one history row per keystroke. */}
            {editingEstimate ? (
              <input
                key={task.id + ':' + (task.estimateMinutes ?? '')}
                autoFocus
                type="number"
                placeholder={t('common.minutes')}
                defaultValue={task.estimateMinutes ?? ''}
                onBlur={async (e) => {
                  setEditingEstimate(false);
                  const raw = e.target.value.trim();
                  const v = raw === '' ? undefined : Math.max(0, Number(raw));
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
                className="bg-transparent outline-none text-body w-24 border border-[var(--color-accent)] rounded px-1 py-0.5 -mx-1"
              />
            ) : (
              <span
                onClick={() => setEditingEstimate(true)}
                {...tip(hasChildrenEstimate ? t('detail.estimateRollup') : t('table.dblEdit'))}
                className="cursor-text text-body tabular-nums text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] rounded px-1 py-0.5 -mx-1"
              >
                {rolledUpEstimateMin > 0 ? (
                  <>
                    {formatDurationMin(rolledUpEstimateMin)}
                    {hasChildrenEstimate && (
                      <span className="text-micro text-[var(--color-fg-dim)]/70 ml-1">∑</span>
                    )}
                  </>
                ) : (
                  '—'
                )}
              </span>
            )}
            {/* The estimate as a range, from the user's own spread (2.2): what
             *  it usually takes, and what nine in ten finish within. */}
            {!editingEstimate && rolledUpEstimateMin > 0 && !isTerminalStatus(task.status) && (
              <span
                className="ml-1.5 whitespace-nowrap text-caption tabular-nums text-[var(--color-fg-dim)]/80"
                {...tip(
                  `${t('detail.range', { a: formatDurationMin(range.p50), b: formatDurationMin(range.p90) })} ${
                    spread.sampleCount ? t('detail.rangeMine', { n: spread.sampleCount }) : t('detail.rangeDefault')
                  }`,
                )}
              >
                ≈{formatDurationMin(range.p50)}–{formatDurationMin(range.p90)}
              </span>
            )}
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
          </Field>
          <Field label={t(F.actual.labelKey)}>
            {rolledUpElapsedMs > 0 || liveStartedAt !== null ? (
              <ActualValue
                baseMs={rolledUpElapsedMs}
                liveStartedAt={liveStartedAt}
                showRollupMark={hasChildrenElapsed}
                rollupTitle={hasChildrenElapsed ? t('detail.actualRollup') : undefined}
              />
            ) : (
              <span className="text-body text-[var(--color-fg-dim)]">—</span>
            )}
          </Field>
          <Field label={t(F.deadline.labelKey)}>
            <DateTimePicker
              size="md"
              value={task.deadline}
              placeholder={t('detail.unset')}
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
          </Field>
          <Field label={t(F.startedAt.labelKey)}>
            <span className="text-label text-[var(--color-fg-dim)]">
              {startedAt !== null
                ? format(startedAt, 'yyyy-MM-dd HH:mm')
                : t('deadline.empty')}
            </span>
          </Field>
          <Field label={t(F.completedAt.labelKey)}>
            <span className="text-label text-[var(--color-fg-dim)]">
              {task.completedAt
                ? format(task.completedAt, 'yyyy-MM-dd HH:mm')
                : t('deadline.notCompleted')}
            </span>
          </Field>
          <Field label={t(F.createdAt.labelKey)}>
            <span className="text-label text-[var(--color-fg-dim)]">
              {format(task.createdAt, 'yyyy-MM-dd HH:mm')}
            </span>
          </Field>
        </Section>

        {/* A goal: how far along, in hours — and when it won't make it, the
         *  three ways out, one tap each (docs/ai-agent.md 2.3). */}
        {goalProgress && !isTerminalStatus(task.status) && (
          <div className="space-y-1.5 rounded-md border border-[var(--color-border)] px-3 py-2 text-label">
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
            {onAskAgent &&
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

        {/* Parent (single) */}
        <SectionHeader count={parent ? 1 : 0}>{t(F.parent.labelKey)}</SectionHeader>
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
          alwaysShowAdd
          placeholder={t('detail.parentPlaceholder')}
        />

        {/* Subtasks (multi) */}
        <SectionHeader count={childIds.length}>{t(F.subItems.labelKey)}</SectionHeader>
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
          alwaysShowAdd
          placeholder={t('detail.subItemPlaceholder')}
        />

        {/* Predecessors (multi) */}
        <SectionHeader count={predecessorIds.length}>{t(F.predecessor.labelKey)}</SectionHeader>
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
          alwaysShowAdd
          placeholder={t('detail.predPlaceholder')}
        />

        {/* Successors (multi) */}
        <SectionHeader count={successorIds.length}>{t(F.successor.labelKey)}</SectionHeader>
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
          alwaysShowAdd
          placeholder={t('detail.succPlaceholder')}
        />

        {/* Notes — a Notion-style block editor. Each line/paragraph is a
         *  draggable block with a "+" and a six-dot handle in the left gutter;
         *  blocks render as Markdown when idle and become a borderless textarea
         *  on click. Storage stays a single Markdown string in
         *  `task.description`, so the AI agent and every other reader are
         *  unaffected. */}
        <SectionHeader>{t(F.description.labelKey)}</SectionHeader>
        <NotesEditor
          key={task.id}
          initialMarkdown={task.description ?? ''}
          placeholder={t('detail.descPlaceholder')}
          onWrite={(md) => void store.updateTask(task.id, { description: md })}
          onCommit={reload}
        />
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
    <div className="flex flex-wrap items-center gap-1.5 text-label text-[var(--color-fg-dim)]">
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

function Section({ children }: { children: React.ReactNode }) {
  return <dl className="grid grid-cols-[80px_minmax(0,1fr)] gap-y-1.5 gap-x-3 text-body">{children}</dl>;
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
    <span className="text-micro text-[var(--color-fg-dim)]/70 ml-1">∑</span>
  ) : null;
  if (liveStartedAt === null) {
    return (
      <span className="tabular-nums text-body text-[var(--color-fg-dim)]" {...tip(rollupTitle)}>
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
    <span className="tabular-nums text-body text-[var(--color-fg-dim)]" {...tip(title)}>
      {formatDurationMs(liveMs)}
      {mark}
    </span>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-[var(--color-fg-dim)] text-label pt-1">{label}</dt>
      <dd className="flex min-w-0 flex-wrap items-center">{children}</dd>
    </>
  );
}

function SectionHeader({ children, count }: { children: React.ReactNode; count?: number }) {
  return (
    <div className="flex items-center gap-1.5 text-caption uppercase tracking-wide text-[var(--color-fg-dim)] mt-1 mb-1.5">
      <span>{children}</span>
      {count !== undefined && count > 0 && (
        <span className="px-1 rounded bg-[var(--color-bg-hover)] text-micro">{count}</span>
      )}
    </div>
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
              ? ` → ${format(b.endedAt, 'HH:mm')} (${Math.round((b.endedAt - b.startedAt) / 60000)}m)`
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
            {formatDistanceToNow(ev.at, { addSuffix: true })}
          </span>
          <span>{ev.node}</span>
        </li>
      ))}
    </ol>
  );
}


// — Notes: Notion-style block editor ——————————————————————————————————
//
// The notes field is stored as a single Markdown string (`task.description`)
// so the AI agent and every other reader stay untouched. The editor only
// *projects* that string into editable blocks; the projection itself (parse /
// serialize / marker recognition) lives in `@/lib/noteBlocks`, pinned down by
// `noteBlocks.test.ts`, because its one job — what you see comes back after a
// reload — is exactly the thing that silently rots. Blocks carry a transient
// `id` purely so React keys and dnd-kit ordering survive edits; ids are never
// persisted.

/** The block element (carrying `data-block-id`) that owns a DOM node, scoped to
 *  the notes container. Used to resolve a page selection back to blocks. */
function blockElementOf(node: Node, container: HTMLElement): HTMLElement | null {
  const start = node.nodeType === Node.TEXT_NODE ? node.parentElement : (node as HTMLElement);
  const found = start?.closest('[data-block-id]') as HTMLElement | null;
  return found && container.contains(found) ? found : null;
}

/** Map a DOM selection point inside a *rendered* block to an offset in its
 *  Markdown source. Exact for plain paragraphs; for block-level markers it adds
 *  back the stripped prefix so the everyday cases land right. (Inline marks
 *  like **bold** can be off by a few characters — acceptable for a delete.) */
function domPointToSourceOffset(
  blockEl: HTMLElement,
  node: Node,
  offset: number,
  source: string,
): number {
  const r = document.createRange();
  r.selectNodeContents(blockEl);
  let rendered: number;
  try {
    r.setEnd(node, offset);
    // Markdown wraps list items / headings in structural newlines (e.g.
    // `<ul>\n<li>…`); strip them so the count lines up with the single-line
    // source instead of drifting by the wrapper whitespace.
    rendered = r.toString().replace(/\n/g, '').length;
  } catch {
    rendered = blockEl.textContent?.length ?? 0;
  }
  const src = rendered + leadingMarkerLen(source);
  return Math.max(0, Math.min(src, source.length));
}

/** One option in the "+" block-type picker. Each maps to a Markdown template
 *  that gets dropped into the new block when selected; the caret then lands
 *  at `caretAt` (defaults to end of template) so the user starts typing in
 *  the right spot — e.g. right after `# ` for a heading, inside the fence
 *  for a code block. */
interface BlockTypeOption {
  id: string;
  labelKey: string;
  hint: string;
  icon: LucideIcon;
  template: string;
  caretAt?: number;
}

const BLOCK_TYPE_OPTIONS: BlockTypeOption[] = [
  { id: 'text', labelKey: 'detail.block.type.text', hint: '', icon: TypeIcon, template: '' },
  { id: 'h1', labelKey: 'detail.block.type.h1', hint: '#', icon: Heading1, template: '# ' },
  { id: 'h2', labelKey: 'detail.block.type.h2', hint: '##', icon: Heading2, template: '## ' },
  { id: 'h3', labelKey: 'detail.block.type.h3', hint: '###', icon: Heading3, template: '### ' },
  { id: 'h4', labelKey: 'detail.block.type.h4', hint: '####', icon: Heading4, template: '#### ' },
  { id: 'todo', labelKey: 'detail.block.type.todo', hint: '[ ]', icon: ListChecks, template: '- [ ] ' },
  { id: 'bulleted', labelKey: 'detail.block.type.bulleted', hint: '-', icon: List, template: '- ' },
  { id: 'numbered', labelKey: 'detail.block.type.numbered', hint: '1.', icon: ListOrdered, template: '1. ' },
  { id: 'quote', labelKey: 'detail.block.type.quote', hint: '>', icon: Quote, template: '> ' },
  { id: 'callout', labelKey: 'detail.block.type.callout', hint: '💡', icon: Lightbulb, template: '> 💡 ' },
  // The fence is reserialised as a single multi-line block by parseBlocks;
  // caret lands on the empty middle line where code goes.
  { id: 'code', labelKey: 'detail.block.type.code', hint: '```', icon: Code, template: '```\n\n```', caretAt: 4 },
  { id: 'divider', labelKey: 'detail.block.type.divider', hint: '---', icon: Minus, template: '---' },
];

/** Notion-style picker that appears under a freshly-inserted block when the
 *  user clicks the "+" gutter button. Search at the top, arrow-key / Enter /
 *  Esc navigation, click-outside to dismiss. Picking an option drops its
 *  Markdown template into the block; dismissing leaves the block as plain
 *  empty text. */
function BlockTypePicker({
  options,
  onPick,
  onClose,
}: {
  options: BlockTypeOption[];
  onPick: (opt: BlockTypeOption) => void;
  onClose: () => void;
}) {
  const t = useT();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) => {
      const label = t(o.labelKey).toLowerCase();
      return label.includes(q) || o.id.includes(q) || o.hint.toLowerCase().includes(q);
    });
  }, [options, query, t]);

  useEffect(() => {
    if (active >= filtered.length) setActive(0);
  }, [filtered, active]);

  // Click anywhere outside the picker → dismiss. The "+" button that opened
  // us also lives outside, so a second click on it also closes — clean
  // round-trip.
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) onClose();
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [onClose]);

  const pickActive = () => {
    const opt = filtered[active];
    if (opt) onPick(opt);
  };

  return (
    <DropPanel
      panelRef={rootRef}
      onMouseDown={(e) => e.stopPropagation()}
      className="w-[260px] rounded-md border border-[var(--color-border)] bg-[var(--color-bg-elev)] shadow-xl"
    >
      <input
        ref={inputRef}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActive((i) => Math.min(filtered.length - 1, i + 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((i) => Math.max(0, i - 1));
          } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault();
            pickActive();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            onClose();
          }
        }}
        placeholder={t('detail.block.picker.placeholder')}
        className="w-full rounded-t-md border-b border-[var(--color-border)] bg-transparent px-2.5 py-1.5 text-label outline-none placeholder:text-[var(--color-fg-dim)]"
      />
      <div className="max-h-[260px] overflow-auto py-1">
        <div className="px-2 pb-0.5 pt-0.5 text-micro uppercase tracking-wide text-[var(--color-fg-dim)]">
          {t('detail.block.picker.group')}
        </div>
        {filtered.map((opt, i) => {
          const Icon = opt.icon;
          return (
            <button
              key={opt.id}
              onMouseEnter={() => setActive(i)}
              onClick={() => onPick(opt)}
              className={clsx(
                'flex w-full items-center gap-2 px-2 py-1 text-left text-body',
                i === active
                  ? 'bg-[var(--color-bg-hover)] text-[var(--color-fg)]'
                  : 'text-[var(--color-fg)] hover:bg-[var(--color-bg-hover)]/60',
              )}
            >
              <Icon size={14} className="shrink-0 text-[var(--color-fg-dim)]" />
              <span className="flex-1 truncate">{t(opt.labelKey)}</span>
              {opt.hint && (
                <span className="shrink-0 font-mono text-micro text-[var(--color-fg-dim)]">
                  {opt.hint}
                </span>
              )}
            </button>
          );
        })}
        {filtered.length === 0 && (
          <div className="px-2.5 py-2 text-label text-[var(--color-fg-dim)]">
            {t('detail.block.picker.empty')}
          </div>
        )}
      </div>
    </DropPanel>
  );
}

/** Popover anchored to a selected block, opened by clicking its six-dot
 *  grip. Three actions for now — Turn into (opens the block-type picker),
 *  Duplicate, Delete — covering the Notion menu items that actually map to
 *  this app's data model. Other Notion entries (Color, Copy link, Move to,
 *  Comment, Suggest, Ask AI, Present) don't have a meaningful target here. */
function BlockActionMenu({
  onTurnInto,
  onDuplicate,
  onDelete,
  onClose,
}: {
  onTurnInto: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const items: Array<{ id: string; labelKey: string; icon: LucideIcon; action: () => void; danger?: boolean }> = [
    { id: 'turnInto', labelKey: 'detail.block.menu.turnInto', icon: Replace, action: onTurnInto },
    { id: 'duplicate', labelKey: 'detail.block.menu.duplicate', icon: Copy, action: onDuplicate },
    { id: 'delete', labelKey: 'detail.block.menu.delete', icon: Trash2, action: onDelete, danger: true },
  ];

  return (
    <DropPanel
      panelRef={rootRef}
      onMouseDown={(e) => e.stopPropagation()}
      className="w-[200px] rounded-md border border-[var(--color-border)] bg-[var(--color-bg-elev)] py-1 shadow-xl"
    >
      {items.map((it) => {
        const Icon = it.icon;
        return (
          <button
            key={it.id}
            onClick={it.action}
            className={clsx(
              'flex w-full items-center gap-2 px-2.5 py-1 text-left text-body',
              it.danger
                ? 'text-[var(--color-blocked)] hover:bg-[var(--color-blocked)]/10'
                : 'text-[var(--color-fg)] hover:bg-[var(--color-bg-hover)]',
            )}
          >
            <Icon size={14} className="shrink-0 text-[var(--color-fg-dim)]" />
            <span className="flex-1 truncate">{t(it.labelKey)}</span>
          </button>
        );
      })}
    </DropPanel>
  );
}

function NotesEditor({
  initialMarkdown,
  placeholder,
  onWrite,
  onCommit,
}: {
  initialMarkdown: string;
  placeholder: string;
  /** Un-awaited store write — fires on every edit, like the old textarea. */
  onWrite: (md: string) => void;
  /** Heavier parent refresh — fires on blur / drop, never mid-keystroke. */
  onCommit: () => void;
}) {
  const t = useT();
  const [blocks, setBlocks] = useState<Block[]>(() => parseBlocks(initialMarkdown));
  const [editingId, setEditingId] = useState<string | null>(null);
  // After a split/merge/insert we know which block + caret to focus next; the
  // effect below applies it once that block's textarea has rendered.
  const [focusReq, setFocusReq] = useState<{ id: string; caret: number } | null>(null);
  // When the user clicks "+" the new block doesn't enter edit mode yet — the
  // picker takes focus instead. `pickerOpenFor` holds the new block's id;
  // dismissing the picker (Esc / outside-click) or picking a type both clear
  // it and hand focus to the textarea.
  const [pickerOpenFor, setPickerOpenFor] = useState<string | null>(null);
  // Clicking the six-dot grip selects the block (Notion-style — whole block
  // tinted, Backspace deletes it) and opens an action popover. `menuOpenFor`
  // tracks both which block has it and whether we're showing the action list
  // or the "Turn into" type picker swapped in.
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(null);
  const [menuOpenFor, setMenuOpenFor] = useState<{ id: string; mode: 'actions' | 'turnInto' } | null>(null);
  // Latest selected id for the document-level Backspace handler.
  const selectedRef = useRef<string | null>(null);
  selectedRef.current = selectedBlockId;
  const taRefs = useRef(new Map<string, HTMLTextAreaElement>());
  const containerRef = useRef<HTMLDivElement | null>(null);
  // Typing `# `/`## ` (or deleting it) flips a block between the plain and the
  // marker render branch, which unmounts one textarea and mounts another. The
  // unmounting one fires a blur we must NOT treat as "left edit mode" — set
  // this guard so onBlur ignores that one blur and the replacement is re-focused.
  const swapGuardRef = useRef(false);
  // Latest values for the document-level keydown handler (bound once).
  const blocksRef = useRef(blocks);
  blocksRef.current = blocks;
  const onWriteRef = useRef(onWrite);
  onWriteRef.current = onWrite;

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
  );

  // A page selection can straddle several blocks, but each block is its own
  // textarea/div, so no single editable field owns that range — Backspace/Delete
  // would silently do nothing. Intercept those keys when the selection spans two
  // or more blocks and perform the delete: drop the wholly covered middle blocks
  // and splice the partially covered first/last blocks together, Notion-style.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Backspace' && e.key !== 'Delete') return;
      // Editing a single block? Let the textarea handle its own selection.
      const active = document.activeElement;
      if (active && (active.tagName === 'TEXTAREA' || active.tagName === 'INPUT')) return;
      // Block-level selection from the grip click — Backspace nukes the whole
      // block (Notion behaviour). Has to fire before the cross-block-text-
      // selection path below, because a grip-selected block doesn't have a
      // DOM text-range selection.
      const selId = selectedRef.current;
      if (selId) {
        e.preventDefault();
        const list = blocksRef.current;
        const idx = list.findIndex((b) => b.id === selId);
        if (idx < 0) return;
        let next = list.filter((_, i) => i !== idx);
        let focusId: string | null = null;
        let focusCaret = 0;
        if (next.length === 0) {
          const nb: Block = { id: nanoid(), text: '', indent: 0 };
          next = [nb];
          focusId = nb.id;
        } else {
          const fallback = next[Math.max(0, idx - 1)];
          if (fallback) {
            focusId = fallback.id;
            focusCaret = fallback.text.length;
          }
        }
        setBlocks(next);
        onWriteRef.current(serializeBlocks(next));
        setSelectedBlockId(null);
        setMenuOpenFor(null);
        if (focusId) {
          setEditingId(focusId);
          setFocusReq({ id: focusId, caret: focusCaret });
        }
        return;
      }
      const container = containerRef.current;
      const sel = window.getSelection();
      if (!container || !sel || sel.isCollapsed || sel.rangeCount === 0) return;
      const range = sel.getRangeAt(0);
      if (
        !container.contains(range.startContainer) ||
        !container.contains(range.endContainer)
      ) {
        return;
      }
      const startEl = blockElementOf(range.startContainer, container);
      const endEl = blockElementOf(range.endContainer, container);
      if (!startEl || !endEl || startEl === endEl) return; // single block — skip
      const list = blocksRef.current;
      const startIdx = list.findIndex((b) => b.id === startEl.dataset.blockId);
      const endIdx = list.findIndex((b) => b.id === endEl.dataset.blockId);
      if (startIdx < 0 || endIdx < 0 || startIdx >= endIdx) return;
      const startBlock = list[startIdx];
      const endBlock = list[endIdx];
      if (!startBlock || !endBlock) return;
      e.preventDefault();
      const startOff = domPointToSourceOffset(
        startEl,
        range.startContainer,
        range.startOffset,
        startBlock.text,
      );
      const endOff = domPointToSourceOffset(
        endEl,
        range.endContainer,
        range.endOffset,
        endBlock.text,
      );
      const mergedText = startBlock.text.slice(0, startOff) + endBlock.text.slice(endOff);
      const next = [
        ...list.slice(0, startIdx),
        { ...startBlock, text: mergedText },
        ...list.slice(endIdx + 1),
      ];
      sel.removeAllRanges();
      setBlocks(next);
      onWriteRef.current(serializeBlocks(next));
      setEditingId(startBlock.id);
      setFocusReq({ id: startBlock.id, caret: startOff });
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, []);

  useEffect(() => {
    if (!focusReq) return;
    const ta = taRefs.current.get(focusReq.id);
    if (!ta) return;
    ta.focus();
    // Handlers report carets in full-text coords. A structured block's textarea
    // only holds the label, so shift the caret left by the marker prefix length.
    const blk = blocks.find((b) => b.id === focusReq.id);
    const marker = blk ? parseEditableMarker(blk.text) : null;
    const prefixLen = marker ? marker.prefix.length : 0;
    const c = Math.max(0, Math.min(focusReq.caret - prefixLen, ta.value.length));
    ta.setSelectionRange(c, c);
    setFocusReq(null);
  }, [focusReq, blocks, editingId]);

  // Push the new block list into both local state and the store. The store
  // write is fire-and-forget; the parent refresh waits for blur/drop.
  const commit = (next: Block[]) => {
    setBlocks(next);
    onWrite(serializeBlocks(next));
  };

  const changeText = (id: string, text: string) => {
    if (id === editingId) {
      const old = blocks.find((b) => b.id === id);
      // Marker-ness flip (plain ↔ heading/bullet/etc.) swaps the textarea; guard
      // the resulting blur and re-focus the replacement so the caret doesn't
      // vanish mid-typing (e.g. right after `## `).
      if (old && Boolean(parseEditableMarker(old.text)) !== Boolean(parseEditableMarker(text))) {
        swapGuardRef.current = true;
        setFocusReq({ id, caret: text.length });
      }
    }
    commit(blocks.map((b) => (b.id === id ? { ...b, text } : b)));
  };

  const startEdit = (id: string) => {
    setEditingId(id);
    const b = blocks.find((x) => x.id === id);
    setFocusReq({ id, caret: b ? b.text.length : 0 });
    // Clicking a block to edit also dismisses any block-level selection /
    // open action menu — they're mutually exclusive UI states.
    setSelectedBlockId(null);
    setMenuOpenFor(null);
  };

  const addBelow = (id: string) => {
    const idx = blocks.findIndex((b) => b.id === id);
    if (idx < 0) return;
    const nb: Block = { id: nanoid(), text: '', indent: blocks[idx]?.indent ?? 0 };
    commit([...blocks.slice(0, idx + 1), nb, ...blocks.slice(idx + 1)]);
    // Don't enter edit mode yet — the picker takes focus. If the user
    // dismisses without picking, `dismissPicker` will hand focus back.
    setPickerOpenFor(nb.id);
    setSelectedBlockId(null);
    setMenuOpenFor(null);
  };

  /** Picker selection: drop the chosen template into the block, focus the
   *  textarea at the right spot, close any open popovers. Shared by the
   *  new-block "+" picker and the action-menu "Turn into" picker. */
  const convertBlock = (id: string, opt: BlockTypeOption) => {
    const next = blocks.map((b) => (b.id === id ? { ...b, text: opt.template } : b));
    commit(next);
    setPickerOpenFor(null);
    setMenuOpenFor(null);
    setSelectedBlockId(null);
    setEditingId(id);
    setFocusReq({ id, caret: opt.caretAt ?? opt.template.length });
  };

  /** Picker dismissed without a pick: block stays as plain empty text and
   *  enters edit mode so the user can just start typing. */
  const dismissPicker = (id: string) => {
    setPickerOpenFor((cur) => (cur === id ? null : cur));
    setEditingId(id);
    setFocusReq({ id, caret: 0 });
  };

  /** Click on six-dot grip → tint the whole block (Notion-style) and open
   *  the action popover. Exits edit mode so the textarea isn't competing for
   *  focus / hiding the highlight. */
  const selectBlock = (id: string) => {
    setEditingId(null);
    setSelectedBlockId(id);
    setMenuOpenFor({ id, mode: 'actions' });
    setPickerOpenFor(null);
  };

  /** Drop the action menu / selection without changing the block. */
  const dismissActionMenu = () => {
    setSelectedBlockId(null);
    setMenuOpenFor(null);
  };

  /** Swap the action menu for the block-type picker (the menu's "Turn into"
   *  item). Picking a type goes through `convertBlock`, which clears
   *  everything; closing goes through `dismissActionMenu`. */
  const openTurnInto = (id: string) => {
    setMenuOpenFor({ id, mode: 'turnInto' });
  };

  /** Insert a fresh copy of `id`'s block directly after it. Same text,
   *  fresh transient block id so React keys and dnd-kit stay happy. */
  const duplicateBlock = (id: string) => {
    const idx = blocks.findIndex((b) => b.id === id);
    const src = idx < 0 ? undefined : blocks[idx];
    if (!src) return;
    const nb: Block = { id: nanoid(), text: src.text, indent: src.indent };
    commit([...blocks.slice(0, idx + 1), nb, ...blocks.slice(idx + 1)]);
    dismissActionMenu();
  };

  /** Action-menu Delete. Backspace on a selected block goes through the
   *  document keydown handler instead and lands the caret on the previous
   *  block; this one just removes and keeps focus where it was. */
  const deleteBlock = (id: string) => {
    const idx = blocks.findIndex((b) => b.id === id);
    if (idx < 0) return;
    let next = blocks.filter((_, i) => i !== idx);
    if (next.length === 0) next = [{ id: nanoid(), text: '', indent: 0 }];
    commit(next);
    dismissActionMenu();
  };

  const splitAt = (id: string, caret: number) => {
    const idx = blocks.findIndex((b) => b.id === id);
    const cur = idx < 0 ? undefined : blocks[idx];
    if (!cur) return;
    const text = cur.text;
    const before = text.slice(0, caret);
    const after = text.slice(caret);
    // Enter on an empty list item → drop the marker, stay put.
    if (after === '' && isEmptyListItem(before)) {
      commit(blocks.map((b) => (b.id === id ? { ...b, text: '' } : b)));
      setFocusReq({ id, caret: 0 });
      return;
    }
    const prefix = listContinuation(before);
    // The new block inherits the current block's indent (Notion keeps the
    // depth when you press Enter).
    const nb: Block = { id: nanoid(), text: prefix + after, indent: cur.indent };
    const next = blocks.map((b) => (b.id === id ? { ...b, text: before } : b));
    next.splice(idx + 1, 0, nb);
    commit(next);
    setEditingId(nb.id);
    setFocusReq({ id: nb.id, caret: prefix.length });
  };

  /** Multi-line paste — the clipboard holds a document, so it lands as blocks
   *  (see `pasteIntoBlock`). Single-line pastes never reach here; the textarea
   *  handles those itself. */
  const pasteDocument = (id: string, start: number, end: number, text: string) => {
    const idx = blocks.findIndex((b) => b.id === id);
    const cur = idx < 0 ? undefined : blocks[idx];
    if (!cur) return;
    const { blocks: parts, focusIndex, caret } = pasteIntoBlock(cur, start, end, text);
    commit([...blocks.slice(0, idx), ...parts, ...blocks.slice(idx + 1)]);
    const target = parts[focusIndex];
    if (!target) return;
    setEditingId(target.id);
    setFocusReq({ id: target.id, caret });
  };

  const mergeBack = (id: string) => {
    const idx = blocks.findIndex((b) => b.id === id);
    if (idx <= 0) return; // first block — nothing to merge into
    const prev = blocks[idx - 1];
    const cur = blocks[idx];
    if (!prev || !cur) return;
    const caret = prev.text.length;
    const merged = prev.text + cur.text;
    const next = blocks
      .map((b, i) => (i === idx - 1 ? { ...b, text: merged } : b))
      .filter((_, i) => i !== idx);
    commit(next);
    setEditingId(prev.id);
    setFocusReq({ id: prev.id, caret });
  };

  /** Backspace at the very start of a block, in priority order (Notion):
   *  1. if indented, outdent one level;
   *  2. else if it carries a block marker (checkbox / bullet / heading /
   *     quote / ordered), strip just that marker — one press turns a checkbox
   *     into plain text, no raw `- [ ]` detour;
   *  3. else merge with the previous block. */
  const backspaceAtStart = (id: string) => {
    const idx = blocks.findIndex((b) => b.id === id);
    const cur = idx < 0 ? undefined : blocks[idx];
    if (!cur) return;
    if (cur.indent > 0) {
      commit(blocks.map((b) => (b.id === id ? { ...b, indent: b.indent - 1 } : b)));
      setFocusReq({ id, caret: 0 });
      return;
    }
    const stripped = stripBlockMarker(cur.text);
    if (stripped !== null) {
      commit(blocks.map((b) => (b.id === id ? { ...b, text: stripped } : b)));
      setFocusReq({ id, caret: 0 });
      return;
    }
    mergeBack(id);
  };

  /** Tab / Shift+Tab changes the block's structural indent level (Notion-style:
   *  the whole block shifts — content and gutter together — and it survives
   *  the render→edit cycle). Caret stays put since the text is unchanged. */
  const indentBlock = (id: string, outdent: boolean, caret: number) => {
    const cur = blocks.find((b) => b.id === id);
    if (!cur) return;
    const nextIndent = outdent
      ? Math.max(0, cur.indent - 1)
      : Math.min(MAX_INDENT, cur.indent + 1);
    if (nextIndent === cur.indent) return;
    commit(blocks.map((b) => (b.id === id ? { ...b, indent: nextIndent } : b)));
    setFocusReq({ id, caret });
  };

  /** Toggle a checkbox block's `[ ]`↔`[x]` — fired by clicking the rendered
   *  checkbox, so it persists + refreshes without entering edit mode. */
  const toggleCheckbox = (id: string) => {
    const next = blocks.map((b) =>
      b.id === id ? { ...b, text: toggleCheckboxText(b.text) } : b,
    );
    commit(next);
    onCommit();
  };

  const onDragEnd = (e: DragEndEvent) => {
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const from = blocks.findIndex((b) => b.id === active.id);
    const to = blocks.findIndex((b) => b.id === over.id);
    if (from < 0 || to < 0) return;
    commit(arrayMove(blocks, from, to));
    onCommit();
  };

  return (
    <div ref={containerRef} className="relative pl-7">
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={blocks.map((b) => b.id)} strategy={verticalListSortingStrategy}>
          {blocks.map((b, i) => (
            <NoteBlock
              key={b.id}
              block={b}
              first={i === 0}
              editing={editingId === b.id}
              placeholder={blocks.length === 1 ? placeholder : ''}
              addTitle={t('detail.block.add')}
              dragTitle={t('detail.block.drag')}
              pickerOpen={pickerOpenFor === b.id}
              onPickType={(opt) => convertBlock(b.id, opt)}
              onClosePicker={() => dismissPicker(b.id)}
              selected={selectedBlockId === b.id}
              menuMode={menuOpenFor?.id === b.id ? menuOpenFor.mode : 'none'}
              onGripClick={() => selectBlock(b.id)}
              onTurnInto={() => openTurnInto(b.id)}
              onDuplicate={() => duplicateBlock(b.id)}
              onDelete={() => deleteBlock(b.id)}
              onDismissMenu={dismissActionMenu}
              registerRef={(el) => {
                if (el) taRefs.current.set(b.id, el);
                else taRefs.current.delete(b.id);
              }}
              onStartEdit={() => startEdit(b.id)}
              onChangeText={(text) => changeText(b.id, text)}
              onSplit={(caret) => splitAt(b.id, caret)}
              onPasteDocument={(start, end, text) => pasteDocument(b.id, start, end, text)}
              onBackspaceAtStart={() => backspaceAtStart(b.id)}
              onIndent={(outdent, caret) => indentBlock(b.id, outdent, caret)}
              onToggleCheckbox={() => toggleCheckbox(b.id)}
              onAddBelow={() => addBelow(b.id)}
              onBlur={() => {
                // Ignore the one blur caused by a plain↔marker textarea swap —
                // the replacement textarea is being re-focused, not abandoned.
                if (swapGuardRef.current) {
                  swapGuardRef.current = false;
                  return;
                }
                setEditingId((cur) => (cur === b.id ? null : cur));
                onCommit();
              }}
            />
          ))}
        </SortableContext>
      </DndContext>
    </div>
  );
}

// — Heading typography ————————————————————————————————————————————
//
// Notion's own scale, taken as RATIOS rather than as pixels: a heading is
// 1.875 / 1.5 / 1.25 × the body text, weight 600, line-height 1.3, and each one
// carries a top margin about the size of itself (react-notion-x's
// `.notion-h1/h2/h3`, which mirrors the Notion app). Typora's default GitHub
// theme is the same shape one size up — 2.25 / 1.75 / 1.5em, bold, lh 1.4.
//
// The base is the notes' own body text (`--text-body`), never the 16px root:
// measured from the root, an H1 came out 2.14× its body, not 1.875×.

/** Per level: `ratio` × body = font size; `marginEm` × that = the gap above.
 *  Clean fractions stepping down — 15/8, 3/2, 5/4, 9/8 — and every one of them
 *  is > 1, so a heading is NEVER smaller than the body text it introduces. H4
 *  is Notion's scale extended by one step (Notion itself stops at three); at
 *  that depth the size difference is slight, so weight 600 against the body's
 *  400 is what carries it. */
const HEADING_SCALE: Record<number, { ratio: number; marginEm: number }> = {
  1: { ratio: 1.875, marginEm: 1.08 },
  2: { ratio: 1.5, marginEm: 1.1 },
  3: { ratio: 1.25, marginEm: 1 },
  4: { ratio: 1.125, marginEm: 1 },
};

function NoteBlock({
  block,
  first,
  editing,
  placeholder,
  addTitle,
  dragTitle,
  pickerOpen,
  onPickType,
  onClosePicker,
  selected,
  menuMode,
  onGripClick,
  onTurnInto,
  onDuplicate,
  onDelete,
  onDismissMenu,
  registerRef,
  onStartEdit,
  onChangeText,
  onSplit,
  onPasteDocument,
  onBackspaceAtStart,
  onIndent,
  onToggleCheckbox,
  onAddBelow,
  onBlur,
}: {
  block: Block;
  /** First block in the note — a heading here has nothing above to separate
   *  itself from, so it skips the top margin (Notion does the same). */
  first: boolean;
  editing: boolean;
  placeholder: string;
  addTitle: string;
  dragTitle: string;
  pickerOpen: boolean;
  onPickType: (opt: BlockTypeOption) => void;
  onClosePicker: () => void;
  selected: boolean;
  menuMode: 'none' | 'actions' | 'turnInto';
  onGripClick: () => void;
  onTurnInto: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onDismissMenu: () => void;
  registerRef: (el: HTMLTextAreaElement | null) => void;
  onStartEdit: () => void;
  onChangeText: (text: string) => void;
  onSplit: (caret: number) => void;
  /** Multi-line paste over [start, end) in full-text coords. */
  onPasteDocument: (start: number, end: number, text: string) => void;
  /** Backspace at caret 0 — strips a block marker or merges with the previous. */
  onBackspaceAtStart: () => void;
  /** Tab (outdent=false) / Shift+Tab (outdent=true) at the given caret. */
  onIndent: (outdent: boolean, caret: number) => void;
  /** Click on the rendered checkbox flips its checked state. */
  onToggleCheckbox: () => void;
  onAddBelow: () => void;
  onBlur: () => void;
}) {
  const t = useT();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: block.id,
  });
  const empty = block.text.trim() === '';
  // A single-line marker (checkbox / bullet / number / heading / quote) is
  // rendered as a real UI prefix in BOTH idle and editing states, through the
  // exact same flex row — so clicking to edit doesn't shift or resize the
  // content. Plain text / code / divider have no marker and use the simple
  // markdown↔textarea swap (their boxes already line up).
  const marker = parseEditableMarker(block.text);
  const heading = marker?.kind === 'heading' ? HEADING_SCALE[marker.level] : undefined;
  const headingSize = heading ? `calc(var(--text-body) * ${heading.ratio})` : '';
  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
    zIndex: isDragging ? 2 : undefined,
    // Structural indent: shift the whole row right. The gutter is positioned
    // relative to this row, so it shifts along with the content (Notion-style).
    marginLeft: block.indent > 0 ? block.indent * INDENT_PX : undefined,
    // A heading belongs to the section BELOW it, so the air goes above: the text
    // it introduces stays close, the block it follows gets pushed away. On the
    // ROW (not the content) so the gutter buttons travel with it and idle ↔
    // editing stay pixel-identical.
    marginTop: heading && !first ? `calc(${headingSize} * ${heading.marginEm})` : undefined,
  };
  // Applied to BOTH the editing textarea and the idle markdown so the block
  // grows the instant `# ` is recognised. Done as an INLINE style on purpose:
  // a Tailwind size class lives in a cascade layer, which loses to the
  // unlayered `textarea.note-block-input` font rule in styles.css — only an
  // inline style reliably wins on the editing <textarea>.
  const headingStyle: React.CSSProperties | undefined = heading
    ? { fontSize: headingSize, fontWeight: 600, lineHeight: 1.3 }
    : undefined;
  // Notion-style hint shown in an empty heading block while editing.
  const headingPlaceholder =
    marker?.kind === 'heading' && marker.label.trim() === ''
      ? t(`detail.block.type.h${marker.level}` as 'detail.block.type.h1')
      : '';
  const quoteWrap = marker?.kind === 'quote';
  const prefixEl = marker ? (
    marker.kind === 'todo' ? (
      <input
        type="checkbox"
        checked={marker.checked}
        onChange={onToggleCheckbox}
        // Keep the textarea focused when toggling mid-edit.
        onMouseDown={(e) => e.preventDefault()}
        className="mt-1 shrink-0 cursor-pointer"
      />
    ) : marker.kind === 'bulleted' ? (
      <span className="mt-0.5 shrink-0 select-none text-[var(--color-fg-dim)]">•</span>
    ) : marker.kind === 'numbered' ? (
      <span className="mt-0.5 shrink-0 select-none tabular-nums text-[var(--color-fg-dim)]">
        {marker.num}.
      </span>
    ) : null
  ) : null;

  return (
    <div ref={setNodeRef} style={style} data-block-id={block.id} className="group relative">
      {/* Left gutter — "+" inserts a block below, the six-dot grip drags to
       *  reorder. Hidden until the row is hovered, sitting just left of the
       *  content via `right-full`. `inset-y-0` makes the gutter span the
       *  block's full height; `items-start` pins the buttons to the block's
       *  TOP edge so a tall (many-line) block keeps them up by its first line
       *  rather than floating them down to the vertical centre. */}
      <div className="absolute right-full inset-y-0 flex items-start pr-0.5 opacity-0 transition-opacity group-hover:opacity-100">
        <button
          onMouseDown={(e) => e.preventDefault()}
          onClick={onAddBelow}
          {...tip(addTitle)}
          className="flex h-5 w-5 items-center justify-center rounded text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
        >
          <Plus size={14} />
        </button>
        <button
          {...attributes}
          {...listeners}
          // The dnd-kit pointer-sensor only starts dragging once the cursor
          // moves ≥ 4 px while the button is held, so a plain click here
          // falls through to this handler — Notion behaviour: tap the grip
          // to select the block + open the action menu, hold-and-drag to
          // reorder.
          onClick={onGripClick}
          {...tip(dragTitle)}
          className="flex h-5 w-5 cursor-grab touch-none items-center justify-center rounded text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)] active:cursor-grabbing"
        >
          <GripVertical size={14} />
        </button>
      </div>

      {marker ? (
        // Unified marker row — identical structure idle vs editing, so the
        // prefix (checkbox / bullet / number) and the label keep the exact same
        // position and size; only the content swaps (markdown div ↔ textarea).
        // The row owns the padding; the content element is unpadded so the two
        // boxes coincide and clicking to edit causes no shift.
        <div
          onClick={
            editing
              ? undefined
              : (e) => {
                  const target = e.target as Element | null;
                  if (target?.closest('a, input')) return;
                  onStartEdit();
                }
          }
          className={clsx(
            'flex items-start gap-1.5 rounded px-1 py-0.5 transition-colors',
            quoteWrap && 'border-l-2 border-[var(--color-border)] pl-2',
            editing
              ? ''
              : clsx(
                  'cursor-text',
                  selected ? 'bg-[var(--color-accent)]/15' : 'hover:bg-[var(--color-bg-hover)]/40',
                ),
          )}
        >
          {prefixEl}
          {editing ? (
            <BlockTextarea
              value={marker.label}
              prefixLen={marker.prefix.length}
              registerRef={registerRef}
              onChangeFull={(label) => onChangeText(marker.prefix + label)}
              onBlur={onBlur}
              onSplit={onSplit}
              onPasteDocument={onPasteDocument}
              onIndent={onIndent}
              onBackspaceAtStart={onBackspaceAtStart}
              placeholder={headingPlaceholder}
              style={headingStyle}
              className={clsx('flex-1', quoteWrap && 'italic text-[var(--color-fg-dim)]')}
            />
          ) : (
            <div
              style={headingStyle}
              className={clsx(
                'markdown-body min-h-[1.55em] flex-1 [&_p]:my-0',
                quoteWrap && 'italic text-[var(--color-fg-dim)]',
              )}
            >
              <ReactMarkdown
                remarkPlugins={[remarkGfm, remarkMath]}
                rehypePlugins={[rehypeKatex]}
                components={{
                  a: MarkdownLink,
                }}
              >
                {/* Raw, newlines included: a Shift+Enter break shows because
                    `.markdown-body p` is `white-space: pre-wrap`. */}
                {marker.label || ' '}
              </ReactMarkdown>
            </div>
          )}
        </div>
      ) : editing ? (
        <BlockTextarea
          value={block.text}
          prefixLen={0}
          registerRef={registerRef}
          onChangeFull={onChangeText}
          onBlur={onBlur}
          onSplit={onSplit}
          onPasteDocument={onPasteDocument}
          onIndent={onIndent}
          onBackspaceAtStart={onBackspaceAtStart}
          className="rounded px-1 py-0.5"
        />
      ) : (
        // Plain text / code / divider — not role="button"/tabindex on purpose:
        // a focusable button-role wrapper makes the browser treat the block as a
        // selection boundary, blocking upward drag-select. Click still edits.
        <div
          onClick={(e) => {
            const target = e.target as Element | null;
            if (target?.closest('a, input')) return;
            onStartEdit();
          }}
          className={clsx(
            'markdown-body min-h-[1.55em] cursor-text rounded px-1 py-0.5 transition-colors',
            selected
              ? 'bg-[var(--color-accent)]/15'
              : 'hover:bg-[var(--color-bg-hover)]/40',
          )}
        >
          {empty ? (
            <span className="text-[var(--color-fg-dim)]">{placeholder || ' '}</span>
          ) : (
            <ReactMarkdown
              remarkPlugins={[remarkGfm, remarkMath]}
              rehypePlugins={[rehypeKatex]}
              components={{
                a: MarkdownLink,
                // GFM task lists render a disabled checkbox by default; make it
                // live so a click toggles the block's `[ ]`↔`[x]` without
                // entering edit mode. (A checkbox block is a marker block and
                // renders in the branch above; this branch only sees one if the
                // user soft-broke a checkbox line into a plain block, where the
                // toggle still targets the block's own first marker.)
                input: ({ type, checked }) =>
                  type === 'checkbox' ? (
                    <input
                      type="checkbox"
                      checked={!!checked}
                      onChange={onToggleCheckbox}
                      className="cursor-pointer"
                    />
                  ) : (
                    <input type={type} />
                  ),
              }}
            >
              {block.text}
            </ReactMarkdown>
          )}
        </div>
      )}
      {pickerOpen && (
        <BlockTypePicker
          options={BLOCK_TYPE_OPTIONS}
          onPick={onPickType}
          onClose={onClosePicker}
        />
      )}
      {menuMode === 'actions' && (
        <BlockActionMenu
          onTurnInto={onTurnInto}
          onDuplicate={onDuplicate}
          onDelete={onDelete}
          onClose={onDismissMenu}
        />
      )}
      {menuMode === 'turnInto' && (
        <BlockTypePicker
          options={BLOCK_TYPE_OPTIONS}
          onPick={onPickType}
          onClose={onDismissMenu}
        />
      )}
    </div>
  );
}

/** The editing textarea for a block's content. `value` is whatever this
 *  textarea holds (the label for a marker block, the full text otherwise);
 *  `prefixLen` is the marker length so Enter / Tab can report caret positions
 *  in full-text coordinates (the focus effect in NotesEditor translates back).
 *  The prefix UI + the row wrapper live in NoteBlock, shared with the idle
 *  state, so there's no layout shift when switching between them. */
function BlockTextarea({
  value,
  prefixLen,
  registerRef,
  onChangeFull,
  onBlur,
  onSplit,
  onPasteDocument,
  onIndent,
  onBackspaceAtStart,
  placeholder,
  style,
  className,
}: {
  value: string;
  prefixLen: number;
  registerRef: (el: HTMLTextAreaElement | null) => void;
  onChangeFull: (value: string) => void;
  onBlur: () => void;
  onSplit: (caret: number) => void;
  onPasteDocument: (start: number, end: number, text: string) => void;
  onIndent: (outdent: boolean, caret: number) => void;
  onBackspaceAtStart: () => void;
  placeholder?: string;
  style?: React.CSSProperties;
  className?: string;
}) {
  return (
    <textarea
      ref={registerRef}
      value={value}
      placeholder={placeholder}
      style={style}
      onChange={(e) => onChangeFull(e.target.value)}
      onBlur={onBlur}
      onPaste={(e) => {
        const text = e.clipboardData.getData('text/plain');
        // One line = ordinary inline paste; let the textarea do it. More than
        // one = a document, which lands as blocks (see `pasteIntoBlock`) rather
        // than as a stack of soft breaks inside this one block.
        if (!/[\r\n]/.test(text)) return;
        e.preventDefault();
        const ta = e.target as HTMLTextAreaElement;
        onPasteDocument(prefixLen + ta.selectionStart, prefixLen + ta.selectionEnd, text);
      }}
      onKeyDown={(e) => {
        const ta = e.target as HTMLTextAreaElement;
        if (e.key === 'Enter' && !e.nativeEvent.isComposing && !e.shiftKey) {
          // Plain Enter = new block. Shift+Enter is deliberately NOT handled:
          // the textarea's own newline is the soft line break, and it stays
          // inside this block all the way through serialisation (the `\`
          // continuation marker in `@/lib/noteBlocks`) — so a multi-line quote
          // comes back as one quote after a reload.
          e.preventDefault();
          onSplit(prefixLen + ta.selectionStart);
        } else if (e.key === 'Tab') {
          e.preventDefault();
          onIndent(e.shiftKey, prefixLen + ta.selectionStart);
        } else if (e.key === 'Backspace' && ta.selectionStart === 0 && ta.selectionEnd === 0) {
          e.preventDefault();
          onBackspaceAtStart();
        } else if (e.key === 'Escape') {
          ta.blur();
        }
      }}
      className={clsx('note-block-input', className)}
    />
  );
}


// — AI estimate button ————————————————————————————————————————————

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
    <div className="mt-1 flex w-full min-w-0 flex-col items-start gap-1.5">
      <button
        onClick={run}
        disabled={!available || busy}
        className={clsx(
          'inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-1.5 py-0.5 text-caption transition-colors',
          available
            ? 'border-[var(--color-accent)]/40 text-[var(--color-accent)] hover:bg-[var(--color-accent)]/10 disabled:opacity-50'
            : 'border-[var(--color-border)] text-[var(--color-fg-dim)] cursor-not-allowed',
        )}
        {...tip(available ? t('detail.ai.titleAvailable') : t('detail.ai.titleUnavailable'))}
      >
        {busy ? <Loader2 size={11} className="animate-spin" /> : <Sparkles size={11} />}
        {t('detail.ai.button')}
      </button>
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
        <div className="text-micro text-[var(--color-blocked)] max-w-[260px] leading-tight">
          {error}
        </div>
      )}
    </div>
  );
}
