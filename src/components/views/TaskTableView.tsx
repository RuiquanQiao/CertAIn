import { TellAssistant } from '../TellAssistant';
import { Dot } from '@/components/ui/Dot';
import { ArchivedFilter } from '@/components/ui/ArchivedFilter';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Activity, ArrowDown, ArrowUp, ArrowUpDown, Check, ChevronDown, ChevronRight, GripVertical, ListFilter, Palette, Plus, Search, Trash2, X, Lock, LockOpen } from 'lucide-react';
import { locksDate } from '@/lib/lockedDates';
import clsx from 'clsx';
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
import { useVirtualizer } from '@tanstack/react-virtual';
import type { Task, TaskRelation, TaskStatus, TimeBlock } from '@/types/domain';
import type { GraphPrefs } from '@/types/prefs';
import { store } from '@/db';
import {
  buildTreeRows,
  descendantsOf,
  inheritedChildType,
  makeRecencyOrder,
  rollupMax,
  rollupSum,
  type FlatTreeRow,
  type TaskTreeIndex,
} from '@/lib/taskTree';
import { ancestorsToOpen } from '@/lib/checklist';
import { useColumnWidths } from '@/hooks/useColumnWidths';
import { useAppPrefs } from '@/hooks/useAppPrefs';
import { featuresOf } from '@/lib/modules';
import { blockTintBackground, intensityRangeOf, resolveTitleColor } from '@/lib/colorScheme';
import { ColorSchemePalette } from '../ui/ColorSchemePalette';
import { F } from '@/lib/taskFields';
import { useT } from '@/lib/i18n';
import { formatDurationMin, formatDurationMs } from '@/lib/duration';
import { StatusBadge } from '../StatusBadge';
import { NewTaskBar } from '../NewTaskBar';
import { RelationCell } from '../RelationCell';
import { TimerCell } from '../TimerCell';
import { StatusPicker } from '../ui/StatusPicker';
import { TypePicker } from '../ui/TypePicker';
import { TYPE_COLOR_SWATCHES, useTaskTypes } from '@/hooks/useTaskTypes';
import { STATUS_COLOR_SWATCHES, useTaskStatuses } from '@/hooks/useTaskStatuses';
import type { TaskTypeOption, TaskStatusOption } from '@/types/domain';
import { DateTimePicker } from '../ui/DateTimePicker';
import { ColumnResizer } from '../ui/ColumnResizer';
import { ContextMenu } from '../ui/ContextMenu';
import type { TodayControl } from '@/hooks/useToday';
import { taskMenuEntries } from '../ui/taskMenu';
import { tip } from '@/components/ui/tip';
import { loadPersisted, persistPersisted } from '@/lib/persistedPrefs';
import { DropPanel } from '@/components/ui/DropPanel';
import { ICON } from '@/lib/iconSize';

type ColKey =
  | 'node'
  | 'type'
  | 'estimate'
  | 'actual'
  | 'timePeriod'
  | 'status'
  | 'parent'
  | 'subItems'
  | 'predecessor'
  | 'successor';

const DEFAULT_WIDTHS: Record<ColKey, number> = {
  node: 320,
  type: 124,
  estimate: 132,
  actual: 124,
  timePeriod: 240,
  status: 120,
  parent: 200,
  subItems: 280,
  predecessor: 280,
  successor: 280,
};

/** Defaults before the larger type (2026-12-29): a width equal to one was never
 *  chosen by the user, so it moves to the new default. */
const FORMER_WIDTHS: Partial<Record<ColKey, number>> = { type: 96, estimate: 100, actual: 110, status: 110 };

/** Footer aggregate a column can show (Notion-style calculation bar). */
type AggKind =
  | 'none'
  | 'count_all'
  | 'count_values'
  | 'count_unique'
  | 'count_empty'
  | 'count_not_empty'
  | 'percent_empty'
  | 'percent_not_empty'
  | 'sum'
  | 'avg'
  | 'min'
  | 'max'
  | 'range'
  | 'median';

const COUNT_AGGS: AggKind[] = [
  'count_all',
  'count_values',
  'count_unique',
  'count_empty',
  'count_not_empty',
];
const PERCENT_AGGS: AggKind[] = ['percent_empty', 'percent_not_empty'];
const NUMBER_AGGS: AggKind[] = ['sum', 'avg', 'min', 'max', 'range', 'median'];

/** Columns whose values are numeric, so they also offer Sum/Avg/… */
const NUMERIC_COLS = new Set<ColKey>(['estimate', 'actual']);

/** Shared column list — same order used by the header and the footer. */
const DATA_COLUMNS: ReadonlyArray<readonly [keyof typeof F, ColKey]> = [
  ['title', 'node'],
  ['type', 'type'],
  ['estimate', 'estimate'],
  ['actual', 'actual'],
  ['deadline', 'timePeriod'],
  ['status', 'status'],
  ['parent', 'parent'],
  ['subItems', 'subItems'],
  ['predecessor', 'predecessor'],
  ['successor', 'successor'],
];

/** Per-column user prefs, persisted to localStorage. Empty by default. */
type ColPref = { label?: string; wrap?: boolean; frozen?: boolean; agg?: AggKind };
const COL_PREFS_KEY = 'certain.tableColPrefs.v1';

// --- Toolbar: sort + filter -------------------------------------------
/** Columns that can be sorted (relation columns are excluded). */
type SortField = 'node' | 'type' | 'estimate' | 'actual' | 'timePeriod' | 'status';
const SORTABLE: ReadonlyArray<readonly [keyof typeof F, SortField]> = [
  ['title', 'node'],
  ['type', 'type'],
  ['estimate', 'estimate'],
  ['actual', 'actual'],
  ['deadline', 'timePeriod'],
  ['status', 'status'],
];
/** The sort key is either a real table field or the synthetic `'recent'`
 *  (most-recently-worked) sort, which isn't backed by any column and reorders
 *  whole task families as a tree rather than flattening into a list. */
type SortKey = SortField | 'recent';
type SortSpec = { col: SortKey; dir: 'asc' | 'desc' };

/** All selectable sort keys, in the order they appear in the field list (the
 *  recency sort always last). Used to offer "add sort" options and validate
 *  persisted state. */
const ALL_SORT_KEYS: SortKey[] = [...SORTABLE.map(([, col]) => col), 'recent'];
/** col → field manifest key, so a SortKey can resolve its label + icon. */
const SORT_FIELD_KEY = Object.fromEntries(SORTABLE.map(([fieldKey, col]) => [col, fieldKey])) as Record<
  SortField,
  keyof typeof F
>;
/** Multiple sorts, in priority order (first = primary), persisted so they
 *  survive view switches and reloads. */
const SORTS_KEY = 'certain.tableSorts.v1';
function sanitizeSorts(raw: unknown): SortSpec[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: SortSpec[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const { col, dir } = item as { col?: unknown; dir?: unknown };
    if (typeof col !== 'string' || !ALL_SORT_KEYS.includes(col as SortKey)) continue;
    if (dir !== 'asc' && dir !== 'desc') continue;
    if (seen.has(col)) continue; // one criterion per field
    seen.add(col);
    out.push({ col: col as SortKey, dir });
  }
  return out;
}
type FilterSpec = { statuses: Set<TaskStatus>; types: Set<string> };

/** Active status/type filter, persisted so it survives view switches and
 *  reloads (Sets are stored as arrays). Status/type are now free-form option
 *  ids, so we keep any string — a stale id (deleted option) simply matches no
 *  task and is dropped from the UI. */
const FILTER_KEY = 'certain.tableFilter.v1';
const EMPTY_FILTER = (): FilterSpec => ({ statuses: new Set(), types: new Set() });
function sanitizeFilter(raw: unknown): FilterSpec {
  const out = EMPTY_FILTER();
  if (!raw || typeof raw !== 'object') return out;
  const { statuses, types } = raw as { statuses?: unknown; types?: unknown };
  if (Array.isArray(statuses)) {
    for (const s of statuses) if (typeof s === 'string') out.statuses.add(s);
  }
  if (Array.isArray(types)) {
    for (const tp of types) if (typeof tp === 'string') out.types.add(tp);
  }
  return out;
}

/** Column order used to stack frozen columns from the left. The 36-px leading
 *  timer / chevron column is *not* in here — frozen columns stick to the
 *  scroll container's left edge, the timer column simply scrolls under them.
 *  Includes every column key that has a header menu. */
const FREEZE_ORDER: ColKey[] = [
  'node',
  'type',
  'estimate',
  'actual',
  'timePeriod',
  'status',
  'parent',
  'subItems',
  'predecessor',
  'successor',
];

/** Shared empty fallbacks used when a per-task derived Map has no entry.
 *  Critical for memo stability: every row hitting a "no children" case
 *  must get the **same** [] reference, otherwise `React.memo(Row)` sees
 *  a new array prop every render and bails out. */
const EMPTY_TASK_ARRAY: Task[] = [];
const EMPTY_ID_SET: Set<string> = new Set<string>();

export function TaskTableView({
  active,
  showArchived,
  onShowArchived,
  tasks,
  relations,
  index,
  blocks,
  ownElapsedByTaskId,
  selectedId,
  onSelect,
  onChange,
  activeTimerTaskId,
  onStartTimer,
  onStopTimer,
  onToggleStack,
  onToggleArchive,
  today,
  stackMemberOf,
  highlight,
}: {
  /** The filter panel's archive chip: the planning views share one choice. */
  showArchived: boolean;
  onShowArchived: () => void;
  /** Whether the table is the currently-shown view. The component is now KEPT
   *  MOUNTED across view switches (App.tsx wraps it in <Activity>), so this is
   *  the signal that replaces mount/unmount: false→true = the user just entered
   *  the table, which is when the recency snapshot must re-freeze (T3). */
  active: boolean;
  tasks: Task[];
  relations: TaskRelation[];
  index: TaskTreeIndex;
  /** Every TimeBlock — drives the "recently worked" sort's last-touched ranking. */
  blocks: TimeBlock[];
  /** Per-task own elapsed time in ms (NOT rolled up — we roll up per-row using `index`). */
  ownElapsedByTaskId: Map<string, number>;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onChange: () => Promise<void> | void;
  activeTimerTaskId: string | null;
  onStartTimer: (taskId: string) => Promise<void> | void;
  onStopTimer: () => Promise<void> | void;
  /** Pick the task up for the current campaign, or put it back down — whichever
   *  way round it currently is (`Task.stackedAt`). See `hooks/useStack.ts`. */
  onToggleStack: (taskId: string) => void;
  /** Archive a task with its subtree, or bring it back (`lib/taskScope.ts`). */
  onToggleArchive: (taskId: string) => void;
  today: TodayControl;
  /** The stack member a task belongs to (itself / an ancestor / none). */
  stackMemberOf: (taskId: string) => string | undefined;
  /** Tasks to bring into view and light up — the assistant handing over what
   *  it just created (docs/ai-agent.md X5). A new nonce re-triggers. */
  highlight?: { ids: string[]; nonce: number } | null;
}) {
  const t = useT();
  const tasksById = useMemo(() => new Map(tasks.map((task) => [task.id, task] as const)), [tasks]);
  const { options: typeOptions, byId: byTypeId } = useTaskTypes();
  const { options: statusOptions, orderOf: statusOrderOf } = useTaskStatuses();
  const { prefs: appPrefs, update: updateAppPrefs } = useAppPrefs();
  const scheme = appPrefs.table;

  // --- Toolbar: search / sort / filter ---------------------------------
  const [search, setSearch] = useState('');
  // Multi-sort (priority order), persisted to localStorage so it survives both
  // view switches (this component unmounts) and full reloads.
  const [{ value: sorts0, ok: sortsOk }] = useState(() =>
    loadPersisted<SortSpec[]>(SORTS_KEY, [], (stored) => sanitizeSorts(stored)),
  );
  const [sorts, setSorts] = useState<SortSpec[]>(sorts0);
  useEffect(() => {
    // Interlock: a value that came from a FAILED read is never written back
    // over the stored one (lib/persistedPrefs.ts).
    persistPersisted(SORTS_KEY, sorts, sortsOk);
  }, [sorts, sortsOk]);
  const [{ value: filter0, ok: filterOk }] = useState(() =>
    loadPersisted<FilterSpec>(FILTER_KEY, EMPTY_FILTER(), (stored) => sanitizeFilter(stored)),
  );
  const [filter, setFilter] = useState<FilterSpec>(filter0);
  useEffect(() => {
    // Sets don't survive JSON.stringify — persist the arrays the loader expects.
    persistPersisted(
      FILTER_KEY,
      { statuses: [...filter.statuses], types: [...filter.types] },
      filterOk,
    );
  }, [filter, filterOk]);

  const searchActive = search.trim() !== '';
  const filterActive = filter.statuses.size > 0 || filter.types.size > 0;
  // A single "recently worked" sort reorders the tree (families move together);
  // any other sort, or a search, flattens into a Notion-style list. A filter
  // on its own keeps the tree (matching rows + their ancestors stay nested),
  // so it is NOT a flattening condition.
  const recencyOnly = sorts.length === 1 && sorts[0]?.col === 'recent';
  const flatMode = searchActive || (sorts.length > 0 && !recencyOnly);

  /** Does a task pass the active status/type filter? (AND across both facets.) */
  const matchesFilter = useCallback(
    (task: Task) => {
      if (filter.statuses.size > 0 && !filter.statuses.has(task.status)) return false;
      if (filter.types.size > 0 && !(task.type !== undefined && filter.types.has(task.type)))
        return false;
      return true;
    },
    [filter],
  );

  // Tree order: each parent followed by its descendants. Everything is expanded
  // by default; `collapsed` holds the ids the user has folded shut.
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const expanded = useMemo(() => {
    const s = new Set<string>();
    for (const task of tasks) if (!collapsed.has(task.id)) s.add(task.id);
    return s;
  }, [tasks, collapsed]);

  // Rolled-up actual per task (so the Actual sort matches the displayed value).
  const rolledActualByTask = useMemo(() => {
    const m = new Map<string, number>();
    for (const task of tasks) m.set(task.id, rollupSum(task.id, ownElapsedByTaskId, index));
    return m;
  }, [tasks, ownElapsedByTaskId, index]);

  // Own (self) estimate per task, then the rolled-up estimate = own + every
  // descendant's estimate. Mirrors Actual so a parent shows its own time plus
  // its children's, instead of just its own.
  const ownEstimateByTask = useMemo(() => {
    const m = new Map(index.hiddenEstimates);
    for (const task of tasks) {
      if (task.estimateMinutes !== undefined) m.set(task.id, task.estimateMinutes);
    }
    return m;
  }, [tasks, index]);
  const rolledEstimateByTask = useMemo(() => {
    const m = new Map<string, number>();
    for (const task of tasks) m.set(task.id, rollupSum(task.id, ownEstimateByTask, index));
    return m;
  }, [tasks, ownEstimateByTask, index]);

  // Dynamic intensity: the observed metric range across all rows, so the tint
  // maps shortest→lightest, longest→deepest (see blockTintBackground).
  const intensityRange = useMemo(
    () =>
      intensityRangeOf(
        // Both metrics ROLLED UP, matching the Actual / Estimated columns —
        // depth has to agree with the figures the same row prints.
        tasks.map((tk) => ({
          elapsedMs: rolledActualByTask.get(tk.id) ?? 0,
          estimateMin: rolledEstimateByTask.get(tk.id) ?? 0,
        })),
        scheme,
      ),
    [tasks, rolledActualByTask, rolledEstimateByTask, scheme],
  );

  // ── Pre-computed per-row derived data ──────────────────────────────────
  // The render hot path used to run all of this inline inside `rows.map`,
  // so every parent re-render (toolbar typing, column hover, menu toggle…)
  // re-ran O(rows × tree-walks) of work. Now each Map is memoised on the
  // raw data it depends on, and `Row` just does Map.get's.
  //
  // The returned `Task[]` / `Set<string>` references are stable as long as
  // `tasks` / `index` don't change, so a memoised `Row` stays memo-hit on
  // them across unrelated parent state changes.
  const parentByTaskId = useMemo(() => {
    const m = new Map<string, Task | undefined>();
    for (const t of tasks) {
      const pid = index.parentOf.get(t.id);
      m.set(t.id, pid ? tasksById.get(pid) : undefined);
    }
    return m;
  }, [tasks, index, tasksById]);

  const childTasksByTaskId = useMemo(() => {
    const m = new Map<string, Task[]>();
    for (const t of tasks) {
      const ids = index.childrenOf.get(t.id) ?? [];
      const arr: Task[] = [];
      for (const id of ids) {
        const ct = tasksById.get(id);
        if (ct) arr.push(ct);
      }
      m.set(t.id, arr);
    }
    return m;
  }, [tasks, index, tasksById]);

  const predecessorsByTaskId = useMemo(() => {
    const m = new Map<string, Task[]>();
    for (const t of tasks) {
      const ids = index.predecessorsOf.get(t.id) ?? [];
      const arr: Task[] = [];
      for (const id of ids) {
        const pt = tasksById.get(id);
        if (pt) arr.push(pt);
      }
      m.set(t.id, arr);
    }
    return m;
  }, [tasks, index, tasksById]);

  const successorsByTaskId = useMemo(() => {
    const m = new Map<string, Task[]>();
    for (const t of tasks) {
      const ids = index.successorsOf.get(t.id) ?? [];
      const arr: Task[] = [];
      for (const id of ids) {
        const st = tasksById.get(id);
        if (st) arr.push(st);
      }
      m.set(t.id, arr);
    }
    return m;
  }, [tasks, index, tasksById]);

  // Cycle-avoidance excludes for the four picker columns. Each row used to
  // build these from scratch every render (including an O(subtree)
  // descendants walk and an O(depth) ancestor walk per row). Pre-computed
  // once so Row only does a Map lookup.
  const excludesByTaskId = useMemo(() => {
    const parentEx = new Map<string, Set<string>>();
    const subItemEx = new Map<string, Set<string>>();
    const predEx = new Map<string, Set<string>>();
    const succEx = new Map<string, Set<string>>();
    for (const t of tasks) {
      const tid = t.id;
      const descSet = descendantsOf(tid, index);
      const childIds = index.childrenOf.get(tid) ?? [];
      const predIds = index.predecessorsOf.get(tid) ?? [];
      const succIds = index.successorsOf.get(tid) ?? [];
      const parentId = index.parentOf.get(tid);

      // Ancestor chain (self excluded).
      const ancSet = new Set<string>();
      for (let cur = index.parentOf.get(tid); cur !== undefined; cur = index.parentOf.get(cur)) {
        if (ancSet.has(cur)) break;
        ancSet.add(cur);
      }

      // contains ⇎ precedes: a pair may have ONE of the two, never both. The
      // containment pickers (parent / sub-item) therefore also exclude this
      // task's precedence partners, and the precedence pickers exclude its
      // whole containment chain (ancestors + descendants). Intra-subtree
      // precedence is meaningless (the layout skips it) — see
      // docs/views/graph.md.
      const pe = new Set<string>([tid, ...descSet, ...predIds, ...succIds]);
      if (parentId) pe.add(parentId);
      parentEx.set(tid, pe);

      subItemEx.set(tid, new Set<string>([tid, ...childIds, ...ancSet, ...predIds, ...succIds]));

      predEx.set(tid, new Set<string>([tid, ...predIds, ...succIds, ...ancSet, ...descSet]));
      succEx.set(tid, new Set<string>([tid, ...succIds, ...predIds, ...ancSet, ...descSet]));
    }
    return { parentEx, subItemEx, predEx, succEx };
  }, [tasks, index]);

  // When a task was last worked on: the most recent end (or start, for an
  // open block) across its time blocks. A task with no blocks falls back to
  // its `createdAt` (NOT 0), so a freshly-created task sorts by creation time
  // among the recently-worked ones instead of sinking to the bottom — blocks
  // are always newer than creation, so worked tasks still rank by their block
  // time. The actively-running task needs NO artificial pin: its open block has
  // `startedAt ≈ now`, the newest timestamp of all, so it naturally ranks top.
  // Depending on `activeTimerTaskId` here would also make this recompute on
  // every timer click — but the displayed order is frozen on entry anyway
  // (see the recency snapshot below), so we keep this purely time-based.
  // (Matches the graph time-axis's createdAt fallback + running-block rule.)
  const lastWorkedByTaskId = useMemo(() => {
    const m = new Map<string, number>();
    for (const task of tasks) m.set(task.id, task.createdAt);
    for (const b of blocks) {
      const ts = b.endedAt ?? b.startedAt;
      if (ts > (m.get(b.taskId) ?? 0)) m.set(b.taskId, ts);
    }
    return m;
  }, [tasks, blocks]);

  // Per-subtree recency: max last-worked across self + all descendants. A
  // single recently-touched leaf therefore lifts its whole family — used to
  // order both the roots and each node's children in the recency tree.
  const subtreeRecencyByTask = useMemo(() => {
    const m = new Map<string, number>();
    for (const task of tasks) m.set(task.id, rollupMax(task.id, lastWorkedByTaskId, index));
    return m;
  }, [tasks, lastWorkedByTaskId, index]);

  // ── Frozen recency snapshot — graph P4「机器绝不在用户眼皮底下挪东西」on the table ──
  // The "recently worked" order is captured the moment you ENTER the table, and
  // re-captured ONCE more the first time real block data lands (blocks load
  // async, starting []). After that it is FROZEN: clicking a timer, elapsed time
  // ticking, or a block closing all change `blocks` live — but the DISPLAYED
  // order must NOT reshuffle while you watch. The new order only appears when you
  // leave and come back. This mirrors the graph's "点计时键当场不动，下次进图看到
  // 结算后的静止画面".
  //
  // The table is now KEPT MOUNTED across view switches (App.tsx <Activity>), so
  // "entry" is no longer a fresh mount — it's the `active` prop going false→true.
  // On that transition we re-arm the capture (clear the guards) so the snapshot
  // re-freezes against the now-settled data, exactly as a remount used to.
  //
  // New tasks created while viewing aren't in the snapshot, so `rank()` gives
  // them +∞ and they surface at the TOP as a fresh dynamic ("新建也算新动态、
  // 该在最上面") without disturbing any other row's frozen position.
  //
  // Capture happens during render (not in an effect) so the very first paint
  // already uses the frozen map — a lazy-cache ref write, idempotent under
  // StrictMode's double render.
  const frozenSubtreeRecencyRef = useRef<Map<string, number> | null>(null);
  const frozenLastWorkedRef = useRef<Map<string, number> | null>(null);
  const didFreezeRecencyRef = useRef(false);
  const sawBlocksRef = useRef(false);
  const prevActiveRef = useRef(active);
  {
    // Re-entering the table (false→true) re-arms the snapshot capture below.
    if (active && !prevActiveRef.current) {
      didFreezeRecencyRef.current = false;
      sawBlocksRef.current = false;
    }
    prevActiveRef.current = active;
    const firstBlocksLoad = !sawBlocksRef.current && blocks.length > 0;
    if (!didFreezeRecencyRef.current || firstBlocksLoad) {
      frozenSubtreeRecencyRef.current = subtreeRecencyByTask;
      frozenLastWorkedRef.current = lastWorkedByTaskId;
      didFreezeRecencyRef.current = true;
      if (blocks.length > 0) sawBlocksRef.current = true;
    }
  }
  const frozenSubtreeRecency = frozenSubtreeRecencyRef.current ?? subtreeRecencyByTask;
  const frozenLastWorked = frozenLastWorkedRef.current ?? lastWorkedByTaskId;

  // Tree mode (no search, no flattening sort): keep the parent→child
  // indentation. Recency-only reorders siblings by subtree activity; an active
  // filter prunes to matching rows + their ancestors (ancestors that don't
  // themselves match come back `dimmed`). Flat mode (search / field sorts)
  // builds a Notion-style chained list, comparing criteria in priority order.
  const rows = useMemo<FlatTreeRow[]>(() => {
    if (!flatMode) {
      // Frozen snapshot (see above) + new-tasks-to-top, as a shared pure helper
      // so this and its regression test can't drift (docs views/table.md T3/T4).
      const order = recencyOnly
        ? makeRecencyOrder(frozenSubtreeRecency, sorts[0]?.dir ?? 'desc')
        : undefined;
      const isMatch = filterActive
        ? (id: string) => {
            const tk = tasksById.get(id);
            return tk ? matchesFilter(tk) : false;
          }
        : undefined;
      return buildTreeRows(tasks, index, expanded, { order, isMatch });
    }

    let arr = tasks.slice();
    if (filterActive) arr = arr.filter(matchesFilter);
    const q = search.trim().toLowerCase();
    if (q) arr = arr.filter((task) => task.title.toLowerCase().includes(q));
    if (sorts.length > 0) {
      const cmps = sorts.map((s) =>
        makeKeyComparator(s, byTypeId, statusOrderOf, rolledActualByTask, rolledEstimateByTask, frozenLastWorked),
      );
      arr.sort((a, b) => {
        for (const cmp of cmps) {
          const r = cmp(a, b);
          if (r !== 0) return r;
        }
        return 0;
      });
    }
    return arr.map((task) => ({ task, depth: 0, hasChildren: false, isExpanded: false }));
  }, [
    flatMode,
    recencyOnly,
    sorts,
    frozenSubtreeRecency,
    filterActive,
    matchesFilter,
    tasks,
    index,
    expanded,
    tasksById,
    search,
    byTypeId,
    statusOrderOf,
    rolledActualByTask,
    rolledEstimateByTask,
    frozenLastWorked,
  ]);

  // Hand-over from the assistant: unfold the path to each task, drop a search
  // that would hide them, light them up; the effect below scrolls to the first
  // once its row exists.
  const [lit, setLit] = useState<Set<string>>(EMPTY_ID_SET);
  const scrollToLitRef = useRef(false);
  useEffect(() => {
    if (!highlight?.ids.length) return;
    const open = ancestorsToOpen(highlight.ids, index);
    setCollapsed((prev) => {
      if (![...open].some((id) => prev.has(id))) return prev;
      const next = new Set(prev);
      for (const id of open) next.delete(id);
      return next;
    });
    setSearch('');
    setLit(new Set(highlight.ids));
    scrollToLitRef.current = true;
    const timer = setTimeout(() => setLit(EMPTY_ID_SET), 2600);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [highlight?.nonce]);

  const toggleExpand = useCallback((id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  // ── Row virtualization ────────────────────────────────────────────────────
  // Only the rows in view (plus overscan) are mounted. Rendering all 300+ rows
  // synchronously on mount was a ~1–2s main-thread block (each row carries four
  // RelationCell pickers); windowing keeps the render flat regardless of task
  // count, so opening the table is instant. Heights are measured (rows vary:
  // wrapped titles, timer chrome), and `scrollMargin` = the sticky header's
  // height, since the rows begin below it in flow.
  const scrollRef = useRef<HTMLDivElement>(null);
  const theadRef = useRef<HTMLTableSectionElement>(null);
  const [headerH, setHeaderH] = useState(0);
  useEffect(() => {
    const el = theadRef.current;
    if (!el) return;
    const update = () => setHeaderH(el.offsetHeight);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 38,
    overscan: 6,
    scrollMargin: headerH,
  });
  useEffect(() => {
    if (!scrollToLitRef.current || lit.size === 0) return;
    const at = rows.findIndex((r) => lit.has(r.task.id));
    if (at < 0) return;
    scrollToLitRef.current = false;
    rowVirtualizer.scrollToIndex(at, { align: 'center' });
  }, [rows, lit, rowVirtualizer]);
  const virtualRows = rowVirtualizer.getVirtualItems();
  const totalSize = rowVirtualizer.getTotalSize();
  const padTop = virtualRows.length > 0 ? virtualRows[0]!.start - headerH : 0;
  const padBottom =
    virtualRows.length > 0 ? totalSize + headerH - virtualRows[virtualRows.length - 1]!.end : 0;

  const { widths, setWidth } = useColumnWidths<ColKey>(
    DEFAULT_WIDTHS,
    'certain.tableColWidths.v1',
    FORMER_WIDTHS,
  );

  // --- Relation mutation helpers ----------------------------------------
  // All wrapped in `useCallback` so the references handed to memoised `Row`s
  // stay stable across unrelated parent re-renders (toolbar typing, resize
  // drag, menu toggle, …). They read `tasks` / `relations` via refs so the
  // deps stay narrow without going stale — `onChange` reloads both right
  // after a mutation anyway.
  const tasksRef = useRef(tasks);
  tasksRef.current = tasks;
  const relationsRef = useRef(relations);
  relationsRef.current = relations;
  const setParent = useCallback(
    async (childId: string, newParentId: string | null) => {
      const rels = relationsRef.current;
      const existing = rels.find((r) => r.type === 'contains' && r.toTaskId === childId);
      if (existing) await store.deleteRelation(existing.id);
      // Reparenting outside the graph flips the frame of this task's stored
      // graph coords (root-absolute ⇄ parent-relative), so the old values are
      // stale — clear them so autoSeedPositions reseeds the node tidily instead
      // of stretching the new container to wrap it (docs/views/graph.md P4).
      const ts = tasksRef.current;
      let inherit: ReturnType<typeof inheritedChildType> = null;
      if (newParentId) {
        const child = ts.find((t) => t.id === childId);
        const parent = ts.find((t) => t.id === newParentId);
        inherit = child ? inheritedChildType(child, parent) : null;
      }
      await store.updateTask(childId, {
        graphX: undefined,
        graphY: undefined,
        ...(inherit ? { type: inherit } : {}),
      });
      if (newParentId) {
        await store.createRelation({
          fromTaskId: newParentId,
          toTaskId: childId,
          type: 'contains',
        });
      }
      await onChange();
    },
    [onChange],
  );

  const linkChild = useCallback(
    async (parentId: string, childId: string) => {
      const rels = relationsRef.current;
      const existing = rels.find((r) => r.type === 'contains' && r.toTaskId === childId);
      if (existing && existing.fromTaskId !== parentId) {
        await store.deleteRelation(existing.id);
      }
      await store.createRelation({ fromTaskId: parentId, toTaskId: childId, type: 'contains' });
      const ts = tasksRef.current;
      const child = ts.find((t) => t.id === childId);
      const parent = ts.find((t) => t.id === parentId);
      const inherit = child && inheritedChildType(child, parent);
      // Clear the child's stale graph coords (see setParent) so it seeds tidily
      // inside this container instead of stretching it.
      await store.updateTask(childId, {
        graphX: undefined,
        graphY: undefined,
        ...(inherit ? { type: inherit } : {}),
      });
      await onChange();
    },
    [onChange],
  );

  const unlinkChild = useCallback(
    async (parentId: string, childId: string) => {
      const rel = relationsRef.current.find(
        (r) => r.type === 'contains' && r.fromTaskId === parentId && r.toTaskId === childId,
      );
      if (rel) await store.deleteRelation(rel.id);
      await onChange();
    },
    [onChange],
  );

  const linkPredecessor = useCallback(
    async (taskId: string, predecessorId: string) => {
      await store.createRelation({
        fromTaskId: predecessorId,
        toTaskId: taskId,
        type: 'precedes',
      });
      await onChange();
    },
    [onChange],
  );

  const unlinkPredecessor = useCallback(
    async (taskId: string, predecessorId: string) => {
      const rel = relationsRef.current.find(
        (r) => r.type === 'precedes' && r.fromTaskId === predecessorId && r.toTaskId === taskId,
      );
      if (rel) await store.deleteRelation(rel.id);
      await onChange();
    },
    [onChange],
  );

  const linkSuccessor = useCallback(
    async (taskId: string, successorId: string) => {
      await store.createRelation({
        fromTaskId: taskId,
        toTaskId: successorId,
        type: 'precedes',
      });
      await onChange();
    },
    [onChange],
  );

  const unlinkSuccessor = useCallback(
    async (taskId: string, successorId: string) => {
      const rel = relationsRef.current.find(
        (r) => r.type === 'precedes' && r.fromTaskId === taskId && r.toTaskId === successorId,
      );
      if (rel) await store.deleteRelation(rel.id);
      await onChange();
    },
    [onChange],
  );

  // --- Right-click context menu ----------------------------------------
  // Dismissal (outside press / Escape / scroll) lives inside <ContextMenu>, so
  // there's no local listener here any more — two of them would race, and the
  // local one would win by closing the menu before its own click landed.
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);

  const openMenu = useCallback((id: string, x: number, y: number) => {
    setMenu({ id, x, y });
  }, []);

  const createSubtask = async (parentId: string) => {
    const parent = tasks.find((t) => t.id === parentId);
    const created = await store.createTask({
      title: t('table.newSubtaskTitle'),
      status: 'todo',
      ...(parent?.type ? { type: parent.type } : {}),
    });
    await store.createRelation({
      fromTaskId: parentId,
      toTaskId: created.id,
      type: 'contains',
    });
    await onChange();
    // Open the freshly created task so the user can rename it inline.
    onSelect(created.id);
  };

  const deleteTask = async (id: string) => {
    await store.deleteTask(id);
    await onChange();
  };

  // --- Per-column prefs (custom label / wrap content) ------------------
  const [{ value: colPrefs0, ok: colPrefsOk }] = useState(() =>
    loadPersisted<Partial<Record<ColKey, ColPref>>>(
      COL_PREFS_KEY,
      {},
      (stored) => (stored && typeof stored === 'object' ? (stored as Partial<Record<ColKey, ColPref>>) : {}),
    ),
  );
  const [colPrefs, setColPrefs] = useState<Partial<Record<ColKey, ColPref>>>(colPrefs0);
  useEffect(() => {
    persistPersisted(COL_PREFS_KEY, colPrefs, colPrefsOk);
  }, [colPrefs, colPrefsOk]);
  const updateColPref = useCallback((key: ColKey, patch: ColPref) => {
    setColPrefs((prev) => {
      const next = { ...prev[key], ...patch };
      // Drop empty label so the original i18n label comes back through.
      if (next.label !== undefined && next.label.trim() === '') {
        delete next.label;
      }
      return { ...prev, [key]: next };
    });
  }, []);

  // Cumulative left offset for each frozen column, stacking from the scroll
  // container's left edge. A column not in the map is not frozen.
  const frozenLefts = useMemo(() => {
    const map = new Map<ColKey, number>();
    let cum = 0;
    for (const col of FREEZE_ORDER) {
      if (colPrefs[col]?.frozen) {
        map.set(col, cum);
        cum += widths[col];
      }
    }
    return map;
  }, [colPrefs, widths]);

  // Rightmost frozen column — its right edge gets a chunkier separator so the
  // frozen / scrolling boundary reads at a glance, no matter the scroll pos.
  const lastFrozenCol = useMemo<ColKey | null>(() => {
    let last: ColKey | null = null;
    for (const col of FREEZE_ORDER) if (colPrefs[col]?.frozen) last = col;
    return last;
  }, [colPrefs]);

  // --- Column header menu (click on column name) -----------------------
  const [headerMenu, setHeaderMenu] = useState<{
    colKey: ColKey;
    fieldKey: keyof typeof F;
    rect: DOMRect;
  } | null>(null);
  useEffect(() => {
    if (!headerMenu) return;
    const onDown = (e: PointerEvent) => {
      if ((e.target as HTMLElement).closest('[data-table-headermenu]')) return;
      setHeaderMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setHeaderMenu(null);
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [headerMenu]);
  const openHeaderMenu = useCallback(
    (colKey: ColKey, fieldKey: keyof typeof F, rect: DOMRect) => {
      setHeaderMenu({ colKey, fieldKey, rect });
    },
    [],
  );

  // --- Footer summary / calculation bar --------------------------------
  const [summaryMenu, setSummaryMenu] = useState<{ colKey: ColKey; rect: DOMRect } | null>(null);
  useEffect(() => {
    if (!summaryMenu) return;
    const onDown = (e: PointerEvent) => {
      if ((e.target as HTMLElement).closest('[data-table-summarymenu], [data-table-summary]')) return;
      setSummaryMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSummaryMenu(null);
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [summaryMenu]);
  const openSummaryMenu = useCallback((colKey: ColKey, rect: DOMRect) => {
    setSummaryMenu({ colKey, rect });
  }, []);

  // Footer aggregates run over the tasks the filter/search actually surfaces.
  // Flat mode: the displayed list. Tree mode with a filter: every matching
  // task (ignoring collapse, which only hides rows visually). Plain tree: all.
  const visibleTasks = useMemo(() => {
    if (flatMode) return rows.map((r) => r.task);
    if (filterActive) return tasks.filter(matchesFilter);
    return tasks;
  }, [flatMode, filterActive, matchesFilter, rows, tasks]);
  const summaryValues = useMemo(() => {
    const m = new Map<ColKey, string>();
    for (const [, colKey] of DATA_COLUMNS) {
      const agg = colPrefs[colKey]?.agg ?? 'none';
      if (agg !== 'none') {
        m.set(
          colKey,
          computeSummary(colKey, agg, visibleTasks, index, ownElapsedByTaskId, {
            rolledActualByTask,
            rolledEstimateByTask,
          }),
        );
      }
    }
    return m;
  }, [visibleTasks, index, ownElapsedByTaskId, rolledActualByTask, rolledEstimateByTask, colPrefs]);

  return (
    <div className="flex h-full flex-col">
      <NewTaskBar
        onCreated={onChange}
        trailing={
          <TableToolbar
            search={search}
            onSearch={setSearch}
            sorts={sorts}
            onSortsChange={setSorts}
            filter={filter}
            onFilter={setFilter}
            showArchived={showArchived}
            onShowArchived={onShowArchived}
            typeOptions={typeOptions}
            statusOptions={statusOptions}
            scheme={scheme}
            onSchemeChange={(patch) => updateAppPrefs({ table: patch })}
            onUnify={() =>
              updateAppPrefs({
                graph: { ...scheme },
                timeline: { ...scheme },
                board: { ...scheme },
              })
            }
          />
        }
      />
      <div ref={scrollRef} className="flex-1 overflow-auto">
        <table
          className="text-body min-w-full [&_th]:border-r [&_th]:border-[var(--color-border)] [&_td]:border-r [&_td]:border-[var(--color-border)] [&_tr>:last-child]:border-r-0"
          style={{ width: 'max-content', tableLayout: 'fixed' }}
        >
          <colgroup>
            <col style={{ width: 36 }} />
            <col style={{ width: widths.node }} />
            <col style={{ width: widths.type }} />
            <col style={{ width: widths.estimate }} />
            <col style={{ width: widths.actual }} />
            <col style={{ width: widths.timePeriod }} />
            <col style={{ width: widths.status }} />
            <col style={{ width: widths.parent }} />
            <col style={{ width: widths.subItems }} />
            <col style={{ width: widths.predecessor }} />
            <col style={{ width: widths.successor }} />
            <col style={{ width: 40 }} />
          </colgroup>
          {/* `border-b` on a <tr> inside a sticky <thead> is unreliable in
           *  Chromium — the row/group borders are dropped by the table layout
           *  whenever the thead pins, so the line under the header flickered
           *  out as soon as the user scrolled. A box-shadow on the thead
           *  itself paints in a layer that survives sticky positioning, so
           *  it draws a stable 1-px line under the header at every scroll
           *  position. */}
          <thead ref={theadRef} className="sticky top-0 bg-[var(--color-bg)] z-10 shadow-[0_1px_0_0_var(--color-border)]">
            <tr>
              <Th />
              {DATA_COLUMNS.map(([fieldKey, colKey]) => (
                <FieldTh
                  key={colKey}
                  fieldKey={fieldKey}
                  colKey={colKey}
                  widths={widths}
                  setWidth={setWidth}
                  labelOverride={colPrefs[colKey]?.label}
                  onOpenMenu={openHeaderMenu}
                  frozenLeft={frozenLefts.get(colKey)}
                  isLastFrozen={lastFrozenCol === colKey}
                />
              ))}
              <Th />
            </tr>
          </thead>
          <tbody>
            {padTop > 0 && (
              <tr aria-hidden>
                <td colSpan={12} style={{ height: padTop, padding: 0, border: 0 }} />
              </tr>
            )}
            {virtualRows.map((vRow) => {
              const flatRow = rows[vRow.index]!;
              const task = flatRow.task;
              const rolledUpElapsedMs = rolledActualByTask.get(task.id) ?? 0;
              const rolledUpEstimateMin = rolledEstimateByTask.get(task.id) ?? 0;
              const childTasks = childTasksByTaskId.get(task.id) ?? EMPTY_TASK_ARRAY;
              return (
                <Row
                  key={task.id}
                  innerRef={rowVirtualizer.measureElement}
                  dataIndex={vRow.index}
                  task={task}
                  depth={flatRow.depth}
                  hasChildren={flatRow.hasChildren}
                  isExpanded={flatRow.isExpanded}
                  dimmed={flatRow.dimmed}
                  onToggleExpand={toggleExpand}
                  isSelected={task.id === selectedId}
                  isLit={lit.has(task.id)}
                  isTimerActive={task.id === activeTimerTaskId}
                  rolledUpElapsedMs={rolledUpElapsedMs}
                  intensityRange={intensityRange}
                  rolledUpEstimateMin={rolledUpEstimateMin}
                  hasChildrenEstimate={
                    childTasks.length > 0 &&
                    rolledUpEstimateMin > (ownEstimateByTask.get(task.id) ?? 0)
                  }
                  hasChildrenElapsed={
                    childTasks.length > 0 &&
                    rolledUpElapsedMs > (ownElapsedByTaskId.get(task.id) ?? 0)
                  }
                  parent={parentByTaskId.get(task.id)}
                  childTasks={childTasks}
                  predecessors={predecessorsByTaskId.get(task.id) ?? EMPTY_TASK_ARRAY}
                  successors={successorsByTaskId.get(task.id) ?? EMPTY_TASK_ARRAY}
                  allTasks={tasks}
                  parentExcludes={excludesByTaskId.parentEx.get(task.id) ?? EMPTY_ID_SET}
                  subItemExcludes={excludesByTaskId.subItemEx.get(task.id) ?? EMPTY_ID_SET}
                  predExcludes={excludesByTaskId.predEx.get(task.id) ?? EMPTY_ID_SET}
                  succExcludes={excludesByTaskId.succEx.get(task.id) ?? EMPTY_ID_SET}
                  onSelect={onSelect}
                  onStartTimer={onStartTimer}
                  onStopTimer={onStopTimer}
                  onSetParent={setParent}
                  onLinkChild={linkChild}
                  onUnlinkChild={unlinkChild}
                  onLinkPredecessor={linkPredecessor}
                  onUnlinkPredecessor={unlinkPredecessor}
                  onLinkSuccessor={linkSuccessor}
                  onUnlinkSuccessor={unlinkSuccessor}
                  onChange={onChange}
                  onOpenMenu={openMenu}
                  wrapTitle={!!colPrefs.node?.wrap}
                  frozenLefts={frozenLefts}
                  lastFrozenCol={lastFrozenCol}
                  scheme={scheme}
                />
              );
            })}
            {padBottom > 0 && (
              <tr aria-hidden>
                <td colSpan={12} style={{ height: padBottom, padding: 0, border: 0 }} />
              </tr>
            )}
          </tbody>
          <tfoot>
            <tr>
              {/* leading timer column */}
              <td
                className="bg-[var(--color-bg)] border-t border-[var(--color-border)]"
                style={{ position: 'sticky', bottom: 0, zIndex: 1 }}
              />
              {DATA_COLUMNS.map(([, colKey]) => (
                <SummaryCell
                  key={colKey}
                  colKey={colKey}
                  agg={colPrefs[colKey]?.agg ?? 'none'}
                  value={summaryValues.get(colKey) ?? ''}
                  frozenLeft={frozenLefts.get(colKey)}
                  isLastFrozen={lastFrozenCol === colKey}
                  onOpenMenu={openSummaryMenu}
                />
              ))}
              {/* trailing delete column */}
              <td
                className="bg-[var(--color-bg)] border-t border-[var(--color-border)]"
                style={{ position: 'sticky', bottom: 0, zIndex: 1 }}
              />
            </tr>
          </tfoot>
        </table>
        {/* Below the table, not a row of it: a row is as wide as every column
         *  together, and its middle lies past the window's edge. */}
        {rows.length === 0 && (
          <div data-table-empty className="sticky left-0 mx-auto max-w-xl px-6 py-12 text-center text-body text-[var(--color-fg-dim)]">
            <TellAssistant className="mx-auto" />
            <p className="mt-6 text-label">{t('table.empty')}</p>
          </div>
        )}
      </div>
      {menu &&
        (() => {
          const task = tasksById.get(menu.id);
          if (!task) return null;
          return (
            <ContextMenu
              x={menu.x}
              y={menu.y}
              entries={taskMenuEntries({
                task,
                t,
                isTimerActive: menu.id === activeTimerTaskId,
                hasParent: index.parentOf.has(menu.id),
                stackMember: stackMemberOf(menu.id),
                today,
                features: featuresOf(appPrefs),
                onOpen: () => onSelect(menu.id),
                onAddChild: () => void createSubtask(menu.id),
                onToggleTimer: () =>
                  menu.id === activeTimerTaskId ? onStopTimer() : onStartTimer(menu.id),
                onToggleStack: () => onToggleStack(menu.id),
                onDetach: () => void setParent(menu.id, null),
                onToggleArchive: () => onToggleArchive(menu.id),
                onDelete: () => void deleteTask(menu.id),
              })}
              onClose={() => setMenu(null)}
            />
          );
        })()}
      {headerMenu && (
        <ColumnHeaderMenu
          colKey={headerMenu.colKey}
          fieldKey={headerMenu.fieldKey}
          rect={headerMenu.rect}
          pref={colPrefs[headerMenu.colKey] ?? {}}
          onChange={updateColPref}
          onClose={() => setHeaderMenu(null)}
        />
      )}
      {summaryMenu && (
        <SummaryMenu
          colKey={summaryMenu.colKey}
          current={colPrefs[summaryMenu.colKey]?.agg ?? 'none'}
          rect={summaryMenu.rect}
          onChange={(key, agg) => updateColPref(key, { agg })}
          onClose={() => setSummaryMenu(null)}
        />
      )}
    </div>
  );
}

// — Th —————————————————————————————————————————————————————————————

function Th({
  children,
  icon,
  colKey,
  fieldKey,
  widths,
  setWidth,
  onOpenMenu,
  frozenLeft,
  isLastFrozen,
}: {
  children?: React.ReactNode;
  icon?: React.ReactNode;
  colKey?: ColKey;
  fieldKey?: keyof typeof F;
  widths?: Record<ColKey, number>;
  setWidth?: (key: ColKey, width: number) => void;
  onOpenMenu?: (colKey: ColKey, fieldKey: keyof typeof F, rect: DOMRect) => void;
  /** If set, the column is frozen and sticks at this left offset (px). */
  frozenLeft?: number;
  /** True iff this column is the *rightmost* frozen one — gets a chunkier
   *  right border so the freeze boundary is obvious at a glance. */
  isLastFrozen?: boolean;
}) {
  const resizable = colKey !== undefined && widths !== undefined && setWidth !== undefined;
  const clickable = colKey !== undefined && fieldKey !== undefined && onOpenMenu !== undefined;
  const style: React.CSSProperties = {};
  if (frozenLeft !== undefined) {
    style.position = 'sticky';
    style.left = frozenLeft;
    style.zIndex = 15;
  }
  if (frozenLeft !== undefined) {
    // `[&_th]:border-r` is unreliable on sticky cells — Chromium can drop
    // the table border during horizontal scroll. So a frozen header cell
    // paints its right edge via an *inset* box-shadow (drawn inside the
    // cell's own paint, can't be clipped by anything outside it); the
    // rightmost frozen cell stacks the soft outer drop shadow on top of
    // that for the floating-card effect.
    style.boxShadow = isLastFrozen
      ? 'inset -1px 0 0 0 var(--color-border), 6px 0 8px -4px rgba(0, 0, 0, 0.25)'
      : 'inset -1px 0 0 0 var(--color-border)';
  }
  return (
    <th
      className={clsx(
        'text-left px-3 py-2 text-label font-medium text-[var(--color-fg-dim)] tracking-wide relative',
        frozenLeft !== undefined && 'bg-[var(--color-bg)]',
      )}
      style={style}
    >
      {clickable ? (
        <button
          type="button"
          onClick={(e) =>
            onOpenMenu!(colKey!, fieldKey!, e.currentTarget.getBoundingClientRect())
          }
          className="flex items-center gap-1.5 w-full min-w-0 text-left hover:text-[var(--color-fg)] cursor-pointer"
        >
          <span className="shrink-0">{icon}</span>
          <span className="truncate">{children}</span>
        </button>
      ) : (
        <div className="flex items-center gap-1.5">
          {icon}
          {children}
        </div>
      )}
      {resizable && (
        <ColumnResizer
          width={widths![colKey!]}
          defaultWidth={DEFAULT_WIDTHS[colKey!]}
          onResize={(w) => setWidth!(colKey!, w)}
        />
      )}
    </th>
  );
}

/** Thin wrapper that pulls label + icon from the shared TASK_FIELDS manifest. */
function FieldTh({
  fieldKey,
  colKey,
  widths,
  setWidth,
  labelOverride,
  onOpenMenu,
  frozenLeft,
  isLastFrozen,
}: {
  fieldKey: keyof typeof F;
  colKey: ColKey;
  widths: Record<ColKey, number>;
  setWidth: (key: ColKey, width: number) => void;
  labelOverride?: string;
  onOpenMenu?: (colKey: ColKey, fieldKey: keyof typeof F, rect: DOMRect) => void;
  frozenLeft?: number;
  isLastFrozen?: boolean;
}) {
  const def = F[fieldKey];
  const Icon = def.icon;
  const t = useT();
  return (
    <Th
      icon={<Icon size={ICON.sm} />}
      colKey={colKey}
      fieldKey={fieldKey}
      widths={widths}
      setWidth={setWidth}
      onOpenMenu={onOpenMenu}
      frozenLeft={frozenLeft}
      isLastFrozen={isLastFrozen}
    >
      {labelOverride && labelOverride.trim() ? labelOverride : t(def.labelKey)}
    </Th>
  );
}

// — Column header menu (rename + wrap content) ———————————————————————————

function ColumnHeaderMenu({
  colKey,
  fieldKey,
  rect,
  pref,
  onChange,
  onClose,
}: {
  colKey: ColKey;
  fieldKey: keyof typeof F;
  rect: DOMRect;
  pref: ColPref;
  onChange: (key: ColKey, patch: ColPref) => void;
  onClose: () => void;
}) {
  const t = useT();
  const def = F[fieldKey];
  const Icon = def.icon;
  const originalLabel = t(def.labelKey);
  const [draftLabel, setDraftLabel] = useState(pref.label ?? '');
  const isWrapped = !!pref.wrap;
  const isFrozen = !!pref.frozen;

  const commitLabel = () => {
    if ((pref.label ?? '') !== draftLabel) {
      onChange(colKey, { label: draftLabel });
    }
  };

  return (
    <div
      data-table-headermenu
      className="fixed z-50 min-w-[220px] rounded-md border border-[var(--color-border)] bg-[var(--color-bg-elev)] py-1 shadow-xl"
      style={{ left: rect.left, top: rect.bottom + 4 }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="flex items-center gap-1.5 px-2 py-1.5 border-b border-[var(--color-border)]">
        <span className="text-[var(--color-fg-dim)] flex">
          <Icon size={ICON.sm} />
        </span>
        <input
          autoFocus
          value={draftLabel}
          onChange={(e) => setDraftLabel(e.target.value)}
          onBlur={commitLabel}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              commitLabel();
              onClose();
            } else if (e.key === 'Escape') {
              onClose();
            }
          }}
          placeholder={originalLabel}
          className="flex-1 bg-transparent outline-none text-body placeholder:text-[var(--color-fg-dim)]"
        />
      </div>
      <button
        data-table-headermenu
        onClick={() => onChange(colKey, { wrap: !isWrapped })}
        className="w-full text-left px-3 py-1.5 text-body hover:bg-[var(--color-bg-hover)] flex items-center justify-between"
      >
        <span>{t('table.headerMenu.wrap')}</span>
        {isWrapped && <Check size={ICON.md} className="text-[var(--color-accent)]" />}
      </button>
      <button
        data-table-headermenu
        onClick={() => onChange(colKey, { frozen: !isFrozen })}
        className="w-full text-left px-3 py-1.5 text-body hover:bg-[var(--color-bg-hover)] flex items-center justify-between"
      >
        <span>{t('table.headerMenu.freeze')}</span>
        {isFrozen && <Check size={ICON.md} className="text-[var(--color-accent)]" />}
      </button>
      {/* Per-column "select"-style option editors. Type and Status are both
       *  user-customisable enums — renaming / recolouring / adding / deleting
       *  options here flows through their pickers and every consumer in real
       *  time. */}
      {colKey === 'type' && <TypeOptionsEditor />}
      {colKey === 'status' && <StatusOptionsEditor />}
    </div>
  );
}

function TypeOptionsEditor() {
  const t = useT();
  const { options, addOption, updateOption, removeOption } = useTaskTypes();
  return (
    <div className="border-t border-[var(--color-border)] mt-1 pt-2 px-2 pb-1">
      <div className="px-1 mb-1 text-micro text-[var(--color-fg-dim)]">
        {t('table.headerMenu.options')}
      </div>
      <div className="flex flex-col gap-0.5">
        {options.map((o) => (
          <TypeOptionRow
            key={o.id}
            option={o}
            onLabel={(label) => updateOption(o.id, { label })}
            onColor={(color) => updateOption(o.id, { color })}
            onRemove={() => removeOption(o.id)}
            locked={locksDate(o)}
            onLock={(fixedDeadline) => updateOption(o.id, { fixedDeadline })}
          />
        ))}
      </div>
      <button
        data-table-headermenu
        onClick={() => addOption({ label: '', color: TYPE_COLOR_SWATCHES[0] })}
        className="mt-1 w-full flex items-center gap-1.5 px-2 py-1 text-label text-[var(--color-fg-dim)] hover:text-[var(--color-fg)] hover:bg-[var(--color-bg-hover)] rounded transition-colors"
      >
        <Plus size={ICON.sm} />
        {t('table.headerMenu.addOption')}
      </button>
    </div>
  );
}

/** Same editor as TypeOptionsEditor, backed by the status option store. Reuses
 *  OptionRow — a status option is structurally identical to a type option. */
function StatusOptionsEditor() {
  const t = useT();
  const { options, addOption, updateOption, removeOption } = useTaskStatuses();
  return (
    <div className="border-t border-[var(--color-border)] mt-1 pt-2 px-2 pb-1">
      <div className="px-1 mb-1 text-micro text-[var(--color-fg-dim)]">
        {t('table.headerMenu.options')}
      </div>
      <div className="flex flex-col gap-0.5">
        {options.map((o) => (
          <TypeOptionRow
            key={o.id}
            option={o}
            onLabel={(label) => updateOption(o.id, { label })}
            onColor={(color) => updateOption(o.id, { color })}
            onRemove={() => removeOption(o.id)}
          />
        ))}
      </div>
      <button
        data-table-headermenu
        onClick={() => addOption({ label: '', color: STATUS_COLOR_SWATCHES[0] })}
        className="mt-1 w-full flex items-center gap-1.5 px-2 py-1 text-label text-[var(--color-fg-dim)] hover:text-[var(--color-fg)] hover:bg-[var(--color-bg-hover)] rounded transition-colors"
      >
        <Plus size={ICON.sm} />
        {t('table.headerMenu.addOption')}
      </button>
    </div>
  );
}

function TypeOptionRow({
  option,
  onLabel,
  onColor,
  onRemove,
  locked,
  onLock,
}: {
  option: TaskTypeOption;
  onLabel: (label: string) => void;
  onColor: (color: string) => void;
  onRemove: () => void;
  /** Types only: whether the assistant must leave their deadlines alone. */
  locked?: boolean;
  onLock?: (on: boolean) => void;
}) {
  const t = useT();
  const [pickingColor, setPickingColor] = useState(false);
  const [draftLabel, setDraftLabel] = useState(option.label);
  // Re-sync draft when external label changes (e.g., user pasted via another flow).
  const lastSyncedFor = useRef(option.id);
  if (lastSyncedFor.current !== option.id) {
    lastSyncedFor.current = option.id;
    setDraftLabel(option.label);
  }
  const commitLabel = () => {
    if (draftLabel !== option.label) onLabel(draftLabel);
  };
  return (
    <div className="flex flex-col rounded hover:bg-[var(--color-bg-hover)] px-1 py-0.5 group/opt">
      <div className="flex items-center gap-1.5">
        <button
          data-table-headermenu
          onClick={() => setPickingColor((v) => !v)}
          className="h-3 w-3 rounded-full shrink-0 ring-1 ring-[var(--color-border)] hover:scale-110 transition-transform"
          style={{ background: option.color }}
          {...tip(t('table.headerMenu.pickColor'))}
        />
        <input
          value={draftLabel}
          onChange={(e) => setDraftLabel(e.target.value)}
          onBlur={commitLabel}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) (e.target as HTMLInputElement).blur();
            if (e.key === 'Escape') {
              setDraftLabel(option.label);
              (e.target as HTMLInputElement).blur();
            }
          }}
          placeholder={t('table.headerMenu.optionPlaceholder')}
          className="flex-1 min-w-0 bg-transparent outline-none text-label placeholder:text-[var(--color-fg-dim)]"
          style={{ color: option.color }}
        />
        {onLock && (
          <button
            data-table-headermenu
            aria-pressed={!!locked}
            onClick={() => onLock(!locked)}
            className={clsx('hit shrink-0 transition-opacity', locked ? 'text-[var(--color-fg)]' : 'text-[var(--color-fg-dim)] opacity-0 focus-visible:opacity-100 group-hover/opt:opacity-100')}
            {...tip(t(locked ? 'table.type.locked' : 'table.type.unlocked'))}
          >
            {locked ? <Lock size={ICON.sm} /> : <LockOpen size={ICON.sm} />}
          </button>
        )}
        <button
          data-table-headermenu
          onClick={onRemove}
          className="hit shrink-0 text-[var(--color-fg-dim)] hover:text-[var(--color-blocked)] opacity-0 group-hover/opt:opacity-100 transition-opacity"
          {...tip(t('table.headerMenu.deleteOption'))}
        >
          <X size={ICON.sm} />
        </button>
      </div>
      {pickingColor && (
        <div className="flex flex-wrap gap-1 mt-1 pl-5">
          {TYPE_COLOR_SWATCHES.map((c) => (
            <button
              key={c}
              data-table-headermenu
              aria-label={t('table.headerMenu.thisColor', { c })}
              onClick={() => {
                onColor(c);
                setPickingColor(false);
              }}
              className={clsx(
                'h-3.5 w-3.5 rounded-full ring-1 ring-[var(--color-border)] hover:scale-125 transition-transform',
                c === option.color && 'ring-2 ring-[var(--color-fg)]',
              )}
              style={{ background: c }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

// — Row ————————————————————————————————————————————————————————————

interface RowProps {
  task: Task;
  depth: number;
  hasChildren: boolean;
  isExpanded: boolean;
  /** Shown only because a descendant matches the filter — render faded. */
  dimmed?: boolean;
  onToggleExpand: (id: string) => void;
  isSelected: boolean;
  /** Just handed over by the assistant — lit for a moment. */
  isLit?: boolean;
  isTimerActive: boolean;
  rolledUpElapsedMs: number;
  /** Observed metric range across all rows for the dynamic intensity mapping. */
  intensityRange: { min: number; max: number } | undefined;
  hasChildrenElapsed: boolean;
  /** Own estimate + every descendant's estimate (minutes). */
  rolledUpEstimateMin: number;
  /** True when children contribute to the rolled-up estimate (shows the ∑ mark). */
  hasChildrenEstimate: boolean;
  parent: Task | undefined;
  childTasks: Task[];
  predecessors: Task[];
  successors: Task[];
  allTasks: Task[];
  parentExcludes: Set<string>;
  subItemExcludes: Set<string>;
  predExcludes: Set<string>;
  succExcludes: Set<string>;
  onSelect: (id: string | null) => void;
  onStartTimer: (taskId: string) => Promise<void> | void;
  onStopTimer: () => Promise<void> | void;
  /** All relation callbacks receive the target task id explicitly so the
   *  parent can hand each Row the **same** function reference — preserves
   *  React.memo across renders. The Row applies its own `task.id` when
   *  wiring child controls (RelationCell etc.). */
  onSetParent: (childId: string, parentId: string | null) => Promise<void>;
  onLinkChild: (parentId: string, childId: string) => Promise<void>;
  onUnlinkChild: (parentId: string, childId: string) => Promise<void>;
  onLinkPredecessor: (taskId: string, predecessorId: string) => Promise<void>;
  onUnlinkPredecessor: (taskId: string, predecessorId: string) => Promise<void>;
  onLinkSuccessor: (taskId: string, successorId: string) => Promise<void>;
  onUnlinkSuccessor: (taskId: string, successorId: string) => Promise<void>;
  onChange: () => Promise<void> | void;
  onOpenMenu: (id: string, x: number, y: number) => void;
  /** If true, the title text wraps to multiple lines instead of truncating. */
  wrapTitle: boolean;
  /** Left-pixel offset per frozen column. A column missing from the map is
   *  not frozen. Cells in frozen columns get position: sticky + a row-matching
   *  background so the rest of the row can scroll under them. */
  frozenLefts: Map<ColKey, number>;
  /** The rightmost frozen column — its right edge gets a chunkier border. */
  lastFrozenCol: ColKey | null;
  /** Table colour scheme — drives the title text colour and (treating the
   *  title cell as a "block") its background tint. */
  scheme: GraphPrefs;
  /** Row virtualization wiring: the virtualizer's measure ref + the row's index
   *  in the flat list (read off `data-index` for dynamic height measurement). */
  innerRef?: (el: HTMLTableRowElement | null) => void;
  dataIndex?: number;
}

/** Memoised so unrelated parent state changes (toolbar typing, column
 *  hover, menu toggles, …) skip every row whose own props haven't
 *  actually changed. The parent supplies stable Maps + callbacks so
 *  React.memo's default shallow comparison succeeds. */
const Row = memo(function Row({
  task,
  depth,
  hasChildren,
  isExpanded,
  dimmed,
  onToggleExpand,
  isSelected,
  isLit,
  isTimerActive,
  rolledUpElapsedMs,
  intensityRange,
  hasChildrenElapsed,
  rolledUpEstimateMin,
  hasChildrenEstimate,
  parent,
  childTasks,
  predecessors,
  successors,
  allTasks,
  parentExcludes,
  subItemExcludes,
  predExcludes,
  succExcludes,
  onSelect,
  onStartTimer,
  onStopTimer,
  onSetParent,
  onLinkChild,
  onUnlinkChild,
  onLinkPredecessor,
  onUnlinkPredecessor,
  onLinkSuccessor,
  onUnlinkSuccessor,
  onChange,
  onOpenMenu,
  wrapTitle,
  frozenLefts,
  lastFrozenCol,
  scheme,
  innerRef,
  dataIndex,
}: RowProps) {
  const t = useT();
  const { byId: byTypeId } = useTaskTypes();
  const { byId: byStatusId } = useTaskStatuses();
  const typeOption = byTypeId(task.type);
  const statusColor = byStatusId(task.status)?.color;
  const [editing, setEditing] = useState<'title' | 'estimate' | null>(null);

  // Title colour + cell-background tint per the table colour scheme. `mono`
  // block colour means "no tint" here, so the row's own background (incl.
  // hover / selected states) shows through unchanged.
  const titleColor = resolveTitleColor(task, typeOption?.color, scheme, statusColor);
  const nodeTint =
    scheme.blockColor === 'mono'
      ? undefined
      : blockTintBackground(
          { elapsedMs: rolledUpElapsedMs, estimateMin: rolledUpEstimateMin },
          typeOption?.color,
          depth,
          scheme,
          statusColor,
          intensityRange,
        );

  // Sticky positioning + a row-state-matching background for frozen columns
  // so the cell never looks misaligned against hover / selected rows. The
  // rightmost frozen column also gets a thicker right border so the freeze
  // boundary stays visible while scrolling.
  const tdProps = (col: ColKey) => {
    const left = frozenLefts.get(col);
    if (left === undefined) return { className: 'px-3 py-1.5' };
    const style: React.CSSProperties = { left };
    // Same recipe as the header Th: sticky cells lose their CSS `border-r`
    // during scroll, so paint the freeze divider as an *inset* shadow on
    // the cell's right edge (inside its own paint area — can't be clipped
    // by overlapping siblings). The rightmost frozen cell additionally
    // gets the soft outer drop shadow for the floating-card cue.
    style.boxShadow =
      col === lastFrozenCol
        ? 'inset -1px 0 0 0 var(--color-border), 6px 0 8px -4px rgba(0, 0, 0, 0.25)'
        : 'inset -1px 0 0 0 var(--color-border)';
    return {
      className: clsx(
        'px-3 py-1.5 sticky z-[1]',
        isLit
          ? 'bg-[color-mix(in_srgb,var(--color-accent)_16%,var(--color-bg))]'
          : isSelected
            ? 'bg-[var(--color-bg-elev)]'
            : 'bg-[var(--color-bg)] group-hover:bg-[var(--color-bg-elev)]/60',
      ),
      style,
    };
  };

  // Node cell props with the colour-scheme tint layered on top of any frozen
  // base. The tint includes an opaque base layer, so it still occludes
  // scrolling content when the node column is frozen.
  const baseNodeProps = tdProps('node');
  const nodeTdProps = nodeTint
    ? {
        className: baseNodeProps.className,
        style: { ...baseNodeProps.style, background: nodeTint },
      }
    : baseNodeProps;

  return (
    <tr
      ref={innerRef}
      data-index={dataIndex}
      onClick={(e) => {
        const el = e.target as HTMLElement;
        if (el.closest('button, input, select, a, [data-stop-row-click]')) return;
        onSelect(task.id);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onOpenMenu(task.id, e.clientX, e.clientY);
      }}
      className={clsx(
        'group border-b border-[var(--color-border)] cursor-pointer transition-colors align-middle',
        isLit ? 'bg-[color-mix(in_srgb,var(--color-accent)_16%,var(--color-bg))]' : isSelected ? 'bg-[var(--color-bg-elev)]' : 'hover:bg-[var(--color-bg-elev)]/60',
        // Faded for done tasks, and for filter-ancestors shown only to keep the
        // hierarchy of a matching descendant visible.
        (task.status === 'done' || dimmed) && 'opacity-50',
      )}
    >
      {/* Timer button */}
      <td className="px-1 py-1.5">
        <TimerCell
          taskId={task.id}
          isActive={isTimerActive}
          onStart={onStartTimer}
          onStop={onStopTimer}
        />
      </td>

      {/* Node (title) */}
      <td {...nodeTdProps}>
        <div className="flex items-center gap-1.5" style={{ paddingLeft: depth * 18 }}>
          {hasChildren ? (
            <button
              data-stop-row-click
              onClick={(e) => {
                e.stopPropagation();
                onToggleExpand(task.id);
              }}
              className="hit shrink-0 text-[var(--color-fg-dim)] hover:text-[var(--color-fg)]"
              {...tip(isExpanded ? t('tree.collapse') : t('tree.expand'))}
            >
              {isExpanded ? <ChevronDown size={ICON.md} /> : <ChevronRight size={ICON.md} />}
            </button>
          ) : (
            <span className="inline-block w-3.5 shrink-0" aria-hidden />
          )}
          <StatusBadge status={task.status} />
          {editing === 'title' ? (
            <input
              autoFocus
              defaultValue={task.title}
              onBlur={async (e) => {
                const v = e.target.value.trim();
                if (v && v !== task.title) {
                  await store.updateTask(task.id, { title: v });
                  await onChange();
                }
                setEditing(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) (e.target as HTMLInputElement).blur();
                if (e.key === 'Escape') setEditing(null);
              }}
              className="flex-1 bg-transparent outline-none border border-[var(--color-accent)] rounded px-1 py-0.5"
            />
          ) : (
            <span
              onDoubleClick={(e) => {
                e.stopPropagation();
                setEditing('title');
              }}
              className={clsx(
                'flex-1 font-medium',
                wrapTitle ? 'whitespace-normal break-words' : 'truncate',
              )}
              style={titleColor ? { color: titleColor } : undefined}
              {...tip(t('table.dblEdit'))}
            >
              {task.title}
            </span>
          )}
        </div>
      </td>

      {/* Type */}
      <td {...tdProps('type')}>
        <TypePicker
          value={task.type}
          onChange={async (next) => {
            await store.updateTask(task.id, { type: next });
            await onChange();
          }}
        />
      </td>

      {/* Minutes (estimate) */}
      <td {...tdProps('estimate')}>
        {editing === 'estimate' ? (
          <input
            autoFocus
            type="number"
            defaultValue={task.estimateMinutes ?? ''}
            placeholder="—"
            onBlur={async (e) => {
              const raw = e.target.value.trim();
              const v = raw === '' ? undefined : Math.max(0, Number(raw));
              if (v !== task.estimateMinutes) {
                await store.updateTask(task.id, { estimateMinutes: v });
                // Clearing is logged too, as a 0 — see `lib/estimateHistory`.
                await store.recordEstimate({
                  taskId: task.id,
                  estimateMinutes: v ?? 0,
                  source: 'manual',
                });
                await onChange();
              }
              setEditing(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) (e.target as HTMLInputElement).blur();
              if (e.key === 'Escape') setEditing(null);
            }}
            className="w-full bg-transparent outline-none border border-[var(--color-accent)] rounded px-1 -mx-1 py-0.5"
          />
        ) : (
          <span
            data-stop-row-click
            onClick={(e) => {
              e.stopPropagation();
              setEditing('estimate');
            }}
            className="block w-full text-[var(--color-fg-dim)] cursor-text rounded px-1 -mx-1 py-0.5 hover:bg-[var(--color-bg-hover)] transition-colors"
            {...tip(hasChildrenEstimate ? t('detail.estimateRollup') : undefined)}
          >
            {/* Rolled-up estimate: own + descendants, like Actual. Editing still
                targets only this task's own estimate (input above). */}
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
      </td>

      {/* Actual (rolled-up elapsed across self + descendants) */}
      <td {...tdProps('actual')}>
        {rolledUpElapsedMs > 0 ? (
          <span
            className={clsx(
              'tabular-nums',
              isTimerActive
                ? 'text-[var(--color-accent)] font-medium'
                : 'text-[var(--color-fg-dim)]',
            )}
            {...tip(hasChildrenElapsed ? t('detail.actualRollup') : undefined)}
          >
            {formatDurationMs(rolledUpElapsedMs)}
            {hasChildrenElapsed && (
              <span className="text-micro text-[var(--color-fg-dim)]/70 ml-1">∑</span>
            )}
          </span>
        ) : (
          <span className="text-[var(--color-fg-dim)]">—</span>
        )}
      </td>

      {/* Time Period */}
      <td {...tdProps('timePeriod')}>
        <DateTimePicker
          value={task.deadline}
          onChange={async (next) => {
            // Log every shift of the deadline to DelayRecord so the user can
            // see how many times the target slipped and by how much.
            if (next !== undefined && task.deadline !== undefined && task.deadline !== next) {
              await store.recordDelay({
                taskId: task.id,
                previousDeadline: task.deadline,
                newDeadline: next,
              });
            }
            await store.updateTask(task.id, { deadline: next });
            await onChange();
          }}
        />
      </td>

      {/* Status */}
      <td {...tdProps('status')}>
        <StatusPicker
          value={task.status}
          onChange={async (next) => {
            const patch: Partial<Task> = { status: next };
            if (next === 'done' && !task.completedAt) patch.completedAt = Date.now();
            if (next !== 'done' && task.completedAt) patch.completedAt = undefined;
            await store.updateTask(task.id, patch);
            await onChange();
          }}
        />
      </td>

      {/* Parent (single-select) */}
      <td {...tdProps('parent')}>
        <RelationCell
          linked={parent ? [parent] : []}
          allTasks={allTasks}
          excludeIds={parentExcludes}
          onLink={(pid) => onSetParent(task.id, pid)}
          onUnlink={() => onSetParent(task.id, null)}
          onCreate={async (title) => {
            const created = await store.createTask({ title, status: 'todo' });
            await onSetParent(task.id, created.id);
          }}
          onSelectTask={(id) => onSelect(id)}
          multi={false}
          placeholder={t('table.parentPlaceholder')}
        />
      </td>

      {/* Sub-items (multi) */}
      <td {...tdProps('subItems')}>
        <RelationCell
          linked={childTasks}
          allTasks={allTasks}
          excludeIds={subItemExcludes}
          onLink={(cid) => onLinkChild(task.id, cid)}
          onUnlink={(cid) => onUnlinkChild(task.id, cid)}
          onCreate={async (title) => {
            // Newly-created subtasks default to the parent row's type so the
            // child slots into the same visual group; onLinkChild can't do
            // this for us because the just-created task isn't in `tasks` yet.
            const created = await store.createTask({
              title,
              status: 'todo',
              ...(task.type ? { type: task.type } : {}),
            });
            await onLinkChild(task.id, created.id);
          }}
          onSelectTask={(id) => onSelect(id)}
          placeholder={t('table.subItemPlaceholder')}
          maxVisible={4}
          onShowMore={() => onSelect(task.id)}
        />
      </td>

      {/* Predecessor (multi) */}
      <td {...tdProps('predecessor')}>
        <RelationCell
          linked={predecessors}
          allTasks={allTasks}
          excludeIds={predExcludes}
          onLink={(pid) => onLinkPredecessor(task.id, pid)}
          onUnlink={(pid) => onUnlinkPredecessor(task.id, pid)}
          onCreate={async (title) => {
            const created = await store.createTask({ title, status: 'todo' });
            await onLinkPredecessor(task.id, created.id);
          }}
          onSelectTask={(id) => onSelect(id)}
          placeholder={t('table.predPlaceholder')}
          maxVisible={4}
          onShowMore={() => onSelect(task.id)}
        />
      </td>

      {/* Successor (multi) */}
      <td {...tdProps('successor')}>
        <RelationCell
          linked={successors}
          allTasks={allTasks}
          excludeIds={succExcludes}
          onLink={(sid) => onLinkSuccessor(task.id, sid)}
          onUnlink={(sid) => onUnlinkSuccessor(task.id, sid)}
          onCreate={async (title) => {
            const created = await store.createTask({ title, status: 'todo' });
            await onLinkSuccessor(task.id, created.id);
          }}
          onSelectTask={(id) => onSelect(id)}
          placeholder={t('table.succPlaceholder')}
          maxVisible={4}
          onShowMore={() => onSelect(task.id)}
        />
      </td>

      {/* Delete */}
      <td className="px-3 py-1.5">
        <button
          onClick={async (e) => {
            e.stopPropagation();
            await store.deleteTask(task.id);
            await onChange();
          }}
          className="hit text-[var(--color-fg-dim)] hover:text-[var(--color-blocked)] opacity-0 group-hover:opacity-100 transition-opacity"
          {...tip(t('table.delete'))}
        >
          <Trash2 size={ICON.md} />
        </button>
      </td>
    </tr>
  );
});

// — toolbar (search / sort / filter) ————————————————————————————————

/** Comparator for a single sort criterion (field or recency). Empty values
 *  always sort last, regardless of direction. Callers chain these in priority
 *  order to build a multi-level sort. */
function makeKeyComparator(
  sort: SortSpec,
  byTypeId: (id?: string) => TaskTypeOption | undefined,
  statusOrderOf: (id?: string) => number,
  rolledActual: Map<string, number>,
  rolledEstimate: Map<string, number>,
  lastWorked: Map<string, number>,
): (a: Task, b: Task) => number {
  const dir = sort.dir === 'desc' ? -1 : 1;
  const keyOf = (task: Task): { v: number | string; empty: boolean } => {
    switch (sort.col) {
      case 'node':
        return { v: task.title.toLowerCase(), empty: !task.title.trim() };
      case 'type':
        return { v: (byTypeId(task.type)?.label ?? '').toLowerCase(), empty: task.type === undefined };
      case 'estimate': {
        // Sort by the rolled-up estimate to match the displayed value.
        const e = rolledEstimate.get(task.id) ?? 0;
        return { v: e, empty: e === 0 };
      }
      case 'actual': {
        const a = rolledActual.get(task.id) ?? 0;
        return { v: a, empty: a === 0 };
      }
      case 'timePeriod':
        return { v: task.deadline ?? 0, empty: task.deadline === undefined };
      case 'status':
        return { v: statusOrderOf(task.status), empty: false };
      case 'recent': {
        // `lastWorked` is the frozen snapshot; a task missing from it was
        // created after entry → treat as newest so it surfaces at the top, in
        // step with the tree-mode +∞ rank (never "empty", it always has a slot).
        const ts = lastWorked.get(task.id) ?? Number.MAX_SAFE_INTEGER;
        return { v: ts, empty: false };
      }
    }
  };
  return (a, b) => {
    const ka = keyOf(a);
    const kb = keyOf(b);
    if (ka.empty && kb.empty) return 0;
    if (ka.empty) return 1;
    if (kb.empty) return -1;
    if (ka.v < kb.v) return -dir;
    if (ka.v > kb.v) return dir;
    return 0;
  };
}

/** Human label key for a sort criterion (reuses the field manifest labels;
 *  the recency sort has its own). */
function sortKeyLabelKey(key: SortKey): string {
  return key === 'recent' ? 'table.toolbar.sortRecent' : F[SORT_FIELD_KEY[key]].labelKey;
}

/** Notion-style multi-sort editor: one row per criterion in priority order
 *  (first = primary), drag to reorder, each row picks a field + direction.
 *  Each field can only be used once. The recency sort is offered like any
 *  other field; on its own it still reorders the tree (see `recencyTreeMode`). */
function SortMenu({
  sorts,
  onChange,
}: {
  sorts: SortSpec[];
  onChange: (s: SortSpec[]) => void;
}) {
  const t = useT();
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
  const usedCols = new Set<SortKey>(sorts.map((s) => s.col));
  const firstUnused = ALL_SORT_KEYS.find((k) => !usedCols.has(k));

  const onDragEnd = (e: DragEndEvent) => {
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const from = sorts.findIndex((s) => s.col === active.id);
    const to = sorts.findIndex((s) => s.col === over.id);
    if (from < 0 || to < 0) return;
    onChange(arrayMove(sorts, from, to));
  };
  const setAt = (i: number, patch: Partial<SortSpec>) =>
    onChange(sorts.map((s, idx) => (idx === i ? { ...s, ...patch } : s)));
  const removeAt = (i: number) => onChange(sorts.filter((_, idx) => idx !== i));
  const addSort = () => {
    if (!firstUnused) return;
    onChange([...sorts, { col: firstUnused, dir: firstUnused === 'recent' ? 'desc' : 'asc' }]);
  };

  const recencyOnly = sorts.length === 1 && sorts[0]?.col === 'recent';

  return (
    <DropPanel align="end" className="min-w-[300px] rounded-md border border-[var(--color-border)] bg-[var(--color-bg-elev)] py-1.5 shadow-xl">
      <div className="px-3 pb-1 text-micro text-[var(--color-fg-dim)]">
        {t('table.toolbar.sortBy')}
      </div>
      {sorts.length === 0 ? (
        <div className="px-3 py-1.5 text-label text-[var(--color-fg-dim)]">
          {t('table.toolbar.noSorts')}
        </div>
      ) : (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={sorts.map((s) => s.col)} strategy={verticalListSortingStrategy}>
            {sorts.map((s, i) => (
              <SortRow
                key={s.col}
                spec={s}
                options={ALL_SORT_KEYS.filter((k) => k === s.col || !usedCols.has(k))}
                onField={(col) => setAt(i, { col })}
                onDir={(dir) => setAt(i, { dir })}
                onRemove={() => removeAt(i)}
              />
            ))}
          </SortableContext>
        </DndContext>
      )}
      {recencyOnly && (
        <div className="px-3 pt-1 text-micro leading-snug text-[var(--color-fg-dim)]">
          {t('table.toolbar.sortRecentHint')}
        </div>
      )}
      <div className="mt-1 border-t border-[var(--color-border)] pt-1">
        <button
          onClick={addSort}
          disabled={!firstUnused}
          className="flex w-full items-center gap-1.5 px-3 py-1.5 text-body text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
        >
          <Plus size={ICON.md} />
          {t('table.toolbar.addSort')}
        </button>
        {sorts.length > 0 && (
          <button
            onClick={() => onChange([])}
            className="flex w-full items-center gap-1.5 px-3 py-1.5 text-body text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
          >
            <Trash2 size={ICON.md} />
            {t('table.toolbar.deleteSort')}
          </button>
        )}
      </div>
    </DropPanel>
  );
}

/** A single draggable sort criterion: drag handle + field picker + direction
 *  toggle + remove. */
function SortRow({
  spec,
  options,
  onField,
  onDir,
  onRemove,
}: {
  spec: SortSpec;
  options: SortKey[];
  onField: (col: SortKey) => void;
  onDir: (dir: 'asc' | 'desc') => void;
  onRemove: () => void;
}) {
  const t = useT();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: spec.col,
  });
  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.6 : 1,
    position: 'relative',
    zIndex: isDragging ? 2 : undefined,
  };
  return (
    <div ref={setNodeRef} style={style} className="flex items-center gap-1.5 px-2 py-1">
      <button
        {...attributes}
        {...listeners}
        className="hit shrink-0 cursor-grab touch-none text-[var(--color-fg-dim)] transition-colors hover:text-[var(--color-fg)] active:cursor-grabbing"
        {...tip(t('table.toolbar.reorderSort'))}
      >
        <GripVertical size={ICON.md} />
      </button>
      <SortFieldPicker value={spec.col} options={options} onChange={onField} />
      <button
        onClick={() => onDir(spec.dir === 'asc' ? 'desc' : 'asc')}
        className="flex shrink-0 items-center gap-1 rounded-md border border-[var(--color-border)] px-2 py-1 text-label text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
      >
        {spec.dir === 'asc' ? <ArrowUp size={ICON.sm} /> : <ArrowDown size={ICON.sm} />}
        {t(spec.dir === 'asc' ? 'table.toolbar.ascending' : 'table.toolbar.descending')}
      </button>
      <button
        onClick={onRemove}
        className="hit shrink-0 text-[var(--color-fg-dim)] transition-colors hover:text-[var(--color-blocked)]"
        {...tip(t('table.toolbar.removeSort'))}
      >
        <X size={ICON.md} />
      </button>
    </div>
  );
}

/** Field selector for a sort row (custom dropdown so the dark theme is kept).
 *  Lists only fields not already used by another criterion. */
function SortFieldPicker({
  value,
  options,
  onChange,
}: {
  value: SortKey;
  options: SortKey[];
  onChange: (v: SortKey) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const renderKey = (key: SortKey) => {
    const Icon = key === 'recent' ? Activity : F[SORT_FIELD_KEY[key]].icon;
    return (
      <>
        <span className="flex shrink-0 text-[var(--color-fg-dim)]">
          <Icon size={ICON.sm} />
        </span>
        <span className="truncate">{t(sortKeyLabelKey(key))}</span>
      </>
    );
  };

  return (
    <div ref={rootRef} className="relative min-w-0 flex-1">
      <button
        onClick={() => setOpen((o) => !o)}
        className={clsx(
          'flex w-full items-center gap-1.5 rounded-md border border-[var(--color-border)] px-2 py-1 text-label transition-colors hover:bg-[var(--color-bg-hover)]',
          open && 'bg-[var(--color-bg-hover)]',
        )}
      >
        <span className="flex min-w-0 flex-1 items-center gap-1.5 text-left">{renderKey(value)}</span>
        <ChevronDown size={ICON.sm} className="shrink-0 text-[var(--color-fg-dim)]" />
      </button>
      {open && (
        <DropPanel className="w-44 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-elev)] p-1 shadow-xl">
          {options.map((key) => (
            <button
              key={key}
              onClick={() => {
                setOpen(false);
                if (key !== value) onChange(key);
              }}
              className={clsx(
                'flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-label transition-colors hover:bg-[var(--color-bg-hover)]',
                key === value && 'bg-[var(--color-bg-hover)]/70',
              )}
            >
              {renderKey(key)}
              {key === value && <Check size={ICON.sm} className="ml-auto shrink-0 text-[var(--color-accent)]" />}
            </button>
          ))}
        </DropPanel>
      )}
    </div>
  );
}

function TableToolbar({
  search,
  onSearch,
  sorts,
  onSortsChange,
  filter,
  onFilter,
  showArchived,
  onShowArchived,
  typeOptions,
  statusOptions,
  scheme,
  onSchemeChange,
  onUnify,
}: {
  showArchived: boolean;
  onShowArchived: () => void;
  search: string;
  onSearch: (v: string) => void;
  sorts: SortSpec[];
  onSortsChange: (s: SortSpec[]) => void;
  filter: FilterSpec;
  onFilter: (f: FilterSpec) => void;
  typeOptions: TaskTypeOption[];
  statusOptions: TaskStatusOption[];
  scheme: GraphPrefs;
  onSchemeChange: (patch: Partial<GraphPrefs>) => void;
  /** Copies the table scheme onto the graph view so both match. */
  onUnify: () => void;
}) {
  const t = useT();
  const rootRef = useRef<HTMLDivElement>(null);
  const [panel, setPanel] = useState<'sort' | 'filter' | 'palette' | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);

  useEffect(() => {
    if (!panel) return;
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setPanel(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPanel(null);
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [panel]);

  const filterCount = filter.statuses.size + filter.types.size + (showArchived ? 1 : 0);
  const btnCls = (active: boolean) =>
    clsx(
      'flex items-center justify-center h-7 min-w-7 px-1.5 rounded-md transition-colors',
      active
        ? 'text-[var(--color-accent)] bg-[var(--color-accent)]/10'
        : 'text-[var(--color-fg-dim)] hover:text-[var(--color-fg)] hover:bg-[var(--color-bg-hover)]',
    );

  const toggleStatus = (s: TaskStatus) => {
    const next = new Set(filter.statuses);
    if (next.has(s)) next.delete(s);
    else next.add(s);
    onFilter({ ...filter, statuses: next });
  };
  const toggleType = (id: string) => {
    const next = new Set(filter.types);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onFilter({ ...filter, types: next });
  };

  return (
    <div ref={rootRef} className="relative flex items-center gap-1">
      {searchOpen || search ? (
        <div className="flex items-center gap-1 rounded-md border border-[var(--color-border)] bg-[var(--color-bg)] px-2 h-7">
          <Search size={ICON.md} className="text-[var(--color-fg-dim)]" />
          <input
            autoFocus
            value={search}
            onChange={(e) => onSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                onSearch('');
                setSearchOpen(false);
              }
            }}
            placeholder={t('table.toolbar.searchPlaceholder')}
            className="w-40 bg-transparent outline-none text-body placeholder:text-[var(--color-fg-dim)]"
          />
          <button
            onClick={() => {
              onSearch('');
              setSearchOpen(false);
            }}
            className="hit text-[var(--color-fg-dim)] hover:text-[var(--color-fg)]"
            {...tip(t('table.toolbar.clear'))}
          >
            <X size={ICON.md} />
          </button>
        </div>
      ) : (
        <button className={btnCls(false)} {...tip(t('table.toolbar.search'))} onClick={() => setSearchOpen(true)}>
          <Search size={ICON.lg} />
        </button>
      )}

      <button
        className={btnCls(sorts.length > 0 || panel === 'sort')}
        {...tip(t('table.toolbar.sort'))}
        onClick={() => setPanel((p) => (p === 'sort' ? null : 'sort'))}
      >
        <ArrowUpDown size={ICON.lg} />
        {sorts.length > 0 && (
          <span className="ml-0.5 text-micro font-medium tabular-nums">{sorts.length}</span>
        )}
      </button>

      <button
        className={btnCls(filterCount > 0 || panel === 'filter')}
        {...tip(t('table.toolbar.filter'))}
        onClick={() => setPanel((p) => (p === 'filter' ? null : 'filter'))}
      >
        <ListFilter size={ICON.lg} />
        {filterCount > 0 && <span className="ml-0.5 text-micro font-medium tabular-nums">{filterCount}</span>}
      </button>

      <button
        className={btnCls(panel === 'palette')}
        {...tip(t('graph.palette'))}
        onClick={() => setPanel((p) => (p === 'palette' ? null : 'palette'))}
      >
        <Palette size={ICON.lg} />
      </button>

      {panel === 'palette' && (
        <DropPanel align="end" className="w-56 rounded-md border border-[var(--color-border)] bg-[var(--color-bg-elev)] p-3 shadow-xl text-label">
          <ColorSchemePalette scheme={scheme} onChange={onSchemeChange} onUnify={onUnify} />
        </DropPanel>
      )}

      {panel === 'sort' && <SortMenu sorts={sorts} onChange={onSortsChange} />}

      {panel === 'filter' && (
        <DropPanel align="end" className="min-w-[230px] rounded-md border border-[var(--color-border)] bg-[var(--color-bg-elev)] py-2 shadow-xl">
          <div className="flex items-center justify-between px-3 pb-1">
            <span className="text-micro text-[var(--color-fg-dim)]">
              {t('table.toolbar.filterStatus')}
            </span>
            {filterCount > 0 && (
              <button
                onClick={() => {
                  onFilter({ statuses: new Set(), types: new Set() });
                  if (showArchived) onShowArchived();
                }}
                className="text-caption text-[var(--color-fg-dim)] hover:text-[var(--color-fg)]"
              >
                {t('table.toolbar.clear')}
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-1 px-3 pb-2">
            {statusOptions.map((s) => {
              const on = filter.statuses.has(s.id);
              return (
                <button
                  key={s.id}
                  onClick={() => toggleStatus(s.id)}
                  className={clsx(
                    'flex items-center gap-1 rounded-full border px-2 py-0.5 text-label transition-colors',
                    on
                      ? 'border-[var(--color-accent)] bg-[var(--color-accent)]/10 text-[var(--color-fg)]'
                      : 'border-[var(--color-border)] text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)]',
                  )}
                >
                  <Dot color={s.color} />
                  {s.label || s.id}
                </button>
              );
            })}
          </div>
          {typeOptions.length > 0 && (
            <>
              <div className="px-3 pb-1 text-micro text-[var(--color-fg-dim)]">
                {t('table.toolbar.filterType')}
              </div>
              <div className="flex flex-wrap gap-1 px-3">
                {typeOptions.map((o) => {
                  const on = filter.types.has(o.id);
                  return (
                    <button
                      key={o.id}
                      onClick={() => toggleType(o.id)}
                      className={clsx(
                        'flex items-center gap-1 rounded-full border px-2 py-0.5 text-label transition-colors',
                        on
                          ? 'border-[var(--color-accent)] bg-[var(--color-accent)]/10'
                          : 'border-[var(--color-border)] text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)]',
                      )}
                    >
                      <Dot color={o.color} />
                      <span style={{ color: on ? o.color : undefined }}>
                        {o.label || t('table.headerMenu.optionPlaceholder')}
                      </span>
                    </button>
                  );
                })}
              </div>
            </>
          )}
          <ArchivedFilter on={showArchived} onToggle={onShowArchived} />
        </DropPanel>
      )}
    </div>
  );
}

// — footer summary (Notion-style calculation bar) ————————————————————

/** Per-cell extraction: the value keys (for count / unique) and a numeric
 *  value (for sum / avg / …), or null when the cell is empty. */
function cellKeysNum(
  colKey: ColKey,
  task: Task,
  index: TaskTreeIndex,
  ownElapsedByTaskId: Map<string, number>,
): { keys: string[]; num: number | null } {
  switch (colKey) {
    case 'node': {
      const v = task.title?.trim() ?? '';
      return { keys: v ? [v] : [], num: null };
    }
    case 'type':
      return { keys: task.type ? [task.type] : [], num: null };
    case 'estimate': {
      const e = task.estimateMinutes;
      return e === undefined ? { keys: [], num: null } : { keys: [String(e)], num: e };
    }
    case 'actual': {
      const ms = ownElapsedByTaskId.get(task.id) ?? 0;
      return ms > 0 ? { keys: [String(ms)], num: ms } : { keys: [], num: null };
    }
    case 'timePeriod':
      return { keys: task.deadline !== undefined ? [String(task.deadline)] : [], num: null };
    case 'status':
      return { keys: [task.status], num: null };
    case 'parent': {
      const p = index.parentOf.get(task.id);
      return { keys: p ? [p] : [], num: null };
    }
    case 'subItems':
      return { keys: [...(index.childrenOf.get(task.id) ?? [])], num: null };
    case 'predecessor':
      return { keys: [...(index.predecessorsOf.get(task.id) ?? [])], num: null };
    case 'successor':
      return { keys: [...(index.successorsOf.get(task.id) ?? [])], num: null };
  }
}

function median(nums: number[]): number {
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

function fmtSummaryNum(colKey: ColKey, n: number): string {
  if (colKey === 'actual') return formatDurationMs(Math.round(n));
  if (colKey === 'estimate') return formatDurationMin(Math.round(n));
  return String(Math.round(n));
}

/** Compute the footer value text for a column's chosen aggregate over all tasks. */
function computeSummary(
  colKey: ColKey,
  agg: AggKind,
  tasks: Task[],
  index: TaskTreeIndex,
  ownElapsedByTaskId: Map<string, number>,
  rolled: {
    rolledActualByTask: Map<string, number>;
    rolledEstimateByTask: Map<string, number>;
  },
): string {
  if (agg === 'none') return '';
  const total = tasks.length;
  let notEmpty = 0;
  let empty = 0;
  let totalValues = 0;
  const uniq = new Set<string>();
  const nums: number[] = [];
  // Estimate / Actual already roll children into their parent, so summing
  // every row would double-count. For these two columns the numeric aggregate
  // runs over root tasks only (no parent), using their rolled-up totals —
  // that's the true project total. Count-style aggregates still reflect every
  // row's own value (how many tasks carry an estimate, etc.).
  const rollupCol =
    colKey === 'estimate' ? rolled.rolledEstimateByTask
    : colKey === 'actual' ? rolled.rolledActualByTask
    : null;
  for (const task of tasks) {
    const { keys, num } = cellKeysNum(colKey, task, index, ownElapsedByTaskId);
    if (keys.length > 0) {
      notEmpty++;
      totalValues += keys.length;
      for (const k of keys) uniq.add(k);
    } else {
      empty++;
    }
    if (rollupCol) {
      // Root-only rolled value for numeric aggregates.
      if (!index.parentOf.has(task.id)) {
        const v = rollupCol.get(task.id) ?? 0;
        if (v > 0) nums.push(v);
      }
    } else if (num != null) {
      nums.push(num);
    }
  }
  const pct = (n: number) => (total ? `${Math.round((n / total) * 100)}%` : '0%');
  const sum = () => nums.reduce((a, b) => a + b, 0);
  switch (agg) {
    case 'count_all':
      return String(total);
    case 'count_values':
      return String(totalValues);
    case 'count_unique':
      return String(uniq.size);
    case 'count_empty':
      return String(empty);
    case 'count_not_empty':
      return String(notEmpty);
    case 'percent_empty':
      return pct(empty);
    case 'percent_not_empty':
      return pct(notEmpty);
    case 'sum':
      return fmtSummaryNum(colKey, sum());
    case 'avg':
      return nums.length ? fmtSummaryNum(colKey, sum() / nums.length) : '—';
    case 'min':
      return nums.length ? fmtSummaryNum(colKey, Math.min(...nums)) : '—';
    case 'max':
      return nums.length ? fmtSummaryNum(colKey, Math.max(...nums)) : '—';
    case 'range':
      return nums.length ? fmtSummaryNum(colKey, Math.max(...nums) - Math.min(...nums)) : '—';
    case 'median':
      return nums.length ? fmtSummaryNum(colKey, median(nums)) : '—';
    default:
      return '';
  }
}

function SummaryCell({
  colKey,
  agg,
  value,
  frozenLeft,
  isLastFrozen,
  onOpenMenu,
}: {
  colKey: ColKey;
  agg: AggKind;
  value: string;
  frozenLeft?: number;
  isLastFrozen?: boolean;
  onOpenMenu: (colKey: ColKey, rect: DOMRect) => void;
}) {
  const t = useT();
  const style: React.CSSProperties = { position: 'sticky', bottom: 0, zIndex: 1 };
  if (frozenLeft !== undefined) {
    style.left = frozenLeft;
    style.zIndex = 16;
    // Inset shadow on the cell's right edge, same recipe as the body/Th
    // — guarantees the freeze divider is painted inside the cell's own
    // box so scroll-induced reflow can't blank it out.
    style.boxShadow = isLastFrozen
      ? 'inset -1px 0 0 0 var(--color-border), 6px 0 8px -4px rgba(0, 0, 0, 0.25)'
      : 'inset -1px 0 0 0 var(--color-border)';
  }
  return (
    <td className="bg-[var(--color-bg)] border-t border-[var(--color-border)] p-0" style={style}>
      <button
        type="button"
        data-table-summary
        onClick={(e) => onOpenMenu(colKey, e.currentTarget.getBoundingClientRect())}
        className="group/sum w-full flex items-center justify-end gap-1.5 px-3 py-1.5 text-label hover:bg-[var(--color-bg-hover)] transition-colors cursor-pointer"
      >
        {agg === 'none' ? (
          <span className="text-[var(--color-fg-dim)] opacity-0 group-hover/sum:opacity-100 transition-opacity">
            {t('table.calc.calculate')}
          </span>
        ) : (
          <>
            <span className="text-[var(--color-fg-dim)]">
              {t(`table.calc.short.${agg}`)}
            </span>
            <span className="font-medium text-[var(--color-fg)] tabular-nums">{value}</span>
          </>
        )}
      </button>
    </td>
  );
}

function SummaryMenu({
  colKey,
  current,
  rect,
  onChange,
  onClose,
}: {
  colKey: ColKey;
  current: AggKind;
  rect: DOMRect;
  onChange: (key: ColKey, agg: AggKind) => void;
  onClose: () => void;
}) {
  const t = useT();
  const numeric = NUMERIC_COLS.has(colKey);
  const Item = ({ agg }: { agg: AggKind }) => (
    <button
      data-table-summarymenu
      onClick={() => {
        onChange(colKey, agg);
        onClose();
      }}
      className="w-full text-left px-3 py-1.5 text-body hover:bg-[var(--color-bg-hover)] flex items-center justify-between gap-4"
    >
      <span>{t(`table.calc.${agg}`)}</span>
      {current === agg && <Check size={ICON.md} className="text-[var(--color-accent)]" />}
    </button>
  );
  const Section = ({ label }: { label: string }) => (
    <div className="px-3 pt-2 pb-0.5 text-micro text-[var(--color-fg-dim)]">
      {label}
    </div>
  );
  return (
    <div
      data-table-summarymenu
      className="fixed z-50 min-w-[200px] max-h-[70vh] overflow-auto rounded-md border border-[var(--color-border)] bg-[var(--color-bg-elev)] py-1 shadow-xl"
      style={{ left: rect.left, bottom: window.innerHeight - rect.top + 4 }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <button
        data-table-summarymenu
        onClick={() => {
          onChange(colKey, 'none');
          onClose();
        }}
        className="w-full text-left px-3 py-1.5 text-body hover:bg-[var(--color-bg-hover)] flex items-center justify-between gap-4"
      >
        <span>{t('table.calc.none')}</span>
        {(current === 'none' || !current) && <Check size={ICON.md} className="text-[var(--color-accent)]" />}
      </button>
      <Section label={t('table.calc.sectionCount')} />
      {COUNT_AGGS.map((a) => (
        <Item key={a} agg={a} />
      ))}
      <Section label={t('table.calc.sectionPercent')} />
      {PERCENT_AGGS.map((a) => (
        <Item key={a} agg={a} />
      ))}
      {numeric && (
        <>
          <Section label={t('table.calc.sectionNumber')} />
          {NUMBER_AGGS.map((a) => (
            <Item key={a} agg={a} />
          ))}
        </>
      )}
    </div>
  );
}

// — utilities ——————————————————————————————————————————————————————

