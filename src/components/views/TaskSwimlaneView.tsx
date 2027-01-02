import { Dot } from '@/components/ui/Dot';
import { ArchivedFilter } from '@/components/ui/ArchivedFilter';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { addDays, differenceInCalendarDays, format, startOfDay } from 'date-fns';
import clsx from 'clsx';
import { ListFilter, Minus, Palette, Plus, Star, Waypoints } from 'lucide-react';
import type { Task, TaskStatus, TimeBlock } from '@/types/domain';
import { isTerminalStatus, STATUS_DONE, STATUS_DROPPED } from '@/types/domain';
import { computeDayDigest } from '@/lib/daily';
import { descendantsOf, goalIds as unitsOf, isGoalTask, type TaskTreeIndex } from '@/lib/taskTree';
import type { GraphBlockColor, GraphTitleColor } from '@/types/prefs';
import { store } from '@/db';
import { useDateFmt, useT } from '@/lib/i18n';
import { useNow } from '@/hooks/useNow';
import { useTaskTypes } from '@/hooks/useTaskTypes';
import { useTaskStatuses } from '@/hooks/useTaskStatuses';
import { useAppPrefs } from '@/hooks/useAppPrefs';
import { formatDurationMin } from '@/lib/duration';
import { tip } from '@/components/ui/tip';
import { loadPersisted, persistDisposable, persistPersisted } from '@/lib/persistedPrefs';
import { DropPanel } from '@/components/ui/DropPanel';
import { cursor } from '@/lib/cursors';
import { ICON } from '@/lib/iconSize';

/**
 * Goal swimlane view — docs/views/swimlane.md; docs/ai-agent.md C3。
 *
 * Bars, not lanes-with-labels: each goal is a free bar with its title
 * written ON it — no left label column. A row holds any number of bars as
 * long as their spans don't overlap. 细枝末节不进泳道。
 *
 * What counts as a goal is DERIVED, not marked: a top-level task that has
 * sub-tasks or was put on the lanes by hand (`isGoalTask`, X1).
 *
 * Bar geometry is PLANNING data, not records (泳道图用来规划而非记录):
 *   - left edge  = `Task.planStartAt` — the subjective "when I start
 *     seriously working on this" (NOT the recorded first-timer Started);
 *   - right edge = `Task.deadline` (no deadline → ghost bar, default span
 *     one month: 默认一天同时推进三件大事 ⇒ 100h 大事 ≈ 30 天);
 *   - vertical   = `Task.swimLane` row index.
 *
 * Interactions (X3 — everything manual, no dialogs):
 *   - drag either EDGE to stretch: left = plan-start, right = deadline
 *     (deadline shifts write a DelayRecord — X4 校准, never guilt; stretching the
 *     deadline into a same-lane task behind pushes it right, same cascade);
 *   - drag the BODY anywhere: horizontal = shift the whole plan, vertical =
 *     change row (drop rejected if it would overlap another bar). Shoving a bar
 *     RIGHT into same-lane tasks behind it PUSHES them further right instead of
 *     bouncing back — 顶到后面的任务就把它们一起顺延，级联到本行末尾（延期只是更新预测）。The gap in front is eaten first; a
 *     downstream bar only moves once you touch it, then rides along in contact;
 *   - plain click (no movement) opens the task's detail panel;
 *   - drag the ⚬ port on a bar's right edge onto another bar to create a
 *     `precedes` relation (A 完成后才能开始 B) — the same relations the
 *     graph/table already store; existing ones render as arrows here (a
 *     toolbar toggle hides the arrows for a clean view — relations untouched).
 *
 * Bar colour depth = intrinsic progress: a done subtask contributes its
 * ORIGINAL estimate (10h 估时的任务花了 15h 完成 → 进度仍是 +10h)；an
 * in-progress subtask counts its invested time capped at its estimate
 * (假设能按估时完成)。Estimate corrections are the agent's job (C2).
 *
 * A task that stands on its own is not a goal and gets no bar unless asked for
 * (`showLoose`); dragging one onto a day makes it one (`isGoalTask`).
 *
 * The bottom settlement strip answers C4 at a glance — 今天完成了几件任务，
 * 旁边是记录下的时长（只作记录，不折算成推进）。Always visible, no
 * clicks needed to get the reassurance.
 */

const LANE_H = 52;
const BAR_TOP = 7;
const BAR_H = LANE_H - BAR_TOP * 2;
/** Horizontal hot-zone width (px) at each bar edge for stretch-resize. */
const EDGE_W = 8;
/** Default bar span for a goal without a deadline: one month (一天同时干三
 *  件大事 ⇒ 全力 10 天的 100h 大事摊成 30 天). */
const DEFAULT_SPAN_DAYS = 30;
/** Day-column widths (px). Spread wide enough that the most zoomed-OUT step
 *  fits roughly a year in a typical viewport and the most zoomed-IN step
 *  fits roughly a month — see docs/views/swimlane.md G5. */
const ZOOMS = [4, 7, 11, 17, 26, 40, 60] as const;
const DEFAULT_ZOOM = 17;
/** Minimum px between two day-number centres. A 2-digit number in the axis
 *  font (10px tabular-nums) measures ~10.8px, so 17 leaves a ~6px gap — the
 *  densest cadence that still reads cleanly, never overlapping. */
const LABEL_MIN_PX = 17;

/** Columns between numeric day labels: 1 when every day has room, more as the
 *  columns shrink. `stride * dayW ≥ LABEL_MIN_PX` by construction, so labels
 *  can never sit closer than the min gap. */
export function axisLabelStride(dayW: number): number {
  return Math.max(1, Math.ceil(LABEL_MIN_PX / dayW));
}

/** Whether day index `i` shows its number. The cadence is anchored on today so
 *  today is always labelled and the ticks read as an even ruler. Crucially
 *  NOTHING else is force-labelled (month names live in the header row above),
 *  so two labels can never land on adjacent columns and overlap — the old
 *  `getDate()===1 || isToday` override did exactly that at small zoom. */
export function isAxisDayLabeled(i: number, todayIdx: number, stride: number): boolean {
  return (((i - todayIdx) % stride) + stride) % stride === 0;
}
const ZOOM_KEY = 'certain.swimlaneZoom.v1';
const FILTER_KEY = 'certain.swimlaneFilter.v1';
/** Whether precedence arrows are drawn. Persisted; defaults ON (the links are
 *  part of the plan). A clean-view toggle, not a data change. */
const EDGES_KEY = 'certain.swimlaneShowEdges.v1';
const LOOSE_KEY = 'certain.swimlaneLoose.v1';
const DAY_MS = 86_400_000;

interface Bar {
  task: Task;
  /** Resolved left edge (dayStart ms): planStartAt ?? createdAt's day. */
  startMs: number;
  /** Resolved right edge (ms): deadline, or ghost start+30d. */
  endMs: number;
  hasDeadline: boolean;
  row: number;
  estimateMin: number;
  investedMin: number;
  todayMin: number;
  /** 0..1 intrinsic progress (done subtasks at original estimate), or null
   *  when the subtree has no estimates to measure against. */
  progress: number | null;
}

type DragMode = 'move' | 'left' | 'right';
/** A same-lane bar shoved right by a rightward move / deadline-stretch, and by
 *  how many days (see `cascadePushes`). Downstream bars ride along in contact. */
interface Push {
  id: string;
  shiftDays: number;
}
interface DragState {
  id: string;
  mode: DragMode;
  deltaDays: number;
  deltaRows: number;
  moved: boolean;
  /** Cascading deferral: bars this drag pushes further right (X4 顺延). */
  pushes: Push[];
}

interface FilterSpec {
  statuses: Set<TaskStatus>;
  types: Set<string>;
}
const EMPTY_FILTER = (): FilterSpec => ({ statuses: new Set(), types: new Set() });
/** Shape-check one stored filter. Pure, so the read + failure handling can live
 *  in `loadPersisted` — which is what stops a throw here from overwriting the
 *  stored filter with an empty one (lib/persistedPrefs.ts). */
function sanitizeFilter(stored: unknown): FilterSpec {
  const raw = (stored ?? null) as { statuses?: unknown; types?: unknown } | null;
  const out = EMPTY_FILTER();
  if (raw && Array.isArray(raw.statuses))
    for (const s of raw.statuses) if (typeof s === 'string') out.statuses.add(s);
  if (raw && Array.isArray(raw.types))
    for (const s of raw.types) if (typeof s === 'string') out.types.add(s);
  return out;
}

export function TaskSwimlaneView({
  tasks,
  shownIds,
  showArchived,
  onShowArchived,
  index,
  blocks,
  onSelect,
  onChange,
}: {
  tasks: Task[];
  /** Which goals get a bar; `tasks` stays complete so their totals do too. */
  shownIds: Set<string>;
  /** The filter panel's archive chip: the planning views share one choice. */
  showArchived: boolean;
  onShowArchived: () => void;
  index: TaskTreeIndex;
  blocks: TimeBlock[];
  onSelect: (id: string | null) => void;
  onChange: () => Promise<void> | void;
}) {
  const t = useT();
  const { locale } = useDateFmt();
  const { options: typeOptions, byId: byTypeId } = useTaskTypes();
  const { options: statusOptions, byId: byStatusId } = useTaskStatuses();
  const { prefs: appPrefs, update: updateAppPrefs } = useAppPrefs();
  const scheme = appPrefs.swimlane;
  const now = useNow(60_000);
  const todayStart = startOfDay(now).getTime();

  const [dayW, setDayW] = useState<number>(() => {
    const raw = Number(window.localStorage.getItem(ZOOM_KEY));
    return (ZOOMS as readonly number[]).includes(raw) ? raw : DEFAULT_ZOOM;
  });
  const scrollRef = useRef<HTMLDivElement>(null);
  const pendingAnchorRef = useRef<{ dayPos: number; anchorX: number } | null>(null);
  const [viewportW, setViewportW] = useState(0);

  // Zoom = change px-per-day. `anchorClientX` is the screen x to keep fixed
  // (cursor for Ctrl+wheel, viewport centre for the − / + buttons); the day
  // under it stays put across the width change, applied in a layout effect
  // once the new track width is live (see below).
  const applyZoom = (nextDayW: number, anchorClientX?: number) => {
    if (nextDayW === dayW) return;
    const el = scrollRef.current;
    if (el) {
      const anchorX =
        anchorClientX != null ? anchorClientX - el.getBoundingClientRect().left : el.clientWidth / 2;
      pendingAnchorRef.current = { dayPos: (el.scrollLeft + anchorX) / dayW, anchorX };
    }
    setDayW(nextDayW);
    try {
      window.localStorage.setItem(ZOOM_KEY, String(nextDayW));
    } catch {
      /* swallow */
    }
  };
  const zoomStep = (dir: 1 | -1, anchorClientX?: number) => {
    const i = ZOOMS.indexOf(dayW as (typeof ZOOMS)[number]);
    applyZoom(ZOOMS[Math.min(ZOOMS.length - 1, Math.max(0, i + dir))]!, anchorClientX);
  };

  const [{ value: filter0, ok: filterOk }] = useState(() =>
    loadPersisted<FilterSpec>(FILTER_KEY, EMPTY_FILTER(), (stored) => sanitizeFilter(stored)),
  );
  const [filter, setFilter] = useState<FilterSpec>(filter0);
  useEffect(() => {
    // Interlock: a filter that came from a FAILED read is never written back.
    // Sets don't survive JSON.stringify, so persist the arrays the loader wants.
    persistPersisted(
      FILTER_KEY,
      { statuses: [...filter.statuses], types: [...filter.types] },
      filterOk,
    );
  }, [filter, filterOk]);

  // Precedence arrows: show/hide toggle, persisted (defaults ON). Hiding only
  // stops drawing the committed arrows — it never touches the relations; the ⚬
  // port still works and its in-flight line still shows while you drag one.
  const [showEdges, setShowEdges] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(EDGES_KEY) !== '0';
    } catch {
      return true;
    }
  });
  const toggleEdges = () =>
    setShowEdges((v) => {
      const next = !v;
      try {
        window.localStorage.setItem(EDGES_KEY, next ? '1' : '0');
      } catch {
        /* swallow */
      }
      return next;
    });

  // Tasks that stand on their own (no sub-tasks, never put on the lanes).
  const [showLoose, setShowLoose] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(LOOSE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const toggleLoose = () => {
    persistDisposable(LOOSE_KEY, showLoose ? 0 : 1);
    setShowLoose(!showLoose);
  };
  const looseCount = useMemo(
    () => tasks.filter((x) => shownIds.has(x.id) && !index.parentOf.has(x.id) && !isTerminalStatus(x.status) && !isGoalTask(x, index)).length,
    [tasks, shownIds, index],
  );

  const [panel, setPanel] = useState<'filter' | 'palette' | null>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!panel) return;
    const onDown = (e: PointerEvent) => {
      if (!toolbarRef.current?.contains(e.target as Node)) setPanel(null);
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

  // ── Bars ────────────────────────────────────────────────────────────────
  const bars = useMemo<Bar[]>(() => {
    const byId = new Map(tasks.map((task) => [task.id, task] as const));
    // 目标 = 没有父任务的根任务（结构性推导，无需手动勾选）：目标用户会把
    // 一切可归纳的小任务挂进大任务，所以最终落单在顶层的就是「大到找不到
    // 父任务」的 goal。docs/ai-agent.md X1。
    const units = new Set(unitsOf(index));
    const goals = tasks.filter((task) => {
      if (!shownIds.has(task.id)) return false;
      // The stages of a goal stand for it: each is a stretch of time of its own.
      if (!units.has(task.id)) return false;
      if (!showLoose && !isGoalTask(task, index)) return false;
      if (filter.statuses.size > 0 && !filter.statuses.has(task.status)) return false;
      if (filter.types.size > 0 && !filter.types.has(task.type ?? '')) return false;
      return true;
    });

    // Per-task invested minutes + per-day split, once for all goals.
    const investedByTask = new Map<string, number>();
    const perDayByTask = new Map<string, Map<number, number>>();
    for (const b of blocks) {
      const end = Math.min(b.endedAt ?? now, now);
      if (end <= b.startedAt) continue;
      let cursor = b.startedAt;
      const per = perDayByTask.get(b.taskId) ?? new Map<number, number>();
      while (cursor < end) {
        const dayStart = startOfDay(cursor).getTime();
        const sliceEnd = Math.min(end, addDays(dayStart, 1).getTime());
        const min = (sliceEnd - cursor) / 60_000;
        per.set(dayStart, (per.get(dayStart) ?? 0) + min);
        cursor = sliceEnd;
      }
      perDayByTask.set(b.taskId, per);
      investedByTask.set(
        b.taskId,
        (investedByTask.get(b.taskId) ?? 0) + (end - b.startedAt) / 60_000,
      );
    }

    // Default span for a FLOATING goal (no planStartAt, no deadline) follows
    // precedence: 前任务的右边界要在后任务的左边界左边. We push a floating
    // successor's start to the day after its latest predecessor's end, walking
    // the precedes chain. Only fully-unanchored goals move — the moment the
    // user drags one (writing planStartAt or deadline) it stops floating and is
    // never repositioned (docs/ai-agent.md X3 自由不可削).
    const goalIds = new Set(goals.map((g) => g.id));
    const startCache = new Map<string, number>();
    const endCache = new Map<string, number>();
    const resolving = new Set<string>();
    const resolveSpan = (id: string): { start: number; end: number } => {
      const cached = startCache.get(id);
      if (cached !== undefined) return { start: cached, end: endCache.get(id)! };
      const g = byId.get(id)!;
      let start = startOfDay(g.planStartAt ?? g.createdAt).getTime();
      const floating = g.planStartAt === undefined && g.deadline === undefined;
      if (floating && !resolving.has(id)) {
        resolving.add(id);
        let maxPredEnd = -Infinity;
        for (const p of index.predecessorsOf.get(id) ?? []) {
          if (!goalIds.has(p)) continue; // only bars constrain layout
          const pr = resolveSpan(p);
          if (pr.end > maxPredEnd) maxPredEnd = pr.end;
        }
        resolving.delete(id);
        if (maxPredEnd > -Infinity) {
          start = Math.max(start, addDays(startOfDay(maxPredEnd), 1).getTime());
        }
      }
      const end =
        g.deadline !== undefined ? g.deadline : addDays(start, DEFAULT_SPAN_DAYS).getTime() - 60_000;
      startCache.set(id, start);
      endCache.set(id, Math.max(end, start));
      return { start, end: Math.max(end, start) };
    };

    const raw: Omit<Bar, 'row'>[] = [];
    for (const g of goals) {
      const subtree = new Set(descendantsOf(g.id, index));
      subtree.add(g.id);
      // Intrinsic progress (docs/views/swimlane.md G4):
      //   done      → counts its ORIGINAL estimate (overruns don't inflate
      //               progress — a 10h-estimated task done in 15h is +10h);
      //   dropped   → out of scope entirely (numerator AND denominator);
      //   otherwise → invested time, capped at the estimate (assume the
      //               user lands within the estimate until proven done).
      let estTotal = 0;
      let done = 0;
      let investedMin = 0;
      let todayMin = 0;
      for (const id of subtree) {
        const task = byId.get(id);
        if (!task) continue;
        const invested = investedByTask.get(id) ?? 0;
        investedMin += invested;
        todayMin += perDayByTask.get(id)?.get(todayStart) ?? 0;
        if (task.status === STATUS_DROPPED) continue;
        const est = task.estimateMinutes ?? 0;
        if (est <= 0) continue;
        estTotal += est;
        done += task.status === STATUS_DONE ? est : Math.min(invested, est);
      }
      const { start: startMs, end: endMs } = resolveSpan(g.id);
      raw.push({
        task: g,
        startMs,
        endMs,
        hasDeadline: g.deadline !== undefined,
        estimateMin: estTotal,
        investedMin,
        todayMin,
        progress: estTotal > 0 ? Math.min(1, done / estTotal) : null,
      });
    }

    // Row resolution: explicit `swimLane` wins; the rest first-fit pack into
    // the topmost row where the span doesn't overlap anything already there.
    const spansByRow = new Map<number, Array<[number, number]>>();
    const overlaps = (row: number, s: number, e: number) =>
      (spansByRow.get(row) ?? []).some(([a, b]) => s <= b && e >= a);
    const place = (row: number, s: number, e: number) => {
      const arr = spansByRow.get(row) ?? [];
      arr.push([s, e]);
      spansByRow.set(row, arr);
    };
    const out: Bar[] = [];
    const unplaced: Omit<Bar, 'row'>[] = [];
    for (const b of raw) {
      if (b.task.swimLane !== undefined && b.task.swimLane >= 0) {
        // User-pinned row is honoured even if data drifted into an overlap —
        // never second-guess a manual placement.
        place(b.task.swimLane, b.startMs, b.endMs);
        out.push({ ...b, row: b.task.swimLane });
      } else {
        unplaced.push(b);
      }
    }
    unplaced.sort((a, b) => a.startMs - b.startMs);
    for (const b of unplaced) {
      let row = 0;
      while (overlaps(row, b.startMs, b.endMs)) row++;
      place(row, b.startMs, b.endMs);
      out.push({ ...b, row });
    }
    return out;
  }, [tasks, shownIds, index, blocks, filter, now, todayStart, showLoose]);

  const barById = useMemo(() => new Map(bars.map((b) => [b.task.id, b] as const)), [bars]);

  // ── Calendar range ──────────────────────────────────────────────────────
  const { rangeStart, dayCount } = useMemo(() => {
    let min = todayStart;
    let max = todayStart;
    for (const b of bars) {
      if (b.startMs < min) min = b.startMs;
      if (b.endMs > max) max = b.endMs;
    }
    const start = addDays(min, -7).getTime();
    // Right edge = past the last bar (+30d), but always keep at least a year of
    // future runway from today so the axis flows across the year boundary into
    // next year instead of dead-ending at year's end (到年末别断).
    const end = Math.max(addDays(max, 30).getTime(), addDays(todayStart, 365).getTime());
    return { rangeStart: start, dayCount: differenceInCalendarDays(end, start) + 1 };
  }, [bars, todayStart]);

  const days = useMemo(
    () => Array.from({ length: dayCount }, (_, i) => addDays(rangeStart, i)),
    [rangeStart, dayCount],
  );
  const dayIdxOf = (ms: number) => differenceInCalendarDays(ms, rangeStart);
  const trackW = dayCount * dayW;
  const labelStride = axisLabelStride(dayW);
  const todayIdx = dayIdxOf(todayStart);
  const rowCount = Math.max(4, ...bars.map((b) => b.row + 1)) + 2;
  const gridH = rowCount * LANE_H;

  // On entering the view, park the horizontal scroll so today's line sits in
  // the middle of the viewport — done once, after bars & layout exist, so it
  // never fights a later manual scroll or zoom.
  const didCenterRef = useRef(false);
  useLayoutEffect(() => {
    if (didCenterRef.current || bars.length === 0) return;
    const el = scrollRef.current;
    if (!el || el.clientWidth === 0) return;
    el.scrollLeft = Math.max(0, (todayIdx + 0.5) * dayW - el.clientWidth / 2);
    didCenterRef.current = true;
  }, [bars.length, todayIdx, dayW]);

  // After a zoom, keep the anchored day under its screen x (cursor / centre).
  useLayoutEffect(() => {
    const p = pendingAnchorRef.current;
    if (!p) return;
    pendingAnchorRef.current = null;
    const el = scrollRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    el.scrollLeft = Math.max(0, Math.min(maxScroll, p.dayPos * dayW - p.anchorX));
  }, [dayW]);

  // Track viewport width so the toolbar can label the *visible* time span.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    setViewportW(el.clientWidth);
    const ro = new ResizeObserver((entries) => setViewportW(entries[0]!.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, [bars.length]);

  // Ctrl/⌘ + wheel = zoom, anchored on the cursor. Native non-passive listener
  // so we can preventDefault (React's onWheel is passive → can't stop the
  // browser's page-zoom).
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return; // plain wheel scrolls as usual
      e.preventDefault();
      const i = ZOOMS.indexOf(dayW as (typeof ZOOMS)[number]);
      const next = ZOOMS[Math.min(ZOOMS.length - 1, Math.max(0, i + (e.deltaY < 0 ? 1 : -1)))]!;
      if (next === dayW) return;
      const anchorX = e.clientX - el.getBoundingClientRect().left;
      pendingAnchorRef.current = { dayPos: (el.scrollLeft + anchorX) / dayW, anchorX };
      setDayW(next);
      try {
        window.localStorage.setItem(ZOOM_KEY, String(next));
      } catch {
        /* swallow */
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [dayW, bars.length]);

  // Visible span label for the zoom control (跨度 not 比例): viewport / dayW.
  const visibleDays = viewportW > 0 ? viewportW / dayW : 0;
  const spanLabel =
    visibleDays <= 0
      ? '—'
      : visibleDays >= 45
        ? t('swimlane.spanMonths', { n: String(Math.round(visibleDays / 30)) })
        : t('swimlane.spanDays', { n: String(Math.round(visibleDays)) });

  const monthSpans = useMemo(() => {
    const spans: Array<{ label: string; startIdx: number; len: number }> = [];
    for (let i = 0; i < days.length; i++) {
      const label = format(days[i]!, 'MMM yyyy', { locale });
      const last = spans[spans.length - 1];
      if (last && last.label === label) last.len++;
      else spans.push({ label, startIdx: i, len: 1 });
    }
    return spans;
  }, [days, locale]);

  // ── Bar drag / stretch ──────────────────────────────────────────────────
  const [drag, setDrag] = useState<DragState | null>(null);
  const dragRef = useRef<{
    bar: Bar;
    mode: DragMode;
    startX: number;
    startY: number;
    /** Same-row neighbours' day-index bounds, for resize clamping. */
    leftLimitIdx: number;
    rightLimitIdx: number;
    moved: boolean;
  } | null>(null);

  const neighbourLimits = (bar: Bar) => {
    let leftLimit = -Infinity;
    let rightLimit = Infinity;
    const s = dayIdxOf(bar.startMs);
    const e = dayIdxOf(bar.endMs);
    for (const o of bars) {
      if (o.task.id === bar.task.id || o.row !== bar.row) continue;
      const os = dayIdxOf(o.startMs);
      const oe = dayIdxOf(o.endMs);
      if (oe < s) leftLimit = Math.max(leftLimit, oe + 1);
      if (os > e) rightLimit = Math.min(rightLimit, os - 1);
    }
    return { leftLimit, rightLimit };
  };

  const clampDelta = (mode: DragMode, bar: Bar, deltaDays: number): number => {
    const s = dayIdxOf(bar.startMs);
    const e = dayIdxOf(bar.endMs);
    const d = dragRef.current!;
    if (mode === 'left') {
      // Keep at least one day of bar; stop at the left neighbour.
      const min = Math.max(d.leftLimitIdx === -Infinity ? -Infinity : d.leftLimitIdx, 0) - s;
      const max = e - s; // left edge may reach the right edge (1-day bar)
      return Math.min(max, Math.max(Number.isFinite(min) ? min : -s, deltaDays));
    }
    if (mode === 'right') {
      // No same-lane wall any more: a rightward deadline stretch is allowed to
      // run into the tasks behind and PUSH them (see cascadePushes). Only the
      // hard limits remain — keep ≥1 day of bar, stay inside the track.
      const min = s - e;
      const max = dayCount - 1 - e;
      return Math.min(max, Math.max(min, deltaDays));
    }
    return deltaDays;
  };

  // ── Cascading deferral (顶后面的任务) ────────────────────────────────────
  // A rightward BODY move or deadline stretch that would collide with same-lane
  // tasks behind pushes them right instead of being rejected/walled. Physical
  // contact model: the free gap ahead is consumed first, then each downstream
  // bar rides along keeping a 1-day gap, cascading to the end of the row. Only
  // engages within the SAME row (a lane change leaves these neighbours behind).
  const cascadePushes = (bar: Bar, mode: DragMode, deltaDays: number, deltaRows: number): Push[] => {
    if (deltaRows !== 0 || mode === 'left' || deltaDays <= 0) return [];
    const s0 = dayIdxOf(bar.startMs);
    // New right edge of the dragged bar: a move carries both edges, a deadline
    // stretch moves only the right one — either way it's the original end + Δ.
    let pusherEnd = dayIdxOf(bar.endMs) + deltaDays;
    const rightBars = bars
      .filter((o) => o.task.id !== bar.task.id && o.row === bar.row && dayIdxOf(o.startMs) > s0)
      .sort((a, b) => dayIdxOf(a.startMs) - dayIdxOf(b.startMs));
    const pushes: Push[] = [];
    for (const o of rightBars) {
      const os = dayIdxOf(o.startMs);
      if (os > pusherEnd) break; // no contact — the gap absorbed it; chain stops
      const shiftDays = pusherEnd + 1 - os; // keep a 1-day gap behind the pusher
      pushes.push({ id: o.task.id, shiftDays });
      pusherEnd = dayIdxOf(o.endMs) + shiftDays;
    }
    return pushes;
  };

  // Commit a cascade: each pushed bar slides right by `shiftDays`. planStartAt
  // moves (pinning a floating/ghost bar where it now sits) and, if it has a
  // deadline, the deadline moves too and logs a DelayRecord (顺延也是延期 —
  // X4 校准, never guilt). Row is pinned so the re-pack can't bounce it lanes.
  const applyPushes = async (pushes: Push[]) => {
    for (const p of pushes) {
      const o = barById.get(p.id);
      if (!o) continue;
      // Shift by CALENDAR days (same wall-clock time), not `× 24 h`: across a
      // DST switch the latter lands an hour off, and at the autumn fall-back
      // a midnight start would be written as 23:00 the day before
      // (lib/calendarDays.ts).
      const patch: Partial<Task> = {
        planStartAt: addDays(startOfDay(o.startMs), p.shiftDays).getTime(),
        swimLane: o.row,
      };
      if (o.hasDeadline) {
        const newDeadline = addDays(o.task.deadline!, p.shiftDays).getTime();
        await store.recordDelay({
          taskId: o.task.id,
          previousDeadline: o.task.deadline!,
          newDeadline,
        });
        patch.deadline = newDeadline;
      }
      await store.updateTask(o.task.id, patch);
    }
  };

  const onBarPointerDown = (bar: Bar, e: React.PointerEvent) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('[data-swim-port]')) return;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const x = e.clientX - rect.left;
    const mode: DragMode =
      x <= EDGE_W ? 'left' : x >= rect.width - EDGE_W ? 'right' : 'move';
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      /* stale/unknown pointerId (e.g. exotic input) — drag still works while
       * the cursor stays over the bar; don't abort the gesture. */
    }
    const { leftLimit, rightLimit } = neighbourLimits(bar);
    dragRef.current = {
      bar,
      mode,
      startX: e.clientX,
      startY: e.clientY,
      leftLimitIdx: leftLimit,
      rightLimitIdx: rightLimit,
      moved: false,
    };
    setDrag({ id: bar.task.id, mode, deltaDays: 0, deltaRows: 0, moved: false, pushes: [] });
  };

  const onBarPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (!d.moved && Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
    d.moved = true;
    const deltaDays = clampDelta(d.mode, d.bar, Math.round(dx / dayW));
    const deltaRows =
      d.mode === 'move'
        ? Math.max(-d.bar.row, Math.min(rowCount - 1 - d.bar.row, Math.round(dy / LANE_H)))
        : 0;
    const pushes = cascadePushes(d.bar, d.mode, deltaDays, deltaRows);
    setDrag((prev) =>
      prev && prev.deltaDays === deltaDays && prev.deltaRows === deltaRows && prev.moved
        ? prev
        : { id: d.bar.task.id, mode: d.mode, deltaDays, deltaRows, moved: true, pushes },
    );
  };

  const onBarPointerUp = () => {
    const d = dragRef.current;
    const dragged = drag;
    dragRef.current = null;
    setDrag(null);
    if (!d) return;
    const { bar, mode } = d;
    if (!d.moved) {
      // Plain click — open the detail panel.
      onSelect(bar.task.id);
      return;
    }
    if (!dragged || (dragged.deltaDays === 0 && dragged.deltaRows === 0)) return;
    // Calendar-day shift, same wall-clock time — see applyPushes.
    const shift = (ms: number) => addDays(ms, dragged.deltaDays).getTime();

    void (async () => {
      if (mode === 'move') {
        const newRow = bar.row + dragged.deltaRows;
        const newStart = shift(bar.startMs);
        const newEnd = shift(bar.endMs);
        // Reject a drop that would overlap another bar in the target row —
        // 一行泳道可容纳多条任务，只要不重叠即可. Bars we're pushing right are
        // exempt: they get out of the way (cascade), so they never count as a
        // collision (this leaves only left-neighbour overlaps to reject).
        const pushIds = new Set(dragged.pushes.map((p) => p.id));
        const collide = bars.some(
          (o) =>
            o.task.id !== bar.task.id &&
            o.row === newRow &&
            !pushIds.has(o.task.id) &&
            newStart <= o.endMs &&
            newEnd >= o.startMs,
        );
        if (collide) return;
        const patch: Partial<Task> = {};
        if (dragged.deltaDays !== 0) {
          patch.planStartAt = newStart;
          // The right edge travels with the bar, so a horizontal move commits
          // the deadline too — dragging the whole bar counts as setting a ddl,
          // not just dragging the right edge. A ghost bar (`newEnd` = its
          // default month end + shift) becomes deadline-anchored; an existing
          // deadline shifts and logs a DelayRecord (X4 校准, never guilt).
          if (bar.hasDeadline && bar.task.deadline !== newEnd) {
            await store.recordDelay({
              taskId: bar.task.id,
              previousDeadline: bar.task.deadline!,
              newDeadline: newEnd,
            });
          }
          patch.deadline = newEnd;
        }
        if (dragged.deltaRows !== 0 || bar.task.swimLane === undefined) {
          patch.swimLane = newRow;
        }
        await store.updateTask(bar.task.id, patch);
        await applyPushes(dragged.pushes);
      } else if (mode === 'left') {
        await store.updateTask(bar.task.id, { planStartAt: shift(bar.startMs) });
      } else {
        // right edge → deadline. End-of-day semantics ("done BY this day").
        const day = startOfDay(shift(bar.endMs));
        const newDeadline = addDays(day, 1).getTime() - 60_000;
        if (bar.hasDeadline && bar.task.deadline !== newDeadline) {
          await store.recordDelay({
            taskId: bar.task.id,
            previousDeadline: bar.task.deadline!,
            newDeadline,
          });
        }
        await store.updateTask(bar.task.id, { deadline: newDeadline });
        await applyPushes(dragged.pushes);
      }
      await onChange();
    })();
  };

  // ── Precedence linking (port drag) ──────────────────────────────────────
  const canvasRef = useRef<HTMLDivElement>(null);
  const [link, setLink] = useState<{
    fromId: string;
    x: number;
    y: number;
    hoverId: string | null;
  } | null>(null);

  const onPortPointerDown = (bar: Bar, e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      /* see onBarPointerDown — never abort the gesture over capture */
    }
    const c = canvasRef.current!.getBoundingClientRect();
    setLink({ fromId: bar.task.id, x: e.clientX - c.left, y: e.clientY - c.top, hoverId: null });
  };
  const onPortPointerMove = (e: React.PointerEvent) => {
    setLink((prev) => {
      if (!prev) return prev;
      const c = canvasRef.current!.getBoundingClientRect();
      const el = document.elementFromPoint(e.clientX, e.clientY);
      const targetEl = el?.closest?.('[data-swim-bar]') as HTMLElement | null;
      const hoverId = targetEl?.dataset.swimBar ?? null;
      return {
        ...prev,
        x: e.clientX - c.left,
        y: e.clientY - c.top,
        hoverId: hoverId !== prev.fromId ? hoverId : null,
      };
    });
  };
  const onPortPointerUp = () => {
    const l = link;
    setLink(null);
    if (!l || !l.hoverId || l.hoverId === l.fromId) return;
    // Skip if this precedes edge already exists (graph/table may have it).
    const existing = index.successorsOf.get(l.fromId) ?? [];
    if (existing.includes(l.hoverId)) return;
    void (async () => {
      await store.createRelation({ fromTaskId: l.fromId, toTaskId: l.hoverId!, type: 'precedes' });
      await onChange();
    })();
  };

  // Live map of bars being shoved right by the in-flight drag → their shift in
  // days, so barGeom can preview the cascade before it's committed.
  const pushMap = useMemo(() => {
    const m = new Map<string, number>();
    if (drag?.moved) for (const p of drag.pushes) m.set(p.id, p.shiftDays);
    return m;
  }, [drag]);

  // ── Geometry helpers (drag preview applied) ─────────────────────────────
  const barGeom = (bar: Bar) => {
    const dragging = drag?.id === bar.task.id && drag.moved;
    const dd = dragging ? drag!.deltaDays : 0;
    const dr = dragging && drag!.mode === 'move' ? drag!.deltaRows : 0;
    const pushShift = dragging ? 0 : (pushMap.get(bar.task.id) ?? 0);
    let sIdx = dayIdxOf(bar.startMs);
    let eIdx = dayIdxOf(bar.endMs);
    if (dragging) {
      if (drag!.mode === 'move') {
        sIdx += dd;
        eIdx += dd;
      } else if (drag!.mode === 'left') {
        sIdx += dd;
      } else {
        eIdx += dd;
      }
    } else if (pushShift !== 0) {
      // Being pushed: the whole bar translates right (both edges keep width).
      sIdx += pushShift;
      eIdx += pushShift;
    }
    sIdx = Math.max(0, sIdx);
    eIdx = Math.min(dayCount - 1, Math.max(sIdx, eIdx));
    const row = bar.row + dr;
    return {
      left: sIdx * dayW + 1,
      width: Math.max(dayW - 2, (eIdx - sIdx + 1) * dayW - 2),
      top: row * LANE_H + BAR_TOP,
      sIdx,
      eIdx,
      row,
      dragging,
      pushShift,
    };
  };

  // ── Today settlement (C4) ───────────────────────────────────────────────
  // What was finished, first; the time is a record beside it. Over every task,
  // not only the bars on show, so hiding some changes nothing here.
  const settlement = useMemo(() => {
    const d = computeDayDigest({ tasks, index, blocks, now });
    return { finished: d.completed.length, minutes: d.totalMin };
  }, [tasks, index, blocks, now]);
  // Every live goal gets a card in the bottom data panel — today-active ones
  // first (biggest push leads), the rest by deadline urgency.
  const liveBars = useMemo(
    () =>
      bars
        .filter((b) => !isTerminalStatus(b.task.status))
        .sort((a, b) => {
          if ((a.todayMin > 0) !== (b.todayMin > 0)) return a.todayMin > 0 ? -1 : 1;
          if (a.todayMin !== b.todayMin) return b.todayMin - a.todayMin;
          return (a.task.deadline ?? Infinity) - (b.task.deadline ?? Infinity);
        }),
    [bars],
  );

  const filterCount = filter.statuses.size + filter.types.size + (showArchived ? 1 : 0);
  const btnCls = (active: boolean) =>
    clsx(
      'flex h-7 min-w-7 items-center justify-center rounded-md px-1.5 transition-colors',
      active
        ? 'bg-[var(--color-accent)]/10 text-[var(--color-accent)]'
        : 'text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]',
    );

  return (
    <div className="flex h-full flex-col">
      {/* Toolbar */}
      <div className="@container flex items-center gap-2 border-b border-[var(--color-border)] px-4 py-1.5">
        <span className="hidden min-w-0 truncate text-caption text-[var(--color-fg-dim)] @3xl:inline">
          {t('swimlane.dragHint')}
        </span>
        <div ref={toolbarRef} className="relative ml-auto flex items-center gap-1">
          {looseCount > 0 && (
            <button
              className={clsx(btnCls(showLoose), 'whitespace-nowrap text-caption')}
              aria-pressed={showLoose}
              {...tip(t('swimlane.looseTip'))}
              onClick={toggleLoose}
            >
              {t('swimlane.loose', { n: looseCount })}
            </button>
          )}
          <button
            className={btnCls(showEdges)}
            {...tip(showEdges ? t('swimlane.edgesHide') : t('swimlane.edgesShow'))}
            aria-pressed={showEdges}
            onClick={toggleEdges}
          >
            <Waypoints size={ICON.lg} />
          </button>
          <button
            className={btnCls(filterCount > 0 || panel === 'filter')}
            {...tip(t('table.toolbar.filter'))}
            onClick={() => setPanel((p) => (p === 'filter' ? null : 'filter'))}
          >
            <ListFilter size={ICON.lg} />
            {filterCount > 0 && (
              <span className="ml-0.5 text-micro font-medium tabular-nums">{filterCount}</span>
            )}
          </button>
          <button
            className={btnCls(panel === 'palette')}
            {...tip(t('graph.palette'))}
            onClick={() => setPanel((p) => (p === 'palette' ? null : 'palette'))}
          >
            <Palette size={ICON.lg} />
          </button>
          <div className="inline-flex items-center rounded-md border border-[var(--color-border)] bg-[var(--color-bg)] p-0.5">
            <button
              onClick={() => zoomStep(-1)}
              disabled={dayW === ZOOMS[0]}
              className="rounded p-1.5 text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)] disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-[var(--color-fg-dim)]"
              {...tip(t('swimlane.zoomOut'))}
            >
              <Minus size={ICON.sm} />
            </button>
            <span
              className="min-w-[3.5rem] px-1 text-center text-micro tabular-nums text-[var(--color-fg-dim)]"
              {...tip(t('swimlane.zoomSpan'))}
            >
              {spanLabel}
            </span>
            <button
              onClick={() => zoomStep(1)}
              disabled={dayW === ZOOMS[ZOOMS.length - 1]}
              className="rounded p-1.5 text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)] disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-[var(--color-fg-dim)]"
              {...tip(t('swimlane.zoomIn'))}
            >
              <Plus size={ICON.sm} />
            </button>
          </div>

          {panel === 'filter' && (
            <DropPanel align="end" className="min-w-[230px] rounded-md border border-[var(--color-border)] bg-[var(--color-bg-elev)] py-2 shadow-xl">
              <div className="flex items-center justify-between px-3 pb-1">
                <span className="text-micro text-[var(--color-fg-dim)]">
                  {t('table.toolbar.filterStatus')}
                </span>
                {filterCount > 0 && (
                  <button
                    onClick={() => {
                      setFilter(EMPTY_FILTER());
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
                      onClick={() =>
                        setFilter((f) => {
                          const next = new Set(f.statuses);
                          if (next.has(s.id)) next.delete(s.id);
                          else next.add(s.id);
                          return { ...f, statuses: next };
                        })
                      }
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
                          onClick={() =>
                            setFilter((f) => {
                              const next = new Set(f.types);
                              if (next.has(o.id)) next.delete(o.id);
                              else next.add(o.id);
                              return { ...f, types: next };
                            })
                          }
                          className={clsx(
                            'flex items-center gap-1 rounded-full border px-2 py-0.5 text-label transition-colors',
                            on
                              ? 'border-[var(--color-accent)] bg-[var(--color-accent)]/10 text-[var(--color-fg)]'
                              : 'border-[var(--color-border)] text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)]',
                          )}
                        >
                          <Dot color={o.color} />
                          {o.label}
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
              <ArchivedFilter on={showArchived} onToggle={onShowArchived} />
            </DropPanel>
          )}

          {panel === 'palette' && (
            <DropPanel align="end" className="w-56 rounded-md border border-[var(--color-border)] bg-[var(--color-bg-elev)] p-3 text-label shadow-xl">
              <div className="space-y-3">
                <PaletteRow
                  label={t('graph.palette.titleColor')}
                  value={scheme.titleColor}
                  options={['type', 'status', 'mono'] as GraphTitleColor[]}
                  onChange={(v) => updateAppPrefs({ swimlane: { titleColor: v } })}
                />
                <PaletteRow
                  label={t('graph.palette.blockColor')}
                  value={scheme.blockColor}
                  options={['type', 'status', 'mono'] as GraphBlockColor[]}
                  onChange={(v) => updateAppPrefs({ swimlane: { blockColor: v } })}
                />
                <div className="text-micro leading-snug text-[var(--color-fg-dim)]">
                  {t('swimlane.depthNote')}
                </div>
              </div>
            </DropPanel>
          )}
        </div>
      </div>

      {bars.length === 0 ? (
        <div className="flex flex-1 items-center justify-center px-8 text-center text-body text-[var(--color-fg-dim)]">
          {t('swimlane.empty')}
        </div>
      ) : (
        <div ref={scrollRef} className="flex-1 overflow-auto">
          <div className="relative" style={{ width: trackW }}>
            {/* Axis header */}
            <div className="sticky top-0 z-20 bg-[var(--color-bg)] shadow-[0_1px_0_0_var(--color-border)]">
              <div className="flex h-5">
                {monthSpans.map((m) => (
                  <div
                    key={m.startIdx}
                    className="@container overflow-hidden whitespace-nowrap border-r border-[var(--color-border)]/40 px-1 text-micro leading-5 text-[var(--color-fg-dim)]"
                    style={{ width: m.len * dayW }}
                  >
                    {/* A month of which only a few days show goes unnamed rather than cut. */}
                    <span className="hidden @min-[6em]:inline">{m.label}</span>
                  </div>
                ))}
              </div>
              <div className="flex h-5">
                {days.map((d, i) => {
                  const isToday = i === todayIdx;
                  const dow = d.getDay();
                  return (
                    <div
                      key={i}
                      className={clsx(
                        'shrink-0 text-center text-micro leading-5 tabular-nums',
                        isToday
                          ? 'rounded-sm bg-[var(--color-accent-fill)] font-semibold text-[var(--color-on-accent)]'
                          : dow === 0 || dow === 6
                            ? 'text-[var(--color-fg-dim)]/60'
                            : 'text-[var(--color-fg-dim)]',
                      )}
                      style={{ width: dayW }}
                      {...tip(format(d, 'yyyy-MM-dd'))}
                    >
                      {isAxisDayLabeled(i, todayIdx, labelStride) ? d.getDate() : ''}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Canvas */}
            <div ref={canvasRef} className="relative" style={{ height: gridH }}>
              {/* today tint + line */}
              <div
                className="pointer-events-none absolute inset-y-0 bg-[var(--color-accent)]/[0.06]"
                style={{ left: todayIdx * dayW, width: dayW }}
              />
              <div
                className="pointer-events-none absolute inset-y-0 w-px bg-[var(--color-accent)]/60"
                style={{ left: todayIdx * dayW }}
              />
              {/* row separators (faint) */}
              {Array.from({ length: rowCount }, (_, r) => (
                <div
                  key={r}
                  className="pointer-events-none absolute inset-x-0 border-b border-[var(--color-border)]/25"
                  style={{ top: (r + 1) * LANE_H }}
                />
              ))}

              {/* Precedence edges + in-flight link line */}
              <svg
                className="pointer-events-none absolute inset-0 z-10"
                width={trackW}
                height={gridH}
              >
                <defs>
                  <marker
                    id="swim-arrow"
                    viewBox="0 0 8 8"
                    refX="7"
                    refY="4"
                    markerWidth="7"
                    markerHeight="7"
                    orient="auto-start-reverse"
                  >
                    <path d="M0,0.5 L7.5,4 L0,7.5 Z" fill="var(--color-fg-dim)" />
                  </marker>
                </defs>
                {showEdges && bars.map((from) =>
                  (index.successorsOf.get(from.task.id) ?? []).map((toId) => {
                    const to = barById.get(toId);
                    if (!to) return null;
                    const fg = barGeom(from);
                    const tg = barGeom(to);
                    const x1 = fg.left + fg.width;
                    const y1 = fg.top + BAR_H / 2;
                    const x2 = tg.left;
                    const y2 = tg.top + BAR_H / 2;
                    const c = Math.max(24, Math.min(80, Math.abs(x2 - x1) / 2));
                    return (
                      <path
                        key={`${from.task.id}-${toId}`}
                        d={`M ${x1} ${y1} C ${x1 + c} ${y1}, ${x2 - c} ${y2}, ${x2 - 2} ${y2}`}
                        fill="none"
                        stroke="var(--color-fg-dim)"
                        strokeWidth="1.5"
                        strokeOpacity="0.75"
                        markerEnd="url(#swim-arrow)"
                      />
                    );
                  }),
                )}
                {link && (() => {
                  const from = barById.get(link.fromId);
                  if (!from) return null;
                  const fg = barGeom(from);
                  const x1 = fg.left + fg.width;
                  const y1 = fg.top + BAR_H / 2;
                  return (
                    <path
                      d={`M ${x1} ${y1} C ${x1 + 40} ${y1}, ${link.x - 40} ${link.y}, ${link.x} ${link.y}`}
                      fill="none"
                      stroke="var(--color-accent)"
                      strokeWidth="1.5"
                      strokeDasharray="4 3"
                      markerEnd="url(#swim-arrow)"
                    />
                  );
                })()}
              </svg>

              {/* Bars */}
              {bars.map((bar) => {
                const g = bar.task;
                const geom = barGeom(bar);
                const typeColor = byTypeId(g.type)?.color;
                const statusColor = byStatusId(g.status)?.color;
                const hue =
                  (scheme.blockColor === 'type'
                    ? typeColor
                    : scheme.blockColor === 'status'
                      ? statusColor
                      : undefined) ?? 'var(--color-fg-dim)';
                const titleColor =
                  scheme.titleColor === 'type'
                    ? typeColor
                    : scheme.titleColor === 'status'
                      ? statusColor
                      : undefined;
                // Colour depth = intrinsic progress (spec). Keep a visible
                // floor so a 0% bar still reads as a bar.
                const alphaPct = Math.round((0.14 + 0.6 * (bar.progress ?? 0)) * 100);
                const tint = `color-mix(in srgb, ${hue} ${alphaPct}%, transparent)`;
                const terminal = isTerminalStatus(g.status);
                const crossesToday = geom.sIdx <= todayIdx && geom.eIdx >= todayIdx;
                // Preview delta on the deadline readout: the dragged bar shifts
                // by its own Δ, a pushed bar by however far it's being shoved.
                const ddlDeltaDays = geom.dragging
                  ? drag!.mode !== 'left'
                    ? drag!.deltaDays
                    : 0
                  : geom.pushShift;
                const daysLeft = bar.hasDeadline
                  ? Math.ceil((addDays(g.deadline!, ddlDeltaDays).getTime() - now) / DAY_MS)
                  : null;
                const isLinkTarget = link?.hoverId === g.id;
                const pushed = geom.pushShift !== 0;
                return (
                  <div
                    key={g.id}
                    data-swim-bar={g.id}
                    onPointerDown={(e) => onBarPointerDown(bar, e)}
                    onPointerMove={onBarPointerMove}
                    onPointerUp={onBarPointerUp}
                    className={clsx(
                      'group absolute select-none overflow-visible rounded-md border transition-shadow',
                      bar.hasDeadline ? 'border-solid' : 'border-dashed',
                      geom.dragging
                        ? 'z-20 shadow-lg ring-2 ring-[var(--color-accent)]/50'
                        : 'hover:shadow-md',
                      pushed && 'z-10 ring-1 ring-[var(--color-accent)]/45',
                      isLinkTarget && 'ring-2 ring-[var(--color-accent)]',
                      crossesToday && !geom.dragging && !pushed && 'shadow-[0_0_0_1px_var(--color-accent)]/0 ring-1 ring-[var(--color-accent)]/35',
                      terminal && 'opacity-45',
                    )}
                    style={{
                      left: geom.left,
                      width: geom.width,
                      top: geom.top,
                      height: BAR_H,
                      background: `linear-gradient(${tint}, ${tint}), var(--color-bg-elev)`,
                      borderColor: hue,
                      cursor: cursor(geom.dragging ? 'grabbing' : 'grab'),
                    }}
                    {...tip(t('swimlane.barTip'))}
                  >
                    {/* edge stretch hot-zones */}
                    <div
                      className="absolute inset-y-0 left-0 cursor-ew-resize"
                      style={{ width: EDGE_W }}
                    />
                    <div
                      className="absolute inset-y-0 right-0 cursor-ew-resize"
                      style={{ width: EDGE_W }}
                    />
                    {/* content */}
                    <div className="pointer-events-none flex h-full flex-col justify-center gap-0 overflow-hidden px-2">
                      <div className="flex min-w-0 items-center gap-1 leading-4">
                        <Star size={ICON.xs} className="shrink-0 fill-current text-[#f59e0b]" />
                        <span
                          className={clsx(
                            'truncate text-label font-medium',
                            terminal && 'line-through',
                          )}
                          style={titleColor ? { color: titleColor } : undefined}
                        >
                          {g.title}
                        </span>
                      </div>
                      <div className="flex min-w-0 items-center gap-2 truncate text-micro tabular-nums text-[var(--color-fg)]/80 leading-3">
                        {bar.progress !== null && <span>{Math.round(bar.progress * 100)}%</span>}
                        {terminal ? <span>{t(`status.${g.status}`)}</span> : daysLeft !== null &&
                          (daysLeft < 0 ? (
                            <span className="text-[var(--color-blocked-text)]">
                              {t('analytics.goals.overdue', { n: String(-daysLeft) })}
                            </span>
                          ) : (
                            <span>{t('analytics.goals.daysLeft', { n: String(daysLeft) })}</span>
                          ))}
                        {daysLeft === null && <span>{t('swimlane.noDeadline')}</span>}
                        {bar.estimateMin > 0 && (
                          <span>
                            {formatDurationMin(Math.round(bar.investedMin))}/
                            {formatDurationMin(bar.estimateMin)}
                          </span>
                        )}
                        {bar.todayMin > 0 && (
                          <span className="text-[var(--color-accent)]">
                            +{formatDurationMin(Math.round(bar.todayMin))}
                          </span>
                        )}
                      </div>
                    </div>
                    {/* drag delta bubble (dragged bar) + cascade bubble (each
                     *  pushed bar shows how many days it's being deferred) */}
                    {geom.dragging && drag!.deltaDays !== 0 && (
                      <span className="absolute -top-4 right-0 rounded bg-[var(--color-accent-fill)] px-1 py-0.5 text-micro font-medium text-[var(--color-on-accent)]">
                        {drag!.deltaDays > 0 ? `+${drag!.deltaDays}d` : `${drag!.deltaDays}d`}
                      </span>
                    )}
                    {pushed && (
                      <span className="absolute -top-4 right-0 rounded bg-[var(--color-accent)]/80 px-1 py-0.5 text-micro font-medium text-white">
                        +{geom.pushShift}d
                      </span>
                    )}
                    {/* precedence port */}
                    <button
                      data-swim-port
                      onPointerDown={(e) => onPortPointerDown(bar, e)}
                      onPointerMove={onPortPointerMove}
                      onPointerUp={onPortPointerUp}
                      className={clsx(
                        'absolute top-1/2 h-3 w-3 -translate-y-1/2 cursor-crosshair rounded-full border-2 border-[var(--color-accent)] bg-[var(--color-bg)] transition-opacity',
                        link?.fromId === g.id
                          ? 'opacity-100'
                          : 'opacity-0 group-hover:opacity-100',
                      )}
                      style={{ right: -7 }}
                      {...tip(t('swimlane.portTip'))}
                    />
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Bottom data panel — the once-empty lower band now carries C4's
       *  answer at a glance: today's settlement line + one progress card per
       *  live goal (intrinsic progress, not invested time — 安全感来源于
       *  实实在在的进度). Always visible, zero clicks. */}
      <div className="shrink-0 space-y-2 border-t border-[var(--color-border)] px-4 py-2.5 text-label">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className={clsx('font-medium', settlement.finished > 0 ? 'text-[var(--color-done)]' : 'text-[var(--color-fg-dim)]')}>
            {settlement.finished > 0 ? t('swimlane.todayFinished', { n: settlement.finished }) : t('swimlane.todayNone')}
          </span>
          {settlement.minutes >= 1 && (
            <span className="text-[var(--color-fg-dim)]">
              {t('swimlane.todayTime', { dur: formatDurationMin(Math.round(settlement.minutes)) })}
            </span>
          )}
        </div>
        {liveBars.length > 0 && (
          <div className="flex gap-2 overflow-x-auto pb-0.5">
            {liveBars.map((bar) => {
              const g = bar.task;
              const typeColor = byTypeId(g.type)?.color;
              const statusColor = byStatusId(g.status)?.color;
              const hue =
                (scheme.blockColor === 'type'
                  ? typeColor
                  : scheme.blockColor === 'status'
                    ? statusColor
                    : undefined) ?? 'var(--color-accent)';
              const p = bar.progress;
              const daysLeft = bar.hasDeadline
                ? Math.ceil((g.deadline! - now) / DAY_MS)
                : null;
              const verdict = g.goalFeasibility?.verdict;
              const dotColor =
                verdict === 'overdue' || (daysLeft !== null && daysLeft < 0)
                  ? 'var(--color-blocked)'
                  : verdict === 'tight'
                    ? 'var(--color-doing)'
                    : verdict === 'ok'
                      ? 'var(--color-done)'
                      : 'var(--color-fg-dim)';
              return (
                <button
                  key={g.id}
                  onClick={() => onSelect(g.id)}
                  className="w-60 shrink-0 rounded-md border border-[var(--color-border)] bg-[var(--color-bg-elev)]/50 px-2.5 py-1.5 text-left transition-colors hover:border-[var(--color-accent)]/50 hover:bg-[var(--color-bg-hover)]"
                >
                  <div className="flex items-center gap-1">
                    <Star size={ICON.xs} className="shrink-0 fill-current text-[#f59e0b]" />
                    <span className="truncate text-caption font-medium">{g.title}</span>
                    {p !== null && (
                      <span className="ml-auto shrink-0 tabular-nums text-[var(--color-fg-dim)]">
                        {Math.round(p * 100)}%
                      </span>
                    )}
                  </div>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[var(--color-border)]/50">
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${Math.round((p ?? 0) * 100)}%`, background: hue }}
                    />
                  </div>
                  {/* The same progress in hours — "done Xh of Yh" (2.3 进度分数化). */}
                  {p !== null && bar.estimateMin > 0 && (
                    <div className="mt-0.5 text-micro tabular-nums text-[var(--color-fg-dim)]">
                      {t('detail.goalProgress', {
                        a: formatDurationMin(Math.round(p * bar.estimateMin)),
                        b: formatDurationMin(Math.round(bar.estimateMin)),
                      })}
                    </div>
                  )}
                  <div className="mt-1 flex items-center gap-1.5 text-micro tabular-nums text-[var(--color-fg-dim)]">
                    <Dot color={dotColor} size="0.375rem" />
                    {isTerminalStatus(g.status) ? (
                      <span>{t(`status.${g.status}`)}</span>
                    ) : daysLeft === null ? (
                      <span>{t('swimlane.noDeadline')}</span>
                    ) : daysLeft < 0 ? (
                      <span className="text-[var(--color-blocked-text)]">
                        {t('analytics.goals.overdue', { n: String(-daysLeft) })}
                      </span>
                    ) : (
                      <span>{t('analytics.goals.daysLeft', { n: String(daysLeft) })}</span>
                    )}
                    {bar.todayMin > 0 && (
                      <span className="ml-auto text-[var(--color-accent)]">
                        +{formatDurationMin(Math.round(bar.todayMin))}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

/** Two-option-row palette control (title hue / bar hue). The swimlane has no
 *  depth row on purpose — depth is hard-wired to intrinsic progress. */
function PaletteRow<V extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: V;
  options: readonly V[];
  onChange: (v: V) => void;
}) {
  const t = useT();
  return (
    <div className="flex flex-col gap-1">
      <div className="text-micro text-[var(--color-fg-dim)]">{label}</div>
      <div className="flex items-center gap-0.5 rounded-md border border-[var(--color-border)] bg-[var(--color-bg)] p-0.5">
        {options.map((opt) => (
          <button
            key={opt}
            onClick={() => onChange(opt)}
            className={clsx(
              'flex-1 rounded py-1 text-caption transition-colors',
              value === opt
                ? 'bg-[var(--color-accent)]/15 text-[var(--color-accent)]'
                : 'text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]',
            )}
          >
            {t(`graph.palette.opt.${opt}`)}
          </button>
        ))}
      </div>
    </div>
  );
}
