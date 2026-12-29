import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  addDays,
  addWeeks,
  endOfMonth,
  endOfWeek,
  format,
  startOfDay,
  startOfMonth,
  startOfWeek,
  subDays,
  subWeeks,
} from 'date-fns';
import { dayIndexIn, fromDayKey, localMinuteOfDay, weeksBetween } from '@/lib/calendarDays';
import { CalendarClock, ChevronDown, ChevronLeft, ChevronRight, GripVertical, Loader2, Plus, Settings2, Sparkles, Trash2 } from 'lucide-react';
import clsx from 'clsx';
import { nanoid } from 'nanoid';
import ReactMarkdown from 'react-markdown';
import { MarkdownLink } from '@/components/MarkdownLink';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { normaliseDisplayMath } from '@/lib/markdownMath';
import type {
  JournalEntry,
  ManualGame,
  SessionResult,
  SessionVerdictValue,
  Task,
  TimeBlock,
  TokenUsageRecord,
} from '@/types/domain';
import { STATUS_DONE } from '@/types/domain';
import type { AnalyticsPrefs, AppPrefs, RankPrefs } from '@/types/prefs';
import { store } from '@/db';
import { descendantsOf, isGoalTask, rollupSum, type TaskTreeIndex } from '@/lib/taskTree';
import { useNow } from '@/hooks/useNow';
import { useDateFmt, useT } from '@/lib/i18n';
import { useTaskTypes } from '@/hooks/useTaskTypes';
import { useTaskStatuses } from '@/hooks/useTaskStatuses';
import { useAppPrefs } from '@/hooks/useAppPrefs';
import { featuresOf, type FeatureKey } from '@/lib/modules';
import { openSettings } from '@/lib/openSettings';
import {
  TINT_CAP,
  blockTintAlpha,
  intensityRangeOf,
  resolveTitleColor,
  solidTint,
} from '@/lib/colorScheme';
import { useJournals } from '@/hooks/useJournals';
import { useSessionResults } from '@/hooks/useSessionResults';
import { useAllSessionKda, type KdaCounts, type KdaField } from '@/hooks/useSessionKda';
import { useManualGames } from '@/hooks/useManualGames';
import { DateTimePicker } from '../ui/DateTimePicker';
import {
  groupIntoSessions,
  sessionGoalBreakdown,
  type SessionGoalGroup,
} from '@/lib/sessions';
import { SessionTree } from '../ui/SessionTree';
import { RankEmblem } from '../ui/RankEmblem';
import { Tooltip } from '../ui/Tooltip';
import {
  DEFAULT_RANK_CONFIG,
  LP_PER_DIVISION,
  TIERS,
  classifySession,
  computeLadder,
  describeRank,
  ladderGridLines,
  type LadderGame,
  type RankConfig,
  type RankPosition,
  type SessionKind,
} from '@/lib/rank';
import { aiProvider } from '@/lib/ai';
import { aiErrorText } from '@/lib/ai/errors';
import { useAiSource } from '@/lib/ai/source';
import { proposeGoalFeasibility } from '@/lib/agent/feasibility';
import { proposeDeadlineShift } from '@/lib/agent/deadlineShift';
import { applyChangeSet, type ChangeOp } from '@/lib/agent/changeset';
import { Modal } from '../ui/Modal';
import { ChangeSetReview } from '../agent/ChangeSetReview';
import { formatDurationMs } from '@/lib/duration';
import { computeDailyPace, paceSegmentLabel } from '@/lib/dailySchedule';
import { PacePlanEditorModal } from '../analytics/PacePlanEditor';
import {
  accuracyByMonth,
  computeAccelerationByType,
  ratioQuantiles,
  type TypeAcceleration,
} from '@/lib/estimateStats';
import { formatTokens } from '@/lib/ai/provider';
import { PieChart, type PieSlice } from '../ui/PieChart';
import { ColorSchemePalette } from '../ui/ColorSchemePalette';
import { tip } from '@/components/ui/tip';
import { persistDisposable, persistPersisted } from '@/lib/persistedPrefs';

/**
 * Daily analytics dashboard, Notion-style.
 *
 * Each section is an independently re-orderable "block" — the user can drag
 * a block's `⋮⋮` handle to a new slot, click `+` between blocks to insert
 * one of the available block kinds, and click `⋮⋮` to swap a block's
 * variant (e.g. flip "Today's tasks" from list to pie chart) or delete it.
 *
 * Persisted layout lives in localStorage under `certain.analyticsBlocks.v2`;
 * deleting all blocks falls back to the out-of-the-box layout so the user can
 * never lock themselves into a blank page.
 *
 * Deleting a block STICKS. Forward-fill (surfacing a newly-shipped block kind
 * to existing users) is gated on a persisted "seen kinds" set
 * (`certain.analyticsKnownKinds.v1`) so it can tell "you never had this" from
 * "you deleted this" — a block the user removed is never resurrected on
 * reload. It's their dashboard; they decide what shows (a deleted block is
 * re-addable any time from the `+` insert menu).
 */

// ── Block types ─────────────────────────────────────────────────────────

type BlockKind =
  | 'paceCards'
  | 'typeBreakdown'
  | 'goalBreakdown'
  | 'todayTasks'
  | 'timeHistory'
  | 'completionHistory'
  | 'schedule'
  | 'journal'
  | 'goals'
  | 'paceTrend'
  | 'accuracyTrend'
  | 'tokenUsage'
  | 'rankClimb';
type BreakdownVariant = 'bar' | 'pie';
type TasksVariant = 'list' | 'pie';
/** `timeHistory` groups each day's tracked time by task type (semantic colours,
 *  the default), by the root goal it rolls up to, or by the leaf task. */
type HistoryGroup = 'type' | 'task' | 'goal';
/** `completionHistory` either lists every finished task or only the goals. */
type CompletionFilter = 'all' | 'goals';
/** How much time one page of the completion block covers. Mirrors the history
 *  charts' span presets — "what did I finish" is worth asking per day, per week
 *  and per month, and the answer reads differently at each. */
type CompletionScale = 'day' | 'week' | 'month';

interface AnalyticsBlock {
  id: string;
  kind: BlockKind;
  /** For `typeBreakdown` and `goalBreakdown` blocks (both bar / pie). */
  breakdownVariant?: BreakdownVariant;
  /** For `todayTasks` blocks. */
  tasksVariant?: TasksVariant;
  /** For `timeHistory` blocks. */
  historyGroup?: HistoryGroup;
  /** For `timeHistory` blocks — how many days one window spans (7/14/30/90).
   *  Persisted; the back/forward paging within a window is transient state. */
  historyWindow?: number;
  /** For `timeHistory` blocks — how many series get their OWN colour before the
   *  rest merge into the muted "other" bucket. `0` means "no cap, colour every
   *  one" (JSON can't carry Infinity). Persisted, because how much detail you
   *  want out of this chart is a standing preference, not a per-visit whim. */
  historySeriesN?: number;
  /** For `completionHistory` blocks. */
  completionFilter?: CompletionFilter;
  /** For `completionHistory` blocks — day / week / month per page. Persisted;
   *  which bucket you're paged to is transient state. */
  completionScale?: CompletionScale;
  /** For `rankClimb` blocks — how many rated games one page of the LP curve
   *  shows. Persisted (how much of your climb you like to see at once is a
   *  standing preference); which page you're on is transient. */
  rankWindow?: number;
  /** For `rankClimb` blocks — day / week / month per page of the "awaiting a
   *  verdict" queue. Persisted; which bucket you're paged to is transient. */
  rankPendingScale?: CompletionScale;
  /** For `rankClimb` blocks — how many weeks the activity grid covers. */
  rankActivityWeeks?: number;
}

/** A COLUMN is a vertical stack of one or more blocks that share one slice of a
 *  row's width. `weight` is the column's flex-grow share among its row's
 *  columns (default 1); only ratios matter, so a lone column fills its row.
 *  A single-block column behaves exactly like the old "one block per column" —
 *  the one-to-many (a column holding several stacked blocks) is the new bit. */
interface AnalyticsColumn {
  id: string;
  weight?: number;
  blocks: AnalyticsBlock[];
}

/** Make a fresh column wrapping `blocks` (used by inserts / drag relocation). */
function mkColumn(blocks: AnalyticsBlock[], weight?: number): AnalyticsColumn {
  return { id: `col-${nanoid(6)}`, ...(weight !== undefined ? { weight } : {}), blocks };
}

/** FALLBACK hues for the dashboard's charts, cycled by the mark's rank. ONLY
 *  reached where the scheme can't produce a semantic hue: `blockColor: 'mono'`
 *  (the user asked for no semantic colour — this is the pre-2026-08 look, kept
 *  reachable so nothing is lost), or a task whose type / status option was
 *  deleted. Chosen to read clearly in both themes.
 *
 *  The DEFAULT is not this: every mark is painted in its task's own type (or
 *  status) colour, tinted by how much time that task holds — same colour
 *  language as the graph/table/calendar, so "amber = Forge" means one thing
 *  app-wide. See `taskChartColor`. */
const FALLBACK_PALETTE = [
  '#d9930b', // amber (app accent family)
  '#3b82f6', // blue
  '#16a34a', // green
  '#e11d48', // rose
  '#8b5cf6', // violet
  '#0d9488', // teal
  '#ea580c', // orange
  '#db2777', // pink
];

/** The three colours one TASK contributes to a chart mark (a goal is just a
 *  parentless task — X1 — so goal marks and task marks use the same recipe):
 *   - `hue`  — the task's semantic colour at full strength (type / status
 *              option colour). Used for the mark's OUTLINE and its legend
 *              label, so the type stays legible however faint the fill is.
 *   - `fill` — that hue flattened onto the surface at a depth-derived alpha:
 *              the heaviest task is deepest, the lightest faintest. This is
 *              what tells two tasks of the SAME type apart.
 *   - `title` — legend-label colour, driven by the scheme's independent
 *              `titleColor` axis (undefined = plain foreground).
 *  Solid (not translucent) because SVG `fill` can't take a gradient stack. */
interface ChartMarkColor {
  hue: string;
  fill: string;
  title: string | undefined;
}

/**
 * Resolve one task's chart colours under the analytics colour scheme. Every
 * mark in this dashboard that stands for a task or a goal goes through here —
 * that's the guarantee that nothing invents its own palette again.
 *
 * `depthMs` is the task's LIFETIME tracked time — its whole subtree's actual
 * ms, all-time (`rollupSum` over `ownElapsedByTaskId`), NOT the slice the chart
 * happens to be showing. So depth is a property of the task itself: the same
 * everywhere in the dashboard, and it doesn't shuffle just because today went
 * differently or the history window was paged. It stands in for `elapsedMs`,
 * so `blockDepth: 'actual'` reads as "deeper = more of my life spent on this".
 * `range` is the observed min/max of that same total across the chart's other
 * marks (from `intensityRangeOf`), which is what makes the mapping dynamic
 * rather than a fixed absolute-hours cascade.
 *
 * `fallbackHue` is this mark's slot in `FALLBACK_PALETTE` — used when the
 * scheme asks for no semantic hue ('mono') or the option behind the hue is gone.
 */
function taskChartColor(
  task: Task,
  depthMs: number,
  /** The task's ROLLED-UP estimate in minutes — the depth metric when the
   *  scheme is `blockDepth: 'estimate'`. Own + every descendant, like
   *  `depthMs`. */
  depthEstimateMin: number,
  range: { min: number; max: number } | undefined,
  scheme: AnalyticsPrefs,
  typeColor: string | undefined,
  statusColor: string | undefined,
  fallbackHue: string,
): ChartMarkColor {
  const hue =
    scheme.blockColor === 'type'
      ? (typeColor ?? fallbackHue)
      : scheme.blockColor === 'status'
        ? (statusColor ?? fallbackHue)
        : fallbackHue;
  // 'off' / 'mono' both mean "don't modulate" — a chart mark has to stay
  // visible, so they paint at the band's top (full strength) rather than at
  // the floor a block would use.
  const alpha =
    scheme.blockDepth === 'off' || scheme.blockColor === 'mono'
      ? (scheme.depthMax ?? TINT_CAP)
      : (blockTintAlpha({ elapsedMs: depthMs, estimateMin: depthEstimateMin }, 0, scheme, range) ??
        TINT_CAP);
  return {
    hue,
    fill: solidTint(hue, alpha),
    title: resolveTitleColor(task, typeColor, scheme, statusColor),
  };
}

/** Build the `ChartMarkColor` for a whole chart in one call: `items` are the
 *  marks in draw order, each with its task and that task's lifetime ms. The
 *  depth range is taken across exactly these marks, so the band re-stretches to
 *  whoever is on screen. Callers pass their own lookups because the two option
 *  hooks live in the view component. `fallback` (optional) pins the mono/no-type
 *  hue to something stable — the goal charts pin it to the goal's slot in the
 *  goal list so a goal keeps one colour; charts without a stable identity fall
 *  back to draw rank. */
function chartMarkColors<T extends { task: Task; depthMs: number; fallback?: string }>(
  items: T[],
  scheme: AnalyticsPrefs,
  typeColorOf: (task: Task) => string | undefined,
  statusColorOf: (task: Task) => string | undefined,
  /** Rolled-up estimate (minutes) of a task — `lifetimeEstimateOf` in the view.
   *  Required, not optional: an estimate read off the task alone would be the
   *  own-only number and would silently reopen the bug S5 closed. */
  estimateMinOf: (task: Task) => number,
): (T & ChartMarkColor)[] {
  const range = intensityRangeOf(
    items.map((x) => ({ elapsedMs: x.depthMs, estimateMin: estimateMinOf(x.task) })),
    scheme,
  );
  return items.map((x, rank) => ({
    ...x,
    ...taskChartColor(
      x.task,
      x.depthMs,
      estimateMinOf(x.task),
      range,
      scheme,
      typeColorOf(x.task),
      statusColorOf(x.task),
      x.fallback ?? FALLBACK_PALETTE[rank % FALLBACK_PALETTE.length]!,
    ),
  }));
}

/** DEFAULT number of series a history chart colours individually; everything
 *  below the cut collapses into one muted "other" bucket so a first glance
 *  stays legible. NOT a hard limit (V2): the user can raise it from the chart's
 *  own control — or just click the "other" row — and every hidden series breaks
 *  out with its real colour. `0` in `historySeriesN` means "no cap at all". */
const HISTORY_TOP_N = 6;
/** Series-count presets for that control; `0` = 全部 / all, no cap. */
const HISTORY_SERIES_PRESETS = [6, 12, 24, 0];
const OTHER_COLOR = 'var(--color-fg-dim)';

/** A row is an ordered list of side-by-side COLUMNS; each column stacks one or
 *  more blocks vertically. A row of single-block columns is the original "blocks
 *  side by side" layout; a column with 2+ blocks is the one-to-many stack. */
type AnalyticsRow = AnalyticsColumn[];

/** Where a dragged block lands relative to a target block: left/right open a
 *  new column in the target's row; above/below stack into the target's column. */
type DropPosition = 'above' | 'below' | 'left' | 'right';

/** Sentinel drop-target id for the rail below every row: dropping there moves the
 *  block to a NEW full-width row at the very bottom. Not a real block id, so no
 *  block ever lights an indicator for it — the end rail draws its own. */
const END_DROP_ID = '__endOfDashboard__';

/** The feature a block belongs to (lib/modules.ts). While it is off the block is
 *  neither shown nor offered in the insert menu; its place is kept. Blocks not
 *  named here come with Analytics itself. */
const BLOCK_FEATURE: Partial<Record<BlockKind, FeatureKey>> = {
  rankClimb: 'game',
  paceCards: 'pace',
  paceTrend: 'pace',
  schedule: 'pace',
  accuracyTrend: 'estimate',
  typeBreakdown: 'timer',
  goalBreakdown: 'timer',
  timeHistory: 'timer',
  journal: 'journal',
  tokenUsage: 'usage',
};
const blockOffered = (kind: BlockKind, on: ReadonlySet<FeatureKey>) => !BLOCK_FEATURE[kind] || on.has(BLOCK_FEATURE[kind]);

const STORAGE_KEY = 'certain.analyticsBlocks.v3';
/** v2 = rows of blocks (one block per column). v1 = flat block array. Both are
 *  migrated on load so upgrading users keep their picked layout. */
const STORAGE_KEY_V2 = 'certain.analyticsBlocks.v2';
const STORAGE_KEY_V1 = 'certain.analyticsBlocks.v1';

/** Each default block is its own full-width row (a single single-block column). */
const col1 = (block: AnalyticsBlock): AnalyticsRow => [{ id: `col-${block.id}`, blocks: [block] }];
const DEFAULT_ROWS: AnalyticsRow[] = [
  // Goals first — they're the user's anchor "certain things". Everything
  // else in this view answers "how far am I from each goal?"
  col1({ id: 'goals-default', kind: 'goals' }),
  col1({ id: 'rankClimb-default', kind: 'rankClimb' }),
  col1({ id: 'pace-default', kind: 'paceCards' }),
  col1({ id: 'paceTrend-default', kind: 'paceTrend' }),
  col1({ id: 'accuracyTrend-default', kind: 'accuracyTrend' }),
  col1({ id: 'type-default', kind: 'typeBreakdown', breakdownVariant: 'bar' }),
  col1({ id: 'goalBreakdown-default', kind: 'goalBreakdown', breakdownVariant: 'bar' }),
  col1({ id: 'tasks-default', kind: 'todayTasks', tasksVariant: 'list' }),
  col1({ id: 'timeHistory-default', kind: 'timeHistory', historyGroup: 'type' }),
  col1({ id: 'completionHistory-default', kind: 'completionHistory', completionFilter: 'all' }),
  col1({ id: 'journal-default', kind: 'journal' }),
  col1({ id: 'schedule-default', kind: 'schedule' }),
  col1({ id: 'tokenUsage-default', kind: 'tokenUsage' }),
];

/** Drop `dragId` onto `targetId` per `position`, keeping invariants:
 *   - the dragged block is removed from its column first (empty columns and
 *     then empty rows are pruned, so we never carry a `[]`);
 *   - left/right → a new single-block column beside the target's column;
 *   - above/below → stacked into the target's own column.
 *  Structure is always edited on the "rows after the drag is removed" copy, so
 *  dropping a block back onto its own edge just re-places it harmlessly. */
function relocateBlock(
  rows: AnalyticsRow[],
  dragId: string,
  targetId: string,
  position: DropPosition,
): AnalyticsRow[] {
  let dragged: AnalyticsBlock | null = null;
  const stripped: AnalyticsRow[] = rows
    .map((row) =>
      row
        .map((col) => ({
          ...col,
          blocks: col.blocks.filter((b) => {
            if (b.id === dragId) {
              dragged = b;
              return false;
            }
            return true;
          }),
        }))
        .filter((col) => col.blocks.length > 0),
    )
    .filter((row) => row.length > 0);
  if (!dragged) return rows;

  // Locate the target block: which row, column, and stack index.
  let ri = -1;
  let ci = -1;
  let bi = -1;
  outer: for (let r = 0; r < stripped.length; r++) {
    for (let c = 0; c < stripped[r]!.length; c++) {
      const idx = stripped[r]![c]!.blocks.findIndex((b) => b.id === targetId);
      if (idx !== -1) {
        ri = r;
        ci = c;
        bi = idx;
        break outer;
      }
    }
  }
  if (ri === -1) return rows;

  if (position === 'above' || position === 'below') {
    const at = position === 'above' ? bi : bi + 1;
    return stripped.map((row, r) =>
      r !== ri
        ? row
        : row.map((col, c) =>
            c !== ci
              ? col
              : { ...col, blocks: [...col.blocks.slice(0, at), dragged!, ...col.blocks.slice(at)] },
          ),
    );
  }
  // left / right → a new column in the target's row.
  const at = position === 'left' ? ci : ci + 1;
  return stripped.map((row, r) =>
    r !== ri ? row : [...row.slice(0, at), mkColumn([dragged!]), ...row.slice(at)],
  );
}

/** Move `dragId` to a NEW full-width row appended after every existing row — the
 *  "dragged all the way to the bottom" gesture. Strips the block from its old
 *  spot first (pruning emptied columns/rows), exactly like `relocateBlock`, so
 *  dropping the last row's lone block here is a harmless no-op. */
function relocateToEnd(rows: AnalyticsRow[], dragId: string): AnalyticsRow[] {
  let dragged: AnalyticsBlock | null = null;
  const stripped: AnalyticsRow[] = rows
    .map((row) =>
      row
        .map((col) => ({
          ...col,
          blocks: col.blocks.filter((b) => {
            if (b.id === dragId) {
              dragged = b;
              return false;
            }
            return true;
          }),
        }))
        .filter((col) => col.blocks.length > 0),
    )
    .filter((row) => row.length > 0);
  if (!dragged) return rows;
  return [...stripped, [mkColumn([dragged!])]];
}

/** Insert one default block as its own full-width row just after the `goals`
 *  row (so the anchor keeps its top spot); no goals yet → prepend. `forwardFill`
 *  only. */
function ensureBlock(rows: AnalyticsRow[], kind: BlockKind, id: string): AnalyticsRow[] {
  const has = (b: AnalyticsBlock) => b.kind === kind;
  if (rows.some((row) => row.some((col) => col.blocks.some(has)))) return rows;
  const newRow: AnalyticsRow = [mkColumn([{ id, kind }])];
  const goalsIdx = rows.findIndex((row) =>
    row.some((col) => col.blocks.some((b) => b.kind === 'goals')),
  );
  if (goalsIdx === -1) return [newRow, ...rows];
  return [...rows.slice(0, goalsIdx + 1), newRow, ...rows.slice(goalsIdx + 1)];
}

/** Block kinds that forward-fill guards — a newly-shipped kind is surfaced to
 *  existing users so they notice it exists. Declared once so the "seen kinds"
 *  bookkeeping (below) and the fill loop can never drift apart. */
const FORWARD_FILL: ReadonlyArray<readonly [BlockKind, string]> = [
  ['goals', 'goals-default'],
  ['paceTrend', 'paceTrend-default'],
  ['accuracyTrend', 'accuracyTrend-default'],
  ['tokenUsage', 'tokenUsage-default'],
  ['goalBreakdown', 'goalBreakdown-default'],
  ['timeHistory', 'timeHistory-default'],
  ['completionHistory', 'completionHistory-default'],
  ['rankClimb', 'rankClimb-default'],
];

/** localStorage key: the set of block kinds the user has already been shown at
 *  least once. Forward-fill only surfaces kinds NOT in here, which is what lets
 *  it tell "you never had this block" (→ surface it) from "you deleted this
 *  block" (→ leave it gone). Without this, every guarded kind resurrected
 *  itself on reload — the user could never permanently hide it. */
const KNOWN_KINDS_KEY = 'certain.analyticsKnownKinds.v1';

function loadKnownKinds(): Set<string> | null {
  try {
    const raw = window.localStorage.getItem(KNOWN_KINDS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return new Set(parsed.filter((x) => typeof x === 'string'));
    }
  } catch {
    /* swallow */
  }
  return null;
}

/** Surface only never-seen guarded kinds, then remember every guarded kind as
 *  seen. First run (no seen-set yet) treats ALL guarded kinds as already-seen,
 *  so an existing user's prior deletions are respected — never resurrected. A
 *  genuinely new kind (added to FORWARD_FILL in a future release) isn't in the
 *  stored seen-set yet, so it still surfaces exactly once. */
function forwardFill(rows: AnalyticsRow[]): AnalyticsRow[] {
  const allKinds = FORWARD_FILL.map(([k]) => k);
  const seen = loadKnownKinds() ?? new Set<string>(allKinds);
  let out = rows;
  for (const [kind, id] of FORWARD_FILL) {
    if (!seen.has(kind)) out = ensureBlock(out, kind, id);
  }
  try {
    persistDisposable(KNOWN_KINDS_KEY, [...new Set([...seen, ...allKinds])]);
  } catch {
    /* swallow */
  }
  return out;
}

/** Block kinds that no longer exist. A saved layout may still hold one; it is
 *  dropped on load (with any column / row it leaves empty) rather than drawn
 *  as a blank slot. `idealMirror` — removed 2026-10-31 at the user's request:
 *  "当初设计的时候很不成熟，不如 WORK TIME 进度图". Its stored data
 *  (`certain.idealSelf.v1`) is left on disk untouched. */
const RETIRED_KINDS: ReadonlySet<string> = new Set(['idealMirror']);

function dropRetired(rows: AnalyticsRow[]): AnalyticsRow[] {
  return rows
    .map((row) =>
      row
        .map((col) => ({ ...col, blocks: col.blocks.filter((b) => !RETIRED_KINDS.has(b.kind)) }))
        .filter((col) => col.blocks.length > 0),
    )
    .filter((row) => row.length > 0);
}

/** v2 layout (rows of blocks) → v3 (rows of columns): each block becomes its
 *  own single-block column, and the block's old `weight` moves up to it. */
function migrateV2(rows2: unknown): AnalyticsRow[] | null {
  if (!Array.isArray(rows2)) return null;
  const out: AnalyticsRow[] = [];
  for (const row of rows2) {
    if (!Array.isArray(row) || row.length === 0) continue;
    out.push(
      row.map((raw) => {
        const { weight, ...block } = raw as AnalyticsBlock & { weight?: number };
        return {
          id: `col-${block.id ?? nanoid(6)}`,
          ...(typeof weight === 'number' ? { weight } : {}),
          blocks: [block as AnalyticsBlock],
        };
      }),
    );
  }
  return out.length ? out : null;
}

/**
 * Load the layout, and report whether the CURRENT-version key was understood.
 *
 * `ok: false` means a v3 blob exists but could not be read — the caller must
 * then refuse to persist, or the fallback layout would be written straight over
 * a layout we simply failed to parse. Falling through to v2/v1 or to the
 * defaults because v3 is genuinely ABSENT is a success: there is nothing to
 * lose, and refusing to write would mean the layout could never be saved.
 * (Same rule as lib/persistedPrefs.ts, which the prefs stores use.)
 */
function loadRows(): { rows: AnalyticsRow[]; ok: boolean } {
  let v3Raw: string | null = null;
  try {
    v3Raw = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return { rows: forwardFill(DEFAULT_ROWS), ok: false };
  }
  // v3: rows of columns. Shape check: parsed[0][0] is a column with `blocks`.
  if (v3Raw !== null) {
    try {
      const parsed = JSON.parse(v3Raw);
      if (
        Array.isArray(parsed) &&
        parsed.length > 0 &&
        Array.isArray(parsed[0]) &&
        parsed[0][0] &&
        Array.isArray(parsed[0][0].blocks)
      ) {
        return { rows: forwardFill(dropRetired(parsed as AnalyticsRow[])), ok: true };
      }
    } catch {
      /* fall through to the refusal below */
    }
    // A v3 blob we could not understand. Show defaults, touch nothing.
    // eslint-disable-next-line no-console
    console.error(
      `[CertAIn] could not read "${STORAGE_KEY}" — keeping it on disk and showing the default layout for this session.`,
    );
    return { rows: forwardFill(DEFAULT_ROWS), ok: false };
  }
  // v2: rows of blocks → migrate to columns.
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_V2);
    if (raw) {
      const migrated = migrateV2(JSON.parse(raw));
      if (migrated) return { rows: forwardFill(dropRetired(migrated)), ok: true };
    }
  } catch {
    /* swallow */
  }
  // v1: flat block array → each block its own full-width row.
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_V1);
    if (raw) {
      const parsed = JSON.parse(raw) as AnalyticsBlock[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        return { rows: forwardFill(dropRetired(parsed.map((b) => col1(b)))), ok: true };
      }
    }
  } catch {
    /* swallow */
  }
  // Brand-new user: ship the full default dashboard and record every guarded
  // kind as seen, so their first deletion sticks from the very next reload.
  return { rows: forwardFill(DEFAULT_ROWS), ok: true };
}

// ── View ────────────────────────────────────────────────────────────────

export function TaskAnalyticsView({
  tasks,
  blocks,
  index,
  ownElapsedByTaskId,
  onChange,
}: {
  tasks: Task[];
  blocks: TimeBlock[];
  index: TaskTreeIndex;
  /** Per-task own elapsed ms — drives per-type acceleration. Already
   *  computed centrally in App from `useTimeBlocks` so we avoid recomputing. */
  ownElapsedByTaskId: Map<string, number>;
  /** Reloads tasks after an edit / feasibility changeset commits. Goals are
   *  just parentless tasks (X1), so one task refresh covers everything. */
  onChange: () => Promise<void> | void;
}) {
  const t = useT();
  const { locale } = useDateFmt();
  const { byId: byTypeId } = useTaskTypes();
  const { byId: byStatusId } = useTaskStatuses();
  // The goal charts' colour scheme (hue source + depth source + depth band).
  // App-level and persisted like every other view's palette; edited from the
  // ⋮ menu of the chart blocks that use it.
  const { prefs: appPrefs } = useAppPrefs();
  const scheme = appPrefs.analytics;
  const { journals, remove: removeJournal } = useJournals();
  // Ranked-ladder verdicts. Loaded once here rather than inside the block so
  // two `rankClimb` blocks on one dashboard can't hold diverging copies.
  const {
    byId: sessionVerdicts,
    rate: rateSession,
    refresh: refreshSessionVerdicts,
  } = useSessionResults();
  // The user's own K/D/A per sitting, shown beside a session while they decide
  // win or loss. Evidence, never an input: no verdict is ever derived from it.
  const { byId: sessionKda, bump: bumpSessionKda } = useAllSessionKda();
  // Games added by hand (played away from the desk). Same reason as the
  // verdicts for loading them up here.
  const {
    games: manualGames,
    add: addManualGame,
    update: updateManualGame,
    remove: removeManualGame,
  } = useManualGames();
  const deleteManualGame = useCallback(
    async (id: string) => {
      // The store drops its verdict with it; re-read so the in-memory copy agrees.
      await removeManualGame(id);
      await refreshSessionVerdicts();
    },
    [removeManualGame, refreshSessionVerdicts],
  );
  const now = useNow(60_000);


  const dayStartMs = useMemo(() => startOfDay(now).getTime(), [now]);

  const pace = useMemo(
    () => computeDailyPace(blocks, now, dayStartMs, appPrefs.paceSegments),
    [blocks, now, dayStartMs, appPrefs.paceSegments],
  );

  // Per-type recent-vs-lifetime trend, fed both to the agent calibration
  // (via the local AI estimate path) and to the PaceTrendBlock UI here.
  const acceleration = useMemo(
    () => computeAccelerationByType({ allTasks: tasks, index, ownElapsedByTaskId }),
    [tasks, index, ownElapsedByTaskId],
  );

  const todayBlocks = useMemo(() => {
    const dayEndMs = addDays(dayStartMs, 1).getTime();
    return blocks
      .map((b) => {
        const start = Math.max(b.startedAt, dayStartMs);
        const end = Math.min(b.endedAt ?? now, Math.min(now, dayEndMs));
        return end > start ? { taskId: b.taskId, durMs: end - start } : null;
      })
      .filter((x): x is { taskId: string; durMs: number } => !!x);
  }, [blocks, dayStartMs, now]);

  const tasksById = useMemo(() => new Map(tasks.map((task) => [task.id, task])), [tasks]);

  // Goal-tasks (X1 目标即任务): a goal is DERIVED — any task without a
  // contains-parent. The target user files every subsumable task under a
  // bigger one, so the top level is exactly the "too big to have a parent"
  // stuff. Earliest deadline first; goals without a date sink to the end.
  const goalTasks = useMemo(
    () =>
      tasks
        .filter((task) => !index.parentOf.has(task.id))
        .sort((a, b) => (a.deadline ?? Infinity) - (b.deadline ?? Infinity)),
    [tasks, index],
  );

  // LIFETIME actual time of a task — its whole subtree, all-time (`rollupSum`
  // over the centrally-computed per-task own-elapsed). Every chart's colour
  // DEPTH metric: depth belongs to the task, not to whatever slice a chart is
  // showing, so it stays put as today fills in or a window is paged. Memoised
  // per id because several charts ask about the same handful of tasks; the
  // cache (and the function identity) resets only when the data behind it does.
  // See `taskChartColor`.
  const lifetimeElapsedOf = useMemo(() => {
    const cache = new Map<string, number>();
    return (taskId: string): number => {
      const hit = cache.get(taskId);
      if (hit !== undefined) return hit;
      const total = rollupSum(taskId, ownElapsedByTaskId, index);
      cache.set(taskId, total);
      return total;
    };
  }, [ownElapsedByTaskId, index]);

  // The estimate twin of `lifetimeElapsedOf`: a task's ROLLED-UP estimate (own
  // + every descendant), which is what `blockDepth: 'estimate'` has to read.
  // Without it a purely organisational parent — every minute of its work
  // estimated on its children — coloured as if it were the smallest thing on
  // the chart (`docs/relation-graph.md` S5; user, 2026-08-22).
  const lifetimeEstimateOf = useMemo(() => {
    const own = new Map<string, number>();
    for (const [, task] of tasksById) {
      if (task.estimateMinutes !== undefined) own.set(task.id, task.estimateMinutes);
    }
    const cache = new Map<string, number>();
    return (taskId: string): number => {
      const hit = cache.get(taskId);
      if (hit !== undefined) return hit;
      const total = rollupSum(taskId, own, index);
      cache.set(taskId, total);
      return total;
    };
  }, [tasksById, index]);

  const byType = useMemo(() => {
    const buckets = new Map<string, { typeId: string; durMs: number }>();
    for (const b of todayBlocks) {
      const task = tasksById.get(b.taskId);
      const typeId = task?.type ?? '__untyped__';
      const existing = buckets.get(typeId);
      if (existing) existing.durMs += b.durMs;
      else buckets.set(typeId, { typeId, durMs: b.durMs });
    }
    return Array.from(buckets.values()).sort((a, b) => b.durMs - a.durMs);
  }, [todayBlocks, tasksById]);

  // Today's time per TASK, biggest first — same colour recipe as every other
  // chart here (type hue, depth by the task's lifetime total), so two tasks of
  // one type don't come out as one indistinguishable blob in the pie.
  const byTask = useMemo(() => {
    const buckets = new Map<string, number>();
    for (const b of todayBlocks) {
      buckets.set(b.taskId, (buckets.get(b.taskId) ?? 0) + b.durMs);
    }
    const shown = Array.from(buckets.entries())
      .map(([taskId, durMs]) => ({ task: tasksById.get(taskId), durMs }))
      .filter((x): x is { task: Task; durMs: number } => !!x.task)
      .sort((a, b) => b.durMs - a.durMs)
      .map((x) => ({ ...x, depthMs: lifetimeElapsedOf(x.task.id) }));
    return chartMarkColors(
      shown,
      scheme,
      (tk) => byTypeId(tk.type)?.color,
      (tk) => byStatusId(tk.status)?.color,
      (tk) => lifetimeEstimateOf(tk.id),
    );
  }, [todayBlocks, tasksById, lifetimeElapsedOf, lifetimeEstimateOf, scheme, byTypeId, byStatusId]);

  // Today's time attributed to each GOAL (X1): a goal's scope is its whole
  // subtree, so every tracked task rolls its time up to the root (parentless)
  // ancestor. Only goals with tracked time today appear, biggest first.
  //
  // Colour follows the app-wide language instead of an arbitrary per-goal hue:
  // the goal's own TYPE (or status) colour picks the hue, and the goal's
  // LIFETIME tracked total picks the depth — dynamically, so the goal you've
  // sunk the most time into overall is the deepest, exactly like the graph's
  // blocks. Depth is deliberately NOT today's slice (that's the bar's width
  // already): it's a standing property of the goal, so a goal doesn't change
  // shade just because today went differently. That keeps two goals of the same
  // type tellable apart without lying about what colour means. See
  // `taskChartColor` / `lifetimeElapsedOf` / `FALLBACK_PALETTE`.
  const byGoal = useMemo(() => {
    // Walk containment parents up to the root goal. `seen` guards against a
    // cyclic contains chain (shouldn't happen, but never hang the render).
    const rootOf = (taskId: string): string => {
      let cur = taskId;
      const seen = new Set<string>();
      while (index.parentOf.has(cur) && !seen.has(cur)) {
        seen.add(cur);
        cur = index.parentOf.get(cur)!;
      }
      return cur;
    };
    const buckets = new Map<string, number>();
    for (const b of todayBlocks) {
      if (!tasksById.has(b.taskId)) continue;
      const root = rootOf(b.taskId);
      buckets.set(root, (buckets.get(root) ?? 0) + b.durMs);
    }
    const shown = goalTasks
      // Goal-list position (not draw rank) pins the mono/no-type fallback, so a
      // goal keeps ONE colour there however today's ranking shuffles.
      .map((g, i) => ({
        task: g,
        durMs: buckets.get(g.id) ?? 0,
        depthMs: lifetimeElapsedOf(g.id),
        fallback: FALLBACK_PALETTE[i % FALLBACK_PALETTE.length]!,
      }))
      .filter((x) => x.durMs > 0)
      .sort((a, b) => b.durMs - a.durMs);
    return chartMarkColors(
      shown,
      scheme,
      (tk) => byTypeId(tk.type)?.color,
      (tk) => byStatusId(tk.status)?.color,
      (tk) => lifetimeEstimateOf(tk.id),
    );
  }, [todayBlocks, index, tasksById, goalTasks, lifetimeElapsedOf, lifetimeEstimateOf, scheme, byTypeId, byStatusId]);

  const totalDurMs = todayBlocks.reduce((sum, b) => sum + b.durMs, 0);
  const workOnTrack = pace.workMin >= pace.expectedWorkMin - 1;
  const restOver = pace.restExcessMin > 1;

  // ── Block list state (persisted as rows of blocks) ────────────────────
  const [{ rows: initialRows, ok: layoutLoadOk }] = useState(loadRows);
  const [rows, setRows] = useState<AnalyticsRow[]>(initialRows);
  useEffect(() => {
    // Same interlock as the prefs stores: a layout that came from a FAILED read
    // is never written back over the stored one.
    persistPersisted(STORAGE_KEY, rows, layoutLoadOk);
  }, [rows, layoutLoadOk]);

  const updateBlock = (id: string, patch: Partial<AnalyticsBlock>) =>
    setRows((prev) =>
      prev.map((row) =>
        row.map((col) => ({
          ...col,
          blocks: col.blocks.map((b) => (b.id === id ? { ...b, ...patch } : b)),
        })),
      ),
    );

  // Remove a block, then prune any column it emptied and any row that emptied.
  const deleteBlock = (id: string) =>
    setRows((prev) =>
      prev
        .map((row) =>
          row
            .map((col) => ({ ...col, blocks: col.blocks.filter((b) => b.id !== id) }))
            .filter((col) => col.blocks.length > 0),
        )
        .filter((row) => row.length > 0),
    );

  const insertBlockAfter = (kind: BlockKind, afterId: string | null) => {
    const fresh: AnalyticsBlock = {
      id: nanoid(),
      kind,
      ...(kind === 'typeBreakdown' || kind === 'goalBreakdown'
        ? { breakdownVariant: 'bar' as const }
        : {}),
      ...(kind === 'todayTasks' ? { tasksVariant: 'list' as const } : {}),
      ...(kind === 'timeHistory' ? { historyGroup: 'type' as const } : {}),
      ...(kind === 'completionHistory' ? { completionFilter: 'all' as const } : {}),
    };
    // A newly-inserted block always starts as its own full-width row.
    setRows((prev) => {
      if (afterId === null) return [col1(fresh), ...prev];
      const rowIdx = prev.findIndex((row) =>
        row.some((col) => col.blocks.some((b) => b.id === afterId)),
      );
      if (rowIdx === -1) return [...prev, col1(fresh)];
      return [...prev.slice(0, rowIdx + 1), col1(fresh), ...prev.slice(rowIdx + 1)];
    });
  };

  // Drag-and-drop reorder: drop position can be above, below, left, or
  // right of a target block. Above/below moves the block into a new row;
  // left/right merges it into the target's row.
  //
  // The "commit" used to fire from `onDrop` on the target Block, but in
  // practice the drop event was sometimes silently skipped when the
  // release happened a pixel or two past the block's geometry (cursor
  // outside the drop zone at the exact moment of mouseup). `onDragEnd`
  // on the source fires unconditionally and runs *after* `onDrop`, so we
  // use it as the single source of truth: if `dropTarget` is still set
  // when dragend fires, perform the relocate. If a prior `onDrop`
  // already committed the move, `dropTarget` would have been cleared
  // there first — so this is idempotent.
  const [dragId, setDragId] = useState<string | null>(null);
  // The block whose ⋮⋮ menu is open — highlighted as "selected" so the user
  // sees which block their action targets. Lives here (not in the block) so the
  // gutter's controls and the block frame, which are siblings, can share it.
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string; pos: DropPosition } | null>(null);
  const commitDrop = () => {
    if (!dragId || !dropTarget || dragId === dropTarget.id) {
      setDragId(null);
      setDropTarget(null);
      return;
    }
    setRows((prev) =>
      dropTarget.id === END_DROP_ID
        ? relocateToEnd(prev, dragId)
        : relocateBlock(prev, dragId, dropTarget.id, dropTarget.pos),
    );
    setDragId(null);
    setDropTarget(null);
  };

  // Edge auto-scroll while dragging a block by its ⋮⋮ handle: native HTML5
  // drag-and-drop doesn't scroll the container, so a block near a viewport
  // edge can't be dropped next to one that's currently off-screen. When the
  // cursor enters the top/bottom band during a drag, a timer scrolls that way
  // — speed ramps up the deeper into the band. Driven by `setInterval`, NOT
  // `requestAnimationFrame`: rAF is paused during a native drag (and whenever
  // the tab isn't compositing), whereas timers keep firing. `dragover` only
  // fires on cursor movement, so the timer (not the event) drives each step;
  // holding the cursor still in the band keeps scrolling until an end, and
  // moving back out of the band fires a `dragover` that disarms it.
  const scrollRef = useRef<HTMLDivElement>(null);
  const [pageWidth, setPageWidth] = useState(Infinity);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => setPageWidth(el.clientWidth - 40);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const autoScroll = useRef<{ timer: number; dir: number; speed: number }>({
    timer: 0,
    dir: 0,
    speed: 0,
  });
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !dragId) return;
    const BAND = 64; // px from each edge that arms scrolling
    const MAX_SPEED = 16; // px per tick at the very edge
    const s = autoScroll.current;
    const stop = () => {
      if (s.timer) clearInterval(s.timer);
      s.timer = 0;
      s.dir = 0;
    };
    const onDragOver = (e: DragEvent) => {
      const rect = el.getBoundingClientRect();
      const topDist = e.clientY - rect.top;
      const botDist = rect.bottom - e.clientY;
      let dir = 0;
      let depth = 0;
      if (topDist < BAND) {
        dir = -1;
        depth = (BAND - topDist) / BAND;
      } else if (botDist < BAND) {
        dir = 1;
        depth = (BAND - botDist) / BAND;
      }
      if (dir === 0) {
        stop();
        return;
      }
      s.dir = dir;
      s.speed = Math.max(2, Math.min(MAX_SPEED, MAX_SPEED * depth));
      if (!s.timer) {
        s.timer = window.setInterval(() => {
          if (!s.dir) {
            stop();
            return;
          }
          const before = el.scrollTop;
          el.scrollTop = before + s.dir * s.speed;
          if (el.scrollTop === before) stop(); // reached an end
        }, 16);
      }
    };
    el.addEventListener('dragover', onDragOver);
    return () => {
      el.removeEventListener('dragover', onDragOver);
      stop();
    };
  }, [dragId]);

  // pl-8 reserves the left gutter the block controls (+ / ⋮⋮) overflow into:
  // `BlockControls` sits `right-full w-6` (24px) flush to a block's left, and
  // column 0's strip lands here in the page margin. Full-width dropped the old
  // `mx-auto` slack that used to house it, so the padding now does — without it
  // `overflow-auto` clips the plus and grip off column 0.
  // Blocks of a feature that is off are hidden but stay in the saved layout, so
  // switching it back on restores them exactly where they were. Edits below
  // address blocks by id, so they work the same on the filtered rows.
  const on = featuresOf(appPrefs);
  const visibleRows = rows
    .map((row) =>
      row.map((col) => ({ ...col, blocks: col.blocks.filter((b) => blockOffered(b.kind, on)) })).filter((col) => col.blocks.length > 0),
    )
    .filter((row) => row.length > 0);

  return (
    <div ref={scrollRef} className="h-full overflow-auto py-4 pl-8 pr-2">
      <div className="flex min-h-full flex-col">
        <div className="space-y-1">
          {/* Insert-at-top affordance */}
          <BlockInsertGap onInsert={(kind) => insertBlockAfter(kind, null)} />

        {visibleRows.map((row) => {
          // Too little room for this many columns: one under the other, until
          // there is room again. The saved widths are left alone.
          const stacked = pageWidth < row.length * COL_READABLE_PX + (row.length - 1) * GUTTER_W;
          return (
          <div key={row.map((c) => c.id).join('-')} className={clsx('group/row', stacked ? 'space-y-1' : 'flex items-stretch')}>
            {row.map((col, ci) => (
              <Fragment key={col.id}>
                {/* Column divider — a resize handle between two columns. Sits in
                 *  the neutral gutter that also catches the right column's block
                 *  controls (which overflow left into it). None before column 0. */}
                {ci > 0 && !stacked && (
                  <RowGutter
                    leftWeight={row[ci - 1]!.weight ?? 1}
                    rightWeight={col.weight ?? 1}
                    onCommit={(left, right) =>
                      setRows((prev) =>
                        prev.map((r) =>
                          r.map((c) =>
                            c.id === row[ci - 1]!.id
                              ? { ...c, weight: left }
                              : c.id === col.id
                                ? { ...c, weight: right }
                                : c,
                          ),
                        ),
                      )
                    }
                  />
                )}
                {/* Column: a vertical stack of blocks sharing this width slice. */}
                <div
                  className="flex min-w-0 flex-col gap-1"
                  style={{ flexGrow: col.weight ?? 1, flexBasis: 0, flexShrink: 1 }}
                >
                  {col.blocks.map((blk) => (
                    <div key={blk.id} className="group/block relative">
                      <BlockControls
                        block={blk}
                        onInsertAfter={(kind) => insertBlockAfter(kind, blk.id)}
                        onDragStart={() => setDragId(blk.id)}
                        onDragEnd={commitDrop}
                        onUpdate={(patch) => updateBlock(blk.id, patch)}
                        onDelete={() => deleteBlock(blk.id)}
                        onSelect={(sel) =>
                          setSelectedId((cur) => (sel ? blk.id : cur === blk.id ? null : cur))
                        }
                      />
                      <Block
                        isDragging={dragId === blk.id}
                        isSelected={selectedId === blk.id}
                        dropTarget={dropTarget?.id === blk.id ? dropTarget.pos : null}
                        onDragOver={(pos) => setDropTarget({ id: blk.id, pos })}
                        onDrop={commitDrop}
                        render={() =>
                          renderBlock(blk, {
                            t,
                            locale,
                            byTypeId,
                            pace,
                            byType,
                            byTask,
                            byGoal,
                            scheme,
                            byStatusId,
                            lifetimeElapsedOf,
                            lifetimeEstimateOf,
                            weekStartsOn: appPrefs.weekStartsOn,
                            blocks,
                            dailyHours: appPrefs.stackTuning.dailyHours,
                            tasksById,
                            totalDurMs,
                            workOnTrack,
                            restOver,
                            now,
                            dayStartMs,
                            journals,
                            onDeleteJournal: removeJournal,
                            goalTasks,
                            tasks,
                            index,
                            onChange,
                            acceleration,
                            sessionVerdicts,
                            sessionKda,
                            onBumpSessionKda: bumpSessionKda,
                            onRateSession: rateSession,
                            manualGames,
                            onAddManualGame: addManualGame,
                            onUpdateManualGame: updateManualGame,
                            onDeleteManualGame: deleteManualGame,
                            rankPrefs: appPrefs.rank,
                          }, (patch) => updateBlock(blk.id, patch))
                        }
                      />
                    </div>
                  ))}
                </div>
              </Fragment>
            ))}
          </div>
          );
        })}
        </div>
        {/* End-of-dashboard drop rail: fills the rest of the viewport so a block
            dragged to the very bottom always has a landing zone — a new full-width
            row. Reactive only while a drag is in progress; inert otherwise. */}
        <div
          className="relative min-h-[3rem] flex-1"
          onDragEnter={(e) => e.preventDefault()}
          onDragOver={(e) => {
            if (!dragId) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            setDropTarget({ id: END_DROP_ID, pos: 'below' });
          }}
          onDrop={(e) => {
            e.preventDefault();
            commitDrop();
          }}
        >
          {dropTarget?.id === END_DROP_ID && (
            <div className="pointer-events-none absolute inset-x-0 top-1 z-10 h-0.5 rounded-full bg-[var(--color-accent)]" />
          )}
        </div>
      </div>
    </div>
  );
}

/** Width of the neutral resize zone between two columns. Also the space the
 *  right column's per-block `+ ⋮⋮` controls overflow left into. */
const GUTTER_W = 60;
/** A column can't be shrunk below this — keeps a block readable, never 0. */
const GUTTER_MIN_COL_PX = 140;
/** What a block needs to be read whole. Dragged narrower, it scrolls sideways
 *  inside its column; a row without this much for each column stacks them. */
const COL_READABLE_PX = 240;

// ── Row gutter — the neutral resize zone between two columns ────────────────
// Rendered only BETWEEN columns; belongs to neither. A plain pointer drag (NOT
// native DnD, which is reserved for block reordering) re-shares width within
// the pair it sits between — combined weight held constant → combined pixel
// span fixed → columns outside never move — writing flex-grow straight to the
// two sibling column DOM nodes for smooth feedback, committing the ratio to
// state on release. Double-click resets the pair to equal. The right column's
// block controls overflow left into this same zone (they live on the blocks).
function RowGutter({
  leftWeight,
  rightWeight,
  onCommit,
}: {
  leftWeight: number;
  rightWeight: number;
  onCommit: (left: number, right: number) => void;
}) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{
    startX: number;
    leftEl: HTMLElement;
    rightEl: HTMLElement;
    leftW0: number;
    pairPx: number;
    sumW: number;
    left: number;
    right: number;
  } | null>(null);

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const el = ref.current!;
    const leftEl = el.previousElementSibling as HTMLElement | null;
    const rightEl = el.nextElementSibling as HTMLElement | null;
    if (!leftEl || !rightEl) return;
    const leftW0 = leftEl.getBoundingClientRect().width;
    const rightW0 = rightEl.getBoundingClientRect().width;
    drag.current = {
      startX: e.clientX,
      leftEl,
      rightEl,
      leftW0,
      pairPx: leftW0 + rightW0,
      sumW: leftWeight + rightWeight,
      left: leftWeight,
      right: rightWeight,
    };
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      /* stale pointerId — drag still works while the cursor stays on the bar */
    }
    setDragging(true);
    e.preventDefault();
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const maxLeftW = d.pairPx - GUTTER_MIN_COL_PX;
    const newLeftW = Math.max(
      GUTTER_MIN_COL_PX,
      Math.min(maxLeftW, d.leftW0 + (e.clientX - d.startX)),
    );
    const left = (d.sumW * newLeftW) / d.pairPx;
    const right = d.sumW - left;
    d.left = left;
    d.right = right;
    d.leftEl.style.flexGrow = String(left);
    d.rightEl.style.flexGrow = String(right);
  };

  const end = (e: React.PointerEvent) => {
    setDragging(false);
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    try {
      ref.current!.releasePointerCapture(e.pointerId);
    } catch {
      /* pointer already released */
    }
    onCommit(d.left, d.right);
  };

  return (
    <div
      ref={ref}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={() => onCommit(1, 1)}
      className="relative flex shrink-0 cursor-col-resize self-stretch"
      style={{ width: GUTTER_W, touchAction: 'none' }}
      {...tip(t('analytics.block.resize'))}
    >
      {/* Divider line: centred in the band, thick rounded bar, inset top &
          bottom so its top clears a block's +/⋮⋮ controls. Hidden until the row
          is hovered; accent while dragging. */}
      <div
        className={clsx(
          'pointer-events-none absolute inset-y-8 left-1/2 w-1 -translate-x-1/2 rounded-full transition-colors',
          dragging
            ? 'bg-[var(--color-accent)]'
            : 'bg-transparent group-hover/row:bg-[var(--color-border)]',
        )}
      />
    </div>
  );
}

// ── Block controls — the + / ⋮⋮ for one block, lives in that block's gutter ──
// Extracted so every block (leftmost in the margin, others in the inter-block
// gutter) gets the identical control, with no per-position special-casing. The
// wrapper is pointer-events-none so the gutter's resize grab shows through the
// gaps; only the buttons/menu themselves are interactive, and they stop
// pointer propagation so a click never starts a resize. Hidden until the row is
// hovered, but forced visible while a menu is open.
function BlockControls({
  block,
  onInsertAfter,
  onDragStart,
  onDragEnd,
  onUpdate,
  onDelete,
  onSelect,
}: {
  block: AnalyticsBlock;
  onInsertAfter: (kind: BlockKind) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  onUpdate: (patch: Partial<AnalyticsBlock>) => void;
  onDelete: () => void;
  /** Called when this block becomes/ceases the "selected" one (its ⋮⋮ options
   *  menu open). Lets the parent tint the block frame. */
  onSelect: (selected: boolean) => void;
}) {
  const t = useT();
  const [menuOpen, setMenuOpen] = useState<'insert' | 'options' | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!menuOpen) return;
    const handler = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(null);
    };
    const tid = window.setTimeout(() => window.addEventListener('mousedown', handler), 0);
    return () => {
      window.clearTimeout(tid);
      window.removeEventListener('mousedown', handler);
    };
  }, [menuOpen]);
  // The block is "selected" exactly while its options (⋮⋮) menu is open.
  useEffect(() => {
    onSelect(menuOpen === 'options');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [menuOpen]);

  const btnCls =
    'h-6 w-6 flex items-center justify-center rounded text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]';

  // A FULL-HEIGHT strip flush to the block's left (right-full + inset-y-0), so
  // moving the cursor left from anywhere on the block stays inside the hover
  // area — no dead zone where the controls vanish before you reach them. The
  // two buttons stack vertically at the top so the strip is only ~24px wide and
  // clears the resize divider centred in the 60px gutter (≈30px in), leaving it
  // grabbable. Lands in the page margin for column 0, the inter-column gutter
  // otherwise. Reveals on hover of THIS block; forced visible while a menu is
  // open. pointer-events track opacity so a hidden strip never blocks resize.
  return (
    <div
      ref={menuRef}
      className={clsx(
        'absolute inset-y-0 right-full z-20 flex w-6 flex-col items-center gap-0.5 pt-1 transition-opacity',
        menuOpen
          ? 'pointer-events-auto opacity-100'
          : 'pointer-events-none opacity-0 group-hover/block:pointer-events-auto group-hover/block:opacity-100',
      )}
    >
      <button
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          setMenuOpen((m) => (m === 'insert' ? null : 'insert'));
        }}
        {...tip(t('analytics.block.insert'))}
        className={btnCls}
      >
        <Plus size={14} />
      </button>
      <button
        draggable
        onPointerDown={(e) => e.stopPropagation()}
        onDragStart={(e) => {
          e.dataTransfer.effectAllowed = 'move';
          // Setting *some* payload is required for `drop` to fire reliably in
          // Chromium / WebView2 — without it the OS sometimes treats the
          // gesture as a fallback text drag and our handler never sees it.
          e.dataTransfer.setData('text/plain', block.id);
          onDragStart();
        }}
        onDragEnd={onDragEnd}
        onClick={(e) => {
          e.stopPropagation();
          setMenuOpen((m) => (m === 'options' ? null : 'options'));
        }}
        {...tip(t('analytics.block.handle'))}
        className={clsx(btnCls, 'cursor-grab active:cursor-grabbing')}
      >
        <GripVertical size={14} />
      </button>
      {menuOpen && (
        <div
          className={clsx(
            'pointer-events-auto absolute left-0 top-8 z-30 rounded-md border border-[var(--color-border)] bg-[var(--color-bg-elev)] text-body shadow-lg',
            // Wider when the options menu also carries the colour palette —
            // the sliders need the same room they get in the other views.
            menuOpen === 'options' && usesChartScheme(block) ? 'w-56' : 'w-48',
          )}
        >
          {menuOpen === 'insert' ? (
            <MenuInsert
              onSelect={(kind) => {
                onInsertAfter(kind);
                setMenuOpen(null);
              }}
            />
          ) : (
            <MenuOptions
              block={block}
              onChangeVariant={(patch) => {
                onUpdate(patch);
                setMenuOpen(null);
              }}
              onDelete={() => {
                onDelete();
                setMenuOpen(null);
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}

// ── Block frame — drop target + content ─────────────────────────────────
// The block's controls (+ / ⋮⋮) live in its gutter (RowGutter/BlockControls),
// not here. This is purely the drag-DROP target (edge bands pick above / below
// / left / right) and the rendered content.

function Block({
  isDragging,
  isSelected,
  dropTarget,
  onDragOver,
  onDrop,
  render,
}: {
  isDragging: boolean;
  isSelected: boolean;
  dropTarget: DropPosition | null;
  onDragOver: (pos: DropPosition) => void;
  onDrop: () => void;
  render: () => React.ReactNode;
}) {
  return (
    <div
      className={clsx(
        'relative rounded-lg transition-[opacity,background-color,box-shadow]',
        isDragging && 'opacity-40',
        // Selected (its ⋮⋮ menu is open) → theme-tinted fill + accent ring so
        // the user can see exactly which block their action targets.
        isSelected && 'bg-[var(--color-accent)]/[0.07] ring-1 ring-[var(--color-accent)]/30',
      )}
      draggable={false}
      // Without preventDefault on dragenter as well, some browsers refuse
      // to fire the subsequent `drop`. Belt-and-suspenders with dragover.
      onDragEnter={(e) => {
        e.preventDefault();
      }}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        // Edge bands on the left/right 22% of the block become the
        // "merge into same row" drop zone (above/below the row remains
        // the default elsewhere). Tuned so blocks at typical widths
        // (~280-600 px) still leave a clear vertical middle for
        // above/below targeting.
        const rect = e.currentTarget.getBoundingClientRect();
        const xFromLeft = e.clientX - rect.left;
        const xFromRight = rect.right - e.clientX;
        const edge = rect.width * 0.22;
        let pos: DropPosition;
        if (xFromLeft < edge) pos = 'left';
        else if (xFromRight < edge) pos = 'right';
        else pos = e.clientY < rect.top + rect.height / 2 ? 'above' : 'below';
        onDragOver(pos);
      }}
      onDrop={(e) => {
        e.preventDefault();
        onDrop();
      }}
    >
      {/* Drop indicators — 2-px accent bar on the chosen edge so the
       *  user can see where the dragged block will land. */}
      {dropTarget === 'above' && (
        <div className="absolute -top-0.5 left-0 right-0 h-0.5 bg-[var(--color-accent)] rounded-full pointer-events-none z-10" />
      )}
      {dropTarget === 'below' && (
        <div className="absolute -bottom-0.5 left-0 right-0 h-0.5 bg-[var(--color-accent)] rounded-full pointer-events-none z-10" />
      )}
      {dropTarget === 'left' && (
        <div className="absolute -left-1 top-0 bottom-0 w-0.5 bg-[var(--color-accent)] rounded-full pointer-events-none z-10" />
      )}
      {dropTarget === 'right' && (
        <div className="absolute -right-1 top-0 bottom-0 w-0.5 bg-[var(--color-accent)] rounded-full pointer-events-none z-10" />
      )}

      {/* Block content */}
      {/* A block answers to the width of its column, never the window's: every
          breakpoint inside is a container query (@md:, not md:). */}
      <div className="@container">
        <div className="@max-[15rem]:overflow-x-auto">
          <div className="px-2 py-3 @max-[15rem]:min-w-60">{render()}</div>
        </div>
      </div>
    </div>
  );
}

function MenuInsert({ onSelect }: { onSelect: (kind: BlockKind) => void }) {
  const t = useT();
  const on = featuresOf(useAppPrefs().prefs);
  const allKinds: { kind: BlockKind; labelKey: string }[] = [
    { kind: 'goals', labelKey: 'analytics.block.goals' },
    { kind: 'paceCards', labelKey: 'analytics.block.paceCards' },
    { kind: 'paceTrend', labelKey: 'analytics.block.paceTrend' },
    { kind: 'accuracyTrend', labelKey: 'analytics.block.accuracyTrend' },
    { kind: 'typeBreakdown', labelKey: 'analytics.block.typeBreakdown' },
    { kind: 'goalBreakdown', labelKey: 'analytics.block.goalBreakdown' },
    { kind: 'todayTasks', labelKey: 'analytics.block.todayTasks' },
    { kind: 'timeHistory', labelKey: 'analytics.block.timeHistory' },
    { kind: 'completionHistory', labelKey: 'analytics.block.completionHistory' },
    { kind: 'rankClimb', labelKey: 'analytics.block.rankClimb' },
    { kind: 'journal', labelKey: 'analytics.block.journal' },
    { kind: 'schedule', labelKey: 'analytics.block.schedule' },
    { kind: 'tokenUsage', labelKey: 'analytics.block.tokenUsage' },
  ];
  const kinds = allKinds.filter((k) => blockOffered(k.kind, on));
  return (
    <div className="p-1">
      <div className="text-micro uppercase tracking-wide text-[var(--color-fg-dim)] px-2 pt-1 pb-1">
        {t('analytics.block.addBlock')}
      </div>
      {kinds.map((k) => (
        <button
          key={k.kind}
          onClick={() => onSelect(k.kind)}
          className="w-full text-left px-2 py-1.5 rounded hover:bg-[var(--color-bg-hover)]"
        >
          {t(k.labelKey)}
        </button>
      ))}
      {kinds.length < allKinds.length && (
        <button
          onClick={() => openSettings('features')}
          className="mt-1 w-full border-t border-[var(--color-border)] px-2 pb-1 pt-2 text-left text-[var(--color-fg-dim)] hover:text-[var(--color-fg)]"
        >
          {t('features.more')}
        </button>
      )}
    </div>
  );
}

/** Blocks whose marks go through `taskChartColor` — they get the colour palette
 *  in their options menu (V2: the depth band is user-adjustable, never a
 *  hardcoded constant). Blocks that only ever draw ONE mark per TYPE (the type
 *  breakdown, the completion block's type share, the acceleration rows) aren't
 *  listed: they're flat type colour by construction, with nothing to modulate. */
function usesChartScheme(block: AnalyticsBlock): boolean {
  return (
    block.kind === 'goalBreakdown' ||
    block.kind === 'todayTasks' ||
    block.kind === 'completionHistory' ||
    (block.kind === 'timeHistory' && block.historyGroup !== 'type')
  );
}

function MenuOptions({
  block,
  onChangeVariant,
  onDelete,
}: {
  block: AnalyticsBlock;
  onChangeVariant: (patch: Partial<AnalyticsBlock>) => void;
  onDelete: () => void;
}) {
  const t = useT();
  const { prefs, update } = useAppPrefs();
  const variants: { label: string; patch: Partial<AnalyticsBlock> }[] | null =
    block.kind === 'typeBreakdown' || block.kind === 'goalBreakdown'
      ? [
          { label: t('analytics.variant.bar'), patch: { breakdownVariant: 'bar' } },
          { label: t('analytics.variant.pie'), patch: { breakdownVariant: 'pie' } },
        ]
      : block.kind === 'todayTasks'
        ? [
            { label: t('analytics.variant.list'), patch: { tasksVariant: 'list' } },
            { label: t('analytics.variant.pie'), patch: { tasksVariant: 'pie' } },
          ]
        : block.kind === 'timeHistory'
          ? [
              { label: t('analytics.variant.byType'), patch: { historyGroup: 'type' } },
              { label: t('analytics.variant.byGoal'), patch: { historyGroup: 'goal' } },
              { label: t('analytics.variant.byTask'), patch: { historyGroup: 'task' } },
            ]
          : block.kind === 'completionHistory'
            ? [
                { label: t('analytics.variant.allTasks'), patch: { completionFilter: 'all' } },
                { label: t('analytics.variant.goalsOnly'), patch: { completionFilter: 'goals' } },
              ]
            : null;
  const currentVariant =
    block.kind === 'typeBreakdown' || block.kind === 'goalBreakdown'
      ? block.breakdownVariant
      : block.kind === 'todayTasks'
        ? block.tasksVariant
        : block.kind === 'timeHistory'
          ? block.historyGroup
          : block.kind === 'completionHistory'
            ? block.completionFilter
            : null;
  return (
    <div className="p-1">
      {variants && (
        <>
          <div className="text-micro uppercase tracking-wide text-[var(--color-fg-dim)] px-2 pt-1 pb-1">
            {t('analytics.block.variant')}
          </div>
          {variants.map((v) => {
            const value = Object.values(v.patch)[0];
            const isCurrent = value === currentVariant;
            return (
              <button
                key={v.label}
                onClick={() => onChangeVariant(v.patch)}
                className={clsx(
                  'w-full text-left px-2 py-1.5 rounded hover:bg-[var(--color-bg-hover)]',
                  isCurrent && 'text-[var(--color-accent)]',
                )}
              >
                {v.label}
                {isCurrent && <span className="ml-2 text-label">✓</span>}
              </button>
            );
          })}
          <div className="my-1 h-px bg-[var(--color-border)]" />
        </>
      )}
      {usesChartScheme(block) && (
        <>
          <div className="text-micro uppercase tracking-wide text-[var(--color-fg-dim)] px-2 pt-1 pb-1">
            {t('graph.palette')}
          </div>
          <div className="px-2 pb-2">
            <ColorSchemePalette
              scheme={prefs.analytics}
              onChange={(patch) => update({ analytics: patch })}
            />
          </div>
          <div className="my-1 h-px bg-[var(--color-border)]" />
        </>
      )}
      <button
        onClick={onDelete}
        className="w-full text-left px-2 py-1.5 rounded hover:bg-[var(--color-bg-hover)] text-[var(--color-blocked)] flex items-center gap-2"
      >
        <Trash2 size={13} />
        {t('analytics.block.delete')}
      </button>
    </div>
  );
}

/** Thin row at the very top, on hover reveals a + button to add the first
 *  block — handles the "I deleted everything" recovery case too. */
function BlockInsertGap({ onInsert }: { onInsert: (kind: BlockKind) => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const tid = window.setTimeout(() => window.addEventListener('mousedown', handler), 0);
    return () => {
      window.clearTimeout(tid);
      window.removeEventListener('mousedown', handler);
    };
  }, [open]);
  return (
    <div className="relative h-4 group/gap">
      <button
        onClick={() => setOpen((o) => !o)}
        className="absolute right-full top-0 mr-1 h-6 w-6 flex items-center justify-center rounded text-[var(--color-fg-dim)] opacity-0 group-hover/gap:opacity-100 hover:bg-[var(--color-bg-hover)] transition-opacity"
        {...tip(t('analytics.block.insert'))}
      >
        <Plus size={14} />
      </button>
      {open && (
        <div
          ref={ref}
          className="absolute right-full top-8 mr-1 z-20 w-48 rounded-md border border-[var(--color-border)] bg-[var(--color-bg-elev)] shadow-lg text-body"
        >
          <MenuInsert
            onSelect={(kind) => {
              onInsert(kind);
              setOpen(false);
            }}
          />
        </div>
      )}
    </div>
  );
}

// ── Block content renderers ─────────────────────────────────────────────

interface RenderCtx {
  t: ReturnType<typeof useT>;
  locale: ReturnType<typeof useDateFmt>['locale'];
  byTypeId: ReturnType<typeof useTaskTypes>['byId'];
  pace: ReturnType<typeof computeDailyPace>;
  byType: { typeId: string; durMs: number }[];
  /** Today's per-task and per-goal totals, biggest first, each already carrying
   *  its mark colours (`hue` = outline/label, `fill` = depth-tinted body).
   *  EVERY task-shaped mark in this dashboard is coloured this way. */
  byTask: ({ task: Task; durMs: number } & ChartMarkColor)[];
  byGoal: ({ task: Task; durMs: number } & ChartMarkColor)[];
  /** Chart colour scheme (hue source / depth source / depth band). */
  scheme: AnalyticsPrefs;
  /** Task id → LIFETIME actual ms of its whole subtree — the colour-depth
   *  metric, memoised in the view. See `taskChartColor`. */
  lifetimeElapsedOf: (taskId: string) => number;
  /** Task id → ROLLED-UP estimate (minutes) of its whole subtree — the depth
   *  metric when the scheme is `blockDepth: 'estimate'`. */
  lifetimeEstimateOf: (taskId: string) => number;
  /** Which weekday a week starts on (app pref) — the completion block's week
   *  buckets have to agree with the Calendar / Timeline / Time Blocks views. */
  weekStartsOn: AppPrefs['weekStartsOn'];
  byStatusId: ReturnType<typeof useTaskStatuses>['byId'];
  /** All time blocks (not just today) — drives the multi-day history chart. */
  blocks: TimeBlock[];
  /** The user's hours of real work a day (`stackTuning.dailyHours`). */
  dailyHours: number;
  /** Every task keyed by id — used by the history blocks to resolve titles
   *  and roll each tracked task up to its goal. */
  tasksById: Map<string, Task>;
  totalDurMs: number;
  workOnTrack: boolean;
  restOver: boolean;
  now: number;
  dayStartMs: number;
  journals: JournalEntry[];
  onDeleteJournal: (id: string) => void;
  /** The parentless (= goal, X1) subset of `tasks`, earliest deadline first. */
  goalTasks: Task[];
  tasks: Task[];
  index: TaskTreeIndex;
  onChange: () => Promise<void> | void;
  acceleration: TypeAcceleration[];
  /** Ranked ladder (`lib/rank.ts`): the user's per-session win/loss verdicts,
   *  keyed by session id, plus the writer that records one. */
  sessionVerdicts: Map<string, SessionResult>;
  /** The user's own K/D/A per sitting, keyed by session id. Absent = 0/0/0,
   *  which is a normal outcome and never flagged as missing. */
  sessionKda: Map<string, KdaCounts>;
  /** Score a sitting from today's record: +1 / −1 on one counter. */
  onBumpSessionKda: (
    sessionId: string,
    startedAt: number,
    field: KdaField,
    delta: number,
  ) => void;
  onRateSession: (
    sessionId: string,
    startedAt: number,
    verdict: SessionVerdictValue | null,
  ) => Promise<void>;
  /** Games the user added by hand to the record (no timer behind them), plus
   *  their writers. Judged and scored through the two callbacks above, keyed
   *  by the game's id. */
  manualGames: ManualGame[];
  onAddManualGame: (input: Omit<ManualGame, 'id' | 'createdAt' | 'updatedAt'>) => Promise<ManualGame>;
  onUpdateManualGame: (
    id: string,
    patch: Partial<Pick<ManualGame, 'title' | 'mode' | 'playedAt'>>,
  ) => Promise<void>;
  onDeleteManualGame: (id: string) => Promise<void>;
  /** Mode thresholds + LP tuning for the ladder. */
  rankPrefs: RankPrefs;
}

function renderBlock(
  blk: AnalyticsBlock,
  ctx: RenderCtx,
  onUpdate: (patch: Partial<AnalyticsBlock>) => void,
): React.ReactNode {
  switch (blk.kind) {
    case 'paceCards':
      return <PaceCardsBlock ctx={ctx} />;
    case 'typeBreakdown':
      return (
        <TypeBreakdownBlock
          ctx={ctx}
          variant={blk.breakdownVariant ?? 'bar'}
        />
      );
    case 'goalBreakdown':
      return (
        <GoalBreakdownBlock ctx={ctx} variant={blk.breakdownVariant ?? 'bar'} />
      );
    case 'todayTasks':
      return <TodayTasksBlock ctx={ctx} variant={blk.tasksVariant ?? 'list'} />;
    case 'timeHistory':
      return (
        <TimeHistoryBlock
          ctx={ctx}
          group={blk.historyGroup ?? 'type'}
          windowDays={blk.historyWindow ?? 14}
          onSetWindow={(n) => onUpdate({ historyWindow: n })}
          seriesN={blk.historySeriesN ?? HISTORY_TOP_N}
          onSetSeriesN={(n) => onUpdate({ historySeriesN: n })}
        />
      );
    case 'completionHistory':
      return (
        <CompletionHistoryBlock
          ctx={ctx}
          filter={blk.completionFilter ?? 'all'}
          scale={blk.completionScale ?? 'day'}
          onSetScale={(s) => onUpdate({ completionScale: s })}
        />
      );
    case 'schedule':
      return <ScheduleBlock ctx={ctx} />;
    case 'journal':
      return <JournalBlock ctx={ctx} />;
    case 'goals':
      return <GoalsBlock ctx={ctx} />;
    case 'paceTrend':
      return <PaceTrendBlock ctx={ctx} />;
    case 'accuracyTrend':
      return <AccuracyTrendBlock ctx={ctx} />;
    case 'rankClimb':
      return (
        <RankClimbBlock
          ctx={ctx}
          windowGames={blk.rankWindow ?? ctx.rankPrefs.windowGames}
          onSetWindow={(n) => onUpdate({ rankWindow: n })}
          recordScale={blk.rankPendingScale === 'week' ? 'week' : 'day'}
          onSetRecordScale={(s) => onUpdate({ rankPendingScale: s })}
          activityWeeks={Math.min(RANK_ACTIVITY_MAX_WEEKS, blk.rankActivityWeeks ?? 16)}
          onSetActivityWeeks={(n) => onUpdate({ rankActivityWeeks: n })}
        />
      );
    case 'tokenUsage':
      return (
        <TokenUsageBlock
          ctx={ctx}
          windowDays={blk.historyWindow ?? 14}
          onSetWindow={(n) => onUpdate({ historyWindow: n })}
        />
      );
  }
}

const PERIOD_CHIP_KEY: Record<string, string> = {
  morning: 'agent.reflect.morningChip',
  afternoon: 'agent.reflect.afternoonChip',
  evening: 'agent.reflect.eveningChip',
};

function JournalBlock({ ctx }: { ctx: RenderCtx }) {
  const { t, locale, journals, onDeleteJournal } = ctx;
  const periodLabel = (p?: string) => (p && PERIOD_CHIP_KEY[p] ? t(PERIOD_CHIP_KEY[p]) : null);
  // Group by day (newest first; entries already newest-first within a day).
  const groups = useMemo(() => {
    const map = new Map<number, JournalEntry[]>();
    for (const e of journals) {
      // Stored day → its local midnight HERE (lib/calendarDays.ts): a raw key
      // would print the day before once you're west of where it was written.
      const day = fromDayKey(e.day);
      const arr = map.get(day) ?? [];
      arr.push(e);
      map.set(day, arr);
    }
    return [...map.entries()].sort((a, b) => b[0] - a[0]);
  }, [journals]);

  return (
    <section className="space-y-2">
      <h2 className="text-body font-medium text-[var(--color-fg-dim)] uppercase tracking-wide">
        {t('analytics.journal.title')}
      </h2>
      {journals.length === 0 ? (
        <EmptyState text={t('analytics.journal.empty')} />
      ) : (
        <div className="space-y-3">
          {groups.map(([day, entries]) => (
            <div key={day} className="space-y-1.5">
              <div className="text-label font-medium text-[var(--color-fg-dim)] tabular-nums">
                {format(day, 'M/d EEE', { locale })}
              </div>
              <ul className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-elev)] divide-y divide-[var(--color-border)]">
                {entries.map((e) => (
                  <li key={e.id} className="group/j flex items-start gap-2 p-3">
                    {periodLabel(e.period) && (
                      <span className="shrink-0 rounded px-1.5 py-0.5 text-micro uppercase tracking-wide bg-[var(--color-accent)]/15 text-[var(--color-accent)]">
                        {periodLabel(e.period)}
                      </span>
                    )}
                    <span className="flex-1 text-body leading-relaxed whitespace-pre-wrap break-words">
                      {e.text}
                    </span>
                    <button
                      onClick={() => onDeleteJournal(e.id)}
                      className="shrink-0 text-[var(--color-fg-dim)] opacity-0 group-hover/j:opacity-100 hover:text-[var(--color-blocked)] transition-opacity"
                      {...tip(t('analytics.journal.delete'))}
                    >
                      <Trash2 size={13} />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function PaceCardsBlock({ ctx }: { ctx: RenderCtx }) {
  const { t, pace, workOnTrack, restOver } = ctx;
  // Symmetric "ahead by X" / "under by X" copy alongside the existing
  // behind/over messages — a ≥1 m delta in the good direction reads as
  // "ahead", a smaller one as on-track so rounding noise doesn't flip the
  // label every render.
  const workDelta = pace.workMin - pace.expectedWorkMin; // + ahead, − behind
  const restUnder = -pace.restExcessMin; // + under (good), − over (bad)
  const workKey =
    workDelta >= 1
      ? 'analytics.workCard.ahead'
      : workDelta <= -1
        ? 'analytics.workCard.behind'
        : 'analytics.workCard.onTrack';
  const restKey =
    restUnder >= 1
      ? 'analytics.restCard.under'
      : restUnder <= -1
        ? 'analytics.restCard.over'
        : 'analytics.restCard.ok';
  return (
    <div className="grid grid-cols-1 @xl:grid-cols-2 gap-4">
      <PaceCard
        title={t('analytics.workCard.title')}
        actualMin={pace.workMin}
        targetMin={pace.workTargetMin}
        expectedMin={pace.expectedWorkMin}
        subtitle={t(workKey, {
          expected: minToHm(pace.expectedWorkMin),
          actual: minToHm(pace.workMin),
          behindBy: minToHm(Math.max(0, -workDelta)),
          aheadBy: minToHm(Math.max(0, workDelta)),
        })}
        okHue="accent"
        warnIf={!workOnTrack}
      />
      <PaceCard
        title={t('analytics.restCard.title')}
        actualMin={pace.restMin}
        targetMin={pace.restBudgetMin}
        expectedMin={pace.expectedRestMin}
        subtitle={t(restKey, {
          expected: minToHm(pace.expectedRestMin),
          actual: minToHm(pace.restMin),
          excess: minToHm(Math.max(0, -restUnder)),
          underBy: minToHm(Math.max(0, restUnder)),
        })}
        okHue="warn"
        warnIf={restOver}
      />
    </div>
  );
}

function TypeBreakdownBlock({ ctx, variant }: { ctx: RenderCtx; variant: BreakdownVariant }) {
  const { t, byTypeId, byType, totalDurMs } = ctx;
  return (
    <section className="space-y-2">
      <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 className="text-body font-medium text-[var(--color-fg-dim)] uppercase tracking-wide">
          {t('analytics.typeBreakdown.title')}
        </h2>
        <span className="text-label text-[var(--color-fg-dim)] tabular-nums">
          {t('analytics.todayTotal', { dur: formatDurationMs(totalDurMs) })}
        </span>
      </header>
      {byType.length === 0 ? (
        <EmptyState text={t('analytics.emptyToday')} />
      ) : variant === 'bar' ? (
        <>
          <div className="flex h-3 w-full overflow-hidden rounded-full border border-[var(--color-border)] bg-[var(--color-bg-elev)]">
            {byType.map((b) => {
              const opt = byTypeId(b.typeId);
              const color = opt?.color ?? 'var(--color-fg-dim)';
              const pct = (b.durMs / totalDurMs) * 100;
              return (
                <div
                  key={b.typeId}
                  style={{ width: `${pct}%`, background: color }}
                  {...tip(`${opt?.label ?? t('type.unset')} — ${formatDurationMs(b.durMs)}`)}
                />
              );
            })}
          </div>
          <TypeLegend ctx={ctx} />
        </>
      ) : (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3 justify-center">
          <PieChart
            size={200}
            slices={byType.map<PieSlice>((b) => {
              const opt = byTypeId(b.typeId);
              return {
                id: b.typeId,
                value: b.durMs,
                color: opt?.color ?? 'var(--color-fg-dim)',
                label: `${opt?.label ?? t('type.unset')} — ${formatDurationMs(b.durMs)}`,
              };
            })}
          />
          <div className="flex-1 min-w-[12rem]">
            <TypeLegend ctx={ctx} />
          </div>
        </div>
      )}
    </section>
  );
}

function TypeLegend({ ctx }: { ctx: RenderCtx }) {
  const { t, byTypeId, byType, totalDurMs } = ctx;
  return (
    <ul className="space-y-1">
      {byType.map((b) => {
        const opt = byTypeId(b.typeId);
        const color = opt?.color ?? 'var(--color-fg-dim)';
        const pct = (b.durMs / totalDurMs) * 100;
        return (
          <li key={b.typeId} className="flex items-center gap-2 text-body">
            <span
              className="inline-block h-2.5 w-2.5 rounded-full shrink-0"
              style={{ background: color }}
            />
            <span className="min-w-0 truncate font-medium" style={opt ? { color } : undefined}>
              {opt?.label ?? t('type.unset')}
            </span>
            <span className="text-[var(--color-fg-dim)] tabular-nums ml-auto shrink-0">
              {formatDurationMs(b.durMs)} · {pct.toFixed(0)}%
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function GoalBreakdownBlock({ ctx, variant }: { ctx: RenderCtx; variant: BreakdownVariant }) {
  const { t, byGoal } = ctx;
  // Denominator is the goals' own total, so slices/percentages sum to 100 even
  // if a tracked task's record went missing (rolled up to nothing).
  const goalTotal = byGoal.reduce((sum, g) => sum + g.durMs, 0);
  return (
    <section className="space-y-2">
      <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 className="text-body font-medium text-[var(--color-fg-dim)] uppercase tracking-wide">
          {t('analytics.goalBreakdown.title')}
        </h2>
        <span className="text-label text-[var(--color-fg-dim)] tabular-nums">
          {t('analytics.todayTotal', { dur: formatDurationMs(goalTotal) })}
        </span>
      </header>
      {byGoal.length === 0 ? (
        <EmptyState text={t('analytics.emptyToday')} />
      ) : variant === 'bar' ? (
        <>
          <div className="flex h-3 w-full overflow-hidden rounded-full border border-[var(--color-border)] bg-[var(--color-bg-elev)]">
            {byGoal.map((g) => {
              const pct = (g.durMs / goalTotal) * 100;
              return (
                <div
                  key={g.task.id}
                  style={{
                    width: `${pct}%`,
                    background: g.fill,
                    // 1px inset ring in the goal's own full-strength hue: the
                    // fills are tints of the same few type colours now, so
                    // without an edge two neighbouring segments of one type
                    // read as a single block. Inset (box-shadow, not border)
                    // so it costs no layout width — the segment widths stay
                    // exactly proportional to the durations.
                    boxShadow: `inset 0 0 0 1px ${g.hue}`,
                  }}
                  {...tip(`${g.task.title} — ${formatDurationMs(g.durMs)}`)}
                />
              );
            })}
          </div>
          <GoalLegend byGoal={byGoal} total={goalTotal} />
        </>
      ) : (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3 justify-center">
          <PieChart
            size={200}
            slices={byGoal.map<PieSlice>((g) => ({
              id: g.task.id,
              value: g.durMs,
              color: g.fill,
              // Same reason as the bar's inset ring — an edge in the goal's
              // own hue keeps same-type neighbours from merging.
              stroke: g.hue,
              label: `${g.task.title} — ${formatDurationMs(g.durMs)}`,
            }))}
          />
          <div className="flex-1 min-w-[12rem]">
            <GoalLegend byGoal={byGoal} total={goalTotal} />
          </div>
        </div>
      )}
    </section>
  );
}

function GoalLegend({
  byGoal,
  total,
}: {
  byGoal: RenderCtx['byGoal'];
  total: number;
}) {
  return (
    <ul className="space-y-1">
      {byGoal.map((g) => {
        const pct = total > 0 ? (g.durMs / total) * 100 : 0;
        return (
          <li key={g.task.id} className="flex items-center gap-2 text-body">
            {/* Swatch = the mark itself: depth-tinted body, hue ring — so the
             *  legend shows the exact fill AND the type it belongs to. */}
            <span
              className="inline-block h-2.5 w-2.5 rounded-full shrink-0"
              style={{ background: g.fill, boxShadow: `inset 0 0 0 1px ${g.hue}` }}
            />
            {/* Label takes the full-strength colour, never the tint — a 45%
             *  tint is fine for a filled shape, unreadable as text. */}
            <span
              className="font-medium truncate"
              style={g.title ? { color: g.title } : undefined}
            >
              {g.task.title}
            </span>
            <span className="text-[var(--color-fg-dim)] tabular-nums ml-auto shrink-0">
              {formatDurationMs(g.durMs)} · {pct.toFixed(0)}%
            </span>
          </li>
        );
      })}
    </ul>
  );
}

// ── Shared daily-history primitives (time + token charts) ──────────────────
const HISTORY_WINDOW_PRESETS = [7, 14, 30, 90];
const HISTORY_ROW_H = 150;

/** Round `maxValue` up to a "nice" top tick and return evenly-spaced ticks in
 *  the same unit, so a bar chart reads against a real scale instead of a bare
 *  max. `steps` is the ascending candidate tick-interval list in the value's
 *  own unit (minutes for the time chart, tokens for the token chart). */
function niceAxis(maxValue: number, steps: number[]): { niceMax: number; ticks: number[] } {
  if (maxValue <= 0) return { niceMax: steps[0]!, ticks: [0] };
  let step = steps[steps.length - 1]!;
  for (const s of steps) {
    if (maxValue / s <= 4) {
      step = s;
      break;
    }
  }
  const niceMax = Math.ceil(maxValue / step) * step;
  const ticks: number[] = [];
  for (let v = 0; v <= niceMax + step * 1e-6; v += step) ticks.push(v);
  return { niceMax, ticks };
}

/** Span-size presets (7/14/30/90d) + back/forward paging, shared by both
 *  daily-history charts so their controls stay identical. The time chart also
 *  passes `seriesN` / `onSetSeriesN`, which adds a second preset group for how
 *  many series get their own colour (the token chart has no series). */
function HistoryWindowControls({
  windowDays,
  onSetWindow,
  offset,
  onOlder,
  onNewer,
  t,
  seriesN,
  onSetSeriesN,
}: {
  windowDays: number;
  onSetWindow: (n: number) => void;
  offset: number;
  onOlder: () => void;
  onNewer: () => void;
  t: ReturnType<typeof useT>;
  seriesN?: number;
  onSetSeriesN?: (n: number) => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
      <div className="inline-flex items-center rounded-md border border-[var(--color-border)] bg-[var(--color-bg-elev)] p-0.5">
        {HISTORY_WINDOW_PRESETS.map((n) => (
          <button
            key={n}
            onClick={() => onSetWindow(n)}
            className={clsx(
              'px-1.5 py-0.5 rounded text-caption tabular-nums transition-colors',
              n === windowDays
                ? 'bg-[var(--color-bg-hover)] text-[var(--color-accent)] font-medium'
                : 'text-[var(--color-fg-dim)] hover:text-[var(--color-fg)]',
            )}
          >
            {n}
            {t('analytics.timeHistory.dayUnit')}
          </button>
        ))}
      </div>
      {/* How many series get their own colour — the "other" bucket's cap made
       *  explicit and adjustable (V2), not a constant baked into the chart. */}
      {seriesN !== undefined && onSetSeriesN && (
        <div
          className="inline-flex items-center gap-1 rounded-md border border-[var(--color-border)] bg-[var(--color-bg-elev)] p-0.5"
          {...tip(t('analytics.timeHistory.seriesHint'))}
        >
          <span className="px-1 text-micro uppercase tracking-wide text-[var(--color-fg-dim)]">
            {t('analytics.timeHistory.seriesLabel')}
          </span>
          {HISTORY_SERIES_PRESETS.map((n) => (
            <button
              key={n}
              onClick={() => onSetSeriesN(n)}
              className={clsx(
                'px-1.5 py-0.5 rounded text-caption tabular-nums transition-colors',
                n === seriesN
                  ? 'bg-[var(--color-bg-hover)] text-[var(--color-accent)] font-medium'
                  : 'text-[var(--color-fg-dim)] hover:text-[var(--color-fg)]',
              )}
            >
              {n === 0 ? t('analytics.timeHistory.seriesAll') : n}
            </button>
          ))}
        </div>
      )}
      <div className="inline-flex items-center gap-1">
        <button
          onClick={onOlder}
          {...tip(t('analytics.timeHistory.olderRange'))}
          className="h-6 w-6 flex items-center justify-center rounded text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
        >
          <ChevronLeft size={14} />
        </button>
        <button
          onClick={onNewer}
          disabled={offset === 0}
          {...tip(t('analytics.timeHistory.newerRange'))}
          className="h-6 w-6 flex items-center justify-center rounded text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)] disabled:opacity-30 disabled:hover:bg-transparent"
        >
          <ChevronRight size={14} />
        </button>
      </div>
    </div>
  );
}

/** Stacked daily bars with a Y-axis gutter + gridlines and a non-clipping date
 *  strip. Unit-agnostic: caller supplies the "nice" max, ticks and a tick
 *  formatter (minutes→h/m for time, raw→formatTokens for tokens). Each day's
 *  segments render bottom-up in array order. */
function DailyBars({
  days,
  niceMax,
  ticks,
  formatTick,
  windowDays,
  dayStartMs,
  locale,
}: {
  days: {
    dayStart: number;
    total: number;
    /** `stroke` (optional) outlines the segment in its series' full-strength
     *  hue — needed when the fills are tints of one hue (goal mode), where
     *  neighbouring segments would otherwise merge. */
    segments: { color: string; stroke?: string; value: number }[];
    tooltip: string;
  }[];
  niceMax: number;
  ticks: number[];
  formatTick: (v: number) => string;
  windowDays: number;
  dayStartMs: number;
  locale: RenderCtx['locale'];
}) {
  // Symmetric axis: ~7 evenly-spaced ticks that ALWAYS include the first AND
  // last day. The old "anchor to the last day, count back by labelEvery"
  // labelled from the right, leaving a blank left margin (up to labelEvery-1
  // days) and pushing the whole axis right — so it read as off-centre. Spacing
  // the ticks from end to end instead keeps both edges anchored and balanced.
  const labelEvery = Math.max(1, Math.ceil(windowDays / 7));
  const N = days.length;
  const tickCount = Math.max(2, Math.floor((N - 1) / labelEvery) + 1);
  const labelIdx = new Set<number>();
  for (let k = 0; k < tickCount; k++) labelIdx.add(Math.round((k * (N - 1)) / (tickCount - 1)));
  // Left y-axis gutter sized to the WIDEST tick label ("12h" ≈ 15px / "1500k"
  // ≈ 24px) instead of a fixed 40px. The old fixed width left ~25px of dead
  // space to the left of a short label like "12h" (the whole plot read as
  // shoved right, misaligned with the flush-left legend below). ~5px per char
  // in the 9px tabular font; underscoping just lets the widest label reach a
  // hair into the card padding, which is harmless.
  const yGutterPx = Math.ceil(Math.max(1, ...ticks.map((v) => formatTick(v).length)) * 5) + 1;
  return (
    <>
      <div className="flex gap-2">
        {/* Y axis — ticks aligned to the gridlines. */}
        <div
          className="relative shrink-0 text-micro text-[var(--color-fg-dim)] tabular-nums"
          style={{ height: HISTORY_ROW_H, width: yGutterPx }}
        >
          {ticks.map((v) => (
            <span
              key={v}
              className="absolute right-0 leading-none whitespace-nowrap"
              style={{ bottom: `${(v / niceMax) * 100}%`, transform: 'translateY(50%)' }}
            >
              {formatTick(v)}
            </span>
          ))}
        </div>
        {/* Plot area — gridlines behind, bars in front. */}
        <div className="relative flex-1 min-w-0" style={{ height: HISTORY_ROW_H }}>
          {ticks.map((v) => (
            <div
              key={v}
              className="absolute left-0 right-0 border-t border-[var(--color-border)]/50"
              style={{ bottom: `${(v / niceMax) * 100}%` }}
            />
          ))}
          {/* Bars are flex-1 cells (fill their slot) separated by a real CSS
              `gap`, which is IDENTICAL between every pair — unlike the old
              "86%-of-cell centred" trick, whose per-cell sub-pixel rounding
              made the gaps visibly uneven. `min(2px, 1%)` caps the gap at 2px
              but shrinks it on narrow columns so 90 bars never overflow (a
              fixed px gap summed to more than the width). The SAME gap + px-4
              is applied to the date strip below so labels stay bar-aligned. */}
          <div className="absolute inset-0 flex items-end px-4" style={{ gap: 'min(2px, 1%)' }}>
            {days.map((d) => {
              const hPct = niceMax > 0 ? (d.total / niceMax) * 100 : 0;
              const isToday = d.dayStart === dayStartMs;
              return (
                <div
                  key={d.dayStart}
                  {...tip(d.tooltip)}
                  className="flex-1 flex flex-col justify-end min-w-0 h-full"
                >
                  <div
                    className={clsx(
                      'w-full rounded-t-sm overflow-hidden flex flex-col-reverse',
                      isToday && 'ring-1 ring-[var(--color-accent)]/60',
                    )}
                    style={{ height: `${Math.max(hPct, d.total > 0 ? 2 : 0)}%` }}
                  >
                    {d.segments.map((s, i) =>
                      s.value > 0 ? (
                        <div
                          key={i}
                          style={{
                            height: `${(s.value / d.total) * 100}%`,
                            background: s.color,
                            ...(s.stroke ? { boxShadow: `inset 0 0 0 1px ${s.stroke}` } : {}),
                          }}
                        />
                      ) : null,
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
      {/* Date strip — same gutter offset + `px-4` as the bars so labels sit
          under their bar. Every label is a span centred on its cell via
          translateX(-50%) (which centres by the label's own width — text-align
          is ignored once a label is wider than its ~1/N cell, so it can't be
          used). All labels, first and last alike, are centred the same way;
          the px-4 inset gives the edge labels room so none spills past the
          plot edge. Over-wide labels overflow symmetrically into blanks. */}
      <div className="mt-1 flex gap-2">
        <div className="shrink-0" style={{ width: yGutterPx }} />
        <div
          className="flex-1 min-w-0 flex px-4 text-micro text-[var(--color-fg-dim)] tabular-nums"
          style={{ gap: 'min(2px, 1%)' }}
        >
          {days.map((d, i) => (
            <div key={d.dayStart} className="relative flex-1 min-w-0">
              {labelIdx.has(i) && (
                <span className="absolute left-1/2 top-0 -translate-x-1/2 whitespace-nowrap">
                  {format(d.dayStart, 'M/d', { locale })}
                </span>
              )}
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

// ── Time-invested history — stacked bars over a selectable window ──────────
//
// One bar per day for the chosen window (7 / 14 / 30 / 90 days), which the user
// can also page BACKWARD in time — no more "only the last 14 days." Each bar is
// split by the heaviest series in the window: task type (`group:'type'`, the
// default, semantic colours), the root goal (`group:'goal'`), or the leaf task
// (`group:'task'`). Series past the top-N cut merge into a muted "other"
// segment so the stack and legend stay readable.
function TimeHistoryBlock({
  ctx,
  group,
  windowDays,
  onSetWindow,
  seriesN,
  onSetSeriesN,
}: {
  ctx: RenderCtx;
  group: HistoryGroup;
  windowDays: number;
  onSetWindow: (n: number) => void;
  /** How many series get their own colour; 0 = all of them (see
   *  `AnalyticsBlock.historySeriesN`). */
  seriesN: number;
  onSetSeriesN: (n: number) => void;
}) {
  const {
    t,
    locale,
    byTypeId,
    byStatusId,
    scheme,
    lifetimeElapsedOf,
    lifetimeEstimateOf,
    blocks,
    tasksById,
    index,
    goalTasks,
    now,
    dayStartMs,
  } = ctx;

  // How far back the window is paged: 0 = ending today, 1 = the window before
  // that, etc. Reset whenever the span size changes so we snap back to "now".
  const [offset, setOffset] = useState(0);
  useEffect(() => {
    setOffset(0);
  }, [windowDays]);
  // Calendar-day steps, never `× 24 h` — see `dayIndexIn` below.
  const lastDay = subDays(dayStartMs, offset * windowDays).getTime();
  const firstDay = subDays(lastDay, windowDays - 1).getTime();

  const { days, series, windowMs, hiddenCount } = useMemo(() => {
    // Roll a task up to its root (parentless) goal, guarding cycles.
    const rootOf = (taskId: string): string => {
      let cur = taskId;
      const seen = new Set<string>();
      while (index.parentOf.has(cur) && !seen.has(cur)) {
        seen.add(cur);
        cur = index.parentOf.get(cur)!;
      }
      return cur;
    };
    // Per-day (bucket) → series id → ms, plus per-series window totals.
    const perDay: Map<string, number>[] = Array.from({ length: windowDays }, () => new Map());
    const totals = new Map<string, number>();
    for (const b of blocks) {
      if (!tasksById.has(b.taskId)) continue;
      const bucket = dayIndexIn(b.startedAt, firstDay);
      if (bucket < 0 || bucket >= windowDays) continue;
      const ms = Math.max(0, (b.endedAt ?? now) - b.startedAt);
      if (ms === 0) continue;
      // Series key: type mode → the task's type id (semantic colour); goal
      // mode → root goal; task mode → the leaf task itself.
      const sid =
        group === 'goal'
          ? rootOf(b.taskId)
          : group === 'type'
            ? (tasksById.get(b.taskId)?.type ?? '__untyped__')
            : b.taskId;
      perDay[bucket]!.set(sid, (perDay[bucket]!.get(sid) ?? 0) + ms);
      totals.set(sid, (totals.get(sid) ?? 0) + ms);
    }

    // Fallback hues for the mono/no-type case. Goals keep a stable slot (their
    // position in the goal list, matching the "By goal" chart); leaf tasks have
    // no such standing identity, so they fall back to draw rank below.
    const goalFallback = new Map<string, string>();
    goalTasks.forEach((g, i) => goalFallback.set(g.id, FALLBACK_PALETTE[i % FALLBACK_PALETTE.length]!));

    const labelOf = (id: string) =>
      group === 'type'
        ? (byTypeId(id)?.label ?? t('type.unset'))
        : (tasksById.get(id)?.title ?? t('analytics.timeHistory.unknown'));

    const ranked = [...totals.entries()].sort((a, b) => b[1] - a[1]);
    // `seriesN === 0` = the user asked for no cap: every series gets its own
    // colour and the "other" bucket disappears entirely.
    const topIds = ranked.slice(0, seriesN > 0 ? seriesN : ranked.length).map(([id]) => id);
    const topSet = new Set(topIds);
    const hiddenCount = ranked.length - topIds.length;
    // GOAL and TASK modes are both coloured exactly like the "By goal" chart —
    // type/status hue, depth from the task's LIFETIME total (not this window's,
    // so paging the window never repaints a series), spread dynamically across
    // the series on screen. Type mode is the only one that keeps a flat
    // full-strength colour: there each series IS one type, so there's nothing
    // to tell apart within a hue and the swatch doubles as the type's reference
    // colour. `markColors` is keyed by series id for the lookup below.
    const markColors = new Map<string, ChartMarkColor>();
    if (group !== 'type') {
      const items = topIds
        .map((id) => ({ task: tasksById.get(id), depthMs: lifetimeElapsedOf(id) }))
        .filter((x): x is { task: Task; depthMs: number } => !!x.task)
        .map((x) => ({ ...x, ...(goalFallback.has(x.task.id) ? { fallback: goalFallback.get(x.task.id)! } : {}) }));
      for (const m of chartMarkColors(
        items,
        scheme,
        (tk) => byTypeId(tk.type)?.color,
        (tk) => byStatusId(tk.status)?.color,
        (tk) => lifetimeEstimateOf(tk.id),
      )) {
        markColors.set(m.task.id, m);
      }
    }
    const seriesOf = (id: string, rank: number) => {
      if (group === 'type') {
        const c = byTypeId(id)?.color ?? OTHER_COLOR;
        return { color: c, hue: undefined, titleColor: c };
      }
      const c = markColors.get(id);
      // A series whose task record vanished (deleted mid-window) still has time
      // to draw — give it the rank slot rather than dropping the segment.
      if (!c) {
        const fallback = FALLBACK_PALETTE[rank % FALLBACK_PALETTE.length]!;
        return { color: fallback, hue: undefined, titleColor: fallback };
      }
      return { color: c.fill, hue: c.hue, titleColor: c.title ?? c.hue };
    };
    const seriesList = topIds.map((id, rank) => ({
      id,
      label: labelOf(id),
      ...seriesOf(id, rank),
      total: totals.get(id) ?? 0,
    }));
    const otherTotal = ranked
      .filter(([id]) => !topSet.has(id))
      .reduce((sum, [, v]) => sum + v, 0);
    if (otherTotal > 0) {
      seriesList.push({
        id: '__other__',
        label: t('analytics.timeHistory.otherExpand'),
        color: OTHER_COLOR,
        hue: undefined,
        titleColor: OTHER_COLOR,
        total: otherTotal,
      });
    }

    // Build each day's ordered stack following the series list, folding the
    // non-top series into the trailing "other" slot.
    const dayCols = perDay.map((m, i) => {
      const dayStart = addDays(firstDay, i).getTime();
      const seg = seriesList.map((s) => {
        if (s.id !== '__other__') return { color: s.color, stroke: s.hue, ms: m.get(s.id) ?? 0 };
        let rest = 0;
        for (const [id, v] of m) if (!topSet.has(id)) rest += v;
        return { color: s.color, stroke: s.hue, ms: rest };
      });
      const dayMs = seg.reduce((sum, x) => sum + x.ms, 0);
      return { dayStart, seg, dayMs };
    });
    const windowMs = dayCols.reduce((sum, d) => sum + d.dayMs, 0);
    return { days: dayCols, series: seriesList, windowMs, hiddenCount };
  }, [
    blocks,
    tasksById,
    index,
    goalTasks,
    byTypeId,
    byStatusId,
    scheme,
    lifetimeElapsedOf,
    group,
    seriesN,
    now,
    firstDay,
    windowDays,
    t,
  ]);

  const maxDayMs = useMemo(() => Math.max(0, ...days.map((d) => d.dayMs)), [days]);
  // Y-axis in ms: round the tallest day up to a nice hour value; keep ticks in
  // ms so DailyBars scales bars + gridlines in one unit.
  const axis = useMemo(() => {
    const a = niceAxis(maxDayMs / 60_000, [15, 30, 60, 120, 180, 240, 300, 360, 480, 600, 720, 960, 1200, 1440, 2880]);
    return { niceMax: a.niceMax * 60_000, ticks: a.ticks.map((m) => m * 60_000) };
  }, [maxDayMs]);
  const title = t(
    group === 'type'
      ? 'analytics.timeHistory.titleType'
      : group === 'goal'
        ? 'analytics.timeHistory.titleGoal'
        : 'analytics.timeHistory.titleTask',
  );
  const spanText = `${format(firstDay, 'M/d', { locale })} – ${format(lastDay, 'M/d', { locale })}`;
  const barDays = days.map((d) => ({
    dayStart: d.dayStart,
    total: d.dayMs,
    segments: d.seg.map((s) => ({ color: s.color, ...(s.stroke ? { stroke: s.stroke } : {}), value: s.ms })),
    tooltip:
      d.dayMs === 0
        ? format(d.dayStart, 'M/d EEE', { locale })
        : `${format(d.dayStart, 'M/d EEE', { locale })} · ${formatDurationMs(d.dayMs)}`,
  }));

  return (
    <section className="space-y-2">
      <header className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="text-body font-medium text-[var(--color-fg-dim)] uppercase tracking-wide">
          {title}
        </h2>
        <span className="text-caption text-[var(--color-fg-dim)] tabular-nums">
          {spanText} · {formatDurationMs(windowMs)}
        </span>
      </header>

      <HistoryWindowControls
        windowDays={windowDays}
        onSetWindow={onSetWindow}
        offset={offset}
        onOlder={() => setOffset((o) => o + 1)}
        onNewer={() => setOffset((o) => Math.max(0, o - 1))}
        t={t}
        seriesN={seriesN}
        onSetSeriesN={onSetSeriesN}
      />

      <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-elev)]/40 p-3">
        {windowMs === 0 ? (
          <div className="py-10 text-center text-body text-[var(--color-fg-dim)]">
            {t('analytics.timeHistory.emptyRange')}
          </div>
        ) : (
          <>
            <DailyBars
              days={barDays}
              niceMax={axis.niceMax}
              ticks={axis.ticks}
              formatTick={(v) => (v === 0 ? '0' : minToHm(Math.round(v / 60_000)))}
              windowDays={windowDays}
              dayStartMs={dayStartMs}
              locale={locale}
            />
            {/* Legend — window total per series, biggest first, "other" last.
             *  Long lists get their own scroll box instead of pushing the rest
             *  of the dashboard down; labels WRAP rather than truncate, because
             *  a legend that hides half a task title isn't a legend. */}
            <ul
              className={clsx(
                'mt-3 space-y-1',
                series.length > 12 && 'max-h-64 overflow-y-auto pr-1',
              )}
            >
              {series.map((s) => {
                const pct = windowMs > 0 ? (s.total / windowMs) * 100 : 0;
                const isOther = s.id === '__other__';
                return (
                  <li key={s.id} className="flex items-start gap-2 text-body">
                    <span
                      className="mt-1.5 inline-block h-2.5 w-2.5 rounded-full shrink-0"
                      style={{
                        background: s.color,
                        ...(s.hue ? { boxShadow: `inset 0 0 0 1px ${s.hue}` } : {}),
                      }}
                    />
                    {/* The "other" row is the expand affordance: one click
                     *  breaks every merged series out into its own colour. */}
                    {isOther ? (
                      <button
                        onClick={() => onSetSeriesN(0)}
                        {...tip(t('analytics.timeHistory.otherHint', { n: hiddenCount }))}
                        className="min-w-0 flex-1 text-left underline decoration-dotted underline-offset-2 text-[var(--color-fg-dim)] hover:text-[var(--color-fg)] transition-colors"
                      >
                        {s.label}
                        <span className="ml-1 tabular-nums">· {hiddenCount}</span>
                      </button>
                    ) : (
                      <span
                        className="min-w-0 flex-1 break-words"
                        style={{ color: s.titleColor }}
                      >
                        {s.label}
                      </span>
                    )}
                    <span className="text-[var(--color-fg-dim)] tabular-nums shrink-0">
                      {formatDurationMs(s.total)} · {pct.toFixed(0)}%
                    </span>
                  </li>
                );
              })}
            </ul>
            {/* Way back: only shown once the list is longer than the default. */}
            {seriesN !== HISTORY_TOP_N && series.length > HISTORY_TOP_N && (
              <button
                onClick={() => onSetSeriesN(HISTORY_TOP_N)}
                className="mt-2 text-caption text-[var(--color-fg-dim)] underline decoration-dotted underline-offset-2 hover:text-[var(--color-fg)] transition-colors"
              >
                {t('analytics.timeHistory.collapse', { n: HISTORY_TOP_N })}
              </button>
            )}
          </>
        )}
      </div>
    </section>
  );
}

/** Per-scale config for the completion block. `summaryDays` is only the
 *  horizon of the headline "N finished in …" stat — browsing itself is
 *  uncapped (the pager walks every non-empty bucket back through all of
 *  history), so this is a summary choice, not a limit on what you can reach. */
const COMPLETION_SCALES: Record<
  CompletionScale,
  { labelKey: string; spanKey: string; summaryDays: number }
> = {
  day: {
    labelKey: 'analytics.completionHistory.scaleDay',
    spanKey: 'analytics.completionHistory.spanDay',
    summaryDays: 30,
  },
  week: {
    labelKey: 'analytics.completionHistory.scaleWeek',
    spanKey: 'analytics.completionHistory.spanWeek',
    summaryDays: 84, // 12 weeks
  },
  month: {
    labelKey: 'analytics.completionHistory.scaleMonth',
    spanKey: 'analytics.completionHistory.spanMonth',
    summaryDays: 365, // 12 months
  },
};

// ── Completion history — what got finished, day by day ─────────────────────
//
// Groups every finished task (status = done, stamped `completedAt`) in the
// trailing window by the day it landed, newest day first. `filter:'goals'`
// narrows to just the anchor goals (parentless tasks); 'all' shows every task
// and tags the ones that are goals. Days with nothing finished are skipped so
// the list reads as a highlight reel, not a sparse calendar.
function CompletionHistoryBlock({
  ctx,
  filter,
  scale,
  onSetScale,
}: {
  ctx: RenderCtx;
  filter: CompletionFilter;
  /** Which bucket one page of this block covers — day / week / month. */
  scale: CompletionScale;
  onSetScale: (s: CompletionScale) => void;
}) {
  const {
    t,
    locale,
    tasks,
    index,
    blocks,
    weekStartsOn,
    byTypeId,
    byStatusId,
    scheme,
    lifetimeElapsedOf,
    lifetimeEstimateOf,
    now,
    dayStartMs,
  } = ctx;
  const spanCfg = COMPLETION_SCALES[scale];

  // Buckets over the WHOLE history (paging reaches everything — no cap), newest
  // first, empty buckets skipped so browsing stays a highlight reel. The
  // headline count is a recency stat instead: how much landed in the trailing
  // `summarySpanDays` of the current scale.
  const { groups, totalCount, goalCount } = useMemo(() => {
    const goals = new Set(tasks.filter((x) => isGoalTask(x, index)).map((x) => x.id));
    const isGoal = (id: string) => goals.has(id);
    const done = tasks.filter(
      (task) =>
        task.status === STATUS_DONE &&
        task.completedAt !== undefined &&
        task.completedAt <= now &&
        (filter === 'all' || isGoal(task.id)),
    );
    // Bucket boundaries come from date-fns so week respects the user's
    // week-start pref and month respects real month lengths.
    const startOfBucket = (ms: number): number =>
      scale === 'day'
        ? startOfDay(ms).getTime()
        : scale === 'week'
          ? startOfWeek(ms, { weekStartsOn }).getTime()
          : startOfMonth(ms).getTime();
    const endOfBucket = (ms: number): number =>
      scale === 'day'
        ? addDays(startOfDay(ms), 1).getTime()
        : scale === 'week'
          ? endOfWeek(ms, { weekStartsOn }).getTime() + 1
          : endOfMonth(ms).getTime() + 1;

    const byBucket = new Map<number, Task[]>();
    for (const task of done) {
      const key = startOfBucket(task.completedAt!);
      byBucket.set(key, [...(byBucket.get(key) ?? []), task]);
    }
    const groups = [...byBucket.entries()]
      .sort((a, b) => b[0] - a[0])
      .map(([start, items]) => ({
        start,
        end: endOfBucket(start),
        items: items.sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0)),
      }));
    const summaryStart = subDays(dayStartMs, spanCfg.summaryDays - 1).getTime();
    const recent = done.filter((task) => task.completedAt! >= summaryStart);
    return {
      groups,
      totalCount: recent.length,
      goalCount: recent.filter((task) => isGoal(task.id)).length,
    };
  }, [tasks, index, filter, now, dayStartMs, scale, weekStartsOn, spanCfg]);

  // One bucket on screen at a time — `dayIdx` walks the non-empty buckets
  // (0 = most recent). Reset to newest when the filter or the scale flips;
  // clamp if the set shrank under the current index.
  const [dayIdx, setDayIdx] = useState(0);
  useEffect(() => {
    setDayIdx(0);
  }, [filter, scale]);
  const safeIdx = Math.min(dayIdx, Math.max(0, groups.length - 1));
  const current = groups[safeIdx];

  // The bucket's finished tasks as a FOREST plus their two time totals.
  //
  // Structure: "what did I finish" reads very differently when you can see that
  // four of the seven were subtasks of one thing. A task nests under its
  // nearest `contains` ancestor **that was also finished inside this same
  // bucket** — ancestors finished in another span (or not at all) are skipped
  // rather than shown as empty scaffolding, so the indentation only ever claims
  // a relationship that's really on screen. Everything else is a root. Widening
  // the scale therefore genuinely reassembles families: a parent finished on
  // Friday and its subtasks on Tuesday only sit together in the WEEK view.
  //
  // Times: `dayMs` = what this task's subtree logged INSIDE THE VISIBLE SPAN
  // (block spans clipped to the bucket, so a session across a boundary counts
  // on both sides); `totalMs` = its lifetime subtree total, the same number the
  // charts use for colour depth. Both are rolled up, matching the tree the
  // rows are drawn as: a parent's number includes its children's.
  const dayRows = useMemo(() => {
    if (!current) return [];
    const ownDayMs = new Map<string, number>();
    for (const b of blocks) {
      const start = Math.max(b.startedAt, current.start);
      const end = Math.min(b.endedAt ?? now, Math.min(now, current.end));
      if (end > start) ownDayMs.set(b.taskId, (ownDayMs.get(b.taskId) ?? 0) + (end - start));
    }

    const inDay = new Set(current.items.map((task) => task.id));
    // Nearest ancestor that also landed in this bucket; `seen` guards a cycle.
    const parentInDay = (id: string): string | null => {
      const seen = new Set<string>();
      let cur = index.parentOf.get(id);
      while (cur && !seen.has(cur)) {
        if (inDay.has(cur)) return cur;
        seen.add(cur);
        cur = index.parentOf.get(cur);
      }
      return null;
    };
    const kids = new Map<string, Task[]>();
    const roots: Task[] = [];
    for (const task of current.items) {
      const parent = parentInDay(task.id);
      if (parent === null) roots.push(task);
      else kids.set(parent, [...(kids.get(parent) ?? []), task]);
    }
    // Depth-first, newest-finished first at every level.
    const newestFirst = (a: Task, b: Task) => (b.completedAt ?? 0) - (a.completedAt ?? 0);
    const flat: { task: Task; depth: number }[] = [];
    const walk = (list: Task[], depth: number) => {
      for (const task of [...list].sort(newestFirst)) {
        flat.push({ task, depth });
        walk(kids.get(task.id) ?? [], depth + 1);
      }
    };
    walk(roots, 0);

    // Same colour recipe as every other chart here (type hue + lifetime depth).
    return chartMarkColors(
      flat.map((row) => ({ ...row, depthMs: lifetimeElapsedOf(row.task.id) })),
      scheme,
      (tk) => byTypeId(tk.type)?.color,
      (tk) => byStatusId(tk.status)?.color,
      (tk) => lifetimeEstimateOf(tk.id),
    ).map((row) => ({
      ...row,
      dayMs: rollupSum(row.task.id, ownDayMs, index),
      totalMs: row.depthMs,
    }));
  }, [current, index, blocks, now, lifetimeElapsedOf, lifetimeEstimateOf, scheme, byTypeId, byStatusId]);

  // Header label for the visible bucket: a dated day, a start–end week, or a
  // month in the locale's own wording (the format string itself is translated).
  const bucketLabel = !current
    ? ''
    : scale === 'day'
      ? format(current.start, 'M/d EEE', { locale })
      : scale === 'week'
        ? `${format(current.start, 'M/d', { locale })} – ${format(current.end - 1, 'M/d', { locale })}`
        : format(current.start, t('analytics.completionHistory.monthFormat'), { locale });

  // Per-type share of the selected day's completions (count-based — finished
  // tasks don't carry a duration here). Biggest slice first.
  const typeRows = current
    ? (() => {
        const m = new Map<string, number>();
        for (const task of current.items) {
          const tid = task.type ?? '__untyped__';
          m.set(tid, (m.get(tid) ?? 0) + 1);
        }
        return [...m.entries()]
          .map(([tid, count]) => ({
            tid,
            count,
            label: byTypeId(tid)?.label ?? t('type.unset'),
            color: byTypeId(tid)?.color ?? 'var(--color-fg-dim)',
          }))
          .sort((a, b) => b.count - a.count);
      })()
    : [];

  return (
    <section className="space-y-2">
      <header className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="text-body font-medium text-[var(--color-fg-dim)] uppercase tracking-wide">
          {t(filter === 'goals' ? 'analytics.completionHistory.titleGoals' : 'analytics.completionHistory.title')}
        </h2>
        <span className="text-caption text-[var(--color-fg-dim)] tabular-nums">
          {filter === 'goals'
            ? t('analytics.completionHistory.countGoals', {
                n: String(totalCount),
                d: t(spanCfg.spanKey),
              })
            : t('analytics.completionHistory.count', {
                n: String(totalCount),
                g: String(goalCount),
                d: t(spanCfg.spanKey),
              })}
        </span>
      </header>

      {/* Page scale — same shape as the history charts' span presets. */}
      <div
        className="inline-flex items-center rounded-md border border-[var(--color-border)] bg-[var(--color-bg-elev)] p-0.5"
        {...tip(t('analytics.completionHistory.scaleHint'))}
      >
        {(Object.keys(COMPLETION_SCALES) as CompletionScale[]).map((s) => (
          <button
            key={s}
            onClick={() => onSetScale(s)}
            className={clsx(
              'px-2 py-0.5 rounded text-caption transition-colors',
              s === scale
                ? 'bg-[var(--color-bg-hover)] text-[var(--color-accent)] font-medium'
                : 'text-[var(--color-fg-dim)] hover:text-[var(--color-fg)]',
            )}
          >
            {t(COMPLETION_SCALES[s].labelKey)}
          </button>
        ))}
      </div>

      {!current ? (
        <EmptyState text={t('analytics.completionHistory.empty')} />
      ) : (
        <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-elev)]/40">
          {/* Bucket switcher — steps over non-empty spans only */}
          <div className="flex items-center justify-between gap-2 border-b border-[var(--color-border)] px-2 py-1.5">
            <button
              onClick={() => setDayIdx((i) => Math.min(groups.length - 1, i + 1))}
              disabled={safeIdx >= groups.length - 1}
              {...tip(t('analytics.completionHistory.olderDay'))}
              className="h-6 w-6 flex items-center justify-center rounded text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)] disabled:opacity-30 disabled:hover:bg-transparent"
            >
              <ChevronLeft size={14} />
            </button>
            <div className="text-label font-medium tabular-nums text-[var(--color-fg)]">
              {bucketLabel}
              <span className="ml-2 text-[var(--color-fg-dim)]">· {current.items.length}</span>
            </div>
            <button
              onClick={() => setDayIdx((i) => Math.max(0, i - 1))}
              disabled={safeIdx <= 0}
              {...tip(t('analytics.completionHistory.newerDay'))}
              className="h-6 w-6 flex items-center justify-center rounded text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)] disabled:opacity-30 disabled:hover:bg-transparent"
            >
              <ChevronRight size={14} />
            </button>
          </div>
          {/* Two columns: completed tasks (left) · type share (right) */}
          <div className="flex flex-col gap-3 p-3 @xl:flex-row">
            <ul className="flex-[1.6] min-w-0 space-y-1">
              {dayRows.map(({ task, depth, hue, fill, title, dayMs, totalMs }) => {
                const goal = isGoalTask(task, index);
                return (
                  <li key={task.id} className="flex flex-wrap items-center gap-x-2.5">
                    {/* Indent = "this one was a subtask of the row above it".
                     *  A hairline rail marks the nested rows so the shift reads
                     *  as structure, not as a stray margin. */}
                    <span
                      className="flex shrink-0 items-center self-stretch"
                      style={{ paddingLeft: depth * 14 }}
                      aria-hidden
                    >
                      {depth > 0 && (
                        <span className="mr-1.5 h-full w-px bg-[var(--color-border)]" />
                      )}
                      <span
                        className="inline-block h-2 w-2 rounded-full"
                        style={{ background: fill, boxShadow: `inset 0 0 0 1px ${hue}` }}
                      />
                    </span>
                    <span
                      className="min-w-[7rem] flex-1 truncate text-body"
                      style={title ? { color: title } : undefined}
                      {...tip(task.title)}
                    >
                      {task.title}
                    </span>
                    {goal && (
                      <span className="shrink-0 rounded px-1.5 py-0.5 text-micro uppercase tracking-wide bg-[var(--color-accent)]/15 text-[var(--color-accent)]">
                        {t('analytics.completionHistory.goalTag')}
                      </span>
                    )}
                    {/* That day's investment · lifetime total. Both rolled up
                     *  over the subtree, so a parent row owns its children's
                     *  time the same way the indentation says it does. */}
                    <span
                      className="shrink-0 text-caption tabular-nums text-[var(--color-fg-dim)]"
                      {...tip(t('analytics.completionHistory.timeHint'))}
                    >
                      {dayMs > 0 ? formatDurationMs(dayMs) : '—'}
                      <span className="opacity-60"> · {formatDurationMs(totalMs)}</span>
                    </span>
                  </li>
                );
              })}
            </ul>
            <div className="flex-1 min-w-0 space-y-2 @xl:border-l @xl:border-[var(--color-border)] @xl:pl-3">
              <div className="text-micro uppercase tracking-wide text-[var(--color-fg-dim)]">
                {t('analytics.completionHistory.byType')}
              </div>
              <div className="flex h-2.5 w-full overflow-hidden rounded-full border border-[var(--color-border)] bg-[var(--color-bg-elev)]">
                {typeRows.map((r) => (
                  <div
                    key={r.tid}
                    style={{ width: `${(r.count / current.items.length) * 100}%`, background: r.color }}
                    {...tip(`${r.label} · ${r.count}`)}
                  />
                ))}
              </div>
              <ul className="space-y-1">
                {typeRows.map((r) => {
                  const pct = (r.count / current.items.length) * 100;
                  return (
                    <li key={r.tid} className="flex items-center gap-2 text-label">
                      <span
                        className="inline-block h-2 w-2 rounded-full shrink-0"
                        style={{ background: r.color }}
                      />
                      <span className="truncate" style={{ color: r.color }}>
                        {r.label}
                      </span>
                      <span className="text-[var(--color-fg-dim)] tabular-nums ml-auto shrink-0">
                        {r.count} · {pct.toFixed(0)}%
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

function TodayTasksBlock({ ctx, variant }: { ctx: RenderCtx; variant: TasksVariant }) {
  const { t, byTask, totalDurMs } = ctx;
  return (
    <section className="space-y-2">
      <h2 className="text-body font-medium text-[var(--color-fg-dim)] uppercase tracking-wide">
        {t('analytics.todayTasks.title', { n: byTask.length })}
      </h2>
      {byTask.length === 0 ? (
        <EmptyState text={t('analytics.emptyToday')} />
      ) : variant === 'list' ? (
        <ul className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-elev)] divide-y divide-[var(--color-border)]">
          {byTask.map(({ task, durMs, hue, fill, title }) => {
            const pct = totalDurMs > 0 ? (durMs / totalDurMs) * 100 : 0;
            return (
              <li key={task.id} className="p-3 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                <span
                  className="inline-block h-2 w-2 rounded-full shrink-0"
                  style={{ background: fill, boxShadow: `inset 0 0 0 1px ${hue}` }}
                />
                <span
                  className="min-w-[7rem] truncate text-body flex-1"
                  style={title ? { color: title } : undefined}
                >
                  {task.title}
                </span>
                <span className="text-label text-[var(--color-fg-dim)] tabular-nums shrink-0">
                  {formatDurationMs(durMs)} · {pct.toFixed(0)}%
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3 justify-center">
          <PieChart
            size={220}
            slices={byTask.map<PieSlice>(({ task, durMs, hue, fill }) => ({
              id: task.id,
              value: durMs,
              color: fill,
              // Edge in the task's own hue — several tasks usually share a type,
              // and without it same-type neighbours merge into one wedge.
              stroke: hue,
              label: `${task.title} — ${formatDurationMs(durMs)}`,
            }))}
          />
          <ul className="flex-1 min-w-[12rem] space-y-1 max-h-[220px] overflow-y-auto">
            {byTask.map(({ task, durMs, hue, fill, title }) => {
              const pct = totalDurMs > 0 ? (durMs / totalDurMs) * 100 : 0;
              return (
                <li key={task.id} className="flex items-center gap-2 text-body">
                  <span
                    className="inline-block h-2 w-2 rounded-full shrink-0"
                    style={{ background: fill, boxShadow: `inset 0 0 0 1px ${hue}` }}
                  />
                  <span
                    className="truncate flex-1"
                    style={title ? { color: title } : undefined}
                  >
                    {task.title}
                  </span>
                  <span className="text-[var(--color-fg-dim)] tabular-nums ml-auto text-label">
                    {formatDurationMs(durMs)} · {pct.toFixed(0)}%
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}

/**
 * The pace plan the work / rest cards measure against (lib/dailySchedule.ts),
 * read-only here with an Edit button: which ranges are away (unusable) and
 * which are desk time with what share of strict work. A gap between two ranges
 * gets its own dim row, because the maths counts it as away and a gap the user
 * can't see would be a number they can't explain.
 */
function ScheduleBlock({ ctx }: { ctx: RenderCtx }) {
  const { t, now, dayStartMs, pace } = ctx;
  const { prefs, update } = useAppPrefs();
  const segments = prefs.paceSegments;
  const [editorOpen, setEditorOpen] = useState(false);
  const nowMin = localMinuteOfDay(now, dayStartMs); // clock time (V4)

  const rows: Array<
    | { gap: false; seg: (typeof segments)[number] }
    | { gap: true; startMin: number; endMin: number }
  > = [];
  let cursor = -1;
  for (const seg of segments) {
    if (cursor >= 0 && seg.startMin > cursor) {
      rows.push({ gap: true, startMin: cursor, endMin: seg.startMin });
    }
    rows.push({ gap: false, seg });
    cursor = Math.max(cursor, seg.endMin);
  }

  return (
    <section className="space-y-2">
      <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 className="text-body font-medium text-[var(--color-fg-dim)] uppercase tracking-wide">
          {t('analytics.schedule.title')}
        </h2>
        <button
          onClick={() => setEditorOpen(true)}
          className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-label text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
          {...tip(t('analytics.schedule.editTip'))}
        >
          <Settings2 size={13} />
          {t('analytics.schedule.edit')}
        </button>
      </header>
      <div className="text-label text-[var(--color-fg-dim)] tabular-nums">
        {t('analytics.schedule.summary', {
          desk: minToHm(pace.deskMin),
          work: minToHm(pace.workTargetMin),
          rest: minToHm(pace.restBudgetMin),
          wake: minToHHMM(pace.wakeMin),
          sleep: minToHHMM(pace.sleepMin),
        })}
      </div>
      {segments.length === 0 ? (
        <EmptyState text={t('analytics.schedule.empty')} />
      ) : (
        <ul className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-elev)] divide-y divide-[var(--color-border)]">
          {rows.map((row) => {
            if (row.gap) {
              return (
                <li
                  key={`gap-${row.startMin}`}
                  className="flex items-center gap-3 px-3 py-1 text-label text-[var(--color-fg-dim)]"
                >
                  <span className="tabular-nums min-w-24 shrink-0 whitespace-nowrap">
                    {minToHHMM(row.startMin)} – {minToHHMM(row.endMin)}
                  </span>
                  <span className="flex-1 min-w-0 truncate italic">
                    {t('analytics.schedule.gap')}
                  </span>
                </li>
              );
            }
            const seg = row.seg;
            const isCurrent = nowMin >= seg.startMin && nowMin < seg.endMin;
            const desk = seg.kind === 'desk';
            const lenMin = seg.endMin - seg.startMin;
            return (
              <li
                key={seg.id}
                className={clsx(
                  'flex flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-2 text-body',
                  isCurrent && 'bg-[var(--color-bg-hover)]/40',
                )}
              >
                <span className="text-[var(--color-fg-dim)] tabular-nums min-w-24 shrink-0 whitespace-nowrap">
                  {minToHHMM(seg.startMin)} – {minToHHMM(seg.endMin)}
                </span>
                <span
                  className={clsx(
                    'shrink-0 rounded px-1.5 py-0.5 text-micro uppercase tracking-wide',
                    desk
                      ? 'bg-[var(--color-accent)]/15 text-[var(--color-accent)]'
                      : 'bg-[var(--color-fg-dim)]/15 text-[var(--color-fg-dim)]',
                  )}
                >
                  {t(desk ? 'analytics.schedule.studyTag' : 'analytics.schedule.nondeskTag')}
                </span>
                <span className="text-[var(--color-fg)] flex-1 min-w-[7rem] truncate">
                  {paceSegmentLabel(seg, t) || t('schedule.unnamed')}
                </span>
                {desk && (
                  <span
                    className="shrink-0 text-label text-[var(--color-fg-dim)] tabular-nums"
                    {...tip(t('analytics.schedule.strictTip'))}
                  >
                    {t('analytics.schedule.strictOf', {
                      pct: fmtPct(seg.strictPct),
                      work: minToHm((lenMin * seg.strictPct) / 100),
                    })}
                  </span>
                )}
                {isCurrent && (
                  <span className="shrink-0 text-micro text-[var(--color-accent)] uppercase tracking-wide">
                    {t('analytics.schedule.now')}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {editorOpen && (
        <PacePlanEditorModal
          segments={segments}
          onClose={() => setEditorOpen(false)}
          onChange={(next) => update({ paceSegments: next })}
        />
      )}
    </section>
  );
}

/** 83.333… → "83.3", 80 → "80". */
function fmtPct(pct: number): string {
  return String(Math.round(pct * 10) / 10);
}

// ── Ranked climb — a LoL ladder laid over work sessions ────────────────────
//
// The block the whole `lib/rank.ts` engine exists for: "让我像看自己的上分轨迹
// 一样看". A session's DURATION picks the game mode (remake / ARAM / ranked),
// the USER calls it a win or a loss, and the LP curve does the rest. Nothing
// here judges the user — the app never decides an outcome, and there is no
// decay, so the line only moves when they say it moves.
//
// Reading order in the block, deliberately: badge (where am I) → recent form
// (how's it going) → the curve (how did I get here) → the queue (games waiting
// for a verdict). The queue is the ONLY input surface — per the user's call,
// stopping a timer must not pop anything.

/** Win / loss hues. Same family as the tier palette so the block reads as one
 *  thing, and distinguishable without relying on hue alone (win marks sit above
 *  the line's rise, losses below its fall). */
const RANK_WIN_COLOR = '#2ea36a';
const RANK_LOSS_COLOR = '#e05555';
/** A day that came out exactly even — neither hue would be honest. */
const RANK_EVEN_COLOR = '#c08a1e';
/** Activity-grid strength: the game count at which a day is fully saturated, and
 *  the floor a single game already earns. FIXED, deliberately not normalised
 *  against the busiest day on screen — "how much did I play that day" has to
 *  mean the same thing in every window, or paging the grid silently repaints
 *  history. */
const RANK_HEAT_FULL_GAMES = 15;
const RANK_HEAT_FLOOR = 38;

/**
 * Opacity for a day that saw `games` rated games, as a percentage.
 *
 * Continuous, not bucketed, and eased with a square root rather than run
 * linearly. Linear would spend most of its range on days that almost never
 * happen: a 1-to-15 ramp puts 1, 2 and 3 games within 9 percentage points of
 * each other, so the ordinary week — the one the grid is actually read for —
 * comes out as one flat pale smear. The sqrt gives the low counts most of the
 * contrast and lets the rare double-digit days share the top.
 */
const rankHeatStrength = (games: number) => {
  const clamped = Math.min(Math.max(games, 1), RANK_HEAT_FULL_GAMES);
  return (
    RANK_HEAT_FLOOR +
    (100 - RANK_HEAT_FLOOR) * Math.sqrt((clamped - 1) / (RANK_HEAT_FULL_GAMES - 1))
  );
};

/** How many games one page of the curve shows. Presets, not a cap: the pager
 *  walks back through every game ever played. */
const RANK_WINDOW_PRESETS = [20, 40, 80, 200];

const RANK_CHART_H = 200;

/** Hover delay for the ranked block's cards. Far shorter than the default 180ms
 *  used for incidental tooltips: these ARE the data (a dot on the curve says
 *  nothing until you hover it), so waiting on them reads as the chart being
 *  slow. Not 0 — a few frames of grace stops the card strobing while the
 *  pointer crosses a row of dots on its way somewhere else. */
const RANK_HOVER_DELAY_MS = 45;

/** i18n key for a tier name. Tier keys are stable ids; the Chinese names are
 *  the CN-server ones the user actually thinks in (最强王者 = Challenger). */
function rankTierKey(key: string): string {
  return `analytics.rank.tier.${key}`;
}

/** "璀璨钻石 II" / "最强王者" — tier name plus division numeral where there is one. */
function formatRank(pos: RankPosition, t: RenderCtx['t']): string {
  const tier = t(rankTierKey(pos.tier.key));
  return pos.numeral ? `${tier} ${pos.numeral}` : tier;
}

/** Type-split bucket for games added by hand: they have no task type, and
 *  lumping them in with untyped sessions would blur two different things. */
const RANK_MANUAL_TYPE_KEY = '__manual__';

/** How much of the record the list shows at once. Month was deliberately left
 *  out: this list is where you JUDGE sittings one by one, and a month of them
 *  is a wall, not a review. */
type RecordScale = 'day' | 'week';

/** One session as the ladder sees it, before the verdict is known. */
interface RankSessionRow {
  id: string;
  startedAt: number;
  durationMs: number;
  kind: SessionKind;
  verdict: SessionVerdictValue | null;
  /** What the user scored this sitting, if they scored it at all. */
  kda: KdaCounts | undefined;
  /** How many laps (task switches) the sitting contained. */
  laps: number;
  /** Task type the sitting spent the most minutes in — the "role" this game was
   *  played as, which is what the type-split panel groups by. */
  typeId: string | undefined;
  /** The goal (root task, X1) this session spent most of its minutes under —
   *  the one-line summary shown while the row is collapsed. */
  goalTitle: string;
  goalColor: string | undefined;
  /** The full goal → task tree, revealed by the row's expand toggle. Identical
   *  to the Time Blocks session card's (same `sessionGoalBreakdown`, same
   *  `SessionTree`) — "which session was that?" has to be answerable here, and
   *  the dominant-goal line alone can't do it for a sitting that touched five
   *  tasks. */
  goalGroups: SessionGoalGroup[];
  /** Added by hand (`ManualGame`) rather than derived from timed blocks: no
   *  duration, no laps, no goal tree. `goalTitle` then holds the name the user
   *  gave it, and `kind` is the mode they picked. */
  manual: boolean;
}

function RankClimbBlock({
  ctx,
  windowGames,
  onSetWindow,
  recordScale,
  onSetRecordScale,
  activityWeeks,
  onSetActivityWeeks,
}: {
  ctx: RenderCtx;
  windowGames: number;
  onSetWindow: (n: number) => void;
  /** Day or week — which slice of the record the list shows at a time. */
  recordScale: RecordScale;
  onSetRecordScale: (s: RecordScale) => void;
  /** How many weeks the activity grid covers. */
  activityWeeks: number;
  onSetActivityWeeks: (n: number) => void;
}) {
  const {
    t,
    locale,
    blocks,
    tasksById,
    index,
    byTypeId,
    weekStartsOn,
    now,
    sessionVerdicts,
    sessionKda,
    onBumpSessionKda,
    onRateSession,
    manualGames,
    onAddManualGame,
    onUpdateManualGame,
    onDeleteManualGame,
    rankPrefs,
  } = ctx;

  // Prefs → engine config. `aramMaxMs` is floored at the remake threshold so a
  // hand-edited pref can never invert the two bands.
  const cfg = useMemo<RankConfig>(() => {
    const remakeMin = Math.max(0, rankPrefs.remakeMaxMin);
    return {
      ...DEFAULT_RANK_CONFIG,
      remakeMaxMs: remakeMin * 60_000,
      aramMaxMs: Math.max(remakeMin, rankPrefs.aramMaxMin) * 60_000,
      aramWeight: rankPrefs.aramWeight,
      baseLp: rankPrefs.baseLp,
    };
  }, [rankPrefs]);

  // Every FINISHED session ever, chronological, classified and joined to its
  // verdict. The session still running is excluded — a game in progress has no
  // result yet, and its duration is still growing.
  const rows = useMemo<RankSessionRow[]>(() => {
    const rootOf = (taskId: string): string => {
      let cur = taskId;
      const seen = new Set<string>();
      while (index.parentOf.has(cur) && !seen.has(cur)) {
        seen.add(cur);
        cur = index.parentOf.get(cur)!;
      }
      return cur;
    };
    const timed = groupIntoSessions(blocks, now)
      .filter((s) => s.blocks.every((b) => b.endedAt !== undefined))
      .map((s) => {
        const perTask = new Map<string, number>();
        for (const b of s.blocks) {
          const ms = Math.max(0, (b.endedAt ?? s.endedAt) - b.startedAt);
          perTask.set(b.taskId, (perTask.get(b.taskId) ?? 0) + ms);
        }
        let topId: string | null = null;
        let topMs = -1;
        for (const [id, ms] of perTask) {
          if (ms > topMs) {
            topMs = ms;
            topId = id;
          }
        }
        // Dominant TYPE, computed the same way the Time Blocks session frame
        // picks its border colour: most minutes wins.
        const perType = new Map<string, number>();
        for (const [taskId, ms] of perTask) {
          const ty = tasksById.get(taskId)?.type;
          if (ty) perType.set(ty, (perType.get(ty) ?? 0) + ms);
        }
        let typeId: string | undefined;
        let topTypeMs = -1;
        for (const [ty, ms] of perType) {
          if (ms > topTypeMs) {
            topTypeMs = ms;
            typeId = ty;
          }
        }
        const goal = topId ? tasksById.get(rootOf(topId)) : undefined;
        const durationMs = Math.max(0, s.endedAt - s.startedAt);
        return {
          id: s.id,
          startedAt: s.startedAt,
          durationMs,
          kind: classifySession(durationMs, cfg),
          verdict: sessionVerdicts.get(s.id)?.verdict ?? null,
          kda: sessionKda.get(s.id),
          laps: s.blocks.length,
          typeId,
          goalTitle: goal?.title ?? t('analytics.rank.unknownGoal'),
          goalColor: goal ? byTypeId(goal.type)?.color : undefined,
          goalGroups: sessionGoalBreakdown(s, {
            tasksById,
            index,
            typeColorOf: (task) => byTypeId(task.type)?.color,
            nowMs: now,
            deletedLabel: t('common.deletedTask'),
          }),
          manual: false,
        };
      });
    // Games added by hand ride the same rails: verdict and K/D/A are looked up
    // by their id exactly like a session's. Merged by time, because the ladder
    // replays `rows` in order and a game played at lunch belongs between the
    // morning's sittings and the evening's.
    const manual: RankSessionRow[] = manualGames.map((g) => ({
      id: g.id,
      startedAt: g.playedAt,
      durationMs: 0,
      kind: g.mode,
      verdict: sessionVerdicts.get(g.id)?.verdict ?? null,
      kda: sessionKda.get(g.id),
      laps: 0,
      typeId: undefined,
      goalTitle: g.title,
      goalColor: undefined,
      goalGroups: [],
      manual: true,
    }));
    return [...timed, ...manual].sort((a, b) => a.startedAt - b.startedAt);
  }, [blocks, now, cfg, tasksById, index, sessionVerdicts, sessionKda, byTypeId, t, manualGames]);

  const games = useMemo<LadderGame[]>(
    () =>
      rows
        .filter((r) => r.kind !== 'remake' && (r.verdict === 'win' || r.verdict === 'loss'))
        .map((r) => ({
          id: r.id,
          startedAt: r.startedAt,
          durationMs: r.durationMs,
          kind: r.kind as 'aram' | 'ranked',
          win: r.verdict === 'win',
        })),
    [rows],
  );
  const ladder = useMemo(() => computeLadder(games, cfg), [games, cfg]);
  // The same rated set, carrying each game's dominant type — `LadderGame` has no
  // room for it (the engine is deliberately ignorant of task types).
  const ratedTypeGames = useMemo(
    () =>
      rows
        .filter((r) => r.kind !== 'remake' && (r.verdict === 'win' || r.verdict === 'loss'))
        // A hand-added game has no task type; it gets a bucket of its own rather
        // than being lumped in with sessions whose tasks were never typed.
        .map((r) => ({ typeId: r.manual ? RANK_MANUAL_TYPE_KEY : r.typeId, win: r.verdict === 'win' })),
    [rows],
  );
  // Session id → its dominant type's colour, so the climb's dots can speak the
  // app's own colour language (A1) instead of win/loss red-green. The curve's
  // up/down slope already tells wins from losses, so a second red/green on the
  // dots is pure redundancy; the type colour instead answers "which role was I
  // grinding while I climbed?". Untyped sessions fall back to the dim ink.
  const typeColorById = useMemo(() => {
    const m = new Map<string, string | undefined>();
    for (const r of rows) m.set(r.id, r.typeId ? byTypeId(r.typeId)?.color : undefined);
    return m;
  }, [rows, byTypeId]);

  // ── Today's record ───────────────────────────────────────────────────────
  // Every sitting that ENDED today, judged or not: this is where win/loss and
  // K/D/A get decided, and it only ever shows today.
  //
  // It used to be a backlog queue of every unjudged session ever, bucketed by
  // day/week/month with paging. The user retired that (2026-08-23): "这样就能让
  // 过去真正地过去，如果有漏掉的，那就说明不上心，活该漏掉". A session you
  // never got round to judging simply never counted — that isn't a bug in the
  // ladder, it's the ladder's whole discipline. Yesterday is closed.
  //
  // Judged sittings stay on the list rather than disappearing off it: the point
  // is to see TODAY, and a day you went 3–1 should look like a day you went
  // 3–1, not like an empty page. Re-judging is a click, un-judging is clicking
  // the same verdict again (X3 — a call the user made is a call they can take
  // back).
  // Which slice of the record is on screen. The SCALE is a standing preference
  // (`AnalyticsBlock.rankPendingScale`, reused from the retired backlog queue);
  // which day or week you paged to is transient — you come back to this page to
  // see where you are, not where you were browsing (V0).
  const [bucketBack, setBucketBack] = useState(0);
  useEffect(() => {
    setBucketBack(0);
  }, [recordScale]);
  const bucket = useMemo(() => {
    if (recordScale === 'week') {
      const start = subWeeks(startOfWeek(now, { weekStartsOn }), bucketBack);
      return { start: start.getTime(), end: addWeeks(start, 1).getTime() };
    }
    const start = subDays(startOfDay(now), bucketBack);
    return { start: start.getTime(), end: addDays(start, 1).getTime() };
  }, [recordScale, bucketBack, now, weekStartsOn]);
  const isCurrentBucket = bucketBack === 0;

  // ── The record ───────────────────────────────────────────────────────────
  // Every sitting that started inside the shown day/week, judged or not: this
  // is where win/loss and K/D/A get decided.
  //
  // It replaced a backlog queue of every unjudged session ever (2026-08-23):
  // "让过去真正地过去，如果有漏掉的，那就说明不上心，活该漏掉". Paging exists
  // to LOOK at your own record by day or by week, not to work off arrears — the
  // page always opens on today.
  //
  // Judged sittings stay on the list rather than disappearing off it: a day you
  // went 3–1 should look like a day you went 3–1, not like an empty page.
  // Re-judging is a click, un-judging is clicking the same verdict again
  // (X3 — a call the user made is a call they can take back).
  const todayRows = useMemo(
    () =>
      rows
        .filter(
          (r) => r.kind !== 'remake' && r.startedAt >= bucket.start && r.startedAt < bucket.end,
        )
        .sort((a, b) => b.startedAt - a.startedAt),
    [rows, bucket],
  );
  // Timed rows only reserve the delete column when a hand-added row is on
  // screen to line up with — otherwise it would be a gap that explains nothing.
  const hasManualInView = useMemo(() => todayRows.some((r) => r.manual), [todayRows]);
  const todayWins = useMemo(() => todayRows.filter((r) => r.verdict === 'win').length, [todayRows]);
  const todayLosses = useMemo(
    () => todayRows.filter((r) => r.verdict === 'loss').length,
    [todayRows],
  );
  const todayUnjudged = useMemo(
    () => todayRows.filter((r) => r.verdict === null).length,
    [todayRows],
  );
  const bucketLabel = useMemo(
    () =>
      recordScale === 'week'
        ? `${format(bucket.start, 'M/d', { locale })} – ${format(bucket.end - 1, 'M/d', { locale })}`
        : format(bucket.start, 'M/d EEE', { locale }),
    [recordScale, bucket, locale],
  );

  const remakes = useMemo(() => rows.filter((r) => r.kind === 'remake').length, [rows]);
  const skipped = useMemo(() => rows.filter((r) => r.verdict === 'skip').length, [rows]);

  // Rows the user has opened up into their full goal → task tree. Transient by
  // design: which sessions you were inspecting isn't a standing preference.
  const [expandedSessions, setExpandedSessions] = useState<ReadonlySet<string>>(
    () => new Set<string>(),
  );

  // Curve paging: page 0 is the most recent `windowGames`, higher pages walk
  // back through history. Reset when the span changes so we snap to "now".
  const [page, setPage] = useState(0);
  useEffect(() => {
    setPage(0);
  }, [windowGames]);
  const total = ladder.points.length;
  const end = Math.max(0, total - page * windowGames);
  const start = Math.max(0, end - windowGames);
  const shown = useMemo(() => ladder.points.slice(start, end), [ladder.points, start, end]);
  const hasOlder = start > 0;

  // Y domain: snap to whole divisions around what the window actually covers,
  // with a two-division floor so a flat stretch doesn't blow up into a
  // meaningless zigzag. Never dips below Iron IV 0.
  const domain = useMemo(() => {
    if (shown.length === 0) return { lo: 0, hi: 200 };
    let lo = Infinity;
    let hi = -Infinity;
    for (const p of shown) {
      lo = Math.min(lo, p.lpBefore, p.lpAfter);
      hi = Math.max(hi, p.lpBefore, p.lpAfter);
    }
    lo = Math.max(0, Math.floor(lo / LP_PER_DIVISION) * LP_PER_DIVISION);
    hi = Math.ceil(hi / LP_PER_DIVISION) * LP_PER_DIVISION;
    // One division of headroom is enough. Forcing TWO left a short curve
    // squashed into the bottom half with a blank division above it.
    if (hi - lo < LP_PER_DIVISION) hi = lo + LP_PER_DIVISION;
    return { lo, hi };
  }, [shown]);
  const span = domain.hi - domain.lo;
  /** LP → 0 (bottom) .. 100 (top) percentage. */
  const pctOf = (lp: number) => ((lp - domain.lo) / span) * 100;

  // Tier bands behind the curve + the division gridlines on top of them.
  const bands = useMemo(() => {
    const out: { key: string; color: string; topPct: number; heightPct: number }[] = [];
    for (let i = 0; i < TIERS.length; i++) {
      const tier = TIERS[i]!;
      const ceiling = i + 1 < TIERS.length ? TIERS[i + 1]!.floor : Infinity;
      const lo = Math.max(tier.floor, domain.lo);
      const hi = Math.min(ceiling, domain.hi);
      if (hi <= lo) continue;
      const topPct = 100 - pctOf(hi);
      out.push({ key: tier.key, color: tier.color, topPct, heightPct: pctOf(hi) - pctOf(lo) });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [domain.lo, domain.hi, span]);

  const grid = useMemo(() => ladderGridLines(domain.lo, domain.hi), [domain.lo, domain.hi]);
  /** Gutter width from the widest LP number actually on the axis (~5.5px per
   *  digit at 9px tabular), not a fixed column that may or may not fit. */
  const yGutterPx = useMemo(
    () => Math.ceil(Math.max(1, ...grid.map((g) => String(g.lp).length)) * 5.5) + 2,
    [grid],
  );

  /** The window's games grouped into calendar days, each carrying where its run
   *  sits on the 0–100 x scale. Drives the day separators and the date axis. */
  const dayGroups = useMemo(() => {
    const out: { dayStart: number; count: number; startPct: number; centerPct: number }[] = [];
    const n = shown.length;
    if (n === 0) return out;
    let runStart = 0;
    const flush = (endExclusive: number) => {
      const count = endExclusive - runStart;
      out.push({
        dayStart: startOfDay(shown[runStart]!.startedAt).getTime(),
        count,
        // Vertex i+1 carries game i, so a run [runStart, end) spans x from
        // runStart/n to end/n on the same scale the polyline uses.
        startPct: (runStart / n) * 100,
        centerPct: ((runStart + endExclusive) / 2 / n) * 100,
      });
      runStart = endExclusive;
    };
    for (let i = 1; i < n; i++) {
      if (startOfDay(shown[i]!.startedAt).getTime() !== startOfDay(shown[i - 1]!.startedAt).getTime()) {
        flush(i);
      }
    }
    flush(n);
    return out;
  }, [shown]);
  /** Label every day when they fit, else every k-th — roughly 9 labels max. */
  const dayLabelStride = Math.max(1, Math.ceil(dayGroups.length / 9));
  /** Tier names down the left gutter — including the tier the bottom edge sits
   *  in, which has no gridline of its own inside the window. */
  const gutterLabels = useMemo(() => {
    const out: { lp: number; key: string; color: string }[] = grid
      .filter((g) => g.tier)
      .map((g) => ({ lp: g.lp, key: g.tier!.key, color: g.tier!.color }));
    const bottom = describeRank(domain.lo);
    if (!out.some((o) => o.key === bottom.tier.key)) {
      out.unshift({ lp: domain.lo, key: bottom.tier.key, color: bottom.tier.color });
    }
    return out;
  }, [grid, domain.lo]);

  // Polyline: N games make N+1 vertices — the LP the window opened on, then one
  // per result. x is the game's slot, evenly spaced.
  const linePoints = useMemo(() => {
    if (shown.length === 0) return '';
    const n = shown.length;
    const verts: string[] = [`0,${(100 - pctOf(shown[0]!.lpBefore)).toFixed(3)}`];
    shown.forEach((p, i) => {
      verts.push(`${(((i + 1) / n) * 100).toFixed(3)},${(100 - pctOf(p.lpAfter)).toFixed(3)}`);
    });
    return verts.join(' ');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, domain.lo, domain.hi, span]);

  const pos = ladder.position;
  const placing = ladder.placementsLeft > 0;
  const played = ladder.wins + ladder.losses;
  const toNext = pos.nextTierAt !== null ? pos.nextTierAt - ladder.lp : null;
  const peakLabel = formatRank(describeRank(ladder.peakLp), t);
  const recent = ladder.points.slice(-20);

  // Hand-added games by id: the curve's hover card names them instead of
  // printing a 0-minute duration.
  const manualTitleById = useMemo(
    () => new Map(rows.filter((r) => r.manual).map((r) => [r.id, r.goalTitle])),
    [rows],
  );
  // Which hand-added game's name is being typed. A new game opens straight into
  // it — you add a game in order to say what it was.
  const [editingTitleId, setEditingTitleId] = useState<string | null>(null);
  const addManualGame = async () => {
    // Today / this week: now. A past day or week you paged back to: its last
    // moment, so the game lands inside the slice you are looking at — the time
    // picker on the row moves it to when it really happened.
    const playedAt = isCurrentBucket ? Date.now() : bucket.end - 60_000;
    const game = await onAddManualGame({ title: '', mode: 'ranked', playedAt });
    setEditingTitleId(game.id);
  };
  const commitTitle = (id: string, raw: string) => {
    setEditingTitleId(null);
    const title = raw.trim();
    const cur = manualTitleById.get(id);
    if (cur !== undefined && title !== cur) void onUpdateManualGame(id, { title });
  };

  const modeLabel = (kind: SessionKind) =>
    t(
      kind === 'ranked'
        ? 'analytics.rank.modeRanked'
        : kind === 'aram'
          ? 'analytics.rank.modeAram'
          : 'analytics.rank.modeRemake',
    );

  return (
    <section className="space-y-2">
      <header className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="text-body font-medium text-[var(--color-fg-dim)] uppercase tracking-wide">
          {t('analytics.rank.title')}
        </h2>
        <span className="text-caption text-[var(--color-fg-dim)] tabular-nums">
          {t('analytics.rank.record', { w: ladder.wins, l: ladder.losses })}
          {ladder.winRate !== null && ` · ${(ladder.winRate * 100).toFixed(0)}%`}
        </span>
      </header>

      {/* ── Rank badge: where the user stands right now ───────────────── */}
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-elev)] p-3">
        <div className="shrink-0">
          {/* `size` is the WINGSPAN, and the crest is wider than it is tall —
              96 wide lands at 80 tall, a little above the height the old
              shield-only badge occupied. */}
          <RankEmblem tierKey={pos.tier.key} numeral={pos.numeral} size={96} />
        </div>
        <div className="min-w-[9rem] flex-1">
          {placing ? (
            <>
              <div className="text-heading font-medium">{t('analytics.rank.placements')}</div>
              <div className="mt-1 text-label text-[var(--color-fg-dim)] tabular-nums">
                {t('analytics.rank.placementsLeft', {
                  done: played,
                  total: played + ladder.placementsLeft,
                })}
              </div>
            </>
          ) : (
            <>
              <div className="flex items-baseline gap-2">
                <span className="text-heading font-medium" style={{ color: pos.tier.color }}>
                  {formatRank(pos, t)}
                </span>
                <span className="text-body tabular-nums text-[var(--color-fg-dim)]">
                  {pos.displayLp} LP
                </span>
              </div>
              {/* Progress inside the current division (apex: toward the next
                  apex threshold, which is what the client's own bar tracks). */}
              <div className="mt-1.5 h-1.5 w-full rounded-full bg-[var(--color-bg-hover)] overflow-hidden">
                <div
                  className="h-full rounded-full transition-[width]"
                  style={{
                    width: `${Math.min(
                      100,
                      pos.nextTierAt !== null && pos.tier.divisions === 0
                        ? ((ladder.lp - pos.tier.floor) /
                            Math.max(1, pos.nextTierAt - pos.tier.floor)) *
                            100
                        : (pos.displayLp / LP_PER_DIVISION) * 100,
                    ).toFixed(1)}%`,
                    background: pos.tier.color,
                  }}
                />
              </div>
              <div className="mt-1 text-caption text-[var(--color-fg-dim)] tabular-nums">
                {toNext !== null
                  ? t('analytics.rank.toNext', {
                      tier: t(rankTierKey(TIERS[pos.tierIndex + 1]!.key)),
                      lp: toNext,
                    })
                  : t('analytics.rank.atTop')}
                {/* Peak is worth saying only when it's a DIFFERENT rank — "peak
                    Silver IV" while sitting in Silver IV is pure noise. */}
                {peakLabel !== formatRank(pos, t) &&
                  ` · ${t('analytics.rank.peak', { rank: peakLabel })}`}
              </div>
            </>
          )}
        </div>
        {/* Recent form — the client's own W/L strip, newest on the right. */}
        <div className="ml-auto flex shrink-0 flex-col items-end gap-1">
          {recent.length > 0 && (
            <div className="flex gap-0.5">
              {recent.map((p) => (
                <Tooltip
                  key={p.id}
                  delayMs={RANK_HOVER_DELAY_MS}
                  content={
                    <div className="space-y-0.5">
                      <div
                        className="font-medium tabular-nums"
                        style={{ color: p.win ? RANK_WIN_COLOR : RANK_LOSS_COLOR }}
                      >
                        {t(p.win ? 'analytics.rank.win' : 'analytics.rank.loss')}{' '}
                        {p.deltaLp >= 0 ? '+' : ''}
                        {p.deltaLp} LP
                      </div>
                      <div className="text-[var(--color-fg-dim)] tabular-nums">
                        {format(p.startedAt, 'M/d HH:mm', { locale })} · {modeLabel(p.kind)}
                      </div>
                    </div>
                  }
                >
                  <span
                    className="inline-block rounded-[2px]"
                    style={{
                      width: 8,
                      height: 14,
                      background: p.win ? RANK_WIN_COLOR : RANK_LOSS_COLOR,
                      // ARAM carries half the swing, so it reads as a fainter
                      // mark rather than a different colour.
                      opacity: p.kind === 'aram' ? 0.45 : 1,
                    }}
                  />
                </Tooltip>
              ))}
            </div>
          )}
          {Math.abs(ladder.streak) >= 2 && (
            <span
              className="text-caption tabular-nums"
              style={{ color: ladder.streak > 0 ? RANK_WIN_COLOR : RANK_LOSS_COLOR }}
            >
              {t(ladder.streak > 0 ? 'analytics.rank.winStreak' : 'analytics.rank.lossStreak', {
                n: Math.abs(ladder.streak),
              })}
            </span>
          )}
        </div>
      </div>

      {/* ── Window controls ──────────────────────────────────────────── */}
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <div className="inline-flex items-center rounded-md border border-[var(--color-border)] bg-[var(--color-bg-elev)] p-0.5">
          {RANK_WINDOW_PRESETS.map((n) => (
            <button
              key={n}
              onClick={() => onSetWindow(n)}
              className={clsx(
                'px-1.5 py-0.5 rounded text-caption tabular-nums transition-colors',
                n === windowGames
                  ? 'bg-[var(--color-bg-hover)] text-[var(--color-accent)] font-medium'
                  : 'text-[var(--color-fg-dim)] hover:text-[var(--color-fg)]',
              )}
            >
              {t('analytics.rank.gamesUnit', { n })}
            </button>
          ))}
        </div>
        <span className="text-caption text-[var(--color-fg-dim)] tabular-nums truncate">
          {shown.length > 0
            ? t('analytics.rank.rangeLabel', { from: start + 1, to: end, total })
            : ''}
        </span>
        <div className="inline-flex items-center gap-1">
          <Tooltip delayMs={RANK_HOVER_DELAY_MS} content={t('analytics.timeHistory.olderRange')}>
            <button onClick={() => setPage((p) => p + 1)} disabled={!hasOlder} className="h-6 w-6 flex items-center justify-center rounded text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)] disabled:opacity-30 disabled:hover:bg-transparent">
              <ChevronLeft size={14} />
            </button>
          </Tooltip>
          <Tooltip delayMs={RANK_HOVER_DELAY_MS} content={t('analytics.timeHistory.newerRange')}>
            <button onClick={() => setPage((p) => Math.max(0, p - 1))} disabled={page === 0} className="h-6 w-6 flex items-center justify-center rounded text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)] disabled:opacity-30 disabled:hover:bg-transparent">
              <ChevronRight size={14} />
            </button>
          </Tooltip>
        </div>
      </div>

      {/* ── The climb ────────────────────────────────────────────────── */}
      <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-elev)]/40 p-3">
        {shown.length === 0 ? (
          <div className="py-10 text-center text-body text-[var(--color-fg-dim)]">
            {t('analytics.rank.emptyCurve')}
          </div>
        ) : (
          <div className="flex gap-1.5">
            {/* Y gutter = the cumulative LP number at every gridline. Sized to
                the widest label rather than a fixed width — the earlier fixed
                46px column held only tier NAMES, which exist just once every
                four gridlines, so it sat empty. Numbers exist at every line, so
                this one always earns its space. The tier NAME still rides
                inside the plot, on its own band line. */}
            <div
              className="relative shrink-0 text-micro tabular-nums text-[var(--color-fg-dim)]"
              style={{ height: RANK_CHART_H, width: yGutterPx }}
            >
              {grid.map((g) => (
                <span
                  key={g.lp}
                  className="absolute right-0 leading-none whitespace-nowrap"
                  style={{ bottom: `${pctOf(g.lp)}%`, transform: 'translateY(50%)' }}
                >
                  {g.lp}
                </span>
              ))}
            </div>
            <div className="relative flex-1 min-w-0" style={{ height: RANK_CHART_H }}>
              {/* Bands + gridlines + curve. `preserveAspectRatio="none"` lets a
                  0–100 viewBox stretch to any card width; the polyline keeps a
                  real 2px stroke via `vector-effect`, and every other mark here
                  is axis-aligned so nothing else distorts. */}
              <svg
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                className="absolute inset-0 h-full w-full"
              >
                {bands.map((b) => (
                  <rect
                    key={b.key}
                    x={0}
                    y={b.topPct}
                    width={100}
                    height={b.heightPct}
                    fill={b.color}
                    opacity={0.1}
                  />
                ))}
                {grid.map((g) => (
                  <line
                    key={g.lp}
                    x1={0}
                    x2={100}
                    y1={100 - pctOf(g.lp)}
                    y2={100 - pctOf(g.lp)}
                    stroke={g.tier ? g.tier.color : 'var(--color-border)'}
                    strokeWidth={1}
                    opacity={g.tier ? 0.75 : 0.4}
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
                {/* Day boundaries. Without them a per-game x axis hides the one
                    thing the dates below are claiming: which run of dots was a
                    single day's sitting. */}
                {dayGroups.slice(1).map((d) => (
                  <line
                    key={d.dayStart}
                    x1={d.startPct}
                    x2={d.startPct}
                    y1={0}
                    y2={100}
                    stroke="var(--color-border)"
                    strokeWidth={1}
                    opacity={0.5}
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
                <polyline
                  points={linePoints}
                  fill="none"
                  stroke="var(--color-accent)"
                  strokeWidth={2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                />
              </svg>
              {/* Tier names, sitting on their own band line inside the plot. */}
              {gutterLabels.map((g) => (
                <span
                  key={g.key}
                  className="pointer-events-none absolute left-0 rounded-sm px-1 text-micro font-medium leading-none tracking-wide"
                  style={{
                    bottom: `${pctOf(g.lp)}%`,
                    transform: 'translateY(50%)',
                    color: g.color,
                    background: 'color-mix(in srgb, var(--color-bg-elev) 82%, transparent)',
                  }}
                >
                  {t(`analytics.rank.short.${g.key}`)}
                </span>
              ))}
              {/* Per-game dots, as HTML so they stay round under the stretched
                  viewBox and can host the styled hover card. Coloured by the
                  session's dominant TYPE, not win/loss — the curve's slope
                  already reads as won (up) or lost (down). */}
              {shown.map((p, i) => (
                <Tooltip
                  key={p.id}
                  delayMs={RANK_HOVER_DELAY_MS}
                  content={
                    <div className="space-y-0.5">
                      <div
                        className="font-medium"
                        style={{ color: p.win ? RANK_WIN_COLOR : RANK_LOSS_COLOR }}
                      >
                        {p.isPlacement
                          ? t('analytics.rank.placementGame')
                          : t(p.win ? 'analytics.rank.win' : 'analytics.rank.loss')}
                        <span className="ml-1.5 tabular-nums">
                          {p.deltaLp >= 0 ? '+' : ''}
                          {p.deltaLp} LP
                        </span>
                        {p.shielded && (
                          <span className="ml-1.5 text-micro text-[var(--color-fg-dim)]">
                            {t('analytics.rank.shielded')}
                          </span>
                        )}
                      </div>
                      <div className="text-[var(--color-fg-dim)] tabular-nums">
                        {format(p.startedAt, 'M/d HH:mm', { locale })} · {modeLabel(p.kind)} ·{' '}
                        {manualTitleById.has(p.id)
                          ? manualTitleById.get(p.id) || t('analytics.rank.manualUntitled')
                          : formatDurationMs(p.durationMs)}
                      </div>
                      <div style={{ color: describeRank(p.lpAfter).tier.color }}>
                        → {formatRank(describeRank(p.lpAfter), t)}
                      </div>
                    </div>
                  }
                >
                  <span
                    className="absolute rounded-full pointer-events-auto"
                    style={{
                      left: `${((i + 1) / shown.length) * 100}%`,
                      bottom: `${pctOf(p.lpAfter)}%`,
                      width: p.kind === 'aram' ? 5 : 7,
                      height: p.kind === 'aram' ? 5 : 7,
                      transform: 'translate(-50%, 50%)',
                      background: typeColorById.get(p.id) ?? 'var(--color-fg-dim)',
                      boxShadow: '0 0 0 1.5px var(--color-bg-elev)',
                    }}
                  />
                </Tooltip>
              ))}
            </div>
          </div>
        )}
        {/* X axis: one label per DAY, centred over that day's run of games, with
            how many games it held (`×N`). The axis positions are still per-game
            — games aren't evenly spaced in the calendar and pretending otherwise
            would bend the curve — so the dates label spans, not ticks. Labels
            thin out by a stride when there are more days than fit. */}
        {shown.length > 0 && (
          <div className="mt-1 flex gap-1.5">
            <div className="shrink-0" style={{ width: yGutterPx }} />
            <div className="relative h-6 flex-1 min-w-0">
              {dayGroups.map((d, i) =>
                i % dayLabelStride === 0 || i === dayGroups.length - 1 ? (
                  <span
                    key={d.dayStart}
                    className="absolute top-0 -translate-x-1/2 whitespace-nowrap text-center text-micro leading-tight text-[var(--color-fg-dim)] tabular-nums"
                    style={{ left: `${d.centerPct}%` }}
                  >
                    {format(d.dayStart, 'M/d', { locale })}
                    <br />
                    <span className="opacity-70">×{d.count}</span>
                  </span>
                ) : null,
              )}
            </div>
          </div>
        )}
      </div>

      {/* ── Companion panels: when you played, and what as ───────────── */}
      <div className="grid gap-2 @2xl:grid-cols-[1.6fr_1fr]">
        <RankActivityGrid
          games={ladder.points}
          weeks={activityWeeks}
          onSetWeeks={onSetActivityWeeks}
          weekStartsOn={weekStartsOn}
          locale={locale}
          t={t}
          nowMs={now}
        />
        <RankTypeSplit games={ratedTypeGames} byTypeId={byTypeId} t={t} />
      </div>

      {/* ── The record: the one place a verdict is ever entered ─────────── */}
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
          <h3 className="text-caption uppercase tracking-wide text-[var(--color-fg-dim)]">
            {t(
              isCurrentBucket
                ? recordScale === 'week'
                  ? 'analytics.rank.thisWeekTitle'
                  : 'analytics.rank.todayTitle'
                : 'analytics.rank.recordTitle',
            )}
          </h3>
          <span className="text-micro text-[var(--color-fg-dim)] tabular-nums">
            {t('analytics.rank.modeHint', {
              remake: rankPrefs.remakeMaxMin,
              aram: rankPrefs.aramMaxMin,
            })}
            {remakes > 0 && ` · ${t('analytics.rank.remakeCount', { n: remakes })}`}
            {skipped > 0 && ` · ${t('analytics.rank.skippedCount', { n: skipped })}`}
          </span>
        </div>

        {/* Scale + paging. The scale is the same two words the rest of the
            dashboard uses; paging walks whole buckets, and the label in the
            middle is the way back to now (clicking it returns to today/this
            week — the same gesture the stack's month band uses). */}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <div className="inline-flex items-center rounded-md border border-[var(--color-border)] bg-[var(--color-bg-elev)] p-0.5">
            {(['day', 'week'] as RecordScale[]).map((sc) => (
              <button
                key={sc}
                onClick={() => onSetRecordScale(sc)}
                className={clsx(
                  'px-2 py-0.5 rounded text-caption transition-colors',
                  sc === recordScale
                    ? 'bg-[var(--color-bg-hover)] text-[var(--color-accent)] font-medium'
                    : 'text-[var(--color-fg-dim)] hover:text-[var(--color-fg)]',
                )}
              >
                {t(sc === 'week' ? 'analytics.completionHistory.scaleWeek' : 'analytics.completionHistory.scaleDay')}
              </button>
            ))}
          </div>
          <div className="inline-flex items-center gap-0.5">
            <button
              onClick={() => setBucketBack((b) => b + 1)}
              {...tip(t('analytics.rank.recordOlder'))}
              className="h-6 w-6 flex items-center justify-center rounded text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
            >
              <ChevronLeft size={14} />
            </button>
            {/* The date carries its own result. A W–L belongs to the day it
                happened on, not tacked onto the line that explains what counts
                as a remake — that line is a rulebook, this is a scoreline. */}
            <button
              onClick={() => setBucketBack(0)}
              {...tip(t('analytics.rank.recordNow'))}
              className="rounded px-2 py-0.5 text-center text-caption tabular-nums text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
            >
              <span className="text-[var(--color-fg)]">{bucketLabel}</span>
              {(todayWins > 0 || todayLosses > 0) && (
                <>
                  <span className="mx-1.5 opacity-40">·</span>
                  <span style={{ color: RANK_WIN_COLOR }}>
                    {t('analytics.rank.winsShort', { n: todayWins })}
                  </span>
                  <span className="mx-1" style={{ color: RANK_LOSS_COLOR }}>
                    {t('analytics.rank.lossesShort', { n: todayLosses })}
                  </span>
                </>
              )}
            </button>
            <button
              onClick={() => setBucketBack((b) => Math.max(0, b - 1))}
              disabled={isCurrentBucket}
              {...tip(t('analytics.rank.recordNewer'))}
              className="h-6 w-6 flex items-center justify-center rounded text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)] disabled:opacity-30 disabled:hover:bg-transparent"
            >
              <ChevronRight size={14} />
            </button>
          </div>
          {/* A game played away from the desk: no timer ran, so it is entered
              by hand and named, then judged with the same three buttons. */}
          <button
            onClick={() => void addManualGame()}
            {...tip(t('analytics.rank.addGameTip'))}
            className="ml-auto inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-caption text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
          >
            <Plus size={12} />
            {t('analytics.rank.addGame')}
          </button>
        </div>
        {todayRows.length === 0 ? (
          <EmptyState
            text={t(isCurrentBucket ? 'analytics.rank.todayEmpty' : 'analytics.rank.recordEmpty')}
          />
        ) : (
          <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-elev)]">
            <ul className="divide-y divide-[var(--color-border)]">
              {todayRows.map((r) => {
                const open = expandedSessions.has(r.id);
                return (
                  <li key={r.id} className="px-3 py-2 text-body">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
                      <div className="flex min-w-0 flex-[1_1_21rem] flex-wrap items-center gap-x-2 gap-y-1">
                      {r.manual ? (
                        <>
                          {/* A hand-added game has no session to unfold, so the
                              toggle's slot and the time column merge into one
                              picker: when it happened is the user's to say.
                              Width = its content, never a fixed guess: the
                              picker adds icon + padding + border around the
                              label, so a fixed 6.75rem clipped "11/13 15:30".
                              The min-width only keeps the mode tag in line
                              with session rows (toggle 1.25rem + gap 0.5rem +
                              time 6.5rem); a time label is never truncated. */}
                          <div className="shrink-0 min-w-[8.25rem] whitespace-nowrap tabular-nums">
                            <DateTimePicker
                              value={r.startedAt}
                              onChange={(v) => {
                                if (v !== undefined) void onUpdateManualGame(r.id, { playedAt: v });
                              }}
                              allowClear={false}
                            />
                          </div>
                          {/* Mode is the user's call too — there is no duration
                              to classify. Click flips ranked ⇄ ARAM. */}
                          <button
                            onClick={() =>
                              void onUpdateManualGame(r.id, {
                                mode: r.kind === 'ranked' ? 'aram' : 'ranked',
                              })
                            }
                            {...tip(t('analytics.rank.manualModeTip'))}
                            className="shrink-0 rounded px-1.5 py-0.5 text-micro uppercase tracking-wide transition-opacity hover:opacity-75"
                            style={{
                              color:
                                r.kind === 'ranked' ? 'var(--color-accent)' : 'var(--color-fg-dim)',
                              background: 'var(--color-bg-hover)',
                            }}
                          >
                            {modeLabel(r.kind)}
                          </button>
                          <span className="shrink-0 text-caption text-[var(--color-fg-dim)]">
                            {t('analytics.rank.manualTag')}
                          </span>
                          {editingTitleId === r.id ? (
                            <input
                              autoFocus
                              defaultValue={r.goalTitle}
                              placeholder={t('analytics.rank.manualPlaceholder')}
                              onBlur={(e) => commitTitle(r.id, e.currentTarget.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur();
                                else if (e.key === 'Escape') setEditingTitleId(null);
                              }}
                              className="min-w-[7rem] flex-1 rounded border border-[var(--color-border)] bg-[var(--color-bg)] px-1.5 py-0.5 text-body outline-none focus:border-[var(--color-accent)]"
                            />
                          ) : (
                            <button
                              onClick={() => setEditingTitleId(r.id)}
                              {...tip(t('analytics.rank.manualRenameTip'))}
                              className={clsx(
                                'min-w-[7rem] flex-1 truncate rounded px-1.5 py-0.5 -mx-1.5 text-left hover:bg-[var(--color-bg-hover)]',
                                !r.goalTitle && 'text-[var(--color-fg-dim)]',
                              )}
                            >
                              {r.goalTitle || t('analytics.rank.manualUntitled')}
                            </button>
                          )}
                        </>
                      ) : (
                        <>
                        {/* Expand toggle — the collapsed line only names the goal
                            the sitting spent MOST of its minutes on, which isn't
                            enough to recognise a session that touched several. */}
                        <button
                          onClick={() =>
                            setExpandedSessions((prev) => {
                              const next = new Set(prev);
                              if (next.has(r.id)) next.delete(r.id);
                              else next.add(r.id);
                              return next;
                            })
                          }
                          {...tip(t(open ? 'analytics.rank.collapseRow' : 'analytics.rank.expandRow'))}
                          aria-expanded={open}
                          className="shrink-0 h-5 w-5 flex items-center justify-center rounded text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
                        >
                          {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                        </button>
                        <span className="shrink-0 whitespace-nowrap text-caption tabular-nums text-[var(--color-fg-dim)] min-w-[6.5rem]">
                          {format(r.startedAt, 'M/d HH:mm', { locale })}
                        </span>
                        <span
                          className="shrink-0 rounded px-1.5 py-0.5 text-micro uppercase tracking-wide"
                          style={{
                            color:
                              r.kind === 'ranked' ? 'var(--color-accent)' : 'var(--color-fg-dim)',
                            background: 'var(--color-bg-hover)',
                          }}
                        >
                          {modeLabel(r.kind)}
                        </span>
                        <span className="shrink-0 text-caption tabular-nums text-[var(--color-fg-dim)]">
                          {formatDurationMs(r.durationMs)}
                        </span>
                        <Tooltip
                          delayMs={RANK_HOVER_DELAY_MS}
                          content={
                            <div className="space-y-0.5">
                              <div className="font-medium" style={{ color: r.goalColor }}>
                                {r.goalTitle}
                              </div>
                              <div className="text-[var(--color-fg-dim)] tabular-nums">
                                {format(r.startedAt, 'M/d HH:mm', { locale })} ·{' '}
                                {modeLabel(r.kind)} · {formatDurationMs(r.durationMs)} ·{' '}
                                {t('timeBlocks.session.laps', { n: String(r.laps) })}
                              </div>
                            </div>
                          }
                        >
                          <span
                            className="min-w-[7rem] flex-1 truncate"
                            style={r.goalColor ? { color: r.goalColor } : undefined}
                          >
                            {r.goalTitle}
                            {/* "+N" says there IS more behind the toggle. */}
                            {r.goalGroups.length > 1 && (
                              <span className="ml-1.5 text-micro tabular-nums text-[var(--color-fg-dim)]">
                                +{r.goalGroups.length - 1}
                              </span>
                            )}
                          </span>
                        </Tooltip>
                        </>
                      )}
                      </div>
                      <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-x-2 gap-y-1">
                      {/* The user's own scoring of the sitting, editable right
                          where the verdict is decided: left click +1, right
                          click −1, frame only under the cursor. Nothing here
                          computes the verdict from it (`SessionKda` rule 2) and
                          an untouched 0/0/0 is a normal day, not a gap. */}
                      <RankKdaCells
                        kda={r.kda}
                        onBump={(field, delta) =>
                          onBumpSessionKda(r.id, r.startedAt, field, delta)
                        }
                        t={t}
                      />
                      <div className="shrink-0 flex items-center gap-1">
                        {/* Clicking the call you already made takes it back —
                            the undo path lives on the row itself now that the
                            row stays on the list after judging (X3). */}
                        <RankVerdictButton
                          label={t('analytics.rank.win')}
                          color={RANK_WIN_COLOR}
                          active={r.verdict === 'win'}
                          onClick={() =>
                            void onRateSession(r.id, r.startedAt, r.verdict === 'win' ? null : 'win')
                          }
                        />
                        <RankVerdictButton
                          label={t('analytics.rank.loss')}
                          color={RANK_LOSS_COLOR}
                          active={r.verdict === 'loss'}
                          onClick={() =>
                            void onRateSession(
                              r.id,
                              r.startedAt,
                              r.verdict === 'loss' ? null : 'loss',
                            )
                          }
                        />
                        <RankVerdictButton
                          label={t('analytics.rank.skip')}
                          color="var(--color-fg-dim)"
                          active={r.verdict === 'skip'}
                          onClick={() =>
                            void onRateSession(
                              r.id,
                              r.startedAt,
                              r.verdict === 'skip' ? null : 'skip',
                            )
                          }
                        />
                      </div>
                      {/* Only a hand-added game can be deleted from here — a
                          timed session belongs to its blocks. Timed rows keep
                          an empty slot so the columns stay aligned. One click,
                          no confirm: re-adding a game is as cheap as deleting
                          it (user, 2026-10-29). */}
                      {r.manual ? (
                        <button
                          onClick={() => void onDeleteManualGame(r.id)}
                          {...tip(t('analytics.rank.manualDelete'))}
                          className="shrink-0 h-5 w-5 flex items-center justify-center rounded text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-blocked)]"
                        >
                          <Trash2 size={12} />
                        </button>
                      ) : (
                        hasManualInView && <span className="shrink-0 w-5" aria-hidden />
                      )}
                      </div>
                    </div>
                    {open && !r.manual && (
                      <div className="mt-1.5 ml-7 border-l border-[var(--color-border)] pl-3 text-label">
                        <div className="mb-1 text-micro tabular-nums text-[var(--color-fg-dim)]">
                          {format(r.startedAt, 'HH:mm', { locale })}
                          {' → '}
                          {format(r.startedAt + r.durationMs, 'HH:mm', { locale })}
                          {' · '}
                          {t('timeBlocks.session.laps', { n: String(r.laps) })}
                        </div>
                        <SessionTree groups={r.goalGroups} />
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
        {/* Says out loud what "today only" means: whatever you don't judge
            today, nobody will judge later — the ladder simply never saw it.
            Shown while something is still unjudged, and only then; a finished
            day shouldn't be lectured. */}
        {todayUnjudged > 0 && isCurrentBucket && (
          <p className="text-micro leading-relaxed text-[var(--color-fg-dim)]">
            {t(
              recordScale === 'week' ? 'analytics.rank.weekNote' : 'analytics.rank.todayNote',
              { n: todayUnjudged },
            )}
          </p>
        )}
      </div>
    </section>
  );
}

/** How many weeks of history the activity grid can show. Presets, not a cap —
 *  see V2 (`docs/relation-graph.md`): the user picks the horizon. */
// Caps at 26 weeks — a year-long grid was too wide to read. To see further back,
// page whole windows with the ‹ › arrows instead of stretching one grid.
const RANK_ACTIVITY_WEEK_PRESETS = [8, 16, 26];
const RANK_ACTIVITY_MAX_WEEKS = 26;

/** The legend's strength ramp, sampled off `rankHeatStrength` itself at every
 *  game count — so it cannot drift away from what the cells actually do. */
const RANK_HEAT_LEGEND_GRADIENT = `linear-gradient(to right, ${Array.from(
  { length: RANK_HEAT_FULL_GAMES },
  (_, i) =>
    `color-mix(in srgb, var(--color-fg-dim) ${rankHeatStrength(i + 1).toFixed(1)}%, transparent) ` +
    `${((i / (RANK_HEAT_FULL_GAMES - 1)) * 100).toFixed(1)}%`,
).join(', ')})`;
const HEAT_CELL = 11;
const HEAT_GAP = 2;

/**
 * Activity grid — one cell per day, weeks as columns, in the shape everyone
 * already knows from a contributions calendar.
 *
 * HUE says how the day went (win rate, loss-red → win-green); OPACITY says how
 * much you played (games that day, on a fixed ramp that tops out at
 * `RANK_HEAT_FULL_GAMES` — never against the busiest day on screen). That split
 * matters: a 1-win day and a 6-win day are both "good", and the grid should not
 * pretend the first was as substantial as the second.
 *
 * Only RATED games are in here. Everything inside the ranked block is about the
 * ladder, and a day full of sessions you never judged genuinely contributed
 * nothing to it — showing it as a busy day would be a lie.
 */
function RankActivityGrid({
  games,
  weeks,
  onSetWeeks,
  weekStartsOn,
  locale,
  t,
  nowMs,
}: {
  games: { startedAt: number; win: boolean; durationMs: number }[];
  weeks: number;
  onSetWeeks: (n: number) => void;
  weekStartsOn: AppPrefs['weekStartsOn'];
  locale: RenderCtx['locale'];
  t: RenderCtx['t'];
  nowMs: number;
}) {
  // How many WEEKS the window is shifted back from the current one. 0 = ends this
  // week; paging moves it a whole window at a time. Local (view) state, not a
  // saved pref — "which slice am I looking at" resets to the latest on reload,
  // the same way the ladder's own game pager does.
  const [offset, setOffset] = useState(0);
  const { columns, totalGames, totalMs, dayLabels, maxOffset } = useMemo(() => {
    const base = startOfWeek(nowMs, { weekStartsOn }).getTime();
    // Oldest rated game decides how far back paging may go — never past all data.
    let oldest = Infinity;
    for (const g of games) if (g.startedAt < oldest) oldest = g.startedAt;
    const maxOffset =
      oldest === Infinity
        ? 0
        : Math.max(0, weeksBetween(startOfWeek(oldest, { weekStartsOn }).getTime(), base));
    const clampedOffset = Math.min(offset, maxOffset);
    // Calendar weeks/days, never `× 24 h`: a cell's key has to BE the local
    // midnight `startOfDay` files the games under, or across a DST switch every
    // cell misses (lib/calendarDays.ts).
    const lastWeekStart = subWeeks(base, clampedOffset).getTime();
    const firstWeekStart = subWeeks(lastWeekStart, weeks - 1).getTime();
    const perDay = new Map<number, { games: number; wins: number; ms: number }>();
    let totalGames = 0;
    let totalMs = 0;
    for (const g of games) {
      if (g.startedAt < firstWeekStart) continue;
      const key = startOfDay(g.startedAt).getTime();
      const cur = perDay.get(key) ?? { games: 0, wins: 0, ms: 0 };
      cur.games += 1;
      if (g.win) cur.wins += 1;
      cur.ms += g.durationMs;
      perDay.set(key, cur);
      totalGames += 1;
      totalMs += g.durationMs;
    }
    const columns = Array.from({ length: weeks }, (_, w) => {
      const weekStart = addWeeks(firstWeekStart, w).getTime();
      return {
        weekStart,
        days: Array.from({ length: 7 }, (_, d) => {
          const day = addDays(weekStart, d).getTime();
          return { day, future: day > nowMs, ...(perDay.get(day) ?? { games: 0, wins: 0, ms: 0 }) };
        }),
      };
    });
    // Weekday gutter, rotated to the user's week-start pref so the rows line up
    // with the Calendar / Time Blocks views.
    const dayLabels = Array.from({ length: 7 }, (_, d) =>
      format(addDays(firstWeekStart, d), 'EEEEE', { locale }),
    );
    return { columns, totalGames, totalMs, dayLabels, maxOffset };
  }, [games, weeks, offset, weekStartsOn, nowMs, locale]);

  // ABSOLUTE scale on both channels — nothing here is measured against the rest
  // of the grid. A day with more losses than wins is RED, full stop; it must not
  // turn brown-neutral just because the surrounding weeks were also bad, and it
  // must not lighten just because some other day happened to be busier.
  //
  //   HUE      more wins → green · more losses → red · dead even → amber
  //   STRENGTH games that day on a fixed 1 → RANK_HEAT_FULL_GAMES ramp
  const cellStyle = (d: { games: number; wins: number; future: boolean }) => {
    if (d.future) return { background: 'transparent' };
    if (d.games === 0) return { background: 'var(--color-bg-hover)', opacity: 0.55 };
    const losses = d.games - d.wins;
    const hue =
      d.wins > losses ? RANK_WIN_COLOR : d.wins < losses ? RANK_LOSS_COLOR : RANK_EVEN_COLOR;
    return {
      background: `color-mix(in srgb, ${hue} ${rankHeatStrength(d.games).toFixed(1)}%, transparent)`,
    };
  };

  // Month ruler: label a month at its first column — but only when that month
  // owns enough columns to hold the label. Without the width guard a sliver month
  // at the left edge (e.g. a single trailing week of Feb before Mar opens) prints
  // its label right on top of the next one. A 3-letter month needs ~3 cells clear.
  const MIN_MONTH_LABEL_COLS = 3;
  const opensMonth = columns.map((c, i) =>
    i === 0
      ? true
      : new Date(columns[i - 1]!.weekStart).getMonth() !== new Date(c.weekStart).getMonth(),
  );
  const monthTicks = columns.map((c, i) => {
    if (!opensMonth[i]) return null;
    let next = i + 1;
    while (next < columns.length && !opensMonth[next]) next++;
    return next - i >= MIN_MONTH_LABEL_COLS ? format(c.weekStart, 'MMM', { locale }) : null;
  });

  return (
    <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-elev)] p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
        <h3 className="text-caption uppercase tracking-wide text-[var(--color-fg-dim)]">
          {t('analytics.rank.activityTitle')}
        </h3>
        <div className="flex items-center gap-1">
          <button
            onClick={() => setOffset((o) => Math.min(maxOffset, o + weeks))}
            disabled={offset >= maxOffset}
            {...tip(t('analytics.completionHistory.olderDay'))}
            className={clsx(
              'flex h-5 w-5 items-center justify-center rounded transition-colors text-[var(--color-fg-dim)]',
              offset >= maxOffset
                ? 'opacity-30'
                : 'hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]',
            )}
          >
            <ChevronLeft size={13} />
          </button>
          <button
            onClick={() => setOffset((o) => Math.max(0, o - weeks))}
            disabled={offset <= 0}
            {...tip(t('analytics.completionHistory.newerDay'))}
            className={clsx(
              'flex h-5 w-5 items-center justify-center rounded transition-colors text-[var(--color-fg-dim)]',
              offset <= 0 ? 'opacity-30' : 'hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]',
            )}
          >
            <ChevronRight size={13} />
          </button>
          <div className="inline-flex items-center rounded-md border border-[var(--color-border)] p-0.5">
          {RANK_ACTIVITY_WEEK_PRESETS.map((n) => (
            <button
              key={n}
              onClick={() => onSetWeeks(n)}
              className={clsx(
                'px-1.5 py-0.5 rounded text-micro tabular-nums transition-colors',
                n === weeks
                  ? 'bg-[var(--color-bg-hover)] text-[var(--color-accent)] font-medium'
                  : 'text-[var(--color-fg-dim)] hover:text-[var(--color-fg)]',
              )}
            >
              {t('analytics.rank.weeksUnit', { n })}
            </button>
          ))}
          </div>
        </div>
      </div>

      <div className="mt-2 overflow-x-auto">
        <div className="inline-block min-w-0">
          {/* Month ruler */}
          <div className="flex" style={{ marginLeft: 16, gap: HEAT_GAP }}>
            {monthTicks.map((m, i) => (
              <div
                key={i}
                className="text-micro text-[var(--color-fg-dim)] leading-none"
                style={{ width: HEAT_CELL }}
              >
                {m ?? ''}
              </div>
            ))}
          </div>
          <div className="mt-1 flex" style={{ gap: HEAT_GAP }}>
            {/* Weekday gutter — every other row labelled so it never crowds. */}
            <div className="flex flex-col shrink-0" style={{ gap: HEAT_GAP, width: 14 }}>
              {dayLabels.map((d, i) => (
                <div
                  key={i}
                  className="text-micro leading-none text-[var(--color-fg-dim)] text-right pr-0.5"
                  style={{ height: HEAT_CELL, lineHeight: `${HEAT_CELL}px` }}
                >
                  {i % 2 === 1 ? d : ''}
                </div>
              ))}
            </div>
            {columns.map((c) => (
              <div key={c.weekStart} className="flex flex-col" style={{ gap: HEAT_GAP }}>
                {c.days.map((d) =>
                  d.future ? (
                    <div
                      key={d.day}
                      style={{ width: HEAT_CELL, height: HEAT_CELL }}
                    />
                  ) : (
                    <Tooltip
                      key={d.day}
                      delayMs={RANK_HOVER_DELAY_MS}
                      content={
                        <div className="space-y-0.5">
                          <div className="font-medium tabular-nums">
                            {format(d.day, 'M/d EEE', { locale })}
                          </div>
                          <div className="text-[var(--color-fg-dim)] tabular-nums">
                            {d.games === 0
                              ? t('analytics.rank.noGames')
                              : `${t('analytics.rank.record', {
                                  w: d.wins,
                                  l: d.games - d.wins,
                                })} · ${formatDurationMs(d.ms)}`}
                          </div>
                        </div>
                      }
                    >
                      <div
                        className="rounded-[2px]"
                        style={{ width: HEAT_CELL, height: HEAT_CELL, ...cellStyle(d) }}
                      />
                    </Tooltip>
                  ),
                )}
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-micro text-[var(--color-fg-dim)] tabular-nums">
        <span className="whitespace-nowrap">
          {t('analytics.rank.activityTotals', {
            n: totalGames,
            dur: formatDurationMs(totalMs),
          })}
        </span>
        {/* Legend spells out BOTH absolute channels: which hue means what, and
            where the strength ramp starts and tops out. */}
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 whitespace-nowrap">
          <span className="flex items-center gap-1">
            {t('analytics.rank.lossDay')}
            <span
              className="inline-block h-2.5 w-2.5 rounded-[2px]"
              style={{ background: RANK_LOSS_COLOR }}
            />
            <span
              className="inline-block h-2.5 w-2.5 rounded-[2px]"
              style={{ background: RANK_EVEN_COLOR }}
            />
            <span
              className="inline-block h-2.5 w-2.5 rounded-[2px]"
              style={{ background: RANK_WIN_COLOR }}
            />
            {t('analytics.rank.winDay')}
          </span>
          <span className="flex items-center gap-1">
            1
            {/* The ramp is continuous, so the legend is a ramp — four sample
                chips would claim a bucketing that no longer exists. */}
            <span
              className="inline-block h-2.5 rounded-[2px]"
              style={{ width: 48, background: RANK_HEAT_LEGEND_GRADIENT }}
            />
            {t('analytics.rank.gamesPlus', { n: RANK_HEAT_FULL_GAMES })}
          </span>
        </span>
      </div>
    </div>
  );
}

/**
 * Win/loss split per task TYPE — the ladder's answer to "which role do I
 * actually play?".
 *
 * Type is the app's own colour language (A1), so this panel needs no palette of
 * its own — and it deliberately keeps the win/loss red-green OUT, since that
 * would collide with the type hues (Mission is literally red, Job near-red).
 * Each row speaks in one hue: its type's colour. The bar's LENGTH is how much
 * the type is played; within it the solid-colour portion is wins against a
 * faded-colour remainder for losses, so the win rate reads as "how full" with
 * no second colour language. The win-rate % stays neutral for the same reason.
 * Sorted by WIN RATE, best first — how much each type is played is already read
 * off the bar's length, so ranking by games too would be redundant; ties break
 * by games played.
 */
function RankTypeSplit({
  games,
  byTypeId,
  t,
}: {
  games: { typeId: string | undefined; win: boolean }[];
  byTypeId: RenderCtx['byTypeId'];
  t: RenderCtx['t'];
}) {
  const rows = useMemo(() => {
    const m = new Map<string, { games: number; wins: number }>();
    for (const g of games) {
      const key = g.typeId ?? '__untyped__';
      const cur = m.get(key) ?? { games: 0, wins: 0 };
      cur.games += 1;
      if (g.win) cur.wins += 1;
      m.set(key, cur);
    }
    return [...m.entries()]
      .map(([typeId, v]) => ({
        typeId,
        ...v,
        label:
          typeId === RANK_MANUAL_TYPE_KEY
            ? t('analytics.rank.manualTag')
            : (byTypeId(typeId)?.label ?? t('type.unset')),
        color: byTypeId(typeId)?.color ?? 'var(--color-fg-dim)',
      }))
      .sort((a, b) => b.wins / b.games - a.wins / a.games || b.games - a.games);
  }, [games, byTypeId, t]);
  const maxGames = Math.max(1, ...rows.map((r) => r.games));
  // Win / loss number columns are sized to the WIDEST count actually present (in
  // `ch`, which with tabular-nums is exactly one digit), not a fixed box — so the
  // two stay column-aligned while the gap between them shrinks to the data
  // instead of a hardcoded width that gaped wide on single-digit rows.
  const winCh = Math.max(1, ...rows.map((r) => String(r.wins).length));
  const lossCh = Math.max(1, ...rows.map((r) => String(r.games - r.wins).length));

  return (
    <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-elev)] p-3">
      <h3 className="text-caption uppercase tracking-wide text-[var(--color-fg-dim)]">
        {t('analytics.rank.typeSplitTitle')}
      </h3>
      {rows.length === 0 ? (
        <div className="py-6 text-center text-label text-[var(--color-fg-dim)]">
          {t('analytics.rank.typeSplitEmpty')}
        </div>
      ) : (
        <ul className="mt-2 space-y-2">
          {rows.map((r) => {
            const rate = r.wins / r.games;
            return (
              <li key={r.typeId} className="space-y-1">
                <div className="flex flex-wrap items-baseline gap-x-2 text-label">
                  <span
                    className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ background: r.color }}
                  />
                  <span className="min-w-[4.5rem] flex-1 truncate" style={{ color: r.color }}>
                    {r.label}
                  </span>
                  {/* Wins and losses each sit in their own right-aligned number
                      column, sized to the widest count present (`winCh`/`lossCh`)
                      so the records line up vertically down the panel while the
                      W↔L gap collapses to the data — a single-digit row no longer
                      gapes the way a fixed-width box made it. */}
                  <span className="shrink-0 tabular-nums text-[var(--color-fg-dim)]">
                    <span className="inline-block text-right" style={{ width: `${winCh}ch` }}>
                      {r.wins}
                    </span>
                    {t('analytics.rank.wUnit')}{' '}
                    <span className="inline-block text-right" style={{ width: `${lossCh}ch` }}>
                      {r.games - r.wins}
                    </span>
                    {t('analytics.rank.lUnit')}
                  </span>
                  <span className="shrink-0 w-10 text-right tabular-nums text-[var(--color-fg-dim)]">
                    {(rate * 100).toFixed(0)}%
                  </span>
                </div>
                {/* Bar LENGTH = how much this type is played (against the most
                    played one); WITHIN it the solid type colour is wins and a
                    faded remainder is losses — so win rate reads as "how full"
                    without borrowing the red/green language (which would clash
                    with the type hues — Mission is literally red). */}
                <div
                  className="h-1.5 rounded-full overflow-hidden flex"
                  style={{ width: `${(r.games / maxGames) * 100}%`, minWidth: 8 }}
                >
                  <div style={{ flex: r.wins, background: r.color }} />
                  <div
                    style={{
                      flex: r.games - r.wins,
                      background: `color-mix(in srgb, ${r.color} 22%, transparent)`,
                    }}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function RankVerdictButton({
  label,
  color,
  active,
  onClick,
}: {
  label: string;
  color: string;
  /** This is the call currently on record — filled in, and clicking takes it
   *  back rather than re-asserting it. */
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className="rounded px-2 py-0.5 text-caption border transition-colors hover:bg-[var(--color-bg-hover)]"
      style={{
        color: active ? 'var(--color-bg-elev)' : color,
        borderColor: `color-mix(in srgb, ${color} ${active ? 100 : 45}%, transparent)`,
        background: active ? color : undefined,
      }}
    >
      {label}
    </button>
  );
}

/** One sitting's K/D/A on today's record — the same interaction as the timer
 *  widget's row (left click +1, right click −1, frame on hover only), so the
 *  gesture means one thing wherever a K/D/A appears. */
function RankKdaCells({
  kda,
  onBump,
  t,
}: {
  kda: KdaCounts | undefined;
  onBump: (field: KdaField, delta: number) => void;
  t: RenderCtx['t'];
}) {
  const counts = kda ?? { kills: 0, deaths: 0, assists: 0 };
  const cell = (field: KdaField, tone: string) => (
    <button
      onClick={() => onBump(field, 1)}
      onContextMenu={(e) => {
        e.preventDefault();
        onBump(field, -1);
      }}
      {...tip(t(`timer.kda.${field}`))}
      className="rounded border border-transparent px-1 font-mono text-caption tabular-nums transition-colors hover:border-[var(--color-border)] hover:bg-[var(--color-bg-hover)]"
      style={{ color: tone }}
    >
      {counts[field]}
    </button>
  );
  return (
    <span className="shrink-0 flex items-center">
      {cell('kills', 'var(--color-fg)')}
      <span className="text-micro text-[var(--color-fg-dim)] opacity-50">/</span>
      {cell('deaths', 'var(--color-blocked)')}
      <span className="text-micro text-[var(--color-fg-dim)] opacity-50">/</span>
      {cell('assists', 'var(--color-fg-dim)')}
    </span>
  );
}

// ── Helpers ─────────────────────────────────────────────────────────────

function EmptyState({ text }: { text: string }) {
  return (
    <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-elev)] p-6 text-center text-body text-[var(--color-fg-dim)]">
      {text}
    </div>
  );
}

function PaceCard({
  title,
  actualMin,
  targetMin,
  expectedMin,
  subtitle,
  okHue,
  warnIf,
}: {
  title: string;
  actualMin: number;
  targetMin: number;
  expectedMin: number;
  subtitle: string;
  okHue: 'accent' | 'warn';
  warnIf: boolean;
}) {
  const actualPct = Math.min(100, (actualMin / Math.max(1, targetMin)) * 100);
  const expectedPct = Math.min(100, (expectedMin / Math.max(1, targetMin)) * 100);
  const fillColor = warnIf
    ? 'var(--color-blocked)'
    : okHue === 'accent'
      ? 'var(--color-accent)'
      : 'var(--color-doing)';
  return (
    <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-elev)] p-4 space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h3 className="text-body font-medium text-[var(--color-fg-dim)] uppercase tracking-wide">
          {title}
        </h3>
        <div className="text-title tabular-nums font-medium" style={{ color: fillColor }}>
          {minToHm(actualMin)}
          <span className="text-body text-[var(--color-fg-dim)] ml-1">
            / {minToHm(targetMin)}
          </span>
        </div>
      </div>
      <div className="relative h-2.5 w-full rounded-full bg-[var(--color-bg)] overflow-hidden">
        <div
          className="absolute inset-y-0 left-0 rounded-full transition-[width]"
          style={{ width: `${actualPct}%`, background: fillColor }}
        />
        {expectedPct > 0 && expectedPct < 100 && (
          <div
            className="absolute top-[-2px] bottom-[-2px] w-px bg-[var(--color-fg)]"
            style={{ left: `${expectedPct}%` }}
            {...tip(`Expected by now: ${minToHm(expectedMin)}`)}
          />
        )}
      </div>
      <div className="text-label text-[var(--color-fg-dim)]">{subtitle}</div>
    </div>
  );
}

function minToHm(raw: number): string {
  // Round FIRST: rounding only the remainder turned 599.7 into "9h60m".
  const min = Math.round(raw);
  if (min <= 0) return '0m';
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h${m}m`;
}

function minToHHMM(raw: number): string {
  const min = Math.round(raw);
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

// ── Goals block — user's anchor outcomes ───────────────────────────────────
// 「目标即任务」(X1): every card here IS a real Task — specifically a task
// with no contains-parent (goals are derived from structure, never manually
// marked). Inline create row (creates a top-level task) + one card per goal:
// title, days-to-deadline countdown, subtree progress, and the agent's last
// feasibility verdict. Title / date are inline-editable (writes go straight
// through the store). To "un-goal" something, give it a parent in table/graph.
function GoalsBlock({ ctx }: { ctx: RenderCtx }) {
  const { t, tasks, index, now, onChange } = ctx;
  // The list is a plan, so archived goals leave it; the charts sharing
  // `ctx.goalTasks` are records and keep them (V6).
  const goalTasks = useMemo(() => ctx.goalTasks.filter((g) => g.archivedAt === undefined && isGoalTask(g, index)), [ctx.goalTasks, index]);
  const { options: typeOptions } = useTaskTypes();
  const tasksById = useMemo(() => new Map(tasks.map((tk) => [tk.id, tk] as const)), [tasks]);
  useAiSource();
  const aiAvailable = aiProvider.isAvailable();

  const [newTitle, setNewTitle] = useState('');
  const [newDate, setNewDate] = useState<number | undefined>(undefined);
  const [busy, setBusy] = useState(false);

  // Agent-driven goal action modal — one goal-task at a time, one of two
  // modes: 'evaluate' (feasibility check) or 'shift' (deadline reschedule).
  // They share the same review-card surface; only the title / loading
  // copy and which `propose*` function to call differ.
  type GoalAction = { goalId: string; mode: 'evaluate' | 'shift' };
  const [action, setAction] = useState<GoalAction | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionState, setActionState] = useState<{
    ops: ChangeOp[];
    text: string;
    status: 'accepted' | 'rejected' | null;
  } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const startGoalAction = async (goal: Task, mode: 'evaluate' | 'shift') => {
    if (actionBusy) return;
    setAction({ goalId: goal.id, mode });
    setActionState(null);
    setActionError(null);
    setActionBusy(true);
    try {
      const fn = mode === 'evaluate' ? proposeGoalFeasibility : proposeDeadlineShift;
      const { ops, text } = await fn({
        provider: aiProvider,
        goal,
        tasks,
        index,
        typeOptions,
        blocks: ctx.blocks,
        dailyHours: ctx.dailyHours,
      });
      setActionState({ ops, text, status: null });
    } catch (e) {
      setActionError(aiErrorText(t, e));
    } finally {
      setActionBusy(false);
    }
  };

  const applyAction = async (ops: ChangeOp[]) => {
    setActionBusy(true);
    try {
      await applyChangeSet(ops);
      await onChange();
      setActionState((s) => (s ? { ...s, status: 'accepted' } : s));
    } catch (e) {
      setActionError(e instanceof Error ? e.message : String(e));
    } finally {
      setActionBusy(false);
    }
  };

  const closeAction = () => {
    if (actionBusy) return;
    setAction(null);
    setActionState(null);
    setActionError(null);
  };

  const submitNew = async () => {
    const title = newTitle.trim();
    if (!title || busy) return;
    const targetAt = newDate;
    setBusy(true);
    try {
      // A top-level task; the start date is what makes it a goal before it has
      // any sub-tasks (`isGoalTask`).
      await store.createTask({
        title,
        status: 'todo',
        planStartAt: startOfDay(Date.now()).getTime(),
        deadline: targetAt !== undefined && Number.isFinite(targetAt) ? targetAt : undefined,
      });
      await onChange();
      setNewTitle('');
      setNewDate(undefined);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="space-y-2">
      <h2 className="text-body font-medium text-[var(--color-fg-dim)] uppercase tracking-wide">
        {t('analytics.goals.title')}
      </h2>

      {/* Inline create row */}
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-[var(--color-border)] bg-[var(--color-bg-elev)]/40 px-3 py-2">
        <input
          value={newTitle}
          onChange={(e) => setNewTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) void submitNew();
          }}
          placeholder={t('analytics.goals.titlePlaceholder')}
          className="flex-1 min-w-[12rem] bg-transparent text-body outline-none placeholder:text-[var(--color-fg-dim)]"
        />
        <div className="w-40 shrink-0">
          <DateTimePicker value={newDate} onChange={setNewDate} showTime={false} placeholder={t('analytics.goals.date')} />
        </div>
        <button
          onClick={() => void submitNew()}
          disabled={!newTitle.trim() || busy}
          className="inline-flex items-center gap-1 rounded-md bg-[var(--color-accent-fill)] px-2 py-1 text-label font-medium text-[var(--color-on-accent)] hover:opacity-90 disabled:opacity-40"
        >
          <Plus size={12} />
          {t('analytics.goals.add')}
        </button>
      </div>

      {goalTasks.length === 0 ? (
        <EmptyState text={t('analytics.goals.empty')} />
      ) : (
        <div className="space-y-2">
          {goalTasks.map((g) => {
            const daysLeft =
              g.deadline !== undefined ? Math.ceil((g.deadline - now) / 86_400_000) : null;
            const overdue = daysLeft !== null && daysLeft < 0;
            const tight = daysLeft !== null && !overdue && daysLeft <= 3;
            // The goal's scope IS its subtree (X1) — progress rolls up from
            // every descendant task.
            const subtreeTasks = [...descendantsOf(g.id, index)]
              .map((id) => tasksById.get(id))
              .filter((x): x is Task => !!x);
            const doneCount = subtreeTasks.filter((tk) => tk.status === 'done').length;
            const feasibility = g.goalFeasibility;

            return (
              <div
                key={g.id}
                data-goal-card={g.id}
                className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-elev)]/60 px-3 py-2 scroll-mt-12 transition-colors"
              >
                <div className="flex items-start gap-2">
                  <input
                    defaultValue={g.title}
                    onBlur={(e) => {
                      const v = e.target.value.trim();
                      if (v && v !== g.title) {
                        void store.updateTask(g.id, { title: v }).then(() => onChange());
                      }
                    }}
                    className="min-w-0 flex-1 bg-transparent text-body font-medium outline-none focus:bg-[var(--color-bg-hover)] rounded px-1 -mx-1"
                  />
                  {aiAvailable && (
                    <>
                      <button
                        onClick={() => void startGoalAction(g, 'evaluate')}
                        disabled={actionBusy}
                        className="p-1 rounded-md text-[var(--color-accent)] hover:bg-[var(--color-accent)]/10 disabled:opacity-40"
                        {...tip(t('analytics.goals.evaluate'))}
                      >
                        {actionBusy && action?.goalId === g.id && action.mode === 'evaluate' ? (
                          <Loader2 size={13} className="animate-spin" />
                        ) : (
                          <Sparkles size={13} />
                        )}
                      </button>
                      {/* Shift-deadline action: only meaningful when the
                       *  Goal is overdue or the agent's last verdict
                       *  flagged it as overdue. The product's central
                       *  promise — "后挪比沉默更让用户感到确定" — gets a
                       *  one-click path here. */}
                      {(overdue || feasibility?.verdict === 'overdue') && (
                        <button
                          onClick={() => void startGoalAction(g, 'shift')}
                          disabled={actionBusy}
                          className="p-1 rounded-md text-[var(--color-doing)] hover:bg-[var(--color-doing)]/10 disabled:opacity-40"
                          {...tip(t('analytics.goals.shift'))}
                        >
                          {actionBusy && action?.goalId === g.id && action.mode === 'shift' ? (
                            <Loader2 size={13} className="animate-spin" />
                          ) : (
                            <CalendarClock size={13} />
                          )}
                        </button>
                      )}
                    </>
                  )}
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-caption">
                  <div className="-ml-2 w-40 shrink-0">
                  <DateTimePicker
                    value={g.deadline}
                    showTime={false}
                    placeholder={t('analytics.goals.date')}
                    onChange={(next) => {
                      if (next === g.deadline) return;
                      void (async () => {
                        // Same DelayRecord discipline as the table / detail
                        // panel: every shift of an existing deadline leaves
                        // a calibration trace (X4), never a guilt trail.
                        if (next !== undefined && g.deadline !== undefined) {
                          await store.recordDelay({
                            taskId: g.id,
                            previousDeadline: g.deadline,
                            newDeadline: next,
                          });
                        }
                        await store.updateTask(g.id, { deadline: next });
                        await onChange();
                      })();
                    }}
                  />
                  </div>
                  <span
                    className={clsx(
                      'tabular-nums',
                      overdue
                        ? 'text-[var(--color-blocked)] font-medium'
                        : tight
                          ? 'text-[var(--color-doing)] font-medium'
                          : 'text-[var(--color-fg-dim)]',
                    )}
                  >
                    {daysLeft === null
                      ? t('analytics.goals.noDeadline')
                      : overdue
                        ? t('analytics.goals.overdue', { n: String(-daysLeft) })
                        : t('analytics.goals.daysLeft', { n: String(daysLeft) })}
                  </span>
                  {subtreeTasks.length > 0 && (
                    <span className="text-[var(--color-fg-dim)] tabular-nums">
                      {t('analytics.goals.taskProgress', {
                        done: String(doneCount),
                        total: String(subtreeTasks.length),
                      })}
                    </span>
                  )}
                  {feasibility && (
                    <span
                      className={clsx(
                        'tabular-nums',
                        feasibility.verdict === 'ok' && 'text-[var(--color-done)]',
                        feasibility.verdict === 'tight' && 'text-[var(--color-doing)]',
                        feasibility.verdict === 'overdue' && 'text-[var(--color-blocked)]',
                        feasibility.verdict === 'unknown' && 'text-[var(--color-fg-dim)]',
                      )}
                      {...tip(feasibility.note)}
                    >
                      {t(`analytics.goals.verdict.${feasibility.verdict}`)}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Modal
        open={action !== null}
        title={
          action
            ? t(
                action.mode === 'evaluate'
                  ? 'analytics.goals.evaluateTitle'
                  : 'analytics.goals.shiftTitle',
                {
                  title: goalTasks.find((g) => g.id === action.goalId)?.title ?? '',
                },
              )
            : ''
        }
        onClose={closeAction}
        widthClass="w-[640px]"
      >
        <div className="flex flex-col gap-3 p-4">
          {actionBusy && !actionState && action && (
            <div className="flex items-center gap-2 text-body text-[var(--color-fg-dim)]">
              <Loader2 size={14} className="animate-spin" />
              {t(
                action.mode === 'evaluate'
                  ? 'analytics.goals.evaluating'
                  : 'analytics.goals.shifting',
              )}
            </div>
          )}
          {actionState?.text && actionState.status !== 'rejected' && (
            <div className="markdown-body w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-elev)]/60 px-3 py-2 text-label leading-relaxed text-[var(--color-fg)]">
              <ReactMarkdown
                remarkPlugins={[remarkGfm, remarkMath]}
                rehypePlugins={[rehypeKatex]}
                components={{ a: MarkdownLink }}
              >
                {normaliseDisplayMath(actionState.text)}
              </ReactMarkdown>
            </div>
          )}
          {actionState && (
            <ChangeSetReview
              ops={actionState.ops}
              tasks={tasks}
              applied={actionState.status}
              busy={actionBusy}
              onApply={applyAction}
              onReject={() =>
                setActionState((s) => (s ? { ...s, status: 'rejected' } : s))
              }
            />
          )}
          {actionError && (
            <div className="text-label text-[var(--color-blocked)]">{actionError}</div>
          )}
        </div>
      </Modal>
    </section>
  );
}

// ── Pace trend block — per-type learning acceleration ─────────────────────
//
// docs/ai-agent.md §9 #5 (加速度追踪). For each Task.type with enough
// samples, show recent vs lifetime estimation bias + a trend arrow:
// ↓ improving (recent more accurate), ─ steady, ↑ worsening. The user
// learns where they're getting faster vs where they keep underestimating.
//
// Types with no directional signal (not enough samples, or no clear
// movement) are still listed but with a dim "—" placeholder rather than
// being hidden — the user can see "I have 4 grind tasks, need a few more
// before a trend reads."
function PaceTrendBlock({ ctx }: { ctx: RenderCtx }) {
  const { t, acceleration, byTypeId } = ctx;
  if (acceleration.length === 0) {
    return (
      <section className="space-y-2">
        <h2 className="text-body font-medium text-[var(--color-fg-dim)] uppercase tracking-wide">
          {t('analytics.paceTrend.title')}
        </h2>
        <EmptyState text={t('analytics.paceTrend.empty')} />
      </section>
    );
  }
  const trendIcon: Record<'improved' | 'worsened' | 'steady', string> = {
    improved: '↓',
    worsened: '↑',
    steady: '─',
  };
  const trendColour: Record<'improved' | 'worsened' | 'steady', string> = {
    improved: 'text-[var(--color-done)]',
    worsened: 'text-[var(--color-blocked)]',
    steady: 'text-[var(--color-fg-dim)]',
  };
  return (
    <section className="space-y-2">
      <h2 className="text-body font-medium text-[var(--color-fg-dim)] uppercase tracking-wide">
        {t('analytics.paceTrend.title')}
      </h2>
      <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-elev)]/40">
        {acceleration.map((row) => {
          const typeOpt = byTypeId(row.typeId);
          const label = typeOpt?.label ?? t('analytics.paceTrend.uncategorised');
          const dotColor = typeOpt?.color ?? 'var(--color-fg-dim)';
          const ts = row.trendSignal;
          return (
            <div
              key={row.typeId ?? '__none'}
              className="flex items-center gap-2 px-3 py-2 border-b border-[var(--color-border)]/40 last:border-b-0"
            >
              <span
                className="h-2 w-2 rounded-full shrink-0"
                style={{ background: dotColor }}
              />
              <span className="flex-1 text-body font-medium truncate">{label}</span>
              <span className="text-caption text-[var(--color-fg-dim)] tabular-nums">
                {t('analytics.paceTrend.samples', { n: String(row.samples.length) })}
              </span>
              {ts ? (
                <span
                  className={clsx(
                    'inline-flex items-center gap-1 text-caption tabular-nums',
                    trendColour[ts.kind],
                  )}
                  {...tip(t(`analytics.paceTrend.${ts.kind}Tooltip`, {
                    recent: String(ts.recentCount),
                  }))}
                >
                  <span className="font-mono">{trendIcon[ts.kind]}</span>
                  <span>
                    {ts.lifetimeBiasPct} → {ts.recentBiasPct}
                  </span>
                </span>
              ) : (
                <span
                  className="text-caption text-[var(--color-fg-dim)] tabular-nums"
                  {...tip(t('analytics.paceTrend.needMore'))}
                >
                  —
                </span>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

// ── Estimates getting better? (docs/ai-agent.md X4 — 精确性成长曲线) ─────────
//
// One point per month: of the tasks finished that month with an estimate and
// tracked time, how far the actual landed from the estimate (median |a/e − 1|).
// The line going DOWN is the product's promise kept — "my plans are getting
// more trustworthy" made visible. Underneath: the range the assistant now
// gives estimates with (P50 / P90 of actual ÷ estimate).
function AccuracyTrendBlock({ ctx }: { ctx: RenderCtx }) {
  const { t, acceleration } = ctx;
  const samples = useMemo(
    () => acceleration.flatMap((r) => r.samples).sort((a, b) => b.completedAt - a.completedAt),
    [acceleration],
  );
  const points = useMemo(() => accuracyByMonth(samples), [samples]);
  const spread = useMemo(() => ratioQuantiles(samples), [samples]);
  const title = (
    <h2 className="text-body font-medium text-[var(--color-fg-dim)] uppercase tracking-wide">
      {t('analytics.accuracy.title')}
    </h2>
  );
  if (points.length === 0) {
    return (
      <section className="space-y-2">
        {title}
        <EmptyState text={t('analytics.accuracy.empty')} />
      </section>
    );
  }
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  const W = 560;
  const H = 120;
  const PAD = { l: 34, r: 10, t: 10, b: 20 };
  const maxE = Math.max(0.25, ...points.map((p) => p.medianError)) * 1.1;
  const x = (i: number) => PAD.l + (points.length === 1 ? (W - PAD.l - PAD.r) / 2 : (i / (points.length - 1)) * (W - PAD.l - PAD.r));
  const y = (e: number) => PAD.t + (1 - e / maxE) * (H - PAD.t - PAD.b);
  const month = (ms: number) => format(ms, 'yy-MM');
  const last = points[points.length - 1]!;
  const prev = points[points.length - 2];
  const ticks = [0, maxE / 2, maxE];
  return (
    <section className="space-y-2">
      {title}
      <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-elev)]/40 px-3 py-2.5">
        <div className="mb-1 text-caption leading-snug text-[var(--color-fg-dim)]">{t('analytics.accuracy.desc')}</div>
        <svg viewBox={`0 0 ${W} ${H}`} className="h-[120px] w-full" role="img" aria-label={t('analytics.accuracy.title')}>
          {ticks.map((v) => (
            <g key={v}>
              <line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} stroke="var(--color-border)" strokeWidth={1} strokeDasharray={v === 0 ? undefined : '2 3'} />
              <text x={PAD.l - 4} y={y(v) + 3} textAnchor="end" className="text-micro" fill="var(--color-fg-dim)">
                {pct(v)}
              </text>
            </g>
          ))}
          <polyline
            fill="none"
            stroke="var(--color-accent)"
            strokeWidth={2}
            strokeLinejoin="round"
            points={points.map((p, i) => `${x(i)},${y(p.medianError)}`).join(' ')}
          />
          {points.map((p, i) => (
            <g key={p.at}>
              <circle
                cx={x(i)}
                cy={y(p.medianError)}
                r={Math.min(6, 2.5 + Math.sqrt(p.count))}
                fill="var(--color-accent)"
                {...tip(
                  t('analytics.accuracy.point', {
                    m: month(p.at),
                    n: p.count,
                    e: pct(p.medianError),
                    r: p.medianRatio.toFixed(2),
                  }),
                )}
              />
              {(points.length <= 12 || i % Math.ceil(points.length / 12) === 0 || i === points.length - 1) && (
                <text x={x(i)} y={H - 6} textAnchor="middle" className="text-micro" fill="var(--color-fg-dim)">
                  {month(p.at)}
                </text>
              )}
            </g>
          ))}
        </svg>
        <div className="mt-1 space-y-0.5 text-label">
          {prev && (
            <div className={clsx(last.medianError < prev.medianError ? 'text-[var(--color-done)]' : 'text-[var(--color-fg-dim)]')}>
              {t('analytics.accuracy.delta', { a: pct(prev.medianError), b: pct(last.medianError) })}
            </div>
          )}
          {spread.sampleCount > 0 && (
            <div className="text-[var(--color-fg-dim)]">
              {t('analytics.accuracy.spread', { a: spread.p50.toFixed(2), b: spread.p90.toFixed(2), n: spread.sampleCount })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

// ── Daily AI token consumption ──────────────────────────────────────────────
//
// One stacked bar per day over a selectable, pageable window (same controls as
// the time chart), each split into prompt (input) and completion (output) so
// the user can read which side dominates their cost. Y-axis + non-clipping date
// strip come from the shared `DailyBars`.
//
// Records come from `store.listTokenUsage()`, written by `LoggingProvider` in
// `src/lib/ai/index.ts` on every chat call (agent turns, AI-estimate runs,
// summarization, feasibility, deadline-shift, …). We load a wide trailing range
// once so paging back doesn't re-query; failures in the logger are silent, so
// this view shows whatever did make it in.
function TokenUsageBlock({
  ctx,
  windowDays,
  onSetWindow,
}: {
  ctx: RenderCtx;
  windowDays: number;
  onSetWindow: (n: number) => void;
}) {
  const { t, locale, dayStartMs } = ctx;
  const LOAD_DAYS = 365;
  const PROMPT_COLOR = 'var(--color-accent)';
  // Cache hits are prompt tokens billed at a discount — same hue, faded, so
  // the bar still reads as "input" while showing how much of it was cheap.
  const CACHED_COLOR = 'color-mix(in srgb, var(--color-accent) 40%, transparent)';
  const COMPLETION_COLOR = 'var(--color-done)';
  const [records, setRecords] = useState<TokenUsageRecord[] | null>(null);

  const [offset, setOffset] = useState(0);
  useEffect(() => {
    setOffset(0);
  }, [windowDays]);
  // Calendar-day steps, never `× 24 h` (lib/calendarDays.ts).
  const lastDay = subDays(dayStartMs, offset * windowDays).getTime();
  const firstDay = subDays(lastDay, windowDays - 1).getTime();

  // Load a wide trailing range once (re-loads only when the day rolls over) so
  // paging back through windows never re-queries the store.
  useEffect(() => {
    let alive = true;
    const since = subDays(dayStartMs, LOAD_DAYS - 1).getTime();
    void store.listTokenUsage({ from: since }).then((rows) => {
      if (alive) setRecords(rows);
    });
    return () => {
      alive = false;
    };
  }, [dayStartMs]);

  // Per-day buckets for the current window, oldest → newest. Empty days stay at
  // zero so the X axis is continuous ("I didn't touch the agent on Tuesday").
  const { days, windowTotal } = useMemo(() => {
    const out: { dayStart: number; prompt: number; cached: number; completion: number }[] = [];
    for (let i = 0; i < windowDays; i++) {
      out.push({ dayStart: addDays(firstDay, i).getTime(), prompt: 0, cached: 0, completion: 0 });
    }
    if (records) {
      for (const r of records) {
        const bucket = dayIndexIn(r.at, firstDay);
        if (bucket < 0 || bucket >= windowDays) continue;
        out[bucket]!.prompt += r.prompt;
        out[bucket]!.cached += Math.min(r.cached ?? 0, r.prompt);
        out[bucket]!.completion += r.completion;
      }
    }
    const windowTotal = out.reduce((acc, d) => acc + d.prompt + d.completion, 0);
    return { days: out, windowTotal };
  }, [records, firstDay, windowDays]);

  const max = useMemo(() => Math.max(0, ...days.map((d) => d.prompt + d.completion)), [days]);
  const axis = useMemo(
    () => niceAxis(max, [100, 200, 500, 1_000, 2_000, 5_000, 10_000, 20_000, 50_000, 100_000, 200_000, 500_000, 1_000_000, 2_000_000, 5_000_000]),
    [max],
  );

  // No usage anywhere in the loaded range → the block has nothing to show.
  if (records !== null && records.length === 0) {
    return (
      <section className="space-y-2">
        <h2 className="text-body font-medium text-[var(--color-fg-dim)] uppercase tracking-wide">
          {t('analytics.tokenUsage.title')}
        </h2>
        <EmptyState text={t('analytics.tokenUsage.empty')} />
      </section>
    );
  }

  const spanText = `${format(firstDay, 'M/d', { locale })} – ${format(lastDay, 'M/d', { locale })}`;
  const barDays = days.map((d) => {
    const total = d.prompt + d.completion;
    return {
      dayStart: d.dayStart,
      total,
      // Cached prompt first → sits at the bottom of the flex-col-reverse
      // stack, the rest of the prompt above it, completion on top.
      segments: [
        { color: CACHED_COLOR, value: d.cached },
        { color: PROMPT_COLOR, value: d.prompt - d.cached },
        { color: COMPLETION_COLOR, value: d.completion },
      ],
      tooltip:
        total === 0
          ? t('analytics.tokenUsage.barEmpty', { d: format(d.dayStart, 'M/d', { locale }) })
          : t('analytics.tokenUsage.barTooltip', {
              d: format(d.dayStart, 'M/d', { locale }),
              p: String(d.prompt),
              h: String(d.cached),
              c: String(d.completion),
              tot: String(total),
            }),
    };
  });

  return (
    <section className="space-y-2">
      <header className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="text-body font-medium text-[var(--color-fg-dim)] uppercase tracking-wide">
          {t('analytics.tokenUsage.title')}
        </h2>
        <span className="text-caption text-[var(--color-fg-dim)] tabular-nums">
          {spanText} · {formatTokens(windowTotal)}
        </span>
      </header>

      <HistoryWindowControls
        windowDays={windowDays}
        onSetWindow={onSetWindow}
        offset={offset}
        onOlder={() => setOffset((o) => o + 1)}
        onNewer={() => setOffset((o) => Math.max(0, o - 1))}
        t={t}
      />

      <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-elev)]/40 p-3">
        {/* Legend */}
        <div className="mb-2 flex items-center gap-3 text-micro text-[var(--color-fg-dim)]">
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-sm" style={{ background: PROMPT_COLOR }} />
            {t('analytics.tokenUsage.legendPrompt')}
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-sm" style={{ background: CACHED_COLOR }} />
            {t('analytics.tokenUsage.legendCached')}
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-sm" style={{ background: COMPLETION_COLOR }} />
            {t('analytics.tokenUsage.legendCompletion')}
          </span>
        </div>
        {windowTotal === 0 ? (
          <div className="py-10 text-center text-body text-[var(--color-fg-dim)]">
            {t('analytics.tokenUsage.emptyRange')}
          </div>
        ) : (
          <DailyBars
            days={barDays}
            niceMax={axis.niceMax}
            ticks={axis.ticks}
            formatTick={(v) => (v === 0 ? '0' : formatTokens(v))}
            windowDays={windowDays}
            dayStartMs={dayStartMs}
            locale={locale}
          />
        )}
      </div>
    </section>
  );
}

