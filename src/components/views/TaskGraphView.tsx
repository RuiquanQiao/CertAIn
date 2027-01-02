import { TellAssistant } from '../TellAssistant';
import { textPx } from '@/lib/typeScale';
import { tip } from '@/components/ui/tip';
import { DEMO } from '@/demo/demo';
import { ContextMenu } from '@/components/ui/ContextMenu';
import type { TodayControl } from '@/hooks/useToday';
import { taskMenuEntries } from '@/components/ui/taskMenu';
import {
  memo,
  startTransition,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import clsx from 'clsx';
import { CalendarClock, Check, Layers, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Eye, Hand, Lock, Maximize2, Minus, MousePointer2, Palette, Plus, Search, Unlock, X } from 'lucide-react';
import type { Task, TaskRelation, TimeBlock } from '@/types/domain';
import { store } from '@/db';
import {
  buildTaskTreeIndex,
  descendantsOf,
  inheritedChildType,
  rollupSum,
  type TaskTreeIndex,
} from '@/lib/taskTree';
import {
  G,
  type AlignGuide,
  type Box,
  type LaidOutNode,
  bezierPath,
  boxesOverlap,
  captureRebarVectors,
  computeAlignment,
  computeLayout,
  contentOrigin,
  hitTest,
  nearestSide,
  precedenceGroups,
  precedencePorts,
  precedesReaches,
  resolveChildSlot,
  resolveOverlaps,
  routePrecedence,
} from '@/lib/graphLayout';
import {
  TIME_AXIS_HEADER_H,
  computeTimeAxisLayout,
} from '@/lib/graphTimeLayout';
import { planWeekLabels, WEEK_TICK_INSET } from '@/lib/weekAxisLabels';
import { fittedWidth, settleGraphPositions } from '@/lib/graphSettle';
import { withPlaces } from '@/lib/graphArrange';
import {
  auditRebarVectors,
  auditRestOverlaps,
  auditWeekAnchors,
  recordGraphWrites,
} from '@/lib/graphInvariantLog';
import { addDays, format } from 'date-fns';
import { countWrappedLines } from '@/lib/textMeasure';
import {
  loadLeafHeightCache,
  loadTitleHeightCache,
  leafKey,
  saveLeafHeightCache,
  withLeafHeight,
  saveTitleHeightCache,
} from '@/lib/graphTitleHeightCache';
import { useDateFmt, useT } from '@/lib/i18n';
import { formatDurationMin, formatDurationMs } from '@/lib/duration';
import { useTaskTypes } from '@/hooks/useTaskTypes';
import { useTaskStatuses } from '@/hooks/useTaskStatuses';
import { useFontTick } from '@/hooks/useFontTick';
import { useAppPrefs } from '@/hooks/useAppPrefs';
import { featuresOf } from '@/lib/modules';
import type { GraphPrefs } from '@/types/prefs';
import { blockTintBackground, intensityRangeOf, resolveTitleColor } from '@/lib/colorScheme';
import { heatBackground, heatOfRow, timeByWeek, type HeatWeek } from '@/lib/laneHeat';
import { ColorSchemePalette } from '../ui/ColorSchemePalette';
import { DateTimePicker } from '../ui/DateTimePicker';
import { useConfirm } from '../ui/ConfirmProvider';
import { TimerCell } from '../TimerCell';
import { LiveDuration } from '../TimerDisplay';
import { ProposalBar, ProposalGhostLayer } from '../agent/ProposalGhosts';
import {
  closeOverDependents,
  decidePending,
  PROPOSAL_FOCUS_ID,
  toggleSkip,
  usePendingProposal,
} from '@/lib/agent/pendingProposal';
import { layoutProposal } from '@/lib/agent/proposalLayout';
import { placeProposal, withPlacement } from '@/lib/agent/placement';
import { makeRefTitleResolver } from '@/lib/agent/changeset';
import { cursor } from '@/lib/cursors';
import { ICON } from '@/lib/iconSize';

/** Comfortable zoom-out baseline. For a small graph this is the floor you can
 *  reach with the wheel / − button. For a graph too wide to fit at this zoom,
 *  the effective floor drops to whatever "fit everything" needs (see minZoom). */
const MIN_ZOOM = 0.2;
/** Absolute safety floor so a huge span can still be fully zoomed out to, while
 *  never letting the zoom collapse to 0. */
const ABS_MIN_ZOOM = 0.02;
const MAX_ZOOM = 2.5;
/** Mid-gesture, zooming out below this fraction of the painted scale repaints
 *  at the current scale (see `flushTransform`). */
const ZOOM_REBASE = 0.5;
const FIT_PADDING = 60;
const MOVE_THRESHOLD = 4;
/** Shared "nothing" set — one reference, so an empty state never busts a memo. */
const EMPTY_ID_SET: ReadonlySet<string> = new Set<string>();
/** Keys whose default action is scrolling the focused scroller. */
const SCROLL_KEYS = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'PageUp',
  'PageDown',
  'Home',
  'End',
  ' ',
]);
/** Dot-grid spacing in world px. */
const GRID_STEP = 20;
/** Side of the canvas's scroll content, in screen px. The camera is a scroll
 *  position inside it (see "Camera" in TaskGraphView); the world origin sits in
 *  the middle, leaving ±1M px of pan before it has to re-centre. Kept well under
 *  Chrome's ~33M layout limit and small enough that compositor floats stay
 *  sub-pixel exact. */
const SCROLL_SIZE = 2_000_000;

/** Viewport culling quantum, in screen px. Panning within one bucket reuses the
 *  cached visible set; crossing into the next one is the only time a pan needs
 *  React at all (see "Camera" in TaskGraphView). */
const CULL_QUANT = 300;
function cullBucket(tr: { x: number; y: number; k: number }): string {
  // Zoom is bucketed in quarter-octaves (~19% steps), not per value: a zoom
  // gesture changes k every frame, and each bucket change is a React render.
  return `${Math.round(tr.x / CULL_QUANT)}:${Math.round(tr.y / CULL_QUANT)}:${Math.round(Math.log2(tr.k) * 4)}`;
}

/** Screen-pixel distance within which a dragged edge/center snaps to another. */
const SNAP_PX = 6;
const GUIDE_COLOR = '#ec4899';

/** Local-midnight epoch ms for the day containing `ms` (day-focus windowing). */
function startOfDayMs(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}
/** Local-midnight epoch ms of the day AFTER the one containing `ms`. Built via
 *  setDate(+1) rather than +86400000 so DST transitions don't drift the window. */
function endOfDayMs(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + 1);
  return d.getTime();
}

type Side = 'top' | 'bottom' | 'left' | 'right';

type Op =
  | {
      kind: 'move';
      id: string;
      startSX: number;
      startSY: number;
      dx: number;
      dy: number;
      moved: boolean;
      targetId: string | null;
      guides: AlignGuide[];
      /** Set on pointer-up of a real drag: the subtree keeps rendering where it
       *  was dropped while the commit (layout + writes + refresh) is in flight,
       *  and the op is cleared only after it lands. Clearing it on pointer-up
       *  drew the task back at its START for that whole round-trip — measured
       *  ~270 ms at 4× CPU throttle — then jumped it to the drop point. */
      committing?: boolean;
    }
  | {
      kind: 'connect';
      fromId: string;
      /** The edge of the source box the user grabbed — persisted so the arrow
       *  keeps the shape it was drawn with. */
      fromSide: Side;
      from: { x: number; y: number };
      cursor: { x: number; y: number };
      targetId: string | null;
      targetValid: boolean;
    }
  | {
      kind: 'resize';
      id: string;
      /** Which edge / corner the user grabbed — controls which dimensions
       *  change and whether graphX / graphY also shift (n / w directions). */
      dir: ResizeDir;
      startSX: number;
      startSY: number;
      w0: number;
      h0: number;
      w: number;
      h: number;
      /** The resized task's STORED graphX / graphY at grab time. The live
       *  projection is `gx0 + dxShift` (not `currentStored + dxShift`) so it
       *  stays put across the commit's data refresh — otherwise, once the new
       *  size lands, re-adding the shift would double it for a frame. */
      gx0: number;
      gy0: number;
      /** Accumulated shift to apply to graphX / graphY on commit. Non-zero
       *  only when the grabbed handle is on the leading edge (n / w). */
      dxShift: number;
      dyShift: number;
      /** Set on pointer-up: the box keeps rendering at its final size while the
       *  write + refresh are in flight, and the op is dropped only once the
       *  persisted data reflects it (see the resize-commit effect). Clearing the
       *  op before then snapped the box back to its old size for a few frames. */
      committing?: boolean;
    };

type ResizeDir = 'n' | 'e' | 's' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

export function TaskGraphView({
  active,
  tasks,
  relations,
  index,
  blocks,
  ownElapsedByTaskId,
  selectedId,
  onSelect,
  onChange,
  activeTimerTaskId,
  activeStartedAt,
  focusRequest,
  reservedRight,
  onStartTimer,
  onStopTimer,
  onToggleStack,
  onToggleArchive,
  today,
  stackMemberOf,
  onStackIds,
}: {
  /** Whether this view is the one currently on screen. Views are KEPT ALIVE
   *  (mounted + hidden) via <Activity> rather than unmounted, so this is the
   *  only signal that the graph was re-opened — used to re-arm the initial
   *  timer/most-recent focus (see the `didInitialFocus` re-arm effect). */
  active: boolean;
  tasks: Task[];
  relations: TaskRelation[];
  index: TaskTreeIndex;
  /** Every TimeBlock — drives the time-axis layout. Each root is placed in
   *  the day column of its most-recent block (across self + descendants). */
  blocks: TimeBlock[];
  /** Per-task own elapsed time in ms — graph rolls up via `index` to drive
   *  background intensity (longer work → deeper status colour). */
  ownElapsedByTaskId: Map<string, number>;
  selectedId: string | null;
  onSelect: (taskId: string) => void;
  onChange: () => Promise<void> | void;
  activeTimerTaskId: string | null;
  activeStartedAt: number | null;
  /** External "centre this task" request (bumped nonce re-triggers even for the
   *  same task) — e.g. clicking a lap in the timer widget. Null when idle. */
  /** `fit`: show the task's whole box (zooming out if it is bigger than
   *  the view) instead of centring its title — the assistant's hand-over. */
  focusRequest: { taskId: string; nonce: number; fit?: boolean } | null;
  /** Width (px) of the detail-panel overlay to reserve on the right when
   *  centring a focus request, so the task lands in the visible remainder. 0
   *  when the panel is closed. */
  reservedRight: number;
  onStartTimer: (taskId: string) => Promise<void> | void;
  onStopTimer: () => Promise<void> | void;
  /** Pick the task up for the current campaign, or put it back down — whichever
   *  way round it currently is (`Task.stackedAt`). See `hooks/useStack.ts`. */
  onToggleStack: (taskId: string) => void;
  /** Archive a task with its subtree, or bring it back (`lib/taskScope.ts`). */
  onToggleArchive: (taskId: string) => void;
  today: TodayControl;
  /** The stack member a task belongs to — itself if it was the one pushed, else
   *  the ancestor that was, else undefined. */
  stackMemberOf: (taskId: string) => string | undefined;
  /** Every task on the stack, members and the descendants they carry. */
  onStackIds: Set<string>;
}) {
  const t = useT();
  const confirm = useConfirm();
  const { locale } = useDateFmt();
  const { prefs: appPrefs, update: updateAppPrefs } = useAppPrefs();
  const [showPrecedes, setShowPrecedes] = useState(true);
  /** Debug overlay: draw each precedence group's 包络长方形 (envelope box).
   *  Off by default (2026-10-31): it's a layout-debugging aid, and the
   *  pink dashed "Group · n tasks" frames read as noise to everyone else.
   *  Still one click away under Display → Envelope boxes (debug). */
  const [showEnvelopes, setShowEnvelopes] = useState(false);
  const [showPalette, setShowPalette] = useState(false);
  // ── Day-focus (当天投入聚焦) ──────────────────────────────────────────────
  // When on, only tasks worked on `focusDay` (own time block that day) plus
  // their ancestor chain stay lit; everything else dims. Paint-only, never
  // moves a node (P0/P4) — same family as search. `focusDay` = local-midnight
  // ms; fully navigable (prev/next day, date jump, today), no hardcoded window.
  const [dayFocus, setDayFocus] = useState(false);
  // Stack focus — the same idea as day-focus, aimed at the current campaign:
  // light up everything on the stack, fade the rest. Paint-only, never moves a
  // node (P0/P4). It's the reason nodes no longer carry their own push/pop
  // button: membership is shown by the node's own frame, and "show me just the
  // stack" is one toolbar toggle rather than N little buttons to scan for.
  const [stackFocus, setStackFocus] = useState(false);
  const [focusDay, setFocusDay] = useState(() => startOfDayMs(Date.now()));
  const stepDay = useCallback((delta: number) => {
    setFocusDay((prev) => {
      const d = new Date(prev);
      d.setDate(d.getDate() + delta);
      d.setHours(0, 0, 0, 0);
      return d.getTime();
    });
  }, []);
  /** The two display overlays (precedence arrows + debug envelopes) collapse
   *  into one popover so the toolbar stays lean — 见 docs/views/graph.md. */
  const [showDisplayMenu, setShowDisplayMenu] = useState(false);
  /** Toolbar cursor mode. 'pan' (default): drag canvas to pan, click a node to
   *  open its detail. 'select': drag the canvas to marquee-select many nodes,
   *  click a node to toggle it in/out of the selection; Delete then removes all
   *  selected at once. */
  const [cursorMode, setCursorMode] = useState<'pan' | 'select'>('pan');
  const cursorModeRef = useRef<'pan' | 'select'>('pan');
  cursorModeRef.current = cursorMode;
  /** Multi-selected task ids (select mode). Highlighted + batch-deletable. */
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  /** Live marquee rect in WORLD coords while box-selecting (null when idle). */
  const [marquee, setMarquee] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  /** The camera as React last SAW it — not the live camera. The live one is
   *  `transformRef` (see "Camera" below): pan/zoom frames write it straight to
   *  the DOM and only commit here when something React renders actually depends
   *  on it (culling bucket, zoom factor) or the gesture goes idle. */
  const [transform, setTransformState] = useState({ x: 0, y: 0, k: 1 });
  /** When true, every zoom-changing action (wheel, +/-, fit, reset-to-100%)
   *  becomes a no-op. Pan is still allowed. */
  const [zoomLocked, setZoomLocked] = useState(false);
  // The agent's undecided proposal (ghost layer further down). Read up here
  // because an empty canvas with a proposal on it is still a canvas to show:
  // a new user's very first plan lands on exactly that.
  const pendingProposal = usePendingProposal();
  const hasGhosts = !!pendingProposal?.ops.some((o) => o.kind === 'createTask');
  // ── Node search (Ctrl+F) ──────────────────────────────────────────────────
  // Find tasks by title without touching a single coordinate: matches glow, the
  // rest dim, and the viewport pans to the current hit (P0/P4 — search moves the
  // camera, never the tasks). `searchIndex` cycles hits with Enter / ↑↓.
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchIndex, setSearchIndex] = useState(0);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [hoverNodeId, setHoverNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [addingChildFor, setAddingChildFor] = useState<string | null>(null);
  // Titles are measured again when the face changes or finishes loading.
  const fontTick = useFontTick();
  // Measured title-bar height per container (its title wraps and grows); fed
  // back into the layout so children sit below the taller bar. Seeded from the
  // persisted cache so the FIRST render already has real heights (not just the
  // 32px default), and re-persisted as they're measured — so the off-view
  // background settle can use them too (graphTitleHeightCache).
  const [titleHeights, setTitleHeights] = useState<Map<string, number>>(loadTitleHeightCache);
  const reportTitleHeight = useCallback((id: string, h: number) => {
    setTitleHeights((prev) => (prev.get(id) === h ? prev : new Map(prev).set(id, h)));
  }, []);
  useEffect(() => {
    saveTitleHeightCache(titleHeights);
  }, [titleHeights]);

  // Measured content height per LEAF — the guarantee that text never leaves its
  // box. A leaf's height is otherwise derived from a canvas text measurement
  // against `G.LEAF_CHROME_W` (a constant standing in for the title row's
  // non-text chrome); when that constant runs low the derived box is SHORTER
  // than the text and the title spills out. Measuring the rendered content and
  // taking the max removes the constant from the correctness path entirely: it
  // is now only a seed for the first frame and for nodes that are culled.
  const [leafHeights, setLeafHeights] = useState<Map<string, number>>(loadLeafHeightCache);
  const reportLeafHeight = useCallback((key: string, h: number) => {
    setLeafHeights((prev) => withLeafHeight(prev, key, h));
  }, []);
  useEffect(() => {
    saveLeafHeightCache(leafHeights);
  }, [leafHeights]);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);

  // Live drag operation lives in a ref (so window listeners read the latest)
  // with a render tick to repaint.
  const [, forceRender] = useState(0);
  const rerender = useCallback(() => forceRender((n) => n + 1), []);
  const opRef = useRef<Op | null>(null);
  const setOp = useCallback(
    (o: Op | null) => {
      opRef.current = o;
      rerender();
    },
    [rerender],
  );

  // Container element tracked via callback ref *and* state. We need the state
  // copy so the ResizeObserver setup effect can re-run when the element
  // actually mounts — the canvas div lives inside the `layout.nodes.length > 0`
  // branch, so on a cold load it's missing during the very first effect pass
  // and a plain useRef + `[]`-deps useEffect would silently never observe.
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [containerEl, setContainerEl] = useState<HTMLDivElement | null>(null);
  const setContainer = useCallback((el: HTMLDivElement | null) => {
    containerRef.current = el;
    setContainerEl(el);
  }, []);

  const tasksById = useMemo(() => new Map(tasks.map((task) => [task.id, task])), [tasks]);

  const measureFont = useMemo(() => {
    const family =
      getComputedStyle(document.documentElement).getPropertyValue('--app-font').trim() ||
      'sans-serif';
    return `500 ${textPx('body')}px ${family}`;
    // fontTick: re-read once the real font has loaded.
  }, [fontTick]);

  // Wrapped-title content height per task, measured at the task's current width
  // (a leaf grows in height to fit, never clipping its title).
  // Canvas text measurement is the expensive part (~1000 titles, word by word),
  // and this runs on every data change and every measured-height report — a
  // resize alone reports on each frame. A title only re-wraps when its text,
  // width or font changes, so the line count is cached on exactly those.
  const wrapCacheRef = useRef(new Map<string, { title: string; w: number; font: string; h: number }>());
  const measureHeights = useCallback(
    (arr: Task[]) => {
      const cache = wrapCacheRef.current;
      const map = new Map<string, number>();
      for (const task of arr) {
        const w = Math.max(G.MIN_W, task.graphW ?? G.LEAF_W);
        const title = task.title ?? '';
        const hit = cache.get(task.id);
        if (hit && hit.title === title && hit.w === w && hit.font === measureFont) {
          map.set(task.id, hit.h);
          continue;
        }
        const lines = countWrappedLines(title, w - G.LEAF_CHROME_W, measureFont);
        const h = G.LEAF_H + (lines - 1) * G.LEAF_LINE_H;
        cache.set(task.id, { title, w, font: measureFont, h });
        map.set(task.id, h);
      }
      return map;
    },
    [measureFont],
  );

  // Derived height, then overridden by the measured one WHENEVER THE MEASURED
  // ONE IS TALLER. `max` is the only safe combination: the invariant is "text
  // never leaves the box", so a disagreement must always resolve upward. A
  // measurement counts for the title and width it was made at.
  const heights = useMemo(() => {
    const m = measureHeights(tasks);
    for (const t of tasks) {
      const measured = leafHeights.get(leafKey(t.id, t.title ?? '', Math.max(G.MIN_W, t.graphW ?? G.LEAF_W)));
      if (measured !== undefined && measured > m.get(t.id)!) m.set(t.id, measured);
    }
    return m;
  }, [measureHeights, tasks, leafHeights]);

  const layout = useMemo(
    () => computeLayout(tasks, index, heights, titleHeights),
    [tasks, index, heights, titleHeights],
  );

  // Dynamic zoom-out floor: the smaller of the comfortable MIN_ZOOM baseline
  // and the zoom that would fit the entire content bounds in the viewport. A
  // wide graph (time axis spanning months) can thus zoom out far enough to see
  // every task; a small graph keeps the normal 0.2 floor. Never below the
  // absolute safety minimum. Kept in a ref too so the natively-bound wheel
  // handler reads the latest value without re-subscribing every layout change.
  const minZoom = useMemo(() => {
    const { bounds } = layout;
    if (!viewport.width || !viewport.height || bounds.width === 0 || bounds.height === 0) {
      return MIN_ZOOM;
    }
    const kx = (viewport.width - FIT_PADDING * 2) / bounds.width;
    const ky = (viewport.height - FIT_PADDING * 2) / bounds.height;
    return Math.max(ABS_MIN_ZOOM, Math.min(MIN_ZOOM, kx, ky));
  }, [layout, viewport.width, viewport.height]);
  const minZoomRef = useRef(minZoom);
  minZoomRef.current = minZoom;

  /** The time blocks there were on entering: what is timed meanwhile counts when
   *  the graph is next opened, and moves nothing under the user's eyes. */
  const enteredRef = useRef(blocks);
  if (!active || enteredRef.current.length === 0) enteredRef.current = blocks;
  const entered = enteredRef.current;
  /** Time-axis data: day columns + today's column index. Drives the date
   *  strip header and the vertical today-line. The positions in here aren't
   *  applied directly — the seeding effect handles that — but the day/col
   *  metadata renders on every paint to keep the strip in sync with whatever
   *  span the roots currently cover. */
  const timeAxis = useMemo(
    () => computeTimeAxisLayout(tasks, index, entered, heights, titleHeights),
    [tasks, index, entered, heights, titleHeights],
  );

  /** Task most recently worked on (latest time block, started or ended). Used
   *  as the initial focus target when no timer is currently running. */
  const mostRecentTaskId = useMemo(() => {
    let best: string | null = null;
    let bestTs = -Infinity;
    for (const b of blocks) {
      const ts = Math.max(b.startedAt, b.endedAt ?? 0);
      if (ts > bestTs) {
        bestTs = ts;
        best = b.taskId;
      }
    }
    return best;
  }, [blocks]);

  /** Day-focus lit set: every task with an OWN time block overlapping `focusDay`,
   *  expanded up each ancestor chain so a container holding a worked task stays
   *  lit (never dimmed under a bright child). `ownCount` = directly-worked tasks
   *  only, for the stepper badge. Empty (cheap) whenever day-focus is off. */
  const dayLit = useMemo(() => {
    if (!dayFocus) return { set: new Set<string>(), ownCount: 0 };
    const dayStart = focusDay;
    const dayEnd = endOfDayMs(focusDay);
    const now = Date.now();
    const own = new Set<string>();
    for (const b of blocks) {
      const end = b.endedAt ?? now; // ongoing block counts up to now
      if (b.startedAt < dayEnd && end > dayStart) own.add(b.taskId);
    }
    const set = new Set(own);
    for (const id of own) {
      let p = index.parentOf.get(id);
      while (p !== undefined) {
        set.add(p);
        p = index.parentOf.get(p);
      }
    }
    return { set, ownCount: own.size };
  }, [dayFocus, focusDay, blocks, index]);

  // Refs kept in sync for use inside imperative pointer handlers.
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const heightsRef = useRef(heights);
  heightsRef.current = heights;
  const titleHeightsRef = useRef(titleHeights);
  titleHeightsRef.current = titleHeights;
  const indexRef = useRef(index);
  indexRef.current = index;
  const relationsRef = useRef(relations);
  relationsRef.current = relations;
  const tasksRef = useRef(tasks);
  tasksRef.current = tasks;
  /** The LIVE camera — the single source of truth. Never overwritten from
   *  render: `transform` state can lag behind it mid-gesture by design. */
  const transformRef = useRef(transform);
  const blocksRef = useRef(blocks);
  blocksRef.current = blocks;
  // onChange captured in a ref so the unmount "settle on exit" cleanup (a
  // []-deps effect) calls the latest one without re-subscribing.
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  // ── Camera: pan / zoom without React ──────────────────────────────────────
  // Everything on the canvas is laid out before you start scrolling, so a pan
  // frame must cost what scrolling a big image costs. It used to cost far more,
  // worst when zoomed out (every node on screen), for four reasons — all
  // measured, all fixed here:
  //   1. every frame re-rendered this whole component (React);
  //   2. the zoom `scale(k)` sat ON the moving GPU layer, so Chrome measured
  //      "how far did the visible area move" in WORLD pixels — at k≈0.03 a
  //      30-px scroll is ~1000 world px, past its repaint threshold: every node
  //      repainted every frame;
  //   3. the SVG layers + dot grid were moved via attributes / background
  //      position, i.e. repainted every frame;
  //   4. ANY transform change — even on a GPU layer — makes Chrome re-run its
  //      whole-page layer assignment, whose cost grows with every piece of
  //      every mounted node. A SCROLL OFFSET change is the one thing it moves
  //      without that (measured: zero paint, zero layer work).
  // So the camera IS a scroll position: the canvas is a scroll container
  // (scrollbars hidden; plain wheel / trackpad scrolling is the browser's own,
  // on the compositor thread — `onCanvasScroll` makes the camera follow; ctrl
  // +wheel zoom is ours, shown mid-gesture as a GPU stretch of the painted
  // world — see `zoomGestureRef`), its content is a huge sizer whose
  // background is the dot grid, and the world sits at `originRef` inside it —
  // axis SVG, the scaled node layer, edge SVG. Pan = set scrollLeft/scrollTop.
  // The zoom lives on inner elements; a zoom frame repaints (it must — the
  // content really changes size) and stays crisp. `applyView` writes all of it
  // straight to the DOM; React never renders these values.
  //
  // React state (`transform`) is committed only when render output depends on
  // it: the zoom factor changed, the culling bucket changed, or the gesture
  // went idle — never just because the camera slid a few pixels.
  const rafIdRef = useRef<number | null>(null);
  const pendingTransformRef = useRef<{ x: number; y: number; k: number } | null>(null);
  const worldRef = useRef<HTMLDivElement | null>(null);
  const nodeScaleRef = useRef<HTMLDivElement | null>(null);
  const axisScaleRef = useRef<SVGGElement | null>(null);
  const edgeScaleRef = useRef<SVGGElement | null>(null);
  const scrollContentRef = useRef<HTMLDivElement | null>(null);
  const weekStripRef = useRef<HTMLDivElement | null>(null);
  /** Where the world origin sits in the scroll content (content px). The camera
   *  is `scroll = origin − camera`; the origin only moves (one repaint) when a
   *  pan runs out of scroll room — ±1M screen px from where it last centred. */
  const originRef = useRef({ x: SCROLL_SIZE / 2, y: SCROLL_SIZE / 2 });
  /** The scroll offsets as of the last time the camera and the scroller agreed.
   *  A native scroll (wheel / trackpad, done by the compositor) shows up in
   *  `onCanvasScroll` as a difference from these — and that difference IS the
   *  pan. */
  const expectedScrollRef = useRef({ left: 0, top: 0 });
  /** A live zoom gesture (ctrl+wheel / trackpad pinch). While set, the zoom is
   *  shown by scaling the ALREADY-PAINTED world on the GPU — a transform on
   *  `worldRef`, relative to `baseK`, the scale the nodes were last painted at —
   *  and the scroll position is left alone. Repainting every node at every
   *  intermediate zoom was the zoom lag (~33 ms/frame zoomed out, measured).
   *  150 ms after the last zoom event the gesture ends and the world is
   *  repainted crisp at the final zoom, once. Same trade every map app makes:
   *  slightly soft mid-gesture, sharp at rest. */
  const zoomGestureRef = useRef<{ baseK: number } | null>(null);
  /** The zoom % readout in the toolbar, kept live from here mid-gesture. */
  const zoomLabelRef = useRef<HTMLSpanElement | null>(null);
  /** The name of a goal whose beginning is out of sight to the left, written at
   *  the edge (P3.1). Each holds to the edge by itself (`sticky`); all that is
   *  done here is to show it once its title has gone, and only then is anything
   *  repainted. */
  const rowNamesRef = useRef<HTMLDivElement | null>(null);
  const nameRows = useCallback(() => {
    const { x, k } = transformRef.current;
    for (const el of rowNamesRef.current?.children ?? []) {
      const on = Number((el as HTMLElement).dataset.x) * k + x < -4 ? '' : 'hidden';
      if ((el as HTMLElement).style.visibility !== on) (el as HTMLElement).style.visibility = on;
    }
  }, []);
  const applyView = useCallback(() => {
    const { x, y, k } = transformRef.current;
    const sc = containerRef.current;
    const o = originRef.current;
    const gesture = zoomGestureRef.current;
    /** The scale the nodes are PAINTED at (the GPU covers the rest mid-zoom). */
    const paintK = gesture ? gesture.baseK : k;
    let sl: number;
    let st: number;
    if (gesture || !sc) {
      // The scroller holds still mid-zoom, so the offsets last agreed on are
      // its offsets. Reading `scrollLeft` here instead forced a synchronous
      // style + layout pass on every wheel event, right after the previous
      // frame's style writes (measured: the largest JS cost of a zoom).
      sl = expectedScrollRef.current.left;
      st = expectedScrollRef.current.top;
    } else {
      // Re-centre the origin when a pan nears the end of the scroll room (one
      // repaint; ±1M px of panning between them).
      const margin = 4000;
      const maxL = SCROLL_SIZE - sc.clientWidth;
      const maxT = SCROLL_SIZE - sc.clientHeight;
      if (o.x - x < margin || o.x - x > maxL - margin) o.x = Math.round(x + SCROLL_SIZE / 2);
      if (o.y - y < margin || o.y - y > maxT - margin) o.y = Math.round(y + SCROLL_SIZE / 2);
      sl = o.x - x;
      st = o.y - y;
    }
    // Everything below is compared against what the element already carries
    // (not a cached value): these elements can remount — empty state, keep-alive
    // re-show — and a fresh one must still get its values. On a pure pan they
    // all match and NOTHING here is written.
    const world = worldRef.current;
    if (world) {
      const left = `${o.x}px`;
      const top = `${o.y}px`;
      if (world.style.left !== left) world.style.left = left;
      if (world.style.top !== top) world.style.top = top;
      // Mid-gesture: put the world origin where the camera says (it's drawn at
      // `o − scroll` on screen) and scale the painted picture by k / paintK.
      const tf = gesture
        ? `translate(${x - (o.x - sl)}px, ${y - (o.y - st)}px) scale(${k / paintK})`
        : '';
      if (world.style.transform !== tf) world.style.transform = tf;
    }
    const scale = `scale(${paintK})`;
    const nodes = nodeScaleRef.current;
    if (nodes && nodes.style.transform !== scale) nodes.style.transform = scale;
    for (const g of [axisScaleRef.current, edgeScaleRef.current]) {
      if (g && g.getAttribute('transform') !== scale) g.setAttribute('transform', scale);
    }
    // Where the world origin is DISPLAYED, in scroll-content px (= the origin
    // at rest; shifted by the gesture translate mid-zoom). The grid and the
    // week labels live in scroll-content space and hang off this.
    const ax = sl + x;
    const ay = st + y;
    // Mid-gesture NOTHING below may repaint: if anything at all on the page
    // needs repainting in a frame, Chrome rebuilds the whole page's paint list
    // (copying every node's cached drawing — ~9 ms at 320 nodes, measured);
    // with only the world's GPU transform changing it's ~3 ms. So the faint dot
    // grid and the zoom % hold still until the gesture ends (150 ms), and the
    // week labels move by transform only.
    const sizer = gesture ? null : scrollContentRef.current;
    if (sizer) {
      // The dot grid is the scroll content's own background, anchored to the
      // world origin — it scrolls with everything else, for free.
      const s = GRID_STEP * k;
      const size = `${s}px ${s}px`;
      const pos = `${((ax % s) + s) % s}px ${((ay % s) + s) % s}px`;
      if (sizer.style.backgroundSize !== size) sizer.style.backgroundSize = size;
      if (sizer.style.backgroundPosition !== pos) sizer.style.backgroundPosition = pos;
    }
    const strip = weekStripRef.current;
    if (strip) {
      if (strip.style.getPropertyValue('--gk') !== String(k)) strip.style.setProperty('--gk', String(k));
      const ox = `${ax}px`;
      if (strip.style.getPropertyValue('--ox') !== ox) strip.style.setProperty('--ox', ox);
    }
    const names = rowNamesRef.current;
    if (names) {
      const seen = gesture ? 'hidden' : '';
      if (names.style.visibility !== seen) names.style.visibility = seen;
      if (!gesture) {
        for (const [v, to] of [['--gk', String(k)], ['--ox', `${ax}px`], ['--oy', `${ay}px`]] as const) if (names.style.getPropertyValue(v) !== to) names.style.setProperty(v, to);
        nameRows();
      }
    }
    const label = gesture ? null : zoomLabelRef.current;
    if (label) {
      const pct = `${Math.round(k * 100)}%`;
      // Write the text node React owns (not textContent, which would swap it
      // out from under React's next update).
      const tn = label.firstChild;
      if (tn && tn.nodeType === Node.TEXT_NODE) {
        if (tn.nodeValue !== pct) tn.nodeValue = pct;
      } else if (label.textContent !== pct) label.textContent = pct;
    }
    // Only at rest: mid-zoom the scroller holds still and `expectedScrollRef`
    // already has its offsets — no read-back, so a zoom frame forces no layout.
    if (sc && !gesture) {
      if (sc.scrollLeft !== sl) sc.scrollLeft = sl;
      if (sc.scrollTop !== st) sc.scrollTop = st;
      expectedScrollRef.current = { left: sc.scrollLeft, top: sc.scrollTop };
    }
  }, []);
  /** The scroller moved. Wheel / trackpad scrolling is done natively by the
   *  compositor — no JS between your finger and the screen — and lands here
   *  afterwards: the difference from the last agreed offsets is the pan, so the
   *  camera follows it. Our own writes (`applyView`) leave no difference. */
  const onCanvasScroll = useCallback(() => {
    const sc = containerRef.current;
    if (!sc) return;
    const exp = expectedScrollRef.current;
    const dl = sc.scrollLeft - exp.left;
    const dt = sc.scrollTop - exp.top;
    if (!dl && !dt) return;
    const tr = transformRef.current;
    moveCameraRef.current({ ...tr, x: tr.x - dl, y: tr.y - dt });
  }, []);
  // Re-apply after a render only when it can matter: the camera moved since the
  // last apply, or one of the elements it writes was (re)mounted (first show,
  // keep-alive re-show, leaving the empty state). It used to run after EVERY
  // render — and it reads the scroller's size and offsets, so each drag /
  // resize frame paid a forced synchronous layout right after React had
  // written that frame's styles (measured: the largest cost of a drag frame).
  const appliedRef = useRef<{ tr: unknown; els: unknown[] }>({ tr: null, els: [] });
  useLayoutEffect(() => {
    const els = [
      containerRef.current,
      worldRef.current,
      nodeScaleRef.current,
      axisScaleRef.current,
      edgeScaleRef.current,
      scrollContentRef.current,
      weekStripRef.current,
      rowNamesRef.current,
      zoomLabelRef.current,
    ];
    const a = appliedRef.current;
    if (a.tr === transformRef.current && els.every((el, i) => el === a.els[i])) return;
    appliedRef.current = { tr: transformRef.current, els };
    applyView();
  });

  const committedRef = useRef(transform);
  committedRef.current = transform;
  const idleCommitRef = useRef<number | null>(null);
  /** Move the live camera. Writes the DOM now; commits to React only when the
   *  culling bucket / zoom changed, plus once more when the motion settles. */
  const moveCamera = useCallback(
    (next: { x: number; y: number; k: number }) => {
      transformRef.current = next;
      applyView();
      // As a TRANSITION: a bucket change can mount a batch of nodes scrolling
      // into view (hundreds when zoomed out), and that render must not block
      // the next camera frame — React slices it while the layer keeps moving.
      // The cull margin (> one bucket) means they're mounted before they show.
      // Mid-zoom only the ZOOM part of the bucket counts: a zoom anchored at
      // the cursor moves x/y every frame, and committing each of those was a
      // React render per zoom frame. Panning catches up when the gesture ends.
      // And only zooming OUT past a bucket: that's what brings unmounted nodes
      // into view. Zooming in only pushes nodes off-screen, and they may stay
      // mounted until the gesture ends.
      const zoomKey = (tr: { k: number }) => Math.round(Math.log2(tr.k) * 4);
      const needCommit = zoomGestureRef.current
        ? zoomKey(next) < zoomKey(committedRef.current)
        : cullBucket(next) !== cullBucket(committedRef.current);
      if (needCommit) {
        committedRef.current = next; // don't re-commit the same bucket before React renders
        startTransition(() => setTransformState(next));
      }
      if (idleCommitRef.current != null) window.clearTimeout(idleCommitRef.current);
      idleCommitRef.current = window.setTimeout(() => {
        idleCommitRef.current = null;
        // A zoom gesture ends here: repaint the world crisp at the final zoom.
        if (zoomGestureRef.current) {
          zoomGestureRef.current = null;
          applyView();
        }
        // A FRESH object: a mid-gesture commit may already hold this very
        // camera object, and React would skip a same-object update — leaving
        // everything sized off the painted zoom (`paintK`) at the gesture's
        // start scale.
        startTransition(() => setTransformState({ ...transformRef.current }));
        // The world slid under a still pointer: re-aim the resize handles.
        refreshHandlesRef.current();
      }, 150);
    },
    [applyView],
  );
  const moveCameraRef = useRef(moveCamera);
  moveCameraRef.current = moveCamera;
  /** One-shot camera moves (fit, reset, focus, zoom buttons): same signature as
   *  a state setter, applied immediately and committed at once. */
  const setTransform = useCallback(
    (
      v:
        | { x: number; y: number; k: number }
        | ((tr: { x: number; y: number; k: number }) => { x: number; y: number; k: number }),
    ) => {
      const next = typeof v === 'function' ? v(pendingTransformRef.current ?? transformRef.current) : v;
      pendingTransformRef.current = null;
      zoomGestureRef.current = null; // a one-shot move lands crisp
      transformRef.current = next;
      applyView();
      setTransformState(next);
    },
    [applyView],
  );
  const flushTransform = useCallback(() => {
    rafIdRef.current = null;
    const next = pendingTransformRef.current;
    if (next) {
      pendingTransformRef.current = null;
      // Only zoom goes through here (pans move the scroller directly), so this
      // frame belongs to a zoom gesture — start one at the current paint scale.
      const gesture = zoomGestureRef.current;
      if (!gesture) {
        zoomGestureRef.current = { baseK: transformRef.current.k };
      } else if (next.k < gesture.baseK * ZOOM_REBASE) {
        // Zoomed out past half the painted scale: repaint at the current one
        // (once per octave). The stretched picture is still rasterised at the
        // gesture's START scale, so every screen of world coming into view
        // costs that full resolution — at 100%→22% that's ~20 screens' worth,
        // past the GPU's tile budget, and frames stalled up to ~380 ms waiting
        // on raster (measured in the installed app). Map apps switch to a
        // coarser tile level for the same reason. Committed so everything
        // React sizes off `paintK` follows the new paint scale.
        zoomGestureRef.current = { baseK: next.k };
        committedRef.current = next;
        startTransition(() => setTransformState({ ...next }));
      }
      moveCamera(next);
    }
  }, [moveCamera]);
  const scheduleTransform = useCallback(
    (updater: (tr: { x: number; y: number; k: number }) => { x: number; y: number; k: number }) => {
      // Updates compose against the *latest pending* value so two events in
      // the same frame don't trample each other (e.g. wheel-x + wheel-y).
      const cur = pendingTransformRef.current ?? transformRef.current;
      pendingTransformRef.current = updater(cur);
      if (rafIdRef.current == null) {
        rafIdRef.current = requestAnimationFrame(flushTransform);
      }
    },
    [flushTransform],
  );
  // Cancel any in-flight RAF / idle commit when the view unmounts.
  useEffect(() => {
    return () => {
      if (rafIdRef.current != null) cancelAnimationFrame(rafIdRef.current);
      if (idleCommitRef.current != null) window.clearTimeout(idleCommitRef.current);
    };
  }, []);

  // ── Layer 1: seed missing positions + keep the canvas non-overlapping ─────
  // Graph layout has two independent layers, and they fire at different times:
  //
  //   Layer 1 (here, LIVE) — pure geometry. Hand a position to any task that
  //     doesn't have one yet (new tasks / first-ever open), and the instant a
  //     task grows and overlaps a neighbour, push the neighbour away. The
  //     "no overlap at rest" invariant must hold while you're looking, so this
  //     runs on every data change. It is idempotent: an already-settled,
  //     overlap-free layout produces zero writes, so opening the graph doesn't
  //     twitch.
  //   Layer 2 (the unmount effect below, DEFERRED) — time-axis re-pinning:
  //     snapping a current-week root to the week line + top of its column.
  //     That's the motion you DON'T want mid-view (clicking a timer shouldn't
  //     yank a task to the top and lose it), so it's deferred to when you
  //     leave the graph.
  //
  // Existing positions are never re-snapped here — only genuinely missing ones
  // are seeded, and only real overlaps are separated.
  const seedingRef = useRef(false);
  /** Have we done the once-per-mount full re-anchor yet? */
  const didFullAnchorRef = useRef(false);
  /** Have real time-blocks ever arrived? They load async (start []), so the
   *  first pass usually runs against no data and must be redone once they land. */
  const sawBlocksRef = useRef(false);
  /** Tracked as state (not just a ref) so the initial scroll-to-today effect
   *  can react to it after the async seeding writes settle. */
  const [timeLayoutApplied, setTimeLayoutApplied] = useState(false);
  /** Data that arrived while a pass was still being written: that pass was
   *  skipped, so it is run once the writing is done. Without this the overlap it
   *  would have cleared stayed on screen until something else changed. */
  const missedPassRef = useRef(false);
  const [passTick, setPassTick] = useState(0);
  useEffect(() => {
    if (seedingRef.current) {
      missedPassRef.current = true;
      return;
    }
    if (tasks.length === 0) return;

    const blocksPopulated = blocks.length > 0;
    const firstBlocksLoad = !sawBlocksRef.current && blocksPopulated;
    if (blocksPopulated) sawBlocksRef.current = true;
    // **Re-anchor on ENTER, not just on exit.** On the first pass per mount (and
    // again the first time real block data lands) re-lay EVERY root to its
    // time-axis slot — so entering the graph always shows the group anchored to
    // its week line, instead of trusting a deferred exit-settle that may have
    // been skipped. This runs while the canvas is still hidden (gated by
    // `initialFocused`), so there's no visible jump. Afterwards `live` keeps
    // what stands on the canvas where it is, and the weeks are those of the
    // moment of entering (`entered`): clicking a timer never yanks a task while
    // you watch.
    const fullAnchor = !didFullAnchorRef.current || firstBlocksLoad;
    // Everything in between is the same pipeline as off view: seeds, lines held
    // (P0), what the app arranges (P6), rows and weeks (P3), overlaps (P1).
    const { writes, railWrites: railCaptures } = settleGraphPositions(tasks, index, relations, entered, heights, titleHeights, { live: !fullAnchor });
    const produced = withPlaces(tasks, writes);
    didFullAnchorRef.current = true;

    // Invariant log: audit the rest state this pass produces — ALSO when it
    // produced no writes. "算法觉得没事" is exactly when a lingering violation
    // (e.g. an intra-group overlap it isn't allowed to fix, or a geometry
    // blind spot) must get named instead of sitting invisible on the canvas.
    auditRestOverlaps(fullAnchor ? 'enter-anchor' : 'live-separate', produced, index, heights, titleHeights);
    auditRebarVectors(fullAnchor ? 'enter-anchor' : 'live-separate', produced, index, relations, heights, titleHeights);
    if (writes.size === 0 && railCaptures.size === 0) {
      if (!timeLayoutApplied) setTimeLayoutApplied(true);
      return;
    }
    if (writes.size > 0) {
      recordGraphWrites(fullAnchor ? 'enter-anchor' : 'live-separate', tasks, writes, index);
    }

    seedingRef.current = true;
    void (async () => {
      // try/finally: a single failed write (e.g. a task deleted mid-flight)
      // must NOT leave seedingRef stuck true — that would silently disable
      // Layer 1 (live separation + enter anchor) for the rest of the mount.
      try {
        for (const [id, p] of writes) await store.updateTask(id, p);
        for (const [id, v] of railCaptures) await store.updateRelation(id, v);
      } catch (err) {
        console.warn('[graph] Layer-1 write batch failed (layout left partially applied)', err);
      }
      try {
        // Refresh even after a failure: it re-reads the store, which drops
        // ghost tasks (e.g. deleted from another tab) — otherwise the same
        // doomed batch would be recomputed and fail on every data change.
        await onChange();
      } catch (err) {
        console.warn('[graph] refresh after Layer-1 writes failed', err);
      } finally {
        seedingRef.current = false;
        setTimeLayoutApplied(true);
        if (missedPassRef.current) {
          missedPassRef.current = false;
          setPassTick((n) => n + 1);
        }
      }
    })();
  }, [tasks, relations, index, blocks, entered, onChange, heights, titleHeights, timeLayoutApplied, passTick]);

  // ── Layer 2: time-axis re-pin, settled on exit ───────────────────────────
  // When the graph unmounts: re-pin every current-week root to its column
  // (left edge on the week line + lifted to the top), seed any still-missing
  // position, then separate the overlaps the re-pin may have created — and
  // persist the diff. Deferring this to the way OUT is what keeps a timer
  // click from moving a task mid-view; the next open reflects it with no
  // in-view motion. Uses refs so the cleanup sees the latest data; gated on
  // `settleReadyRef` so React StrictMode's dev-only mount→unmount→mount cycle
  // (which unmounts before data/focus settle) doesn't fire a premature settle.
  const settleReadyRef = useRef(false);
  useEffect(() => {
    return () => {
      if (!settleReadyRef.current) return;
      const tasksNow = tasksRef.current;
      if (tasksNow.length === 0) return;
      const idx = indexRef.current;
      const h = heightsRef.current;
      const th = titleHeightsRef.current;

      // Rigid-body settle, all at exit so nothing moves in-view — the SAME
      // pipeline as the background pre-settle (`settleGraphPositions`):
      // seed missing → rebar enforcement (size drift absorbed by translating
      // line-mates; legacy vectors captured) → re-pin every root to its rigid
      // time-axis slot (pure translation; past chains stay glued + aligned)
      // → separate overlapping envelopes. Only parent-less roots move; whole
      // rigid bodies move as one (no line ever reshapes).
      const { writes, railWrites } = settleGraphPositions(
        tasksNow,
        idx,
        relationsRef.current,
        blocksRef.current,
        h,
        th,
      );
      if (writes.size === 0 && railWrites.size === 0) return;

      const cur = tasksNow.map((task) => {
        const f = writes.get(task.id);
        return f ? { ...task, ...f } : task;
      });

      // Invariant log: the settle is the automatic path with the most moving
      // parts — record the batch, then audit the produced state against
      // P1 (rest overlaps) and P3 (week-line anchoring).
      if (writes.size > 0) {
        recordGraphWrites('exit-settle', tasksNow, writes, idx);
        auditRestOverlaps('exit-settle', cur, idx, h, th);
        auditWeekAnchors('exit-settle', cur, idx, blocksRef.current, h, th);
        auditRebarVectors('exit-settle', cur, idx, relationsRef.current, h, th);
      }

      void (async () => {
        try {
          for (const [id, p] of writes) await store.updateTask(id, p);
          for (const [id, v] of railWrites) await store.updateRelation(id, v);
          await onChangeRef.current();
        } catch (err) {
          console.warn('[graph] exit-settle write batch failed', err);
        }
      })();
    };
  }, []);

  // ── Viewport size tracking ────────────────────────────────────────────────
  // Re-runs whenever the container element changes (mounts / remounts when the
  // graph transitions out of the empty-state branch). Seeds the viewport
  // synchronously so fit / +- / reset don't fire against a stale 0×0 before
  // the observer's first async callback lands.
  useEffect(() => {
    if (!containerEl) return;
    const seed = containerEl.getBoundingClientRect();
    setViewport({ width: seed.width, height: seed.height });
    const ro = new ResizeObserver(([entry]) => {
      if (!entry) return;
      setViewport({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    ro.observe(containerEl);
    return () => ro.disconnect();
  }, [containerEl]);

  const fitToView = useCallback(() => {
    if (zoomLocked) return;
    const { bounds } = layoutRef.current;
    if (!viewport.width || !viewport.height || bounds.width === 0 || bounds.height === 0) return;
    const kx = (viewport.width - FIT_PADDING * 2) / bounds.width;
    const ky = (viewport.height - FIT_PADDING * 2) / bounds.height;
    // Lower bound is only the absolute safety floor — fit MUST be able to shrink
    // far enough to show every task, even when that's well below the 0.2
    // baseline. Upper `1` keeps fit from ever zooming past 100%.
    const k = Math.max(ABS_MIN_ZOOM, Math.min(MAX_ZOOM, Math.min(kx, ky, 1)));
    const x = (viewport.width - bounds.width * k) / 2 - bounds.minX * k;
    const y = (viewport.height - bounds.height * k) / 2 - bounds.minY * k;
    setTransform({ x, y, k });
  }, [viewport.width, viewport.height, zoomLocked]);

  /** Snap zoom back to 100% around the viewport centre (matches the wheel /
   *  +/- anchoring math so the on-screen contents glide rather than jump). */
  const resetZoom = useCallback(() => {
    if (zoomLocked) return;
    const cx = viewport.width / 2;
    const cy = viewport.height / 2;
    setTransform((tr) => {
      const ratio = 1 / tr.k;
      return { x: cx - (cx - tr.x) * ratio, y: cy - (cy - tr.y) * ratio, k: 1 };
    });
  }, [viewport.width, viewport.height, zoomLocked]);

  /** Centre the current week's column at viewport horizontal centre, at
   *  native zoom. Used as the first-mount default so the user lands on
   *  "what I just touched" instead of the all-time fit-to-view (which can
   *  be very small once the time axis stretches months wide). */
  const scrollToToday = useCallback(() => {
    if (!viewport.width || !viewport.height) return;
    const currentWeek = timeAxis.weeks.find((w) => w.col === timeAxis.currentWeekCol);
    const colCentreX = currentWeek
      ? currentWeek.colX + currentWeek.colW / 2
      : 0;
    const k = 1;
    setTransform({
      x: viewport.width / 2 - colCentreX * k,
      // Clear of the toolbar.
      y: TIME_AXIS_HEADER_H + 86,
      k,
    });
  }, [viewport.width, viewport.height, timeAxis.currentWeekCol, timeAxis.weeks]);

  /** Centre a specific task's TIMER BUTTON in the viewport at 100% zoom —
   *  not the box centre: for a large container that would push the title row
   *  (and the very button you came to press) off-screen. The button is the
   *  first element of the title row (`px-3 py-1.5/2` + half a 20px control),
   *  i.e. a fixed offset from the box's top-left. Returns false when the task
   *  isn't laid out (e.g. deleted) so callers can fall back. */
  /** How much of the canvas's right side the floating assistant covers, so a
   *  hand-over lands in the part you can see. 0 when it's docked elsewhere. */
  const dockReserve = useCallback((): number => {
    const dock = document.querySelector('[data-agent-dock]');
    const c = containerRef.current?.getBoundingClientRect();
    if (!dock || !c) return 0;
    const r = dock.getBoundingClientRect();
    return r.left > c.left + c.width / 2 ? Math.max(0, c.right - r.left + 16) : 0;
  }, []);

  /** Fit a world box into the visible area (left of anything reserved on the
   *  right), never past 100%: the assistant's "show me where it went". */
  const fitBox = useCallback(
    (box: { x: number; y: number; w: number; h: number }, reserveRight = 0): boolean => {
      if (!viewport.width || !viewport.height) return false;
      const reserve = Math.max(reserveRight, dockReserve());
      const availW = Math.max(200, viewport.width - reserve - FIT_PADDING * 2);
      const availH = Math.max(200, viewport.height - FIT_PADDING * 2);
      const k = Math.max(ABS_MIN_ZOOM, Math.min(1, availW / box.w, availH / box.h));
      setTransform({
        x: (viewport.width - reserve) / 2 - (box.x + box.w / 2) * k,
        y: viewport.height / 2 - (box.y + box.h / 2) * k,
        k,
      });
      return true;
    },
    [viewport.width, viewport.height, dockReserve],
  );

  const focusOnTask = useCallback(
    (taskId: string, reserveRight = 0): boolean => {
      if (!viewport.width || !viewport.height) return false;
      const node = layoutRef.current.byId.get(taskId);
      if (!node) return false;
      const TIMER_OFF_X = 21; // px-3 (12) + half of the ~18px timer control
      const TIMER_OFF_Y = 16; // py-1.5 (6) + half of the h-5 (20px) row
      const cx = node.x + TIMER_OFF_X;
      const cy = node.y + TIMER_OFF_Y;
      // Centre within the area NOT covered by the detail panel (an overlay on
      // the right): shift the horizontal centre left by half the reserved width
      // so the task lands mid the visible remainder, not behind the panel.
      const centreX = (viewport.width - reserveRight) / 2;
      setTransform({ x: centreX - cx, y: viewport.height / 2 - cy, k: 1 });
      return true;
    },
    [viewport.width, viewport.height],
  );

  // Initial focus: land on the task in progress (running timer) at 100% zoom;
  // if none, the most recently worked-on task; if neither, today's column.
  // Runs once (per re-arm) the viewport has a size and the time-axis seeding
  // has settled (so the layout reflects time-grouped positions, not the
  // seeded-from-zero state).
  //
  // "Once" here means once per keep-alive show: this view is mounted then
  // HIDDEN (not unmounted) via <Activity> when you switch away, so the
  // `didInitialFocus` ref would otherwise stay true forever and never re-centre
  // on re-open. The render-phase re-arm just below flips it back to false while
  // hidden, so each re-open re-runs this and jumps to the timing / most-recent
  // task — while visible it stays armed, so this NEVER fires mid-session and a
  // manual pan is never stomped.
  //
  // `initialFocused` (state, not just ref) gates the transform-dependent
  // layers' visibility — before this fires the canvas would briefly paint
  // at transform=(0,0,1), i.e. col 0 / oldest week, then snap to the target
  // a couple of frames later when the effect lands. The state flip happens
  // in the same render as the corresponding `setTransform`, so React
  // batches them and there's no second flicker on reveal.
  const didInitialFocus = useRef(false);
  const [initialFocused, setInitialFocused] = useState(false);

  // Re-arm the initial focus while the graph is HIDDEN, so re-opening it
  // re-centres on the timing / most-recent task (the pre-keep-alive behaviour:
  // views used to unmount on switch-away, resetting this ref on every re-open).
  //
  // This MUST be done in render, not an effect: <Activity> keeps this component
  // mounted and DEFERS effects while hidden, then re-runs them on show with the
  // current props — so an effect never observes the `active → false` hide edge
  // (by the time it runs, `active` is already true again and it can't tell a
  // re-open from a first open). Render, by contrast, still runs when `active`
  // flips to false. The reset is idempotent (safe under StrictMode double
  // render) and only touches this component's own ref. While visible
  // (`active` true) nothing here resets it, so a manual pan is never stomped.
  if (!active) didInitialFocus.current = false;

  useEffect(() => {
    // `active` gates + is a dep so the hidden→visible edge reliably re-runs
    // this (regardless of whether <Activity> re-mounts effects or the viewport
    // re-measures on show). The `didInitialFocus` guard still keeps it to once
    // per show — dep changes while visible (e.g. a timer start flipping
    // `activeTimerTaskId`) bail out and never re-centre.
    if (!active) return;
    if (didInitialFocus.current) return;
    if (layout.nodes.length === 0 && hasGhosts && viewport.width > 0) {
      // Nothing real to land on: just reveal; the proposal focus places the view.
      didInitialFocus.current = true;
      setInitialFocused(true);
      return;
    }
    if (!timeLayoutApplied) return;
    if (!(viewport.width > 0 && layout.nodes.length > 0)) return;
    didInitialFocus.current = true;
    const target = activeTimerTaskId ?? mostRecentTaskId;
    // Website demo (src/demo/): a first-time visitor sees the whole library.
    // Next frame: layoutRef only holds this render's bounds after it commits.
    // The box grows 72px upward so the floating toolbar doesn't cover the top row.
    if (DEMO)
      requestAnimationFrame(() => {
        const b = layoutRef.current.bounds;
        if (b.width > 0) fitBox({ x: b.minX, y: b.minY - 72, w: b.width, h: b.height + 72 });
      });
    else if (!(target && focusOnTask(target))) scrollToToday();
    setInitialFocused(true);
    // The view is now genuinely shown with settled data — arm the exit settle.
    // (StrictMode's phantom unmount happens before this, so it stays disarmed.)
    settleReadyRef.current = true;
  }, [
    active,
    viewport.width,
    layout.nodes.length,
    timeLayoutApplied,
    activeTimerTaskId,
    mostRecentTaskId,
    focusOnTask,
    scrollToToday,
    fitBox,
    hasGhosts,
  ]);

  // External focus request (e.g. clicking a lap in the timer widget): centre the
  // named task in the area left of the detail panel. Handled once per nonce.
  // The caller switches to the graph view alongside the request, so we just wait
  // until the graph is actually visible (`active`) with a measured viewport AND a
  // settled time-axis layout — otherwise a first-ever mount would centre against
  // the seeded-from-zero positions and then drift when the layout lands. Defined
  // after the initial-focus effect so on a hidden→visible edge it runs last and
  // wins over the timing-task focus.
  const handledFocusNonceRef = useRef(0);
  /** Where the agent's pending proposal is drawn — set each render from the
   *  ghost layout further down, read by the focus effect above. */
  const proposalFocusRef = useRef<{ x: number; y: number; w: number; h: number } | null>(null);
  useEffect(() => {
    if (!focusRequest || focusRequest.nonce === handledFocusNonceRef.current) return;
    if (!active) return;
    const emptyWithGhosts = layout.nodes.length === 0 && hasGhosts;
    if (!(viewport.width > 0 && ((layout.nodes.length > 0 && timeLayoutApplied) || emptyWithGhosts))) return;
    if (focusRequest.taskId === PROPOSAL_FOCUS_ID) {
      const f = proposalFocusRef.current;
      // Nothing drawable (or already decided): drop the request quietly.
      if (!f || fitBox(f, reservedRight)) handledFocusNonceRef.current = focusRequest.nonce;
      return;
    }
    if (focusRequest.fit) {
      const node = layoutRef.current.byId.get(focusRequest.taskId);
      if (node && fitBox(node, reservedRight)) handledFocusNonceRef.current = focusRequest.nonce;
      return;
    }
    if (focusOnTask(focusRequest.taskId, reservedRight)) {
      handledFocusNonceRef.current = focusRequest.nonce;
    }
  }, [active, focusRequest, reservedRight, viewport.width, layout.nodes.length, timeLayoutApplied, focusOnTask, fitBox, hasGhosts]);

  const screenToWorld = useCallback((clientX: number, clientY: number) => {
    const rect = containerRef.current?.getBoundingClientRect();
    const tr = transformRef.current;
    const left = rect?.left ?? 0;
    const top = rect?.top ?? 0;
    return { x: (clientX - left - tr.x) / tr.k, y: (clientY - top - tr.y) / tr.k };
  }, []);

  // ── Pan (empty canvas drag) ───────────────────────────────────────────────
  const panRef = useRef<{ sx: number; sy: number; ox: number; oy: number } | null>(null);
  /** Marquee start in WORLD coords + the selection it began from (for
   *  shift-additive box-select). Null when not marqueeing. */
  const marqueeRef = useRef<{ sx: number; sy: number; base: string[] } | null>(null);
  const onCanvasPointerDown = (e: React.PointerEvent) => {
    if ((e.target as Element).closest('[data-graph-node]')) return;
    // Clicking blank canvas (and not on an edge — those stopPropagation in
    // their own handler) deselects any selected precedence edge.
    setSelectedEdgeId(null);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    // Select mode + left button on empty canvas → start a marquee. Shift keeps
    // the existing selection (additive); otherwise the drag starts fresh.
    if (cursorMode === 'select' && e.button === 0) {
      const w = screenToWorld(e.clientX, e.clientY);
      // Shift keeps the current selection as a base to add onto; otherwise the
      // marquee starts from nothing.
      const base = e.shiftKey ? [...selectedIds] : [];
      marqueeRef.current = { sx: w.x, sy: w.y, base };
      setSelectedIds(new Set(base));
      setMarquee({ x0: w.x, y0: w.y, x1: w.x, y1: w.y });
      return;
    }
    const tr = pendingTransformRef.current ?? transformRef.current;
    panRef.current = { sx: e.clientX, sy: e.clientY, ox: tr.x, oy: tr.y };
  };
  // ── Resize handles only where the pointer is ──────────────────────────────
  // Each node's 12 resize hit-zones are positioned spans, i.e. 12 paint layers
  // per node. Mounted on every node, that's thousands of layers Chrome walks on
  // every pan frame (measured: the largest per-frame cost left once zoomed
  // out). They only matter under the pointer, so they're mounted for exactly
  // the nodes whose hit-zone ring — the box grown by HANDLE_REACH, as far as
  // the corner zones stick out — contains the pointer. That's computed from the
  // layout here on the CANVAS, not from node hover, so the outside half of a
  // zone still changes the cursor as you approach from outside the box.
  const HANDLE_REACH = 16; // world px; corner zones reach 12 out
  const [handleIds, setHandleIds] = useState<ReadonlySet<string>>(EMPTY_ID_SET);
  const handleIdsRef = useRef(handleIds);
  const lastPointerRef = useRef<{ x: number; y: number } | null>(null);
  const refreshHandles = useCallback(() => {
    const p = lastPointerRef.current;
    let next: ReadonlySet<string> = EMPTY_ID_SET;
    if (p) {
      const w = screenToWorld(p.x, p.y);
      const hit = new Set<string>();
      for (const n of layoutRef.current.nodes) {
        if (
          w.x >= n.x - HANDLE_REACH &&
          w.x <= n.x + n.w + HANDLE_REACH &&
          w.y >= n.y - HANDLE_REACH &&
          w.y <= n.y + n.h + HANDLE_REACH
        ) {
          hit.add(n.task.id);
        }
      }
      if (hit.size) next = hit;
    }
    const prev = handleIdsRef.current;
    if (prev.size === next.size && [...next].every((id) => prev.has(id))) return;
    handleIdsRef.current = next;
    setHandleIds(next);
  }, [screenToWorld]);
  const refreshHandlesRef = useRef(refreshHandles);
  refreshHandlesRef.current = refreshHandles;

  const onCanvasPointerMove = (e: React.PointerEvent) => {
    lastPointerRef.current = { x: e.clientX, y: e.clientY };
    if (!panRef.current && !marqueeRef.current) refreshHandles();
    const mq = marqueeRef.current;
    if (mq) {
      const w = screenToWorld(e.clientX, e.clientY);
      const rect = {
        x0: Math.min(mq.sx, w.x),
        y0: Math.min(mq.sy, w.y),
        x1: Math.max(mq.sx, w.x),
        y1: Math.max(mq.sy, w.y),
      };
      setMarquee(rect);
      const box: Box = { x: rect.x0, y: rect.y0, w: rect.x1 - rect.x0, h: rect.y1 - rect.y0 };
      const hit = new Set<string>(mq.base);
      for (const n of layoutRef.current.nodes) {
        if (boxesOverlap(box, { x: n.x, y: n.y, w: n.w, h: n.h })) hit.add(n.task.id);
      }
      setSelectedIds(hit);
      return;
    }
    const p = panRef.current;
    if (!p) return;
    // Straight to the scroller, no frame wait: pointer events already arrive
    // one per frame, and a pan frame costs nothing but the scroll write.
    const tr = transformRef.current;
    moveCamera({ ...tr, x: p.ox + (e.clientX - p.sx), y: p.oy + (e.clientY - p.sy) });
  };
  const onCanvasPointerUp = (e: React.PointerEvent) => {
    if (marqueeRef.current) {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
      marqueeRef.current = null;
      setMarquee(null);
      return;
    }
    if (panRef.current) {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
      panRef.current = null;
    }
  };
  // Wheel: plain scroll/trackpad-two-finger → *pan* the canvas (so laptops
  // and Mac trackpads aren't locked out of moving the graph). Ctrl + wheel →
  // *zoom* around the cursor (and macOS trackpad pinch-to-zoom surfaces as
  // ctrl-flagged wheel events, so the same branch catches both).
  //
  // Attached natively with `{ passive: false }` because React 17+ marks
  // onWheel as passive by default, and the ZOOM branch needs preventDefault()
  // so the browser doesn't page-zoom underneath us.
  //
  // The PAN branch deliberately does nothing: the canvas is a real scroller
  // (see "Camera"), so the browser scrolls it on the compositor thread — the
  // lowest-latency path there is, with the OS's own wheel / trackpad feel and
  // momentum — and `onCanvasScroll` makes the camera follow. (Chrome only
  // waits on this listener for the FIRST event of a scroll; the rest of the
  // sequence goes straight to the compositor once that one isn't cancelled.)
  useEffect(() => {
    if (!containerEl) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) {
        if (zoomLocked) return;
        e.preventDefault();
        const rect = containerEl.getBoundingClientRect();
        const px = e.clientX - rect.left;
        const py = e.clientY - rect.top;
        const dy = e.deltaY;
        scheduleTransform((tr) => {
          const dk = Math.exp(-dy * 0.0015);
          const nextK = Math.max(minZoomRef.current, Math.min(MAX_ZOOM, tr.k * dk));
          const ratio = nextK / tr.k;
          return { x: px - (px - tr.x) * ratio, y: py - (py - tr.y) * ratio, k: nextK };
        });
      }
    };
    containerEl.addEventListener('wheel', onWheel, { passive: false });
    return () => containerEl.removeEventListener('wheel', onWheel);
  }, [containerEl, zoomLocked, scheduleTransform]);

  /** Capture-on-first-touch: fill every UNCAPTURED cross-root rail from the
   *  PRE-OP stored geometry — the line exactly as the user sees it before the
   *  gesture. Interactive rigidity must NOT depend on the background at-rest
   *  capture having run (a big graph rarely hits a zero-write pass before the
   *  user starts working; without this, a resize on an uncaptured edge would
   *  silently deform the line). Callers persist `fill` on commit — the pre-op
   *  on-screen line IS user-approved truth. */
  const withRailFallback = useCallback(
    (
      preOpTasks: Task[],
      idx: TaskTreeIndex,
      rels: TaskRelation[],
      h: Map<string, number> | undefined,
      th: Map<string, number> | undefined,
    ): { rels: TaskRelation[]; fill: Map<string, { railDx: number; railDy: number }> } => {
      const fill = captureRebarVectors(preOpTasks, idx, rels, h, th);
      if (fill.size === 0) return { rels, fill };
      return {
        rels: rels.map((r) => {
          const v = fill.get(r.id);
          return v ? { ...r, ...v } : r;
        }),
        fill,
      };
    },
    [],
  );

  // ── Move / reparent ───────────────────────────────────────────────────────
  const commitMove = useCallback(
    async (op: Extract<Op, { kind: 'move' }>) => {
      const lay = layoutRef.current;
      const idx = indexRef.current;
      const node = lay.byId.get(op.id);
      if (!node) return;
      const newAbsX = node.x + op.dx;
      const newAbsY = node.y + op.dy;
      const currentParent = idx.parentOf.get(op.id) ?? null;
      const finalParent = op.targetId; // null = root

      let graphX: number;
      let graphY: number;
      if (finalParent == null) {
        graphX = newAbsX;
        graphY = newAbsY;
      } else {
        const p = lay.byId.get(finalParent);
        if (!p) return;
        const o = contentOrigin(p, titleHeightsRef.current.get(finalParent));
        const desired = { x: newAbsX - o.x, y: newAbsY - o.y };
        if (finalParent === currentParent) {
          // Repositioning within the same parent — keep free placement.
          graphX = Math.max(0, desired.x);
          graphY = Math.max(0, desired.y);
        } else {
          // Entering a new parent — never land on top of an existing sibling,
          // so the container's bounding box actually grows to fit.
          const siblings = (idx.childrenOf.get(finalParent) ?? [])
            .filter((s) => s !== op.id)
            .map((s) => lay.byId.get(s))
            .filter((s): s is NonNullable<typeof s> => !!s)
            .map((s) => ({ x: s.x - o.x, y: s.y - o.y, w: s.w, h: s.h }));
          const slot = resolveChildSlot(desired, { w: node.w, h: node.h }, siblings);
          graphX = slot.x;
          graphY = slot.y;
        }
      }

      // Build the post-drop state in memory so we can separate any nodes the
      // moved subtree now overlaps (the dropped node + ancestors stay put).
      const reparented = finalParent !== currentParent;
      let nextRelations = relationsRef.current;
      if (reparented) {
        nextRelations = nextRelations.filter((r) => !(r.type === 'contains' && r.toTaskId === op.id));
        if (finalParent) {
          nextRelations = [
            ...nextRelations,
            { id: '__pending__', fromTaskId: finalParent, toTaskId: op.id, type: 'contains', createdAt: Date.now() },
          ];
        }
      }
      // What the user has put somewhere stays there (P6): inside a box the app
      // arranged, the whole arrangement is the user's from now on. Sideways a
      // root or a stage follows its week, so only its height can be meant.
      const inWeek = finalParent === null || !!idx.staged?.has(finalParent);
      const meant = !reparented && (!inWeek || Math.abs(op.dy) > MOVE_THRESHOLD);
      const holder = finalParent ?? op.id;
      const taken = meant && finalParent !== null && !!idx.autoInside?.has(finalParent);
      const handOf = (t: Task) => ({ ...t.graphHand, ...(finalParent === null ? { at: true } : { inside: true }) });
      const nextTasks = tasksRef.current.map((t) => ({
        ...t,
        ...(t.id === op.id ? { graphX, graphY } : {}),
        ...(meant && t.id === holder ? { graphHand: handOf(t) } : {}),
      }));
      const nextIndex = buildTaskTreeIndex(nextTasks, nextRelations);
      // Uncaptured rails baseline from the PRE-drag geometry (capture-on-
      // first-touch) — so non-dragged fragments stay rigid even before the
      // background capture ever ran.
      const { rels: railRels, fill: railFill } = withRailFallback(
        tasksRef.current,
        indexRef.current,
        nextRelations,
        heightsRef.current,
        titleHeightsRef.current,
      );
      // Dragging is P0 way ① — the ONLY act that may deform a line. Edges
      // incident to the dragged subtree are the user's live deformation
      // ('anchor-subtree'); everything else stays vector-locked.
      const { positions: fixes, railRebases } = resolveOverlaps(
        nextTasks,
        nextIndex,
        op.id,
        heightsRef.current,
        titleHeightsRef.current,
        { relations: railRels, deform: 'anchor-subtree' },
      );
      const dropWrites = new Map(fixes);
      dropWrites.set(op.id, { graphX, graphY });
      recordGraphWrites('manual-drop', tasksRef.current, dropWrites, nextIndex, op.id);

      if (reparented) {
        const old = relationsRef.current.find(
          (r) => r.type === 'contains' && r.toTaskId === op.id,
        );
        if (old) await store.deleteRelation(old.id);
        if (finalParent) {
          await store.createRelation({
            fromTaskId: finalParent,
            toTaskId: op.id,
            type: 'contains',
          });
        }
      }
      const movedTask = tasksRef.current.find((t) => t.id === op.id);
      const parentTask = finalParent
        ? tasksRef.current.find((t) => t.id === finalParent)
        : undefined;
      const inheritedType =
        reparented && movedTask ? inheritedChildType(movedTask, parentTask) : null;
      await store.updateTask(op.id, {
        graphX,
        graphY,
        ...(inheritedType ? { type: inheritedType } : {}),
      });
      const held = meant ? nextTasks.find((t) => t.id === holder) : undefined;
      if (held) await store.updateTask(holder, { graphHand: held.graphHand });
      for (const [id, p] of fixes) {
        if (id !== op.id) await store.updateTask(id, p);
      }
      // Persist the pre-drag fallback captures (non-dragged edges' truth);
      // edges incident to the dragged subtree get overwritten by the rebase
      // right below (final geometry wins for the user's own deformation).
      for (const [id, v] of railFill) await store.updateRelation(id, v);
      // A non-dragged box shoved aside to clear an overlap may bend its own
      // lines (P0 way ③); the dragged subtree's own lines are rebased below.
      for (const [id, v] of railRebases) await store.updateRelation(id, v);
      // The drag deformed the lines incident to the dragged subtree (P0 way
      // ①) — REBASE their stored vectors to the final geometry. Only these:
      // every other line was kept rigid by the resolve above.
      {
        const finalTasks = nextTasks.map((task) => {
          const f = dropWrites.get(task.id);
          return f ? { ...task, graphX: f.graphX, graphY: f.graphY } : task;
        });
        const finalLayout = computeLayout(finalTasks, nextIndex, heightsRef.current, titleHeightsRef.current);
        const dragSubtree = new Set<string>([op.id, ...descendantsOf(op.id, nextIndex)]);
        for (const r of relationsRef.current) {
          if (r.type !== 'precedes') continue;
          // In a box just taken over, every line is held from here on.
          const inBox = taken && descendantsOf(finalParent!, nextIndex).has(r.fromTaskId) && descendantsOf(finalParent!, nextIndex).has(r.toTaskId);
          if (!inBox && !dragSubtree.has(r.fromTaskId) && !dragSubtree.has(r.toTaskId)) continue;
          const a = finalLayout.byId.get(r.fromTaskId);
          const b = finalLayout.byId.get(r.toTaskId);
          if (!a || !b) continue;
          const { s, t } = precedencePorts(a, b);
          const railDx = t.x - s.x;
          const railDy = t.y - s.y;
          if (r.railDx !== railDx || r.railDy !== railDy) {
            await store.updateRelation(r.id, { railDx, railDy });
          }
        }
      }
      await onChange();
    },
    [onChange, withRailFallback],
  );

  const startMove = useCallback(
    (id: string, e: React.PointerEvent) => {
      e.stopPropagation();
      setOp({ kind: 'move', id, startSX: e.clientX, startSY: e.clientY, dx: 0, dy: 0, moved: false, targetId: null, guides: [] });
      // Everything about the drag that doesn't change while the pointer moves —
      // the subtree, the excluded targets, the boxes to snap against — built
      // once on the first real move instead of on every pointermove (it walked
      // and copied all ~1000 nodes each event).
      let still: {
        layout: typeof layoutRef.current;
        reparentExclude: Set<string>;
        others: Array<{ x: number; y: number; w: number; h: number }>;
      } | null = null;
      const onMove = (ev: PointerEvent) => {
        const op = opRef.current;
        if (!op || op.kind !== 'move') return;
        const k = transformRef.current.k;
        let dx = (ev.clientX - op.startSX) / k;
        let dy = (ev.clientY - op.startSY) / k;
        const moved =
          op.moved || Math.hypot(ev.clientX - op.startSX, ev.clientY - op.startSY) > MOVE_THRESHOLD;
        let targetId: string | null = null;
        let guides: AlignGuide[] = [];
        if (moved) {
          const w = screenToWorld(ev.clientX, ev.clientY);
          if (!still || still.layout !== layoutRef.current) {
            const idx = indexRef.current;
            const dragSubtree = new Set<string>([op.id, ...descendantsOf(op.id, idx)]);
            // contains ⇎ precedes: a task can't be nested INTO one it has a
            // direct precedes edge with (that pair would then hold both
            // relations). Exclude such tasks as reparent targets so the drop
            // won't nest there. Alignment is unaffected (uses dragSubtree only).
            const reparentExclude = new Set<string>([
              ...dragSubtree,
              ...(idx.predecessorsOf.get(op.id) ?? []),
              ...(idx.successorsOf.get(op.id) ?? []),
            ]);
            // Don't align against self, the dragged subtree, or ancestors
            // (whose boxes wrap the dragged node and resize on drop).
            const alignExclude = new Set(dragSubtree);
            for (let cur = idx.parentOf.get(op.id); cur !== undefined; cur = idx.parentOf.get(cur)) {
              alignExclude.add(cur);
            }
            const others = layoutRef.current.nodes
              .filter((n) => !alignExclude.has(n.task.id))
              .map((n) => ({ x: n.x, y: n.y, w: n.w, h: n.h }));
            still = { layout: layoutRef.current, reparentExclude, others };
          }
          const hit = hitTest(still.layout.nodes, w.x, w.y, still.reparentExclude);
          targetId = hit ? hit.task.id : null;

          // Smart alignment: snap edges/centers to nearby nodes, surface guides.
          const node = still.layout.byId.get(op.id);
          if (node) {
            const al = computeAlignment(
              { x: node.x + dx, y: node.y + dy, w: node.w, h: node.h },
              still.others,
              SNAP_PX / k,
            );
            dx += al.dx;
            dy += al.dy;
            guides = al.guides;
          }
        }
        setOp({ ...op, dx, dy, moved, targetId, guides });
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        const op = opRef.current;
        if (!op || op.kind !== 'move' || !op.moved) setOp(null);
        if (!op || op.kind !== 'move') return;
        if (!op.moved) {
          if (cursorModeRef.current === 'select') {
            // Select mode: a click toggles the node in/out of the multi-select
            // set (for batch delete) instead of opening its detail panel.
            setSelectedIds((prev) => {
              const next = new Set(prev);
              if (next.has(op.id)) next.delete(op.id);
              else next.add(op.id);
              return next;
            });
            return;
          }
          setSelectedEdgeId(null); // selecting a task deselects any edge
          onSelect(op.id);
          return;
        }
        // Hold the drop position (no guides, no target highlight) until the
        // commit has landed — see `committing`. `commitMove` awaits the data
        // refresh, so clearing the op right after it batches into the same
        // render as the new positions: no frame at the old spot in between.
        const holding: Op = { ...op, guides: [], targetId: null, committing: true };
        setOp(holding);
        void commitMove(op).finally(() => {
          // A new drag may have started meanwhile — only clear our own op.
          if (opRef.current === holding) setOp(null);
        });
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [setOp, screenToWorld, onSelect, commitMove],
  );

  // ── Resize ──────────────────────────────────────────────────────────────
  const commitResize = useCallback(
    async (op: Extract<Op, { kind: 'resize' }>) => {
      const task = tasksRef.current.find((t) => t.id === op.id);
      if (!task) return;
      // Persist only the dimension(s) the grabbed handle actually changed: a
      // pure width (e/w) drag must NOT write graphH, or it would freeze the
      // height at the grab-moment value and stop the box auto-fitting once the
      // title re-wraps. (Leaves ignore graphH entirely — see computeLayout —
      // but keeping the write directional also stops the same freeze on
      // containers, whose height is max(graphH, content).)
      const patch: Partial<Task> = { graphHand: { ...task.graphHand, size: true } };
      if (op.dir.includes('e') || op.dir.includes('w')) patch.graphW = op.w;
      if (op.dir.includes('n') || op.dir.includes('s')) patch.graphH = op.h;
      // For n / w directions the top-left also moved, so the stored relative
      // graphX / graphY shifts by the same amount (parent-local deltas equal
      // absolute deltas — the parent's content origin doesn't move).
      if (op.dxShift !== 0) patch.graphX = (task.graphX ?? 0) + op.dxShift;
      if (op.dyShift !== 0) patch.graphY = (task.graphY ?? 0) + op.dyShift;
      // Uncaptured rails baseline from the PRE-resize geometry (the line the
      // user was just looking at) — rigidity must not wait for the background
      // capture (capture-on-first-touch).
      const { rels: railRels, fill: railFill } = withRailFallback(
        tasksRef.current,
        indexRef.current,
        relationsRef.current,
        heightsRef.current,
        titleHeightsRef.current,
      );
      await store.updateTask(op.id, patch);
      const nextTasks = tasksRef.current.map((t) =>
        t.id === op.id ? { ...t, ...patch } : t,
      );
      // A resize is a SIZE change — it deforms no line (P0). The resized
      // box's ports moved, so its line-mates follow them rigidly (Pass 0,
      // deform 'none'), with this root pinned under the cursor; any remaining
      // overlap is separated fragment-rigidly.
      const { positions: fixes, railRebases } = resolveOverlaps(
        nextTasks,
        indexRef.current,
        op.id,
        measureHeights(nextTasks),
        titleHeightsRef.current,
        { relations: railRels, deform: 'none' },
      );
      recordGraphWrites('manual-resize', tasksRef.current, fixes, indexRef.current, op.id);
      for (const [id, p] of fixes) {
        if (id !== op.id) await store.updateTask(id, p);
      }
      for (const [id, v] of railFill) await store.updateRelation(id, v);
      // A box shoved aside to clear an overlap may bend its own lines (P0 way ③).
      for (const [id, v] of railRebases) await store.updateRelation(id, v);
      await onChange();
    },
    [onChange, measureHeights, withRailFallback],
  );

  const startResize = useCallback(
    (id: string, dir: ResizeDir, e: React.PointerEvent) => {
      e.stopPropagation();
      const node = layoutRef.current.byId.get(id);
      if (!node) return;
      const stored = tasksRef.current.find((t) => t.id === id);
      setOp({
        kind: 'resize',
        id,
        dir,
        startSX: e.clientX,
        startSY: e.clientY,
        w0: node.w,
        h0: node.h,
        w: node.w,
        h: node.h,
        gx0: stored?.graphX ?? 0,
        gy0: stored?.graphY ?? 0,
        dxShift: 0,
        dyShift: 0,
      });
      const onMove = (ev: PointerEvent) => {
        const op = opRef.current;
        if (!op || op.kind !== 'resize') return;
        const k = transformRef.current.k;
        const dx = (ev.clientX - op.startSX) / k;
        const dy = (ev.clientY - op.startSY) / k;
        let nw = op.w0;
        let nh = op.h0;
        let sx = 0;
        let sy = 0;
        if (op.dir.includes('e')) nw = op.w0 + dx;
        if (op.dir.includes('w')) {
          nw = op.w0 - dx;
          sx = dx;
        }
        if (op.dir.includes('s')) nh = op.h0 + dy;
        if (op.dir.includes('n')) {
          nh = op.h0 - dy;
          sy = dy;
        }
        // Clamp to minimums. When the leading edge is grabbed, the shift
        // also locks so the box doesn't slide past the cursor.
        if (nw < G.MIN_W) {
          if (op.dir.includes('w')) sx -= G.MIN_W - nw;
          nw = G.MIN_W;
        }
        if (nh < G.LEAF_H) {
          if (op.dir.includes('n')) sy -= G.LEAF_H - nh;
          nh = G.LEAF_H;
        }
        setOp({ ...op, w: nw, h: nh, dxShift: sx, dyShift: sy });
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        const op = opRef.current;
        if (!op || op.kind !== 'resize') {
          setOp(null);
          return;
        }
        // Keep rendering at the final size while the write + refresh are in
        // flight; the resize-commit effect drops the op once the persisted data
        // reflects it. (Clearing it here snapped the box back to its old size
        // for the frames the DB round-trip took — the "抽动一下再定型" twitch.)
        setOp({ ...op, committing: true });
        void commitResize(op);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [setOp, commitResize],
  );

  // Drop a committing resize op only once the refreshed `tasks` actually carry
  // the new size — until then the op keeps the box at its final geometry, so it
  // never flashes back to the pre-resize size while the write round-trips.
  useEffect(() => {
    const op = opRef.current;
    if (!op || op.kind !== 'resize' || !op.committing) return;
    const t = tasks.find((x) => x.id === op.id);
    if (!t) {
      setOp(null);
      return;
    }
    const wChanged = op.dir.includes('e') || op.dir.includes('w');
    const hChanged = op.dir.includes('n') || op.dir.includes('s');
    const wSettled = !wChanged || t.graphW === op.w;
    const hSettled = !hChanged || t.graphH === op.h;
    if (wSettled && hSettled) setOp(null);
  }, [tasks, setOp]);

  // ── Connect (precedence) ────────────────────────────────────────────────
  const isValidConnect = useCallback((fromId: string, toId: string): boolean => {
    if (fromId === toId) return false;
    const idx = indexRef.current;
    // contains ⇎ precedes: two tasks in the same containment chain (one nests
    // the other) can't also be ordered — that precedence would be intra-subtree
    // and is skipped by the layout anyway. Mirrors the table / detail pickers.
    const isAncestorOf = (a: string, b: string): boolean => {
      for (let cur = idx.parentOf.get(b); cur !== undefined; cur = idx.parentOf.get(cur)) {
        if (cur === a) return true;
      }
      return false;
    };
    if (isAncestorOf(fromId, toId) || isAncestorOf(toId, fromId)) return false;
    const exists = relationsRef.current.some(
      (r) =>
        r.type === 'precedes' &&
        ((r.fromTaskId === fromId && r.toTaskId === toId) ||
          (r.fromTaskId === toId && r.toTaskId === fromId)),
    );
    if (exists) return false;
    // adding from→to would close a loop if `to` already reaches `from`
    if (precedesReaches(toId, fromId, idx)) return false;
    return true;
  }, []);

  const startConnect = useCallback(
    (fromId: string, side: Side, point: { x: number; y: number }, e: React.PointerEvent) => {
      e.stopPropagation();
      e.preventDefault();
      setOp({ kind: 'connect', fromId, fromSide: side, from: point, cursor: point, targetId: null, targetValid: false });
      const onMove = (ev: PointerEvent) => {
        const op = opRef.current;
        if (!op || op.kind !== 'connect') return;
        const w = screenToWorld(ev.clientX, ev.clientY);
        const hit = hitTest(layoutRef.current.nodes, w.x, w.y, new Set([op.fromId]));
        const targetId = hit ? hit.task.id : null;
        const targetValid = targetId ? isValidConnect(op.fromId, targetId) : false;
        setOp({ ...op, cursor: w, targetId, targetValid });
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        const op = opRef.current;
        setOp(null);
        if (!op || op.kind !== 'connect') return;
        if (op.targetId && op.targetValid) {
          // Capture the edge of the target the user dropped on, so the arrow
          // arrives the way it was drawn; the router honours both sides.
          const tgt = layoutRef.current.byId.get(op.targetId);
          const toSide = tgt
            ? nearestSide({ x: tgt.x, y: tgt.y, w: tgt.w, h: tgt.h }, op.cursor)
            : undefined;
          // Creating a line is P0 way ② — capture the rebar's vector from the
          // geometry it was born with; from now on only the user's drag may
          // change it.
          const src = layoutRef.current.byId.get(op.fromId);
          let rail: { railDx: number; railDy: number } | undefined;
          if (src && tgt) {
            const { s, t } = precedencePorts(src, tgt); // always right→left
            rail = { railDx: t.x - s.x, railDy: t.y - s.y };
          }
          void (async () => {
            const made = await store.createRelation({
              fromTaskId: op.fromId,
              toTaskId: op.targetId!,
              type: 'precedes',
              fromSide: op.fromSide,
              ...(toSide ? { toSide } : {}),
              ...(rail ?? {}),
            });
            // Whatever the new line would run through makes way for it (P1).
            const relations = [...relationsRef.current.filter((x) => x.id !== made.id), made];
            const index = buildTaskTreeIndex(tasksRef.current, relations);
            const { rels, fill } = withRailFallback(tasksRef.current, indexRef.current, relations, heightsRef.current, titleHeightsRef.current);
            const { positions, railRebases } = resolveOverlaps(tasksRef.current, index, op.fromId, heightsRef.current, titleHeightsRef.current, { relations: rels, deform: 'none' });
            recordGraphWrites('manual-connect', tasksRef.current, positions, index, op.fromId);
            for (const [id, p] of positions) await store.updateTask(id, p);
            for (const [id, v] of [...fill, ...railRebases]) await store.updateRelation(id, v);
            await onChange();
          })();
        }
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [setOp, screenToWorld, isValidConnect, onChange, withRailFallback],
  );

  // ── Create child / delete edge ──────────────────────────────────────────
  const createChild = useCallback(
    async (parentId: string, title: string) => {
      const trimmed = title.trim();
      if (!trimmed) return;
      const parent = tasksRef.current.find((t) => t.id === parentId);
      const created = await store.createTask({
        title: trimmed,
        status: 'todo',
        ...(parent?.type ? { type: parent.type } : {}),
      });
      await store.createRelation({ fromTaskId: parentId, toTaskId: created.id, type: 'contains' });
      const kids = indexRef.current.childrenOf.get(parentId) ?? [];
      // Drop the new child directly BELOW the lowest existing child — you
      // clicked "+" at the bottom-left, so the new task belongs at the bottom.
      // Use each child's REAL laid-out height (containers, multi-line titles
      // and resized boxes are all taller than G.LEAF_H); using the fixed
      // LEAF_H here made the new child land *inside* a tall sibling, and the
      // overlap pass — with the new child anchored — then shoved that sibling
      // down, kicking the new child up above it.
      let cursorY = 0;
      for (const k of kids) {
        const kt = tasksById.get(k);
        const kh = layoutRef.current.byId.get(k)?.h ?? G.LEAF_H;
        cursorY = Math.max(cursorY, (kt?.graphY ?? 0) + kh + G.CHILD_GAP);
      }
      await store.updateTask(created.id, { graphX: 0, graphY: cursorY });
      // The parent grew — push any now-overlapping siblings/roots away.
      const newTask = { ...created, graphX: 0, graphY: cursorY };
      const nextTasks = [...tasksRef.current, newTask];
      const nextRelations = [
        ...relationsRef.current,
        { id: '__pending__', fromTaskId: parentId, toTaskId: created.id, type: 'contains' as const, createdAt: Date.now() },
      ];
      const nextIndex = buildTaskTreeIndex(nextTasks, nextRelations);
      // Uncaptured rails baseline from the PRE-add geometry (capture-on-
      // first-touch).
      const { rels: railRels, fill: railFill } = withRailFallback(
        tasksRef.current,
        indexRef.current,
        nextRelations,
        heightsRef.current,
        titleHeightsRef.current,
      );
      // Adding a child GROWS the parent — a size change, so no line may
      // deform (P0): the grown container's line-mates follow its moved ports
      // rigidly (deform 'none'), the container itself stays pinned.
      const { positions: fixes, railRebases } = resolveOverlaps(
        nextTasks,
        nextIndex,
        created.id,
        heightsRef.current,
        titleHeightsRef.current,
        { relations: railRels, deform: 'none' },
      );
      recordGraphWrites('manual-add-child', nextTasks, fixes, nextIndex, created.id);
      for (const [id, p] of fixes) await store.updateTask(id, p);
      for (const [id, v] of railFill) await store.updateRelation(id, v);
      // A sibling shoved aside to clear the grown parent may bend its own lines
      // (P0 way ③) — persist so the next enforce pass doesn't pull it back.
      for (const [id, v] of railRebases) await store.updateRelation(id, v);
      await onChange();
    },
    [tasksById, onChange, withRailFallback],
  );

  const deleteEdge = useCallback(
    async (relId: string) => {
      await store.deleteRelation(relId);
      setSelectedEdgeId(null);
      await onChange();
    },
    [onChange],
  );

  // Backspace / Delete removes the currently-selected precedence edge; Esc
  // clears the selection. Listener is gated on selectedEdgeId so we don't
  // intercept these keys when nothing's selected.
  useEffect(() => {
    if (!selectedEdgeId) return;
    const onKey = (e: KeyboardEvent) => {
      // Ignore when the user is typing in an input / textarea.
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target as HTMLElement).isContentEditable) return;
      if (e.key === 'Backspace' || e.key === 'Delete') {
        e.preventDefault();
        void deleteEdge(selectedEdgeId);
      } else if (e.key === 'Escape') {
        setSelectedEdgeId(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedEdgeId, deleteEdge]);

  // ── Context menu ──────────────────────────────────────────────────────────
  // Viewport coordinates, NOT container-relative: <ContextMenu> portals to the
  // body and does its own flip/clamp against the window, which is what stops a
  // right-click near an edge from putting the menu outside the app.
  const openMenu = useCallback((id: string, e: React.MouseEvent) => {
    e.preventDefault();
    setMenu({ id, x: e.clientX, y: e.clientY });
  }, []);

  const detachToRoot = useCallback(
    async (id: string) => {
      const node = layoutRef.current.byId.get(id);
      const rel = relationsRef.current.find((r) => r.type === 'contains' && r.toTaskId === id);
      const gx = node?.x ?? 0;
      const gy = node?.y ?? 0;
      if (rel) await store.deleteRelation(rel.id);
      await store.updateTask(id, { graphX: gx, graphY: gy });
      const nextTasks = tasksRef.current.map((t) => (t.id === id ? { ...t, graphX: gx, graphY: gy } : t));
      const nextRelations = relationsRef.current.filter(
        (r) => !(r.type === 'contains' && r.toTaskId === id),
      );
      const nextIndex = buildTaskTreeIndex(nextTasks, nextRelations);
      // Uncaptured rails baseline from the PRE-detach geometry (capture-on-
      // first-touch).
      const { rels: railRels, fill: railFill } = withRailFallback(
        tasksRef.current,
        indexRef.current,
        nextRelations,
        heightsRef.current,
        titleHeightsRef.current,
      );
      // Detach keeps the task's absolute position, so its own lines hold
      // their vectors untouched; the SHRUNKEN old parent's ports moved, and
      // its line-mates follow rigidly (deform 'none' — no line deforms).
      const { positions: fixes, railRebases } = resolveOverlaps(
        nextTasks,
        nextIndex,
        id,
        heightsRef.current,
        titleHeightsRef.current,
        { relations: railRels, deform: 'none' },
      );
      recordGraphWrites('manual-detach', nextTasks, fixes, nextIndex, id);
      for (const [fid, p] of fixes) {
        if (fid !== id) await store.updateTask(fid, p);
      }
      for (const [fid, v] of railFill) await store.updateRelation(fid, v);
      // A box shoved aside to clear an overlap may bend its own lines (P0 way ③).
      for (const [fid, v] of railRebases) await store.updateRelation(fid, v);
      await onChange();
    },
    [onChange, withRailFallback],
  );

  /** Give what is inside a box back to the app to arrange (P6). */
  const arrange = useCallback(
    async (id: string) => {
      const inside = new Set([id, ...descendantsOf(id, indexRef.current)]);
      for (const t of tasksRef.current) {
        if (!inside.has(t.id)) continue;
        const box = indexRef.current.childrenOf.has(t.id);
        // A box is drawn around what it holds again, however large it was pulled.
        if (box) await store.updateTask(t.id, { graphHand: { ...t.graphHand, inside: false }, graphW: undefined, graphH: undefined });
        else if (t.graphH === undefined) await store.updateTask(t.id, { graphHand: { ...t.graphHand, size: false } });
      }
      await onChange();
    },
    [onChange],
  );

  const deleteTask = useCallback(
    async (id: string) => {
      await store.deleteTask(id);
      await onChange();
    },
    [onChange],
  );

  // Batch-delete the marquee selection on Delete/Backspace; Esc clears it.
  // Deleting a parent keeps its children (they detach to roots) — same as the
  // single-task delete, surfaced in the confirm so it isn't a surprise.
  useEffect(() => {
    if (selectedIds.size === 0) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target as HTMLElement).isContentEditable) return;
      if (e.key === 'Escape') {
        setSelectedIds(new Set());
        return;
      }
      if (e.key !== 'Delete' && e.key !== 'Backspace') return;
      e.preventDefault();
      const ids = [...selectedIds];
      void (async () => {
        // In-app dialog, not `window.confirm` — the native box is Windows
        // chrome and, being synchronous, also froze the render thread while
        // it was up. Awaiting here is fine: the keydown's own work is done.
        const ok = await confirm({
          message: t('graph.batchDeleteConfirm', { n: ids.length }),
          confirmLabel: t('common.delete'),
          danger: true,
        });
        if (!ok) return;
        for (const id of ids) await store.deleteTask(id);
        setSelectedIds(new Set());
        await onChange();
      })();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedIds, onChange, t, confirm]);

  // Dismissal (outside press / Escape / scroll) is <ContextMenu>'s own job —
  // a second listener here would close the menu before its click landed.

  // ── Derived render data ───────────────────────────────────────────────────
  const op = opRef.current;
  const moveOp = op?.kind === 'move' ? op : null;
  const connectOp = op?.kind === 'connect' ? op : null;
  const resizeOp = op?.kind === 'resize' ? op : null;

  // Rails for the LIVE resize follow — uncaptured edges filled from the
  // current stored geometry (display-side twin of the commit's capture-on-
  // first-touch fallback). Deps only change with data, so this is free
  // across pointermove frames.
  const liveRailRelations = useMemo(
    () => withRailFallback(tasks, index, relations, heights, titleHeights).rels,
    [withRailFallback, tasks, index, relations, heights, titleHeights],
  );

  // While resizing, re-run the layout with the in-progress size so containers
  // grow to fit (and clamp to their children). Otherwise use the memoized one.
  const renderLayout = useMemo(() => {
    if (!resizeOp) return layout;
    const projected = tasks.map((tk) =>
      tk.id === resizeOp.id
        ? {
            ...tk,
            graphW: resizeOp.w,
            graphH: resizeOp.h,
            graphHand: { ...tk.graphHand, size: true },
            // Anchored to the grab-time stored coord (not the live one) so the
            // projection is identical before and after the commit's refresh —
            // no double-shift frame when `committing` holds the op open.
            graphX: resizeOp.gx0 + resizeOp.dxShift,
            graphY: resizeOp.gy0 + resizeOp.dyShift,
          }
        : tk,
    );
    const h2 = new Map(heights);
    const rt = tasksById.get(resizeOp.id);
    if (rt) {
      const w = Math.max(G.MIN_W, resizeOp.w);
      const lines = countWrappedLines(rt.title ?? '', w - G.LEAF_CHROME_W, measureFont);
      h2.set(resizeOp.id, G.LEAF_H + (lines - 1) * G.LEAF_LINE_H);
    }
    // Among tasks the app arranges, what it would come to on letting go.
    for (let up: string | undefined = resizeOp.id; up !== undefined; up = index.parentOf.get(up)) {
      if (!index.autoInside?.has(up) && !index.staged?.has(up)) continue;
      const { writes } = settleGraphPositions(projected, index, relations, entered, h2, titleHeights, { live: true });
      return computeLayout(withPlaces(projected, writes), index, h2, titleHeights);
    }
    // Live resolve (拖着就跟 + 拖着就撞开): run the EXACT same `resolveOverlaps`
    // the commit runs — pinned on the resized node — so the drag is WYSIWYG.
    // The rigid follow (Pass 0) drags the chain's line-mates along without the
    // rebar ever going soft; the separation (Pass 2) shoves any UNRELATED box
    // the growth runs into, right now, not only on release — while a directly-
    // linked line-mate is never shoved (its steel stays rigid). Display-only
    // until pointerup (railRebases are ignored here; the commit persists them).
    const live = resolveOverlaps(projected, index, resizeOp.id, h2, titleHeights, {
      relations: liveRailRelations,
      deform: 'none',
    });
    // The resolve already laid the graph out at its final positions on its last
    // round — use that instead of a second whole-graph layout per frame.
    if (live.finalLayout) return live.finalLayout;
    const followed =
      live.positions.size === 0
        ? projected
        : projected.map((tk) => {
            const f = live.positions.get(tk.id);
            return f ? { ...tk, graphX: f.graphX, graphY: f.graphY } : tk;
          });
    return computeLayout(followed, index, h2, titleHeights);
  }, [resizeOp, layout, tasks, relations, entered, liveRailRelations, heights, tasksById, measureFont, index, titleHeights]);
  useLayoutEffect(nameRows, [nameRows, renderLayout, index]);

  // ── The agent's undecided proposal, as ghosts on the canvas ─────────────
  // (docs/ai-agent.md 6.4 + X6). Display-only: never part of the layout, so
  // no real node moves and nothing is written until the user accepts. The
  // ghosts sit where `placeProposal` puts the new tasks — the same
  // coordinates accepting writes, so what you approve is what you get.
  const [ghostSkip, setGhostSkip] = useState<{ at: number; skip: Set<number> }>({ at: 0, skip: new Set() });
  const ghostOff = useMemo(
    () =>
      pendingProposal
        ? closeOverDependents(pendingProposal.ops, ghostSkip.at === pendingProposal.at ? ghostSkip.skip : new Set())
        : new Set<number>(),
    [pendingProposal, ghostSkip],
  );
  const ghostPlacement = useMemo(
    () =>
      pendingProposal
        ? placeProposal(
            pendingProposal.ops,
            tasks,
            relations,
            // Same leaf-height rule as the canvas: measured when we have it,
            // the wrapped title otherwise (new tasks only ever have the latter).
            (arr) => {
              const derived = measureHeights(arr);
              for (const tk of arr) {
                const h = heights.get(tk.id);
                if (h !== undefined) derived.set(tk.id, Math.max(h, derived.get(tk.id) ?? 0));
              }
              return derived;
            },
            (title) => fittedWidth(title, measureFont),
            titleHeights,
          )
        : null,
    [pendingProposal, tasks, relations, measureHeights, heights, titleHeights, measureFont],
  );
  const ghostLayout = useMemo(
    () =>
      pendingProposal && ghostPlacement
        ? layoutProposal(pendingProposal.ops, ghostPlacement, (id) => renderLayout.byId.get(id))
        : null,
    [pendingProposal, ghostPlacement, renderLayout],
  );
  proposalFocusRef.current = ghostLayout?.bounds ?? null;
  const ghostTitleOf = useMemo(
    () =>
      makeRefTitleResolver(pendingProposal?.ops ?? [], (id) => tasksById.get(id)?.title),
    [pendingProposal, tasksById],
  );
  // Same rule as the review card: unticking a new task unticks what hangs off
  // it; re-ticking one of those ticks its parent back on.
  const toggleGhost = useCallback(
    (i: number) => {
      if (!pendingProposal) return;
      setGhostSkip((prev) => ({
        at: pendingProposal.at,
        skip: toggleSkip(pendingProposal.ops, prev.at === pendingProposal.at ? prev.skip : new Set(), i),
      }));
    },
    [pendingProposal],
  );
  const [proposalBusy, setProposalBusy] = useState(false);
  // After accepting here, show what was just made: once the new tasks are on
  // the canvas, fit them into view (beside the assistant, if it's docked).
  const [fitAfter, setFitAfter] = useState<string[] | null>(null);
  useEffect(() => {
    if (!fitAfter) return;
    const boxes = fitAfter.map((id) => renderLayout.byId.get(id)).filter((n): n is NonNullable<typeof n> => !!n);
    if (boxes.length < fitAfter.length) return; // not laid out yet
    const x0 = Math.min(...boxes.map((b) => b.x));
    const y0 = Math.min(...boxes.map((b) => b.y));
    const x1 = Math.max(...boxes.map((b) => b.x + b.w));
    const y1 = Math.max(...boxes.map((b) => b.y + b.h));
    fitBox({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, reservedRight);
    setFitAfter(null);
  }, [fitAfter, renderLayout, fitBox, reservedRight]);
  // Where the proposal bar sits: centred in the part of the canvas the
  // floating assistant doesn't cover.
  const [barReserve, setBarReserve] = useState(0);
  useLayoutEffect(() => {
    setBarReserve(pendingProposal ? dockReserve() : 0);
  }, [pendingProposal, viewport.width, dockReserve]);
  const decideProposal = useCallback(
    async (status: 'accepted' | 'rejected') => {
      if (!pendingProposal) return;
      setProposalBusy(true);
      try {
        const created = await decidePending(
          status,
          status === 'accepted' && ghostPlacement
            ? withPlacement(pendingProposal.ops, ghostPlacement).filter((_, i) => !ghostOff.has(i))
            : undefined,
        );
        if (status === 'accepted') {
          await onChange();
          if (created.length) setFitAfter(created);
        }
      } finally {
        setProposalBusy(false);
      }
    },
    [pendingProposal, ghostOff, ghostPlacement, onChange],
  );

  // Split into "stable" and "drag-perturbed" maps so a pan/zoom re-render —
  // when moveOp is null — finds identical Map references and skips the
  // NodeView subtree entirely. Only `draggedBoxByTaskId` flips during a drag,
  // and only its members' boxes are new objects, so non-dragged nodes keep
  // memo-hit on `box`.
  // Keyed on the dragged ID, not the op object: the op is a new object on every
  // pointermove, and a fresh Set each frame would invalidate everything below
  // that depends on it (alwaysRenderIds → isNodeVisible → nodeElements).
  const moveId = moveOp?.id ?? null;
  const draggedSet = useMemo(
    () => (moveId != null ? new Set<string>([moveId, ...descendantsOf(moveId, index)]) : null),
    [moveId, index],
  );

  // Box objects are INTERNED: a node whose geometry didn't change gets the very
  // same object back. A resize re-lays out the whole graph every frame, and a
  // fresh box per node made every visible NodeView re-render and every one of
  // the ~700 edges re-route on each pointermove, though only the resized box
  // and the few it pushed had moved (measured on the user's data: most of a
  // resize frame).
  const boxCacheRef = useRef(new Map<string, Box>());
  const baseBoxByTaskId = useMemo(() => {
    const prev = boxCacheRef.current;
    const m = new Map<string, Box>();
    for (const n of renderLayout.nodes) {
      const old = prev.get(n.task.id);
      m.set(
        n.task.id,
        old && old.x === n.x && old.y === n.y && old.w === n.w && old.h === n.h
          ? old
          : { x: n.x, y: n.y, w: n.w, h: n.h },
      );
    }
    boxCacheRef.current = m;
    return m;
  }, [renderLayout]);

  const draggedBoxByTaskId = useMemo(() => {
    if (!moveOp || !draggedSet) return null;
    const m = new Map<string, Box>();
    for (const id of draggedSet) {
      const base = baseBoxByTaskId.get(id);
      if (base) m.set(id, { x: base.x + moveOp.dx, y: base.y + moveOp.dy, w: base.w, h: base.h });
    }
    return m;
  }, [baseBoxByTaskId, moveOp, draggedSet]);

  /** Box lookup honouring an in-progress drag — pulls from the perturbed map
   *  for dragged ids, the base map for everything else. Returned references
   *  are stable across pan/zoom because the underlying maps are. */
  const getBox = useCallback(
    (id: string): Box | undefined =>
      draggedBoxByTaskId?.get(id) ?? baseBoxByTaskId.get(id),
    [baseBoxByTaskId, draggedBoxByTaskId],
  );

  // Roll-up elapsed-ms pre-computed once per task; saves an O(subtree) walk
  // per NodeView per render. Map reference is stable across pan/zoom.
  const elapsedByTaskId = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of tasks) m.set(t.id, rollupSum(t.id, ownElapsedByTaskId, index));
    return m;
  }, [tasks, ownElapsedByTaskId, index]);

  // Rolled-up estimate per task — own + every descendant, the app's standing
  // rule (table, detail panel, stack). Precomputed alongside elapsed so each
  // node reads two numbers instead of walking its subtree twice per render.
  const estimateByTaskId = useMemo(() => {
    const own = new Map(index.hiddenEstimates);
    for (const t of tasks) {
      if (t.estimateMinutes !== undefined) own.set(t.id, t.estimateMinutes);
    }
    const m = new Map<string, number>();
    for (const t of tasks) m.set(t.id, rollupSum(t.id, own, index));
    return m;
  }, [tasks, index]);

  // Every task the running timer rolls up INTO — the active task plus its
  // ancestors. Those are the nodes whose Actual has to tick, since a child's
  // minutes are part of its parents' total.
  const liveRollupIds = useMemo(() => {
    const s = new Set<string>();
    let cur: string | undefined = activeTimerTaskId ?? undefined;
    const guard = new Set<string>();
    while (cur && !guard.has(cur)) {
      guard.add(cur);
      s.add(cur);
      cur = index.parentOf.get(cur);
    }
    return s;
  }, [activeTimerTaskId, index]);

  // How deep each goal's row is, week by week (P3.1).
  const laneTime = useMemo(() => timeByWeek(index.staged ?? [], index, blocks, timeAxis.weeks), [index, blocks, timeAxis.weeks]);
  const laneHeat = useMemo(() => {
    const m = new Map<string, HeatWeek[]>();
    for (const [id, time] of laneTime) {
      const row = baseBoxByTaskId.get(id);
      if (!row) continue;
      const stages = (index.childrenOf.get(id) ?? []).flatMap((c) => {
        const b = baseBoxByTaskId.get(c);
        return b ? [{ x: b.x, metric: { elapsedMs: elapsedByTaskId.get(c) ?? 0, estimateMin: estimateByTaskId.get(c) ?? 0 } }] : [];
      });
      m.set(id, heatOfRow(row, time, stages, timeAxis.weeks));
    }
    return m;
  }, [laneTime, baseBoxByTaskId, index, elapsedByTaskId, estimateByTaskId, timeAxis.weeks]);

  // Observed min/max of the active depth metric across ALL tasks, so node
  // intensity maps dynamically: the shortest task lands at the lightest end of
  // the [FLOOR, CAP] band, the longest at the deepest, linear in between.
  // Undefined (→ fixed cascade) when intensity is off/mono or there's no spread.
  const intensityRange = useMemo(
    () =>
      intensityRangeOf(
        // Both metrics rolled up (own + descendants) — the same two numbers the
        // node prints in its corner, so depth and figures can never disagree.
        // A row counts by its weeks (P3.1): by its total, every stage would be pale.
        [
          ...tasks.filter((tk) => !laneHeat.has(tk.id)).map((tk) => ({
            elapsedMs: elapsedByTaskId.get(tk.id) ?? 0,
            estimateMin: estimateByTaskId.get(tk.id) ?? 0,
          })),
          ...[...laneHeat.values()].flatMap((l) => l.map((w) => w.metric)),
        ],
        appPrefs.graph,
      ),
    [tasks, laneHeat, elapsedByTaskId, estimateByTaskId, appPrefs.graph],
  );

  // Containers-first ordering; precomputed so the render path doesn't filter
  // + spread two arrays on every transform tick.
  const sortedRenderNodes = useMemo(() => {
    const containers: LaidOutNode[] = [];
    const leaves: LaidOutNode[] = [];
    for (const n of renderLayout.nodes) {
      (n.isContainer ? containers : leaves).push(n);
    }
    return [...containers, ...leaves];
  }, [renderLayout]);

  /** Stable callback handed to NodeView so it can request an inline add-child
   *  input. NodeView passes its own task id when invoking — keeps the callback
   *  reference identical for every node, which `React.memo` relies on. */
  const handleStartAddChild = useCallback(
    (id: string) => setAddingChildFor(id),
    [],
  );

  // Search matches: task ids whose title contains the query (case-insensitive),
  // in visual top→bottom, left→right order so Enter / ↑↓ walk them the way the
  // eye would. Empty when search is closed or the box is blank.
  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!searchOpen || !q) return [] as Array<{ id: string; title: string }>;
    return sortedRenderNodes
      .filter((n) => n.task.title.toLowerCase().includes(q))
      .sort((a, b) => a.y - b.y || a.x - b.x)
      .map((n) => ({ id: n.task.id, title: n.task.title }));
  }, [searchOpen, searchQuery, sortedRenderNodes]);
  const searchActive = searchMatches.length > 0;
  const searchMatchSet = useMemo(() => new Set(searchMatches.map((m) => m.id)), [searchMatches]);
  // Clamp the cursor whenever the match list shrinks/grows under it.
  const clampedSearchIndex =
    searchMatches.length === 0 ? 0 : Math.min(searchIndex, searchMatches.length - 1);
  const currentMatchId = searchMatches[clampedSearchIndex]?.id ?? null;
  // Raw term (original case) fed to nodes + the results list so both highlight
  // the matched substring. Empty when the bar is closed.
  const searchTerm = searchOpen ? searchQuery.trim() : '';
  const searchMatchesRef = useRef(searchMatches);
  searchMatchesRef.current = searchMatches;

  // Focus the input the moment the search bar opens.
  useEffect(() => {
    if (searchOpen) searchInputRef.current?.focus();
  }, [searchOpen]);
  // Pan the camera to the current match — never moves the task itself (P0/P4).
  useEffect(() => {
    if (currentMatchId) focusOnTask(currentMatchId);
  }, [currentMatchId, focusOnTask]);
  // Ctrl/Cmd+F opens search. The listener only exists while the graph is the
  // visible view: <Activity> tears this effect down when the graph is hidden,
  // so Ctrl+F on another view never opens the graph's search.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'f' || e.key === 'F')) {
        e.preventDefault();
        setSearchOpen(true);
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const closeSearch = useCallback(() => {
    setSearchOpen(false);
    setSearchQuery('');
    setSearchIndex(0);
  }, []);
  const stepSearch = useCallback((dir: 1 | -1) => {
    setSearchIndex((i) => {
      const n = searchMatchesRef.current.length;
      return n === 0 ? 0 : (i + dir + n) % n;
    });
  }, []);

  // Routed in two layers. `baseEdges` uses the at-rest boxes only, so a drag
  // never touches it; `precedesEdges` swaps in a re-route for just the edges
  // with an end in the dragged subtree and hands every other edge back as the
  // SAME object — which `edgeElements` turns into the same React element, so
  // the ~700 untouched edges aren't even reconciled on a drag frame. (Before:
  // every pointermove re-routed and re-rendered every edge in the graph.)
  type RoutedEdge = { id: string; d: string; mx: number; my: number; bounds: Box };
  const routeEdge = (id: string, aBox: Box, bBox: Box): RoutedEdge => {
    // Fixed sigmoid rebar honouring the connected ports — never auto-reshaped;
    // crossings are avoided by moving whole groups apart at settle
    // (separateGroups), never by detouring the line.
    const { d, sx, sy, tx, ty, bounds } = routePrecedence(aBox, bBox); // always right→left
    return { id, d, mx: (sx + tx) / 2, my: (sy + ty) / 2, bounds };
  };
  // Same interning as the boxes: an edge whose two (interned) boxes are the
  // same objects as last time comes back as the same routed object, so its
  // cached React element is reused and a resize frame re-routes only the edges
  // that actually moved.
  const edgeCacheRef = useRef(new Map<string, { a: Box; b: Box; e: RoutedEdge }>());
  const baseEdges = useMemo(() => {
    if (!showPrecedes) return [];
    const prev = edgeCacheRef.current;
    const next = new Map<string, { a: Box; b: Box; e: RoutedEdge }>();
    const out: RoutedEdge[] = [];
    for (const r of relations) {
      if (r.type !== 'precedes') continue;
      const aBox = baseBoxByTaskId.get(r.fromTaskId);
      const bBox = baseBoxByTaskId.get(r.toTaskId);
      if (!aBox || !bBox) continue;
      const old = prev.get(r.id);
      const e = old && old.a === aBox && old.b === bBox ? old.e : routeEdge(r.id, aBox, bBox);
      next.set(r.id, { a: aBox, b: bBox, e });
      out.push(e);
    }
    edgeCacheRef.current = next;
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [relations, showPrecedes, baseBoxByTaskId]);
  /** The precedence edges with an end in the dragged subtree (stable for the
   *  whole drag — only the boxes move, not the membership). */
  const draggedEdgeIds = useMemo(() => {
    if (!draggedSet) return null;
    const s = new Set<string>();
    for (const r of relations) {
      if (r.type === 'precedes' && (draggedSet.has(r.fromTaskId) || draggedSet.has(r.toTaskId))) s.add(r.id);
    }
    return s;
  }, [relations, draggedSet]);
  const precedesEdges = useMemo(() => {
    if (!draggedBoxByTaskId || !draggedEdgeIds || draggedEdgeIds.size === 0) return baseEdges;
    const relById = new Map(relations.map((r) => [r.id, r] as const));
    return baseEdges.map((e) => {
      if (!draggedEdgeIds.has(e.id)) return e;
      const r = relById.get(e.id);
      const aBox = r && getBox(r.fromTaskId);
      const bBox = r && getBox(r.toTaskId);
      return aBox && bBox ? routeEdge(e.id, aBox, bBox) : e;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseEdges, draggedBoxByTaskId, draggedEdgeIds, relations, getBox]);

  // ── Debug tool 1: 包络长方形 — bounding box of each precedence group's root
  // boxes. A group with no precedence links is a 1-member group (its own box).
  // Group membership only changes with the tree; the boxes change every resize
  // frame. Kept apart so a frame doesn't re-walk every precedence edge.
  const envelopeGroups = useMemo(() => (showEnvelopes ? precedenceGroups(index) : null), [showEnvelopes, index]);
  const groupEnvelopes = useMemo(() => {
    if (!showEnvelopes || !envelopeGroups) return [];
    const comp = envelopeGroups;
    const seen = new Set<string>();
    const rects: Array<{ id: string; x: number; y: number; w: number; h: number; n: number }> = [];
    for (const rid of index.rootIds) {
      if (seen.has(rid)) continue;
      const members = comp.get(rid) ?? [rid];
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const m of members) {
        seen.add(m);
        const b = getBox(m);
        if (!b) continue;
        minX = Math.min(minX, b.x);
        minY = Math.min(minY, b.y);
        maxX = Math.max(maxX, b.x + b.w);
        maxY = Math.max(maxY, b.y + b.h);
      }
      if (Number.isFinite(minX)) {
        rects.push({ id: members[0]!, x: minX, y: minY, w: maxX - minX, h: maxY - minY, n: members.length });
      }
    }
    return rects;
  }, [showEnvelopes, envelopeGroups, index, getBox]);

  // ── Debug tool 2: rebar log — audit each precedence line's RENDERED port
  // vector against its STORED one (`railDx/railDy`, 存库即真理). Since the
  // vector went into the DB there is NO size-change exemption anymore: a
  // resize / new child / longer title moves ports, and the enforcement pass
  // must have translated the line-mate so the vector still holds. The only
  // silence is a live user op (opRef) — deforming by drag is P0 way ①, and
  // the commit REBASES the stored vector before this ever re-runs against
  // fresh data. Any other mismatch = the algorithm reshaped a line (or a
  // cycle is mathematically over-constrained) → named in the console.
  // De-duped per edge+signature so a standing violation doesn't spam.
  const rebarWarnedRef = useRef(new Map<string, string>());
  useEffect(() => {
    // Silence only while a line may LEGITIMATELY deform: a drag/drop/connect
    // (P0 way ①/②). A RESIZE is `deform:'none'` — every line, at every level,
    // must stay rigid THROUGHOUT the drag — so we DO audit live during a resize,
    // which is how a live-only deform now gets named instead of eyeballed.
    const op = opRef.current;
    if (op && op.kind !== 'resize') return;
    const warned = rebarWarnedRef.current;
    for (const r of relations) {
      if (r.type !== 'precedes') continue;
      if (r.railDx === undefined || r.railDy === undefined) continue; // not captured yet
      // Audit EVERY captured line — intra-container lines are rebars too
      // (2026-07-12). The old `fromRoot===toRoot` skip here was the exact
      // "only cross-root lines are rebars" bug the docs forbid: it blinded the
      // log to container-internal chains (the user's chapters), so their deform
      // was never named. The stored vector is the absolute port→port vector and
      // `getBox` returns absolute boxes, so the same check works at every level.
      const a = getBox(r.fromTaskId);
      const b = getBox(r.toTaskId);
      if (!a || !b) continue;
      // Ports are ALWAYS right→left (THE PRECEDENCE PORT LAW) — a fixed port, so a
      // mis-placed follower surfaces as a vector mismatch here.
      const { s, t } = precedencePorts(a, b);
      const dx = t.x - s.x;
      const dy = t.y - s.y;
      if (Math.abs(dx - r.railDx) <= 1 && Math.abs(dy - r.railDy) <= 1) {
        warned.delete(r.id);
        continue;
      }
      const sig = `${Math.round(dx)},${Math.round(dy)}`;
      if (warned.get(r.id) === sig) continue; // already named at this shape
      warned.set(r.id, sig);
      // eslint-disable-next-line no-console
      console.warn(
        `[rebar] 线形 ≠ 存库向量(非用户改动!) edge=${r.id.slice(0, 6)}` +
          `\n  stored: ${Math.round(r.railDx)},${Math.round(r.railDy)}` +
          `\n  actual: ${sig} | ${Math.round(a.w)}x${Math.round(a.h)}→${Math.round(b.w)}x${Math.round(b.h)} | ${r.fromSide ?? '-'}/${r.toSide ?? '-'}`,
      );
    }
  }, [relations, getBox]);

  // ── Debug tool 3 / self-heal: `__graphResetRails()` in the console clears
  // every stored rebar vector; the next AT-REST pass recaptures them from the
  // geometry currently on screen (the layout the user is looking at and
  // presumably approves of). Escape hatch for vectors captured by the old
  // transient-capture bug (backwards/garbage lines being enforced).
  useEffect(() => {
    (window as unknown as Record<string, unknown>).__graphResetRails = async () => {
      let n = 0;
      for (const r of relationsRef.current) {
        if (r.type !== 'precedes') continue;
        if (r.railDx === undefined && r.railDy === undefined) continue;
        await store.updateRelation(r.id, { railDx: undefined, railDy: undefined });
        n++;
      }
      await onChangeRef.current();
      return `${n} 条钢筋向量已清空——下一个静止 pass 将按当前画面几何重新捕获`;
    };
    return () => {
      delete (window as unknown as Record<string, unknown>).__graphResetRails;
    };
  }, []);

  // ── Viewport culling ──────────────────────────────────────────────────────
  // Rendering all nodes at once is the graph's open-latency cost (300 nodes ≈
  // 1s of React work). We render only nodes whose screen box is within the
  // viewport + a margin. `cullKey` QUANTIZES the transform, so panning within a
  // chunk reuses the cached set — the memoized NodeViews stay stable and panning
  // doesn't re-render the list; the margin (> quant) means a node is already
  // mounted before it scrolls into view. Interactive nodes always render so a
  // drag/selection near the edge never blinks out.
  // `transform` here is the COMMITTED camera, which `moveCamera` keeps in the
  // same bucket as the live one — so this key is exact even though pans skip
  // React between buckets.
  //
  // Hysteresis: a node MOUNTS once it's within CULL_MARGIN of the viewport but
  // only UNMOUNTS past CULL_KEEP_MARGIN. Mounting is the expensive half (a
  // zoomed-out graph mounts hundreds at once), so panning back and forth near
  // the edge must not keep tearing down and rebuilding the same nodes.
  const CULL_MARGIN = 600;
  const CULL_KEEP_MARGIN = 1800;
  const cullKey =
    `${cullBucket(transform)}:${Math.round(viewport.width)}:${Math.round(viewport.height)}`;
  const alwaysRenderIds = useMemo(() => {
    const s = new Set<string>(selectedIds);
    if (selectedId) s.add(selectedId);
    if (hoverNodeId) s.add(hoverNodeId);
    if (addingChildFor) s.add(addingChildFor);
    // (The drop target isn't added: it is under the pointer, so on screen and
    // already in the visible set — and it changes many times per drag, each
    // change rebuilding every visible node element.)
    if (draggedSet) for (const id of draggedSet) s.add(id);
    return s;
  }, [selectedIds, selectedId, hoverNodeId, addingChildFor, draggedSet]);
  // Keep the LAST visible set so we can hand back the same reference when the
  // membership hasn't actually changed. When zoomed out, panning crosses many
  // cull-quant boundaries yet the same (nearly all) nodes stay visible — without
  // this, each boundary yields a fresh Set, which would invalidate the memoised
  // node/edge element arrays below and re-reconcile every node on a pan frame.
  const prevVisibleRef = useRef<Set<string>>(new Set());
  /** Which of `items` (world boxes) are within the cull margins of the
   *  viewport, given the ids that were in last time (`prev`, for hysteresis).
   *  Returns `prev` itself when the membership hasn't changed. Reads the raw
   *  `transformRef`, so callers key their memo on `cullKey`. */
  const cullToViewport = (
    items: Iterable<{ id: string; box: Box }>,
    prev: Set<string>,
  ): Set<string> => {
    const { x, y, k } = transformRef.current;
    const vw = viewport.width;
    const vh = viewport.height;
    const set = new Set<string>();
    for (const { id, box } of items) {
      const sx = box.x * k + x;
      const sy = box.y * k + y;
      const m = prev.has(id) ? CULL_KEEP_MARGIN : CULL_MARGIN;
      if (sx < vw + m && sx + box.w * k > -m && sy < vh + m && sy + box.h * k > -m) set.add(id);
    }
    if (prev.size === set.size) {
      let same = true;
      for (const id of set) {
        if (!prev.has(id)) {
          same = false;
          break;
        }
      }
      if (same) return prev; // membership unchanged → stable reference
    }
    return set;
  };
  const visibleNodeIds = useMemo(() => {
    const set = cullToViewport(
      sortedRenderNodes.map((n) => ({ id: n.task.id, box: n })),
      prevVisibleRef.current,
    );
    prevVisibleRef.current = set;
    return set;
    // cullKey (quantized transform + viewport) is the real trigger; reading the
    // raw transformRef inside keeps positions current without recomputing every
    // pan frame.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sortedRenderNodes, cullKey]);
  // Precedence edges are culled the same way, by the box their curve stays in.
  // They have to be: unlike a node, an edge is a single SVG path, and Chrome
  // pays for EVERY mounted path on each zoom frame (the world layer's GPU
  // stretch re-runs its whole-page layer assignment, whose cost grows with
  // each path) — ~40 ms a frame at ~700 edges, measured, almost all of them
  // off-screen.
  const prevVisibleEdgesRef = useRef<Set<string>>(new Set());
  const visibleEdgeIds = useMemo(() => {
    const set = cullToViewport(
      precedesEdges.map((e) => ({ id: e.id, box: e.bounds })),
      prevVisibleEdgesRef.current,
    );
    prevVisibleEdgesRef.current = set;
    return set;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [precedesEdges, cullKey]);
  const isNodeVisible = useCallback(
    (id: string) => visibleNodeIds.has(id) || alwaysRenderIds.has(id),
    [visibleNodeIds, alwaysRenderIds],
  );

  // Node + edge element arrays memoised WITHOUT `transform` in the deps. A
  // pan/zoom only changes `transform` (applied as CSS on the wrapper layer), so
  // these arrays keep the SAME element references and React skips reconciling
  // the whole node/edge subtree on a wheel frame — the wrapper's transform style
  // is all that updates. They recompute only when something that actually
  // changes a node/edge does (data, selection, drag, culling membership). This
  // is what stops "zoom out + many tasks → wheel stutters": at low zoom nearly
  // all nodes are visible, and re-mapping them every frame was the cost.
  /** The zoom the nodes are PAINTED at — the committed zoom at rest; frozen at
   *  the gesture's start scale mid-zoom (the GPU stretches the rest). Things
   *  rendered inside the scaled node layer size themselves off this. */
  const paintK = zoomGestureRef.current?.baseK ?? transform.k;
  const liteIcons = paintK < 0.5;
  // What the node elements read from the live op, as primitives: the op object
  // itself is new on every pointermove, and depending on it re-mapped every
  // visible node each drag frame.
  const moveMoved = !!moveOp?.moved;
  const moveTargetId = moveOp?.moved ? moveOp.targetId : null;
  const opActive = op !== null;
  const resizeId = op?.kind === 'resize' ? op.id : null;
  // What a NodeView reads from its laid-out node (not the geometry — that's
  // `box`), interned per task: a re-layout makes a fresh node object for every
  // task, and handing those down re-rendered every mounted node on every
  // resize frame (measured: 30 resize moves → 2100 node renders).
  const nodeInfoCacheRef = useRef(new Map<string, NodeInfo>());
  const nodeInfoOf = (n: LaidOutNode): NodeInfo => {
    const old = nodeInfoCacheRef.current.get(n.task.id);
    if (old && old.task === n.task && old.isContainer === n.isContainer && old.depth === n.depth) return old;
    const info: NodeInfo = { task: n.task, isContainer: n.isContainer, depth: n.depth };
    nodeInfoCacheRef.current.set(n.task.id, info);
    return info;
  };
  const renderNode = (n: (typeof sortedRenderNodes)[number], box: Box, dragFrom?: Box) => (
          <NodeView
            key={n.task.id}
            node={nodeInfoOf(n)}
            box={box}
            dragFrom={dragFrom}
            elapsedMs={elapsedByTaskId.get(n.task.id) ?? 0}
            estimateMin={estimateByTaskId.get(n.task.id) ?? 0}
            liveStartedAt={liveRollupIds.has(n.task.id) ? activeStartedAt : null}
            intensityRange={intensityRange}
            heat={laneHeat.get(n.task.id)}
            selected={n.task.id === selectedId || selectedIds.has(n.task.id)}
            isReparentTarget={moveTargetId === n.task.id}
            isDragging={moveMoved && !!draggedSet?.has(n.task.id)}
            showAffordances={!opActive && hoverNodeId === n.task.id && addingChildFor === null}
            showHandles={handleIds.has(n.task.id) || resizeId === n.task.id}
            liteIcons={liteIcons}
            isTimerActive={n.task.id === activeTimerTaskId}
            searchDim={searchActive && !searchMatchSet.has(n.task.id)}
            searchCurrent={n.task.id === currentMatchId}
            searchTerm={searchMatchSet.has(n.task.id) ? searchTerm : ''}
            dayDim={
              (dayFocus && !dayLit.set.has(n.task.id)) ||
              (stackFocus && !onStackIds.has(n.task.id))
            }
            onStack={onStackIds.has(n.task.id)}
            onHover={setHoverNodeId}
            onStartMove={startMove}
            onStartConnect={startConnect}
            onStartResize={startResize}
            onMeasureTitle={reportTitleHeight}
            onMeasureLeaf={reportLeafHeight}
            onStartAddChild={handleStartAddChild}
            onContextMenu={openMenu}
            onStartTimer={onStartTimer}
            onStopTimer={onStopTimer}
          />
  );
  // Everything but the dragged subtree, at its at-rest box: unchanged across a
  // whole drag, so React skips it on every drag frame.
  const restNodeElements = useMemo(
    () =>
      sortedRenderNodes.map((n) => {
        if (moveMoved && draggedSet?.has(n.task.id)) return null;
        if (!isNodeVisible(n.task.id)) return null;
        const box = baseBoxByTaskId.get(n.task.id);
        return box ? renderNode(n, box) : null;
      }),
    // `renderNode` is rebuilt every render; these are everything it reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      sortedRenderNodes,
      isNodeVisible,
      baseBoxByTaskId,
      elapsedByTaskId,
      estimateByTaskId,
      liveRollupIds,
      onToggleStack,
      intensityRange,
      laneHeat,
      selectedId,
      selectedIds,
      moveTargetId,
      moveMoved,
      draggedSet,
      opActive,
      resizeId,
      hoverNodeId,
      handleIds,
      liteIcons,
      addingChildFor,
      activeTimerTaskId,
      activeStartedAt,
      searchActive,
      searchMatchSet,
      currentMatchId,
      searchTerm,
      dayFocus,
      dayLit,
      stackFocus,
      onStackIds,
      setHoverNodeId,
      startMove,
      startConnect,
      startResize,
      reportTitleHeight,
      handleStartAddChild,
      openMenu,
      onStartTimer,
      onStopTimer,
    ],
  );
  // The dragged subtree — the only nodes that move on a drag frame. Appended to
  // the SAME array (not a second sibling list), so a node switching between the
  // two at drag start/end is a keyed DOM move, never a remount; and while
  // dragged it paints above everything it passes over.
  const nodeElements = useMemo(() => {
    // A press that hasn't moved yet (a click) leaves the node where it is.
    if (!draggedSet || !moveMoved) return restNodeElements;
    const dragged = sortedRenderNodes
      .filter((n) => draggedSet.has(n.task.id))
      .map((n) => {
        const box = getBox(n.task.id);
        return box ? renderNode(n, box, baseBoxByTaskId.get(n.task.id)) : null;
      });
    return [...restNodeElements, ...dragged];
    // Recomputes per drag frame by design (the dragged boxes move); the rest is
    // `restNodeElements`, which doesn't.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restNodeElements, draggedSet, moveMoved, sortedRenderNodes, getBox, baseBoxByTaskId]);
  // One cached element per routed-edge object: an edge whose route didn't
  // change comes back as the identical element, which React skips outright.
  const edgeElementCacheRef = useRef(new WeakMap<object, { selected: boolean; el: React.ReactElement }>());
  const edgeElements = useMemo(
    () =>
      precedesEdges.map((e) => {
        if (!visibleEdgeIds.has(e.id)) return null;
        const isSelected = selectedEdgeId === e.id;
        const cached = edgeElementCacheRef.current.get(e);
        if (cached && cached.selected === isSelected) return cached.el;
        const el = (
          <g key={e.id}>
            {isSelected && (
              <path
                d={e.d}
                fill="none"
                stroke={`color-mix(in srgb, var(--color-accent) 35%, transparent)`}
                strokeWidth={8}
                strokeLinecap="round"
              />
            )}
            {/* strokeWidth/dash are WORLD units (no non-scaling-stroke): the line
             *  scales with the canvas transform like the tasks do, so it reads the
             *  same weight relative to a node at every zoom (identical at 100%).
             *  The transparent hit path below is deliberately left scaling too. */}
            <path
              d={e.d}
              fill="none"
              stroke="var(--color-accent)"
              strokeWidth={isSelected ? 2 : 1.5}
              strokeDasharray="6 4"
              markerEnd="url(#arrow-precedes)"
            />
            <path
              d={e.d}
              fill="none"
              stroke="transparent"
              strokeWidth={14}
              style={{ pointerEvents: 'stroke', cursor: cursor('pointer') }}
              onPointerDown={(ev) => {
                ev.stopPropagation();
                setSelectedEdgeId(e.id);
              }}
            />
          </g>
        );
        edgeElementCacheRef.current.set(e, { selected: isSelected, el });
        return el;
      }),
    [precedesEdges, visibleEdgeIds, selectedEdgeId],
  );

  // The time axis — every week is mounted (a few hundred), two `format` calls
  // each. Memoised because nothing in it changes during a drag/resize/connect,
  // yet it used to be rebuilt on every pointermove of one.
  //
  // Which label each week gets is decided at the zoom React last committed
  // (`transform.k`: at rest, and every ¼ octave while zooming out), so a narrow
  // column never wraps its label into a pile over its neighbours — it gets a
  // shorter one, a tick, or none (planWeekLabels, docs/views/principles.md V5).
  // Labels never wrap (`nowrap`): their width is what was measured.
  const labelK = transform.k;
  const weekStripElements = useMemo(() => {
    const ctx = document.createElement('canvas').getContext('2d');
    const family = getComputedStyle(document.body).fontFamily;
    const measure = (text: string, font: string, letterSpacingEm = 0): number => {
      if (!ctx) return text.length * 8; // no canvas (tests): a monospace-ish guess
      ctx.font = font;
      const px = parseFloat(font.match(/(\d+(?:\.\d+)?)px/)?.[1] ?? '12');
      return ctx.measureText(text).width + text.length * letterSpacingEm * px;
    };
    const wkText = t('graph.weekLabel').toUpperCase();
    const texts = timeAxis.weeks.map((w) => {
      const start = format(w.weekStartMs, 'M/d', { locale });
      const end = format(addDays(w.weekStartMs, 6).getTime(), 'M/d', { locale });
      return { start, range: `${start} – ${end}` };
    });
    const plan = planWeekLabels(
      timeAxis.weeks.map((w, i) => {
        const isCurrent = w.col === timeAxis.currentWeekCol;
        const numFont = `${isCurrent ? 600 : 400} ${textPx('label')}px ${family}`;
        return {
          colX: w.colX,
          colW: w.colW,
          isCurrent,
          wkW: measure(wkText, `${textPx('micro')}px ${family}`, 0.05),
          rangeW: measure(texts[i]!.range, numFont),
          startW: measure(texts[i]!.start, numFont),
        };
      }),
      labelK,
    );
    return timeAxis.weeks.map((w, i) => {
        const isCurrent = w.col === timeAxis.currentWeekCol;
        const tier = plan[i]!;
        return (
          <div
            key={w.weekStartMs}
            className={clsx(
              'absolute top-0 left-0 border-l',
              isCurrent ? 'border-[var(--color-accent)]/60' : 'border-[var(--color-border)]/30',
            )}
            style={{
              height: TIME_AXIS_HEADER_H,
              // Placed by TRANSFORM, not left/width: a transform change
              // needs no layout and no repaint, so a zoom frame doesn't
              // make Chrome rebuild the whole page's paint list.
              transform: `translateX(calc(var(--ox, 0px) + ${w.colX}px * var(--gk, 1)))`,
            }}
          >
            {tier !== 'none' && (
              <div
                data-week-label={tier}
                className="absolute top-0 left-0 flex h-full flex-col justify-center whitespace-nowrap"
                style={{
                  // full / start: centred on the column at the LIVE zoom;
                  // tick: starts just right of the column's divider line.
                  transform:
                    tier === 'tick'
                      ? `translateX(${WEEK_TICK_INSET}px)`
                      : `translateX(calc(${w.colW / 2}px * var(--gk, 1) - 50%))`,
                  alignItems: tier === 'tick' ? 'flex-start' : 'center',
                }}
              >
                {tier === 'full' && (
                  <div
                    className={clsx(
                      'text-micro leading-none mb-0.5',
                      isCurrent ? 'text-[var(--color-accent)]' : 'text-[var(--color-fg-dim)]',
                    )}
                  >
                    {t('graph.weekLabel')}
                  </div>
                )}
                <div
                  className={clsx(
                    'text-label tabular-nums leading-tight',
                    isCurrent
                      ? 'text-[var(--color-accent)] font-semibold'
                      : tier === 'full'
                        ? 'text-[var(--color-fg)]'
                        : 'text-[var(--color-fg-dim)]',
                  )}
                >
                  {tier === 'full' ? texts[i]!.range : texts[i]!.start}
                </div>
              </div>
            )}
          </div>
        );
      });
  }, [timeAxis, t, locale, labelK, fontTick]);
  const axisLineElements = useMemo(() => {
    const currentWeek = timeAxis.weeks.find((w) => w.col === timeAxis.currentWeekCol);
    const x = currentWeek?.colX ?? 0;
    return (
      <>
        {timeAxis.weeks.map((w) => (
          <line
            key={`col-${w.weekStartMs}`}
            x1={w.colX}
            x2={w.colX}
            y1={-9999}
            y2={99999}
            stroke="var(--color-border)"
            strokeOpacity={0.4}
            vectorEffect="non-scaling-stroke"
          />
        ))}
        <line
          x1={x}
          x2={x}
          y1={-9999}
          y2={99999}
          stroke="var(--color-accent)"
          strokeOpacity={0.55}
          strokeWidth={1.5}
          vectorEffect="non-scaling-stroke"
        />
      </>
    );
  }, [timeAxis]);

  if (layout.nodes.length === 0 && !hasGhosts) {
    return (
      <div className="flex h-full items-center justify-center flex-col gap-6 px-6 text-center text-[var(--color-fg-dim)]">
        <TellAssistant />
        <p className="text-label">{t('graph.emptyHint')}</p>
      </div>
    );
  }

  // Container-vs-leaf ordering is computed once in `sortedRenderNodes` above.

  return (
    <div className="relative h-full w-full overflow-hidden">
      {pendingProposal && (
        <div
          className="absolute bottom-4 z-20 -translate-x-1/2"
          style={{ left: `calc((100% - ${barReserve}px) / 2)` }}
        >
          <ProposalBar
            ops={pendingProposal.ops}
            off={ghostOff}
            busy={proposalBusy}
            canFocus={!!ghostLayout?.focus}
            onFocus={() => {
              const f = ghostLayout?.bounds;
              if (f) fitBox(f, reservedRight);
            }}
            onAccept={() => void decideProposal('accepted')}
            onReject={() => void decideProposal('rejected')}
          />
        </div>
      )}
      {/* Toolbar */}
      {/* Sits just BELOW the week strip, never on it: floating over the strip it
       *  cut the labels under it in half ("WK" peeking over its top edge, half a
       *  date beside it). A ruler stays fully readable, as in any design tool. */}
      <div
        className="absolute left-3 z-10 flex max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-elev)] px-2 py-1.5 shadow-md"
        style={{ top: TIME_AXIS_HEADER_H + 8 }}
      >
        <button
          onClick={() =>
            setCursorMode((m) => {
              const next = m === 'pan' ? 'select' : 'pan';
              if (next === 'pan') setSelectedIds(new Set()); // leaving select clears the highlight
              return next;
            })
          }
          className={clsx(
            'p-1.5 rounded-md transition-colors',
            cursorMode === 'select'
              ? 'text-[var(--color-accent)] bg-[var(--color-bg-hover)]'
              : 'text-[var(--color-fg-dim)] hover:text-[var(--color-fg)] hover:bg-[var(--color-bg-hover)]',
          )}
          {...tip(t(cursorMode === 'select' ? 'graph.cursorSelect' : 'graph.cursorPan'))}
        >
          {cursorMode === 'select' ? <MousePointer2 size={ICON.sm} /> : <Hand size={ICON.sm} />}
        </button>
        <div className="h-4 w-px bg-[var(--color-border)]" />
        <button
          onClick={() => (searchOpen ? closeSearch() : setSearchOpen(true))}
          className={clsx(
            'p-1.5 rounded-md transition-colors',
            searchOpen
              ? 'text-[var(--color-accent)] bg-[var(--color-bg-hover)]'
              : 'text-[var(--color-fg-dim)] hover:text-[var(--color-fg)] hover:bg-[var(--color-bg-hover)]',
          )}
          {...tip(t('graph.search'))}
        >
          <Search size={ICON.sm} />
        </button>
        <div className="h-4 w-px bg-[var(--color-border)]" />
        {/* Day-focus: light up only tasks worked on the selected day (+ their
         *  ancestor chain), dim the rest. Paint-only (P0/P4) — never moves a
         *  node. Day is fully navigable: prev/next, date jump, back-to-today. */}
        <button
          onClick={() => setDayFocus((v) => !v)}
          className={clsx(
            'p-1.5 rounded-md transition-colors',
            dayFocus
              ? 'text-[var(--color-accent)] bg-[var(--color-bg-hover)]'
              : 'text-[var(--color-fg-dim)] hover:text-[var(--color-fg)] hover:bg-[var(--color-bg-hover)]',
          )}
          {...tip(t('graph.dayFocus'))}
        >
          <CalendarClock size={ICON.sm} />
        </button>
        {/* Stack focus — same shape as day-focus, aimed at the campaign: light
         *  the stack, fade everything else, and say how many tasks that is. */}
        <button
          onClick={() => setStackFocus((v) => !v)}
          className={clsx(
            'p-1.5 rounded-md transition-colors',
            stackFocus
              ? 'text-[var(--color-accent)] bg-[var(--color-bg-hover)]'
              : 'text-[var(--color-fg-dim)] hover:text-[var(--color-fg)] hover:bg-[var(--color-bg-hover)]',
          )}
          {...tip(t('graph.stackFocus'))}
        >
          <Layers size={ICON.sm} />
        </button>
        {stackFocus && (
          <span
            className="ml-0.5 min-w-[1.25rem] rounded bg-[var(--color-bg-hover)] px-1 text-center text-micro tabular-nums text-[var(--color-fg-dim)]"
            {...tip(t('graph.stackCount', { n: String(onStackIds.size) }))}
          >
            {onStackIds.size}
          </span>
        )}
        {dayFocus && (
          <div className="flex shrink-0 items-center gap-0.5">
            <button
              onClick={() => stepDay(-1)}
              {...tip(t('graph.dayPrev'))}
              className="p-1.5 rounded text-[var(--color-fg-dim)] hover:text-[var(--color-fg)] hover:bg-[var(--color-bg-hover)]"
            >
              <ChevronLeft size={ICON.sm} />
            </button>
            {/* App's own themed calendar (date-only) so the picker matches the
             *  rest of the UI instead of the browser-native date popup. `w-max`
             *  sizes the trigger to its label so the date is never clipped —
             *  the picker root is `w-full`, so it needs a shrink-to-content
             *  parent here (a flex row would otherwise stretch it full-width). */}
            <div className="w-max">
              <DateTimePicker
                value={focusDay}
                onChange={(ms) => {
                  if (ms !== undefined) setFocusDay(startOfDayMs(ms));
                }}
                showTime={false}
                allowClear={false}
                size="sm"
              />
            </div>
            <button
              onClick={() => stepDay(1)}
              {...tip(t('graph.dayNext'))}
              className="p-1.5 rounded text-[var(--color-fg-dim)] hover:text-[var(--color-fg)] hover:bg-[var(--color-bg-hover)]"
            >
              <ChevronRight size={ICON.sm} />
            </button>
            {focusDay !== startOfDayMs(Date.now()) && (
              <button
                onClick={() => setFocusDay(startOfDayMs(Date.now()))}
                className="px-1 rounded text-micro whitespace-nowrap text-[var(--color-fg-dim)] hover:text-[var(--color-fg)] hover:bg-[var(--color-bg-hover)]"
              >
                {t('graph.dayToday')}
              </button>
            )}
            <span
              className="ml-0.5 min-w-[1.25rem] rounded bg-[var(--color-bg-hover)] px-1 text-center text-micro tabular-nums text-[var(--color-fg-dim)]"
              {...tip(t('graph.dayCount', { n: String(dayLit.ownCount) }))}
            >
              {dayLit.ownCount}
            </span>
          </div>
        )}
        <div className="h-4 w-px bg-[var(--color-border)]" />
        <button
          data-graph-display-btn
          onClick={() => {
            setShowDisplayMenu((v) => !v);
            setShowPalette(false);
          }}
          className={clsx(
            'p-1.5 rounded-md transition-colors',
            showDisplayMenu
              ? 'text-[var(--color-accent)] bg-[var(--color-bg-hover)]'
              : 'text-[var(--color-fg-dim)] hover:text-[var(--color-fg)] hover:bg-[var(--color-bg-hover)]',
          )}
          {...tip(t('graph.display'))}
        >
          <Eye size={ICON.sm} />
        </button>
        <div className="h-4 w-px bg-[var(--color-border)]" />
        <button
          onClick={fitToView}
          disabled={zoomLocked}
          className="p-1.5 rounded-md text-[var(--color-fg-dim)] hover:text-[var(--color-fg)] hover:bg-[var(--color-bg-hover)] disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-[var(--color-fg-dim)] disabled:cursor-not-allowed"
          {...tip(t('graph.fit'))}
        >
          <Maximize2 size={ICON.sm} />
        </button>
        <ZoomBtns
          setTransform={setTransform}
          viewport={viewport}
          locked={zoomLocked}
          // The PAINTED zoom, not the committed one: a zoom-out commits
          // mid-gesture (to mount nodes coming into view), and re-rendering
          // this text then repainted the toolbar — and one repaint anywhere
          // makes Chrome re-record and re-layer the whole page (~30 ms a
          // frame, measured in the installed app). Equal at rest; mid-gesture
          // `applyView` holds the readout still and writes it when it ends.
          zoomK={paintK}
          labelRef={zoomLabelRef}
          minZoom={minZoom}
          onReset={resetZoom}
        />
        <button
          onClick={() => setZoomLocked((v) => !v)}
          className={clsx(
            'p-1.5 rounded-md transition-colors',
            zoomLocked
              ? 'text-[var(--color-accent)] bg-[var(--color-bg-hover)]'
              : 'text-[var(--color-fg-dim)] hover:text-[var(--color-fg)] hover:bg-[var(--color-bg-hover)]',
          )}
          {...tip(t(zoomLocked ? 'graph.zoomUnlock' : 'graph.zoomLock'))}
        >
          {zoomLocked ? <Lock size={ICON.sm} /> : <Unlock size={ICON.sm} />}
        </button>
        <div className="h-4 w-px bg-[var(--color-border)]" />
        <button
          data-graph-palette-btn
          onClick={() => {
            setShowPalette((v) => !v);
            setShowDisplayMenu(false);
          }}
          className={clsx(
            'p-1.5 rounded-md transition-colors',
            showPalette
              ? 'text-[var(--color-accent)] bg-[var(--color-bg-hover)]'
              : 'text-[var(--color-fg-dim)] hover:text-[var(--color-fg)] hover:bg-[var(--color-bg-hover)]',
          )}
          {...tip(t('graph.palette'))}
        >
          <Palette size={ICON.sm} />
        </button>
      </div>

      {/* Search bar — camera-only find (P0/P4): highlights hits, dims the rest,
       *  pans to the current one. Never moves a task. */}
      {searchOpen && (
        <div style={{ top: TIME_AXIS_HEADER_H + 54 }} className="absolute left-3 z-20 flex w-80 flex-col overflow-hidden rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-elev)] shadow-md">
          <div className="flex items-center gap-1.5 px-2 py-1.5">
          <Search size={ICON.sm} className="shrink-0 text-[var(--color-fg-dim)]" />
          <input
            ref={searchInputRef}
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setSearchIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                closeSearch();
              } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault();
                stepSearch(e.shiftKey ? -1 : 1);
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                stepSearch(1);
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                stepSearch(-1);
              }
            }}
            placeholder={t('graph.searchPlaceholder')}
            className="min-w-0 flex-1 bg-transparent text-body outline-none placeholder:text-[var(--color-fg-dim)]"
          />
          <span className="shrink-0 min-w-[3rem] text-right text-caption tabular-nums text-[var(--color-fg-dim)]">
            {searchQuery.trim()
              ? searchMatches.length
                ? `${clampedSearchIndex + 1}/${searchMatches.length}`
                : t('graph.searchNone')
              : ''}
          </span>
          <button
            onClick={() => stepSearch(-1)}
            disabled={searchMatches.length === 0}
            className="p-0.5 rounded text-[var(--color-fg-dim)] hover:text-[var(--color-fg)] hover:bg-[var(--color-bg-hover)] disabled:opacity-40 disabled:hover:bg-transparent"
            {...tip(t('graph.searchPrev'))}
          >
            <ChevronUp size={ICON.md} />
          </button>
          <button
            onClick={() => stepSearch(1)}
            disabled={searchMatches.length === 0}
            className="p-0.5 rounded text-[var(--color-fg-dim)] hover:text-[var(--color-fg)] hover:bg-[var(--color-bg-hover)] disabled:opacity-40 disabled:hover:bg-transparent"
            {...tip(t('graph.searchNext'))}
          >
            <ChevronDown size={ICON.md} />
          </button>
          <button
            onClick={closeSearch}
            className="p-1.5 rounded text-[var(--color-fg-dim)] hover:text-[var(--color-fg)] hover:bg-[var(--color-bg-hover)]"
            {...tip(t('graph.searchClose'))}
          >
            <X size={ICON.md} />
          </button>
          </div>
          {/* All matches at a glance — click any to jump the camera there. */}
          {searchMatches.length > 0 && (
            <div className="max-h-60 overflow-auto border-t border-[var(--color-border)] py-1">
              {searchMatches.map((m, i) => (
                <button
                  key={m.id}
                  ref={
                    i === clampedSearchIndex
                      ? (el) => el?.scrollIntoView({ block: 'nearest' })
                      : undefined
                  }
                  onClick={() => setSearchIndex(i)}
                  className={clsx(
                    'flex w-full items-center gap-2 px-2.5 py-1 text-left text-label',
                    i === clampedSearchIndex
                      ? 'bg-[var(--color-bg-hover)] text-[var(--color-fg)]'
                      : 'text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]',
                  )}
                  {...tip(m.title)}
                >
                  <span className="w-6 shrink-0 text-right text-micro tabular-nums text-[var(--color-fg-dim)]">
                    {i + 1}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{highlightTerm(m.title, searchTerm)}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {showDisplayMenu && (
        <DisplayPopover
          showPrecedes={showPrecedes}
          showEnvelopes={showEnvelopes}
          onTogglePrecedes={() => setShowPrecedes((v) => !v)}
          onToggleEnvelopes={() => setShowEnvelopes((v) => !v)}
          onClose={() => setShowDisplayMenu(false)}
        />
      )}

      {showPalette && (
        <PalettePopover
          scheme={appPrefs.graph}
          onChange={(patch) => updateAppPrefs({ graph: patch })}
          onUnify={() =>
            updateAppPrefs({
              table: { ...appPrefs.graph },
              timeline: { ...appPrefs.graph },
              board: { ...appPrefs.graph },
            })
          }
          onClose={() => setShowPalette(false)}
        />
      )}

      <div className="absolute bottom-3 left-3 z-10 rounded-md border border-[var(--color-border)] bg-[var(--color-bg-elev)]/95 px-2.5 py-1 text-micro text-[var(--color-fg-dim)]">
        <div>{t('graph.legendNest')}</div>
        <div>{t('graph.legendDashed')}</div>
      </div>


      <div
        ref={setContainer}
        // A pannable camera: a node half past its edge is off screen, not
        // truncated — the layout tests (e2e/layout.e2e.ts) skip clipping here.
        data-layout-viewport
        className={clsx(
          'absolute inset-0 select-none touch-none',
          cursorMode === 'select' ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing',
        )}
        style={{
          // Hide-until-focused. The ResizeObserver still measures the div
          // under `visibility: hidden` (it stays in the layout), so the
          // viewport sizing → focus-effect chain runs as normal; the user
          // just doesn't see the (0,0,1) starting frame anymore.
          visibility: initialFocused ? 'visible' : 'hidden',
          // The camera is this element's scroll position (see "Camera"). The
          // scrollbars are hidden; wheel / trackpad scroll it natively and the
          // camera follows (`onCanvasScroll`).
          overflow: 'scroll',
          scrollbarWidth: 'none',
          // No scroll anchoring: the browser must never nudge the camera
          // because something above the viewport changed size.
          overflowAnchor: 'none',
          willChange: 'scroll-position',
        }}
        onScroll={onCanvasScroll}
        onKeyDown={(e) => {
          // A focused node / the canvas would otherwise let the arrow keys,
          // Space and Page keys scroll the scroller — the graph never panned
          // from the keyboard, and it still doesn't. Typing and real buttons
          // keep their keys.
          if (!SCROLL_KEYS.has(e.key)) return;
          const el = e.target as HTMLElement;
          if (el.closest('input, textarea, select, button, [contenteditable="true"]')) return;
          e.preventDefault();
        }}
        onMouseDown={(e) => {
          // Middle-click on a scroller = the browser's autoscroll mode, which
          // would fight the camera. Middle-drag still pans (pointer events).
          if (e.button === 1) e.preventDefault();
        }}
        onPointerDown={onCanvasPointerDown}
        onPointerMove={onCanvasPointerMove}
        onPointerUp={onCanvasPointerUp}
        onPointerCancel={onCanvasPointerUp}
        onPointerLeave={() => {
          lastPointerRef.current = null;
          refreshHandles();
        }}
        onContextMenu={(e) => e.preventDefault()}
      >
        {/* The scroll content. Its background is the dot grid, anchored to the
         *  world origin by `applyView`, so the dots scroll with the world. */}
        <div
          ref={scrollContentRef}
          className="relative"
          style={{
            width: SCROLL_SIZE,
            height: SCROLL_SIZE,
            backgroundImage: 'radial-gradient(circle, rgba(180,180,200,0.08) 1px, transparent 1px)',
          }}
        >
        {/* Time-axis week strip — moves sideways with the canvas, text stays one
         *  size at any zoom. It lives INSIDE the scroller as two sticky rows, so
         *  the compositor scrolls it in the very same frame as the world (a
         *  separate strip synced from JS would trail native scrolling by a
         *  frame): the bar is pinned both ways (sticky top + left,
         *  viewport-wide); the labels row is pinned to the top only, so it
         *  scrolls sideways with the content. Labels hang off the `--ox`
         *  (displayed world origin) and `--gk` (zoom) variables `applyView` sets
         *  on the row, so neither a pan nor a zoom frame re-renders them. Every
         *  week is mounted (a few hundred tiny divs at most). The toolbar sits
         *  below the strip, so no label is ever half-covered.
         *  No `backdrop-blur` on the bar (or the legend): the world moves under
         *  it on every pan / zoom frame, so the blur was recomputed every frame
         *  — removing it cut zoom latency p90 66 → 40 ms on the user's data. A
         *  95%-opaque background reads the same. (docs/ui-chrome.md U6.) */}
        <div
          data-layout-bar
          className="sticky top-0 left-0 z-[5] pointer-events-none border-b border-[var(--color-border)]/50 bg-[var(--color-bg)]/95"
          style={{ width: viewport.width, height: TIME_AXIS_HEADER_H }}
        />
        <div
          ref={weekStripRef}
          className="sticky top-0 z-[6] pointer-events-none"
          style={{ width: SCROLL_SIZE, height: TIME_AXIS_HEADER_H, marginTop: -TIME_AXIS_HEADER_H }}
        >
            {weekStripElements}
        </div>
        {/* Names of the rows that begin out of sight, in scroll-content space
         *  like the week labels, so that they stay one size at any zoom. */}
        <div ref={rowNamesRef} data-graph-row-names className="pointer-events-none absolute left-0 top-0 z-[4]">
          {renderLayout.nodes.filter((n) => index.staged?.has(n.task.id)).map((n) => (
            <div key={n.task.id} data-x={n.x} className="absolute" style={{ left: `calc(var(--ox, 0px) + ${n.x}px * var(--gk, 1))`, top: `calc(var(--oy, 0px) + ${n.y}px * var(--gk, 1) + 4px)`, width: `calc(${n.w}px * var(--gk, 1))`, visibility: 'hidden' }}>
              <span className="sticky left-3 inline-block max-w-[20rem] truncate rounded-md border border-[var(--color-border)] bg-[var(--color-bg-elev)] px-2 py-0.5 text-label font-medium text-[var(--color-fg)]">{n.task.title}</span>
            </div>
          ))}
        </div>
        {/* The world, its origin at `originRef` in the scroll content (set by
         *  `applyView`). The zoom is applied INSIDE it — see "Camera". Its own
         *  GPU layer, so a zoom gesture can scale the painted picture (the
         *  transient transform `applyView` sets) without repainting a node; it
         *  carries no transform at rest, so a pan still just scrolls it. */}
        <div
          ref={worldRef}
          className="absolute"
          style={{
            left: SCROLL_SIZE / 2,
            top: SCROLL_SIZE / 2,
            pointerEvents: 'none',
            transformOrigin: '0 0',
            willChange: 'transform',
          }}
        >
        {/* Time-axis chrome (world-space): subtle column dividers + the
         *  prominent vertical "today" line, drawn beneath nodes so they never
         *  cover task content. */}
        <svg
          className="absolute top-0 left-0"
          width={1}
          height={1}
          style={{ display: 'block', pointerEvents: 'none', overflow: 'visible' }}
        >
          <g ref={axisScaleRef}>
            {axisLineElements}
            {/* Debug: 包络长方形 — dashed box around each precedence group. An
             *  SVG rect (not a CSS border) so the dash is bold and well-spaced:
             *  CSS `dashed` can't set dash length / gap. Drawn HERE, in the one
             *  world-sized SVG, and not as an <svg> per envelope: Chrome gave
             *  each of those its own group-sized GPU layer, re-rasterised over
             *  and over on every zoom gesture (measured in the installed app:
             *  ~2.8 s of GPU raster per 24 s of zooming → ~0.3 s, wheel latency
             *  50 → 30 ms). Still beneath the nodes; the labels stay in the
             *  node layer. */}
            {groupEnvelopes.map((e) => {
              const SW = 3; // stroke width
              return (
                <rect
                  key={`env-${e.id}`}
                  x={e.x - 6 + SW / 2}
                  y={e.y - 6 + SW / 2}
                  width={e.w + 12 - SW}
                  height={e.h + 12 - SW}
                  rx={6}
                  fill="none"
                  stroke="rgba(236, 72, 153, 0.7)"
                  strokeWidth={SW}
                  strokeDasharray="12 9"
                />
              );
            })}
          </g>
        </svg>

        {/* Node layer (world-space, scaled by `applyView`). Its own GPU layer:
         *  without one, every zoom-OUT frame re-recorded every mounted node
         *  and re-layered the whole page (~25 ms a frame; zooming in didn't) —
         *  measured in the installed app, 2026-10-02. It used to be kept off a
         *  layer for cost #2/#4 in "Camera", but those were the transform-
         *  camera days: with the camera a scroll position, panning measured
         *  the same with or without it (fully zoomed out and at 100%), and the
         *  text stays crisp after a zoom (screenshots identical). */}
        <div
          ref={nodeScaleRef}
          data-graph-nodes
          className="absolute top-0 left-0"
          style={{ transformOrigin: '0 0', pointerEvents: 'none', willChange: 'transform' }}
        >
          {/* Debug: 包络长方形 labels (the dashed boxes themselves are drawn in
           *  the time-axis SVG above — see there for why). */}
          {groupEnvelopes.map((e) => (
            <div
              key={`env-${e.id}`}
              className="absolute"
              style={{ left: e.x - 6, top: e.y - 6, pointerEvents: 'none' }}
            >
              <span
                className="absolute -top-4 left-0 text-micro text-[rgba(236,72,153,0.9)] whitespace-nowrap"
                style={{ transform: `scale(${1 / paintK})`, transformOrigin: '0 100%' }}
              >
                {t('graph.envelopeLabel', { n: String(e.n) })}
              </span>
            </div>
          ))}
          {marquee && (
            <div
              className="absolute border border-[var(--color-accent)] bg-[var(--color-accent)]/10"
              style={{
                left: marquee.x0,
                top: marquee.y0,
                width: marquee.x1 - marquee.x0,
                height: marquee.y1 - marquee.y0,
              }}
            />
          )}
          {nodeElements}

          {pendingProposal && ghostLayout && (
            <ProposalGhostLayer
              layout={ghostLayout}
              ops={pendingProposal.ops}
              off={ghostOff}
              titleOf={ghostTitleOf}
              onToggle={toggleGhost}
            />
          )}

          {/* Inline add-child input */}
          {addingChildFor &&
            (() => {
              const p = renderLayout.byId.get(addingChildFor);
              if (!p) return null;
              return (
                <div
                  data-graph-node
                  className="absolute"
                  style={{ left: p.x, top: p.y + p.h + 6, width: Math.max(G.LEAF_W, p.w), pointerEvents: 'auto' }}
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  <input
                    autoFocus
                    placeholder={t('graph.newChildPlaceholder')}
                    className="w-full rounded-md border border-[var(--color-accent)] bg-[var(--color-bg-elev)] px-2 py-1.5 text-body outline-none shadow-lg"
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                        const v = (e.target as HTMLInputElement).value;
                        setAddingChildFor(null);
                        void createChild(addingChildFor, v);
                      } else if (e.key === 'Escape') {
                        setAddingChildFor(null);
                      }
                    }}
                    onBlur={() => setAddingChildFor(null)}
                  />
                </div>
              );
            })()}
        </div>

        {/* All precedence-related SVG lives *above* the node layer so dashed
         *  arrows can never be hidden by a task body — applies equally to
         *  established edges, alignment guides during a drag, and the live
         *  connect-in-progress line. overflow:visible so a cursor dragged
         *  past the canvas edge doesn't clip the live line (it also lets the
         *  1×1 box draw — and hit-test — the whole world around the origin). */}
        <svg
          className="absolute top-0 left-0"
          width={1}
          height={1}
          style={{ display: 'block', pointerEvents: 'none', overflow: 'visible' }}
        >
          <defs>
            <marker
              id="arrow-precedes"
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M0,0 L10,5 L0,10 Z" fill="var(--color-accent)" />
            </marker>
          </defs>
          <g ref={edgeScaleRef}>
            {/* established precedence edges (memoised — see edgeElements) */}
            {edgeElements}
            {/* alignment guides (while dragging) */}
            {moveOp?.moved &&
              moveOp.guides.map((g, i) =>
                g.axis === 'x' ? (
                  <line
                    key={`guide-${i}`}
                    x1={g.pos}
                    y1={g.start}
                    x2={g.pos}
                    y2={g.end}
                    stroke={GUIDE_COLOR}
                    strokeWidth={1}
                    vectorEffect="non-scaling-stroke"
                  />
                ) : (
                  <line
                    key={`guide-${i}`}
                    x1={g.start}
                    y1={g.pos}
                    x2={g.end}
                    y2={g.pos}
                    stroke={GUIDE_COLOR}
                    strokeWidth={1}
                    vectorEffect="non-scaling-stroke"
                  />
                ),
              )}
            {/* live connect-in-progress line */}
            {connectOp && (
              <path
                d={bezierPath(connectOp.from.x, connectOp.from.y, connectOp.cursor.x, connectOp.cursor.y)}
                fill="none"
                stroke={connectOp.targetValid ? 'var(--color-accent)' : 'var(--color-fg-dim)'}
                strokeWidth={2}
                strokeDasharray="6 4"
                markerEnd="url(#arrow-precedes)"
                vectorEffect="non-scaling-stroke"
              />
            )}
          </g>
        </svg>
        </div>
        </div>
      </div>

      {/* Context menu */}
      {menu &&
        (() => {
          const task = tasks.find((x) => x.id === menu.id);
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
                onAddChild: () => setAddingChildFor(menu.id),
                onToggleTimer: () =>
                  menu.id === activeTimerTaskId ? onStopTimer() : onStartTimer(menu.id),
                onToggleStack: () => onToggleStack(menu.id),
                onDetach: () => void detachToRoot(menu.id),
                ...(index.childrenOf.has(menu.id) && (!index.autoInside?.has(menu.id) || task.graphW !== undefined || task.graphH !== undefined) ? { onTidy: () => void arrange(menu.id) } : {}),
                onToggleArchive: () => onToggleArchive(menu.id),
                onDelete: () => void deleteTask(menu.id),
              })}
              onClose={() => setMenu(null)}
            />
          );
        })()}
    </div>
  );
}

// ── Node ────────────────────────────────────────────────────────────────────

const SIDES: Side[] = ['top', 'bottom', 'left', 'right'];

/** Wrap every case-insensitive occurrence of `term` in `text` with a highlight
 *  mark (the search-hit accent). Returns the plain string when `term` is empty
 *  or absent, so non-matching callers pay nothing. */
function highlightTerm(text: string, term: string): React.ReactNode {
  if (!term) return text;
  const esc = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const parts = text.split(new RegExp(`(${esc})`, 'gi'));
  const lower = term.toLowerCase();
  return parts.map((p, i) =>
    p.toLowerCase() === lower ? (
      <mark key={i} className="rounded-[2px] bg-[rgba(245,158,11,0.35)] px-0.5 text-inherit">
        {p}
      </mark>
    ) : (
      p
    ),
  );
}

function portPoint(side: Side, b: Box): { x: number; y: number } {
  switch (side) {
    case 'top':
      return { x: b.x + b.w / 2, y: b.y };
    case 'bottom':
      return { x: b.x + b.w / 2, y: b.y + b.h };
    case 'left':
      return { x: b.x, y: b.y + b.h / 2 };
    case 'right':
      return { x: b.x + b.w, y: b.y + b.h / 2 };
  }
}

/** The non-geometric part of a laid-out node — all a NodeView needs from it. */
type NodeInfo = Pick<LaidOutNode, 'task' | 'isContainer' | 'depth'>;

interface NodeViewProps {
  node: NodeInfo;
  box: Box;
  /** While dragged: the box where the drag started. The node stays laid out
   *  there and is moved by a GPU `transform` to `box` — a drag frame then
   *  costs no layout and no repaint of the node (left/top did both, every
   *  pointermove). Undefined when not being dragged. */
  dragFrom?: Box;
  /** Rolled-up elapsed time across self + descendants in ms. Drives the
   *  status-tint background intensity AND the Actual figure in the title row.
   *  Excludes the running block's live portion — `liveStartedAt` adds that. */
  elapsedMs: number;
  /** Rolled-up estimate across self + descendants, in minutes. 0 = nothing in
   *  the subtree is estimated. */
  estimateMin: number;
  /** `startedAt` of the running block when it rolls up into THIS node (the node
   *  itself or any descendant is being timed), else null. Non-null swaps Actual
   *  for a self-ticking span, so only that span re-renders each second. */
  liveStartedAt: number | null;
  /** Observed min/max of the depth metric (hours) across all tasks — drives the
   *  dynamic intensity mapping. Undefined → fixed cascade. */
  intensityRange: { min: number; max: number } | undefined;
  /** A goal with stages is a row, as deep in each week as the time put in then. */
  heat?: HeatWeek[];
  selected: boolean;
  isReparentTarget: boolean;
  isDragging: boolean;
  showAffordances: boolean;
  /** Mount the 12 resize hit-zones — the pointer is within reach of this box,
   *  or it is the one being resized (see "Resize handles only where the
   *  pointer is" in TaskGraphView). */
  showHandles: boolean;
  /** Painted below 50% zoom: draw the timer's play glyph in CSS, not SVG
   *  (identical at that size, far cheaper — see TimerCell `LitePlay`). */
  liteIcons: boolean;
  isTimerActive: boolean;
  /** Node search: `searchDim` = a search is running and this node doesn't match
   *  (fade it back); `searchCurrent` = this is the match the camera is on (ring
   *  it like a selection). Neither touches geometry — search is camera + paint. */
  searchDim: boolean;
  searchCurrent: boolean;
  /** The active search term (original case), or '' — highlights the matched
   *  substring inside the title. */
  searchTerm: string;
  /** Day-focus is on and this node wasn't worked on the selected day (nor is it
   *  an ancestor of one) — fade it back like `searchDim`. Paint-only (P0/P4). */
  dayDim: boolean;
  /** On the stack — itself or through an ancestor. Drawn as a heavier frame. */
  onStack: boolean;
  onHover: (id: string | null) => void;
  onStartMove: (id: string, e: React.PointerEvent) => void;
  onStartConnect: (id: string, side: Side, point: { x: number; y: number }, e: React.PointerEvent) => void;
  onStartResize: (id: string, dir: ResizeDir, e: React.PointerEvent) => void;
  onMeasureTitle: (id: string, height: number) => void;
  /** Leaf only: the height this node's box must be for its content to fit.
   *  The layout takes `max(derived, this)` — see `reportLeafHeight`. */
  onMeasureLeaf: (key: string, height: number) => void;
  /** Receives the *target node's* id so the caller can reuse one stable
   *  callback across every NodeView — keeps React.memo from busting on a
   *  per-row inline closure. */
  onStartAddChild: (id: string) => void;
  onContextMenu: (id: string, e: React.MouseEvent) => void;
  onStartTimer: (taskId: string) => Promise<void> | void;
  onStopTimer: () => Promise<void> | void;
}

/** Memoised so transform-only re-renders (pan / wheel-zoom) skip every node
 *  whose own props are unchanged. The parent has been careful to keep `box`,
 *  `node`, callbacks, etc. referentially stable when nothing meaningful has
 *  changed for that node. */
const NodeView = memo(function NodeView({
  node,
  box,
  dragFrom,
  elapsedMs,
  estimateMin,
  liveStartedAt,
  intensityRange,
  heat,
  selected,
  isReparentTarget,
  isDragging,
  showAffordances,
  showHandles,
  liteIcons,
  isTimerActive,
  searchDim,
  searchCurrent,
  searchTerm,
  dayDim,
  onStack,
  onHover,
  onStartMove,
  onStartConnect,
  onStartResize,
  onMeasureTitle,
  onMeasureLeaf,
  onStartAddChild,
  onContextMenu,
  onStartTimer,
  onStopTimer,
}: NodeViewProps) {
  const t = useT();
  const { lang } = useDateFmt();
  const { byId: byTypeId } = useTaskTypes();
  const { byId: byStatusId } = useTaskStatuses();
  const { prefs } = useAppPrefs();
  const scheme = prefs.graph;
  const { task, isContainer, depth } = node;
  const typeOption = byTypeId(task.type);
  const statusColor = byStatusId(task.status)?.color;
  const titleColor = resolveTitleColor(task, typeOption?.color, scheme, statusColor);

  // Same slot on every node: the BOTTOM-RIGHT corner, leaf and container alike.
  // One element, one place — never "top-right when it fits, elsewhere when it
  // doesn't". Out of the title row, the title gets the full width back, so a
  // long title wraps for the right reason instead of being squeezed by numbers.
  // `leading-none`, no fixed height: a container's copy has to fit inside its
  // 14px bottom padding strip, and a 20px-tall span would reach up over the
  // bottom row of children.
  const due = task.deadline && new Date(task.deadline).toLocaleDateString(lang === 'zh' ? 'zh-CN' : 'en-US', { month: 'numeric', day: 'numeric' });
  const metrics = (
    <span className="inline-flex shrink-0 items-baseline gap-1 text-micro leading-none tabular-nums">
      <span
        className={liveStartedAt !== null ? 'text-[var(--color-accent)]' : 'text-[var(--color-fg-dim)]'}
        {...tip(t('graph.actualTip'))}
      >
        {liveStartedAt !== null ? (
          <LiveDuration baseMs={elapsedMs} startedAt={liveStartedAt} />
        ) : (
          formatDurationMs(elapsedMs)
        )}
      </span>
      <span className="text-[var(--color-fg-dim)]/50">/</span>
      <span className="text-[var(--color-fg-dim)]" {...tip(t('graph.estimateTip'))}>
        {estimateMin > 0 ? formatDurationMin(estimateMin) : '—'}
      </span>
    </span>
  );

  // Measure the (wrapping) container title bar so the layout can place children
  // below it. A callback ref keeps the observer attached across leaf↔container.
  const titleRO = useRef<ResizeObserver | null>(null);
  const titleBarRef = useCallback(
    (el: HTMLDivElement | null) => {
      titleRO.current?.disconnect();
      titleRO.current = null;
      if (!el) return;
      const report = () => onMeasureTitle(task.id, el.offsetHeight);
      // No synchronous first report: a ResizeObserver always delivers an
      // initial observation, right after the browser's own layout of this
      // frame. Reading offsetHeight here, during React's commit, forced a
      // layout per newly mounted node — the bulk of the stall when a zoom-out
      // mounts a hundred nodes at once (measured: ~half of that commit).
      const ro = new ResizeObserver(report);
      ro.observe(el);
      titleRO.current = ro;
    },
    [onMeasureTitle, task.id],
  );

  // Measure a LEAF's real content and report the height the box must be for it
  // to fit. This is what makes "text never leaves the box" a guarantee instead
  // of a constant somebody has to remember to update: whatever lands in the
  // title row, the box follows.
  //
  // The required height is read off the DOM rather than assembled from
  // constants — content height plus the box's own padding and border, taken
  // from computed style. Nothing here to keep in sync with a class list.
  const titleRef = useRef('');
  titleRef.current = task.title ?? '';
  const contentRO = useRef<ResizeObserver | null>(null);
  const leafContentRef = useCallback(
    (el: HTMLDivElement | null) => {
      contentRO.current?.disconnect();
      contentRO.current = null;
      if (!el) return;
      const report = () => {
        const boxEl = el.parentElement;
        if (!boxEl) return;
        // The wrapper is `inset-0`, so its own height is the BOX's height and
        // says nothing about what the content needs. Sum the rows instead —
        // they keep their natural heights however tall the box is. Every
        // number here is read off the DOM (row heights, the flex gap, the
        // wrapper's padding, the box's border): no constant to keep in sync.
        const ws = getComputedStyle(el);
        const gap = parseFloat(ws.rowGap) || 0;
        const rows = [...el.children] as HTMLElement[];
        const content =
          rows.reduce((sum, r) => sum + r.offsetHeight, 0) + gap * Math.max(0, rows.length - 1);
        const bs = getComputedStyle(boxEl);
        const frame =
          parseFloat(ws.paddingTop) +
          parseFloat(ws.paddingBottom) +
          parseFloat(bs.borderTopWidth) +
          parseFloat(bs.borderBottomWidth);
        onMeasureLeaf(leafKey(task.id, titleRef.current, boxEl.offsetWidth), Math.ceil(content + frame));
      };
      // First report comes from the observer's initial notification (see the
      // title bar above) — not synchronously in the commit.
      // Observe the ROWS, not the wrapper: the wrapper only changes size when
      // the box does, so watching it would never notice a title reflowing.
      const ro = new ResizeObserver(report);
      for (const r of el.children) ro.observe(r);
      contentRO.current = ro;
    },
    [onMeasureLeaf, task.id],
  );

  // The visible dot stays at 10×10, but the *hit zone* is 28×28 so the user
  // can press anywhere within a generous radius of the dot. Explicit
  // zIndex: 30 keeps the port above every other affordance (resize edges,
  // corners, add-child button) regardless of DOM ordering quirks.
  const ports = showAffordances
    ? SIDES.map((side) => {
        const p = portPoint(side, box);
        return (
          <span
            key={side}
            data-graph-port
            onPointerDown={(e) => onStartConnect(task.id, side, portPoint(side, box), e)}
            className="absolute flex h-7 w-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center cursor-crosshair hover:scale-110 transition-transform"
            style={{ left: p.x - box.x, top: p.y - box.y, pointerEvents: 'auto', zIndex: 30 }}
          >
            <span className="block h-2.5 w-2.5 rounded-full bg-[var(--color-accent)] ring-2 ring-[var(--color-bg-elev)] pointer-events-none" />
          </span>
        );
      })
    : null;

  const addChildBtn = showAffordances ? (
    <button
      data-stop-row-click
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        onStartAddChild(task.id);
      }}
      data-layout-ok="sits on the corner of its task"
      {...tip(t('graph.addChild'))}
      className="absolute -bottom-2 -left-2 z-10 flex h-5 w-5 items-center justify-center rounded-full bg-[var(--color-accent-fill)] text-[var(--color-on-accent)] shadow hover:scale-110 transition-transform"
      style={{ pointerEvents: 'auto' }}
    >
      <Plus size={ICON.sm} />
    </button>
  ) : null;

  // Eight invisible resize hit zones — four edges + four corners. Cursor
  // change on hover is the only affordance (per the design ask: corners
  // shouldn't need visible dots). Corners sit slightly above edges in z so
  // the diagonal cursor wins at the actual corner overlap; ports + the
  // add-child button are explicitly raised above both.
  // Hit-zone sizing — edges 12px thick (6 in / 6 out), corners 24×24
  // (12 in / 12 out). Edge insets equal the corner half-size so the corner
  // hit-zone wins at corners with no dead zone between them.
  //
  // NOT gated on `showAffordances` (node hover) so the *outside* half of each
  // hit-zone can fire its cursor-change as the mouse approaches from outside
  // the box — otherwise the box's onPointerEnter only fires *after* you've
  // crossed its actual edge, giving asymmetric feel. Gated instead on
  // `showHandles`, which the canvas sets from the pointer's position against
  // the box grown past these zones — mounted before you reach them, absent
  // from the hundreds of nodes nowhere near the pointer.
  //
  // Centred on the edge with NEGATIVE OFFSETS (-top-1.5 on an h-3), never
  // `-translate-*-1/2`: a translate gives each of these 12 spans its own
  // transform node, which splits the node's paint into ~a dozen extra chunks —
  // ×N nodes, that's thousands of chunks Chrome re-walks on every pan frame
  // (measured: ~4× the per-frame layer work when zoomed out). Same geometry.
  const resizeHandles = (
    <>
      {/* Each edge is split into two halves with a 28-px gap centred on the
       *  midpoint, so the port's 20-px hit zone there is uncontested. Without
       *  this gap the edge handle and the port overlap at the midpoint and
       *  even though DOM order favours the port, in practice the resize hit
       *  often wins — manifesting as "press on port → cursor flips to resize
       *  and nothing happens". */}
      {/* top edge — left + right halves */}
      <span
        data-graph-resize
        onPointerDown={(e) => onStartResize(task.id, 'n', e)}
        className="absolute -top-1.5 h-3 cursor-ns-resize"
        style={{ left: 12, right: 'calc(50% + 18px)', pointerEvents: 'auto' }}
      />
      <span
        data-graph-resize
        onPointerDown={(e) => onStartResize(task.id, 'n', e)}
        className="absolute -top-1.5 h-3 cursor-ns-resize"
        style={{ left: 'calc(50% + 18px)', right: 12, pointerEvents: 'auto' }}
      />
      {/* bottom edge */}
      <span
        data-graph-resize
        onPointerDown={(e) => onStartResize(task.id, 's', e)}
        className="absolute -bottom-1.5 h-3 cursor-ns-resize"
        style={{ left: 12, right: 'calc(50% + 18px)', pointerEvents: 'auto' }}
      />
      <span
        data-graph-resize
        onPointerDown={(e) => onStartResize(task.id, 's', e)}
        className="absolute -bottom-1.5 h-3 cursor-ns-resize"
        style={{ left: 'calc(50% + 18px)', right: 12, pointerEvents: 'auto' }}
      />
      {/* left edge — top + bottom halves */}
      <span
        data-graph-resize
        onPointerDown={(e) => onStartResize(task.id, 'w', e)}
        className="absolute -left-1.5 w-3 cursor-ew-resize"
        style={{ top: 12, bottom: 'calc(50% + 18px)', pointerEvents: 'auto' }}
      />
      <span
        data-graph-resize
        onPointerDown={(e) => onStartResize(task.id, 'w', e)}
        className="absolute -left-1.5 w-3 cursor-ew-resize"
        style={{ top: 'calc(50% + 18px)', bottom: 12, pointerEvents: 'auto' }}
      />
      {/* right edge */}
      <span
        data-graph-resize
        onPointerDown={(e) => onStartResize(task.id, 'e', e)}
        className="absolute -right-1.5 w-3 cursor-ew-resize"
        style={{ top: 12, bottom: 'calc(50% + 18px)', pointerEvents: 'auto' }}
      />
      <span
        data-graph-resize
        onPointerDown={(e) => onStartResize(task.id, 'e', e)}
        className="absolute -right-1.5 w-3 cursor-ew-resize"
        style={{ top: 'calc(50% + 18px)', bottom: 12, pointerEvents: 'auto' }}
      />
      {/* corners (above edges via DOM order so the diagonal cursor wins) —
       *  full 2D resize for both leaves and containers. The bottom-left corner
       *  sits under the add-child "+" button (raised above it in z), so a leaf
       *  there gets the button; everywhere else you get a diagonal resize. */}
      <span
        data-graph-resize
        onPointerDown={(e) => onStartResize(task.id, 'nw', e)}
        className="absolute -top-3 -left-3 h-6 w-6 cursor-nwse-resize"
        style={{ pointerEvents: 'auto' }}
      />
      <span
        data-graph-resize
        onPointerDown={(e) => onStartResize(task.id, 'ne', e)}
        className="absolute -top-3 -right-3 h-6 w-6 cursor-nesw-resize"
        style={{ pointerEvents: 'auto' }}
      />
      <span
        data-graph-resize
        onPointerDown={(e) => onStartResize(task.id, 'sw', e)}
        className="absolute -bottom-3 -left-3 h-6 w-6 cursor-nesw-resize"
        style={{ pointerEvents: 'auto' }}
      />
      <span
        data-graph-resize
        onPointerDown={(e) => onStartResize(task.id, 'se', e)}
        className="absolute -bottom-3 -right-3 h-6 w-6 cursor-nwse-resize"
        style={{ pointerEvents: 'auto' }}
      />
    </>
  );

  // Idle border deliberately uses a foreground-tint (fg-dim/70) instead of
  // `--color-border` — the border token is tuned for chrome dividers and
  // disappears against the canvas tint, leaving node boxes mushy.
  //
  // On the stack = a heavier, accent frame. It is drawn as an INSET shadow
  // rather than a fatter `border-width` on purpose: the boxes are `border-box`
  // with a width and height the layout decided, so growing the border would eat
  // the content area, re-wrap the title and change the node's height — pushing a
  // task would visibly reflow the canvas. An inset shadow thickens the edge with
  // zero effect on the box model.
  //
  // It sits BELOW selection / search / reparent in the cascade: those are about
  // what you're doing right now, membership is a standing fact and comes back
  // the moment you deselect.
  // Border colour here, glow in a stylesheet class (`.node-glow-*` in
  // styles.css) so all four glows are defined side by side and every one of
  // them is mixed from `--color-accent`. They used to be literal
  // `rgba(99,102,241,…)` — the dark theme's indigo, which then showed up
  // unchanged in the sepia and mint themes.
  const ringClass = isReparentTarget
    ? 'border-[var(--color-accent)] bg-[var(--color-accent)]/15 node-glow-reparent'
    : searchCurrent
      ? 'border-[var(--color-accent)] node-glow-search'
      : selected
        ? 'border-[var(--color-accent)] node-glow-selected'
        : onStack
          ? 'border-[var(--color-accent)]/80 hover:border-[var(--color-accent)] node-glow-stacked'
          : 'border-[var(--color-fg-dim)]/70 hover:border-[var(--color-fg-dim)]';
  // A running search (or day-focus) fades the non-matches so the lit ones pop;
  // the current search hit stays fully lit (and ringed above). Pure opacity —
  // no layout change (P0/P4).
  const dimClass = searchDim || dayDim ? 'opacity-25' : '';

  const commonHandlers = {
    'data-graph-node': true,
    role: 'button',
    tabIndex: 0,
    onPointerDown: (e: React.PointerEvent) => {
      // Only the primary (left) button drags / selects. Right- or middle-click
      // must NOT start the move→select path, or releasing it would open the
      // detail panel on top of the context menu — right-click is right-click.
      if (e.button !== 0) return;
      if ((e.target as HTMLElement).closest('[data-graph-port], [data-graph-resize], [data-stop-row-click], button, input')) return;
      onStartMove(task.id, e);
    },
    onPointerEnter: () => onHover(task.id),
    onPointerLeave: () => onHover(null),
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      onContextMenu(task.id, e);
    },
  } as const;

  if (isContainer) {
    return (
      <div
        {...commonHandlers}
        className={clsx(
          'group absolute rounded-xl border-2 transition-shadow cursor-grab active:cursor-grabbing overflow-visible',
          ringClass,
          dimClass,
          isDragging && 'opacity-80',
        )}
        style={{
          left: (dragFrom ?? box).x,
          top: (dragFrom ?? box).y,
          width: box.w,
          height: box.h,
          ...(dragFrom ? { transform: `translate(${box.x - dragFrom.x}px, ${box.y - dragFrom.y}px)`, willChange: 'transform' } : null),
          background: heat
            ? heatBackground(heat, (dragFrom ?? box).x, scheme.blockColor === 'type' ? typeOption?.color : statusColor, scheme, intensityRange)
            : blockTintBackground({ elapsedMs, estimateMin }, typeOption?.color, depth, scheme, statusColor, intensityRange),
          pointerEvents: 'auto',
        }}
      >
        <div
          ref={titleBarRef}
          className="flex items-start gap-1.5 px-3 py-1.5 border-b border-[var(--color-border)]/60"
          style={{ minHeight: G.TITLE_H }}
        >
          <span className="flex h-5 shrink-0 items-center gap-0.5">
            <TimerCell taskId={task.id} isActive={isTimerActive} onStart={onStartTimer} onStop={onStopTimer} lite={liteIcons} />
          </span>
          <span
            className="min-w-0 flex-1 text-body font-medium leading-5 break-words text-[var(--color-fg)]"
            style={titleColor ? { color: titleColor } : undefined}
          >
            {highlightTerm(task.title, searchTerm)}
          </span>
        </div>
        {/* Bottom-right, in the container's own bottom padding strip — below
         *  every child, clear of the title bar. Absolute because a container's
         *  body is not DOM (children are separate nodes positioned on the
         *  canvas), so there is no flow to sit in; being out of flow also means
         *  it can't affect the measured title height. */}
        {/* `leading-none text-micro` on the WRAPPER too: without it the
         *  positioned box inherits the 14px/21px line box, which pushes the
         *  10px text up over the bottom row of children. */}
        {/* Same corner and same inset as a leaf's footer (12px in, 8px up). The
         *  room comes from `G.FOOTER_H`, the strip the layout reserves under the
         *  children — without it there'd be only 12px here and the line would
         *  have to sit jammed against the frame. */}
        <span className="absolute bottom-2 right-3 text-micro leading-none">{metrics}</span>
        {due && <span className="absolute bottom-2 left-3 text-micro leading-none tabular-nums text-[var(--color-fg-dim)]">{due}</span>}
        {showHandles && resizeHandles}
        {addChildBtn}
        {ports}
      </div>
    );
  }

  return (
    <div
      {...commonHandlers}
      className={clsx(
        'group absolute rounded-lg border-2 cursor-grab active:cursor-grabbing transition-shadow overflow-visible',
        ringClass,
        dimClass,
        isDragging && 'opacity-80',
      )}
      style={{
        left: (dragFrom ?? box).x,
        top: (dragFrom ?? box).y,
        width: box.w,
        height: box.h,
        ...(dragFrom ? { transform: `translate(${box.x - dragFrom.x}px, ${box.y - dragFrom.y}px)`, willChange: 'transform' } : null),
        background: blockTintBackground({ elapsedMs, estimateMin }, typeOption?.color, depth, scheme, statusColor, intensityRange),
        pointerEvents: 'auto',
      }}
    >
      {/* `inset-0` + column flex + `mt-auto` on the footer: the footer sits at
       *  the BOTTOM of the box, not just under the title. That matters because a
       *  leaf can be dragged much taller than its text — and a leaf dragged tall
       *  used to show its figures floating under the title while a container
       *  showed them at its bottom edge. Same element, two places. Now both are
       *  the bottom-right corner, with the same 12px/8px inset. */}
      <div ref={leafContentRef} className="absolute inset-0 flex flex-col gap-1 px-3 py-2">
        <div className="flex items-start gap-1.5">
          <span className="flex h-5 shrink-0 items-center gap-0.5">
            <TimerCell taskId={task.id} isActive={isTimerActive} onStart={onStartTimer} onStop={onStopTimer} lite={liteIcons} />
          </span>
          <span
            className="min-w-0 flex-1 text-body font-medium leading-5 break-words text-[var(--color-fg)]"
            style={titleColor ? { color: titleColor } : undefined}
          >
            {highlightTerm(task.title, searchTerm)}
          </span>
        </div>
        {/* Footer: deadline on the left, the two durations bottom-RIGHT. Still
         *  in flow (so the measurement counts it and the box grows to fit), but
         *  `mt-auto` pushes it to the bottom whenever the box has room to spare. */}
        <div className="mt-auto flex items-center gap-2 text-micro leading-none text-[var(--color-fg-dim)] tabular-nums">
          {due && <span>{due}</span>}
          <span className="ml-auto">{metrics}</span>
        </div>
      </div>
      {showHandles && resizeHandles}
      {addChildBtn}
      {ports}
    </div>
  );
});

// ── Toolbar pieces ────────────────────────────────────────────────────────

/** Popover anchored under the toolbar's Palette button. Wraps the shared
 *  colour-scheme controls with the graph's own positioning + click-away; each
 *  change patches `appPrefs.graph`, and Unify copies it onto the table. */
function PalettePopover({
  scheme,
  onChange,
  onUnify,
  onClose,
}: {
  scheme: GraphPrefs;
  onChange: (patch: Partial<GraphPrefs>) => void;
  onUnify: () => void;
  onClose: () => void;
}) {
  // Click-away to close — easy escape valve next to a draggable canvas.
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      const target = e.target as Element | null;
      // Ignore the toolbar toggle itself (same re-open trap as DisplayPopover).
      if (!target?.closest('[data-graph-palette]') && !target?.closest('[data-graph-palette-btn]'))
        onClose();
    };
    // Defer registration past the same-click that opened us.
    const id = window.setTimeout(() => window.addEventListener('mousedown', handler), 0);
    return () => {
      window.clearTimeout(id);
      window.removeEventListener('mousedown', handler);
    };
  }, [onClose]);

  return (
    <div
      data-graph-palette
      className="absolute left-3 z-20 mt-1 max-h-[calc(100%-4rem)] w-56 overflow-y-auto rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-elev)] p-3 shadow-lg text-label"
      style={{ top: 48 }}
    >
      <ColorSchemePalette scheme={scheme} onChange={onChange} onUnify={onUnify} />
    </div>
  );
}

/** Collapses the graph's display overlays (precedence arrows + debug envelope
 *  boxes) into one popover so the toolbar keeps a single 👁 button instead of
 *  two bulky labelled toggles side by side. */
function DisplayPopover({
  showPrecedes,
  showEnvelopes,
  onTogglePrecedes,
  onToggleEnvelopes,
  onClose,
}: {
  showPrecedes: boolean;
  showEnvelopes: boolean;
  onTogglePrecedes: () => void;
  onToggleEnvelopes: () => void;
  onClose: () => void;
}) {
  const t = useT();
  // Click-away / Esc to close — same escape valve as PalettePopover.
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const target = e.target as Element | null;
      // Ignore the toolbar toggle itself — otherwise this mousedown closes the
      // popover and the button's click immediately re-opens it (looks stuck).
      if (!target?.closest('[data-graph-display]') && !target?.closest('[data-graph-display-btn]'))
        onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const id = window.setTimeout(() => window.addEventListener('mousedown', onDown), 0);
    window.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(id);
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const Row = ({ on, onToggle, label }: { on: boolean; onToggle: () => void; label: string }) => (
    <button
      onClick={onToggle}
      className="flex w-full items-center gap-2 rounded px-1.5 py-1 text-left text-label text-[var(--color-fg)] transition-colors hover:bg-[var(--color-bg-hover)]"
    >
      <span
        className={clsx(
          'flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[3px] border transition-colors',
          on
            ? 'border-[var(--color-accent-fill)] bg-[var(--color-accent-fill)] text-[var(--color-on-accent)]'
            : 'border-[var(--color-border)]',
        )}
      >
        {on && <Check size={ICON.xs} strokeWidth={3} />}
      </span>
      <svg width="14" height="6" viewBox="0 0 14 6" className="shrink-0">
        <line x1="0" y1="3" x2="14" y2="3" stroke="var(--color-accent)" strokeWidth="1.5" strokeDasharray="3 2" />
      </svg>
      <span className={clsx(!on && 'text-[var(--color-fg-dim)]')}>{label}</span>
    </button>
  );

  return (
    <div
      data-graph-display
      className="absolute left-3 z-20 mt-1 w-52 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-elev)] p-1.5 shadow-lg"
      style={{ top: 48 }}
    >
      <div className="px-1.5 pb-1 pt-0.5 text-micro text-[var(--color-fg-dim)]">
        {t('graph.display')}
      </div>
      <Row on={showPrecedes} onToggle={onTogglePrecedes} label={t('graph.display.precedes')} />
      <Row on={showEnvelopes} onToggle={onToggleEnvelopes} label={t('graph.display.envelopes')} />
    </div>
  );
}

function ZoomBtns({
  setTransform,
  viewport,
  locked,
  zoomK,
  labelRef,
  minZoom,
  onReset,
}: {
  setTransform: React.Dispatch<React.SetStateAction<{ x: number; y: number; k: number }>>;
  viewport: { width: number; height: number };
  locked: boolean;
  /** Current zoom factor, e.g. 1 = 100%. */
  zoomK: number;
  /** The % readout, which the canvas also writes live mid-gesture (when React
   *  deliberately isn't rendering). */
  labelRef: React.Ref<HTMLSpanElement>;
  /** Dynamic zoom-out floor — small enough to fit the whole graph when it's
   *  too wide for the 0.2 baseline. */
  minZoom: number;
  /** Snap back to 100% (centred on the viewport). */
  onReset: () => void;
}) {
  const t = useT();
  const zoomAt = (factor: number) => {
    if (locked) return;
    const cx = viewport.width / 2;
    const cy = viewport.height / 2;
    setTransform((tr) => {
      const nextK = Math.max(minZoom, Math.min(MAX_ZOOM, tr.k * factor));
      const ratio = nextK / tr.k;
      return { x: cx - (cx - tr.x) * ratio, y: cy - (cy - tr.y) * ratio, k: nextK };
    });
  };
  const btnCls =
    'p-1.5 rounded text-[var(--color-fg-dim)] hover:text-[var(--color-fg)] hover:bg-[var(--color-bg-hover)] disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-[var(--color-fg-dim)] disabled:cursor-not-allowed';
  return (
    <div className="inline-flex items-center rounded-md border border-[var(--color-border)] bg-[var(--color-bg)] p-0.5">
      <button
        onClick={() => zoomAt(0.85)}
        disabled={locked}
        className={btnCls}
        {...tip(t('graph.zoomOut'))}
      >
        <Minus size={ICON.sm} />
      </button>
      <button
        onClick={onReset}
        disabled={locked}
        className="min-w-[2.5rem] px-1 py-0.5 rounded text-micro tabular-nums text-[var(--color-fg-dim)] hover:text-[var(--color-fg)] hover:bg-[var(--color-bg-hover)] disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-[var(--color-fg-dim)] disabled:cursor-not-allowed"
        {...tip(t('graph.zoomReset'))}
      >
        <span ref={labelRef}>{`${Math.round(zoomK * 100)}%`}</span>
      </button>
      <button
        onClick={() => zoomAt(1.18)}
        disabled={locked}
        className={btnCls}
        {...tip(t('graph.zoomIn'))}
      >
        <Plus size={ICON.sm} />
      </button>
    </div>
  );
}

