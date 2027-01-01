import type { Side } from '@/lib/agent/facets';
import type { TimelineRangeKey } from '@/lib/timelineRange';
import { DEFAULT_MATCH_PREFS, type MatchTimelinePrefs } from '@/lib/matchTimeline';
import { DEFAULT_DAY_PART_BOUNDS, type DayPartBounds } from '@/lib/dayParts';
import {
  DEFAULT_HOURLY_RANGE,
  DEFAULT_SCHEDULE_SLOTS,
  type HourlyRange,
  type ScheduleSlot,
} from '@/lib/schedule';
import type { ScheduleLayout, ViewKey } from './domain';
import { ALL_VIEWS, BASIC_VIEWS, type ExtraKey } from '@/lib/modules';
import { DEFAULT_PACE_SEGMENTS, type PaceSegment } from '@/lib/dailySchedule';

/** Time Blocks view grouping. See `AppPrefs.timeBlocksMode`. */
export type TimeBlocksMode = 'blocks' | 'sessions' | 'dayParts';

/**
 * - `stopwatch`: count up, showing only the current task's time.
 * - `session`: count up, ALSO showing the continuous desk-session total that
 *   spans seamless task switches (each switch without a Stop is a "lap").
 * - `pomodoro`: count down from a fixed duration.
 */
export type TimerMode = 'stopwatch' | 'session' | 'pomodoro';
export type ClockFace = 'digital' | 'analog';

export interface TimerPrefs {
  mode: TimerMode;
  face: ClockFace;
  /** Only used when mode === 'pomodoro'. */
  pomodoroMinutes: number;
  /** The LoL match clock laid over the session (see lib/matchTimeline.ts).
   *  Every phase and objective time in here is the user's to edit — Riot moves
   *  them every season, so the built-in list is a preset, not a constant. */
  match: MatchTimelinePrefs;
}

export const DEFAULT_TIMER_PREFS: TimerPrefs = {
  mode: 'stopwatch',
  face: 'digital',
  pomodoroMinutes: 25,
  match: DEFAULT_MATCH_PREFS,
};

// — App-level appearance ———————————————————————————————————————————

export type ThemeMode = 'dark' | 'light' | 'sepia' | 'mint' | 'system';
/** `look`: the face of the chosen style. Choosing a style sets this again. */
export type Typeface = 'look' | 'sans' | 'serif' | 'mono';
export const TYPEFACES = ['look', 'sans', 'serif', 'mono'] as const satisfies readonly Typeface[];
export type CursorSource = 'app' | 'system';
export type FontSize = 'sm' | 'md' | 'lg';
export type Language = 'zh' | 'en';

/**
 * Graph view's per-channel colour scheme.
 *
 * Three independent toggles drive what the nodes look like:
 *   - `titleColor`: which signal tints the task title text
 *   - `blockColor`: which signal sets the base background tint
 *   - `blockDepth`: which signal drives the alpha intensity of that tint
 *
 * Defaults preserve the original look (title by type, block by status,
 * intensity by actual time tracked) so existing users don't notice a shift.
 */
export type GraphTitleColor = 'type' | 'status' | 'mono';
export type GraphBlockColor = 'status' | 'type' | 'mono';
export type GraphBlockDepth = 'actual' | 'estimate' | 'off';

export interface GraphPrefs {
  titleColor: GraphTitleColor;
  blockColor: GraphBlockColor;
  blockDepth: GraphBlockDepth;
  /** User-adjustable tint-alpha band [depthMin, depthMax] (0..1). The shortest
   *  task maps to depthMin (lightest), the longest to depthMax (deepest).
   *  Optional — omitted schemes fall back to the built-in TINT_FLOOR/TINT_CAP. */
  depthMin?: number;
  depthMax?: number;
}

export const DEFAULT_GRAPH_PREFS: GraphPrefs = {
  titleColor: 'type',
  blockColor: 'status',
  blockDepth: 'actual',
};

/**
 * Table view's colour scheme — structurally identical to the graph's, but
 * kept independent so the two views can be tuned separately. Here the title
 * cell plays the role of the graph's "block": `titleColor` tints the title
 * text, `blockColor` + `blockDepth` tint the cell background.
 *
 * Default preserves the original table look: title text coloured by type and
 * no cell background tint (`blockColor: 'mono'` means "no tint" in the table).
 */
export type TablePrefs = GraphPrefs;

export const DEFAULT_TABLE_PREFS: TablePrefs = {
  titleColor: 'type',
  blockColor: 'mono',
  blockDepth: 'actual',
};

/**
 * Timeline view's colour scheme — same shape, kept independent so it can be
 * tuned without touching the other two. `titleColor` tints the row's task
 * title; `blockColor` tints the solid work-session blocks; `blockDepth`
 * modulates the translucent Gantt-span tint (more total time → deeper span).
 */
export type TimelinePrefs = GraphPrefs;

export const DEFAULT_TIMELINE_PREFS: TimelinePrefs = {
  titleColor: 'type',
  blockColor: 'status',
  blockDepth: 'actual',
};

/**
 * Board (kanban) view's colour scheme. `titleColor` tints the card title;
 * `blockColor` + `blockDepth` tint the card background — same recipe as the
 * table, just applied to a card-shaped surface instead of a row cell.
 *
 * Default keeps the original card look (mono background) so it doesn't
 * surprise existing users.
 */
export type BoardPrefs = GraphPrefs;

export const DEFAULT_BOARD_PREFS: BoardPrefs = {
  titleColor: 'type',
  blockColor: 'mono',
  blockDepth: 'actual',
};

/**
 * Calendar view's colour scheme — same shape as the others, kept separate so
 * the planning grid can be tuned without dragging the graph along. `titleColor`
 * tints the planned-card title; `blockColor` + `blockDepth` tint the card fill.
 */
export type CalendarPrefs = GraphPrefs;

export const DEFAULT_CALENDAR_PREFS: CalendarPrefs = {
  titleColor: 'type',
  blockColor: 'type',
  blockDepth: 'estimate',
};

/**
 * Time-blocks view's colour scheme — drives the per-session block tint on the
 * week grid. `titleColor` colours the truncated task title inside the block;
 * `blockColor` + `blockDepth` paint the block's fill (depth = how long the
 * block ran, mostly, since each block carries its own duration).
 */
export type TimeBlocksPrefs = GraphPrefs;

export const DEFAULT_TIMEBLOCKS_PREFS: TimeBlocksPrefs = {
  titleColor: 'type',
  blockColor: 'type',
  blockDepth: 'actual',
};

/**
 * Schedule view's colour scheme — tints the per-cell tracked-time bar. Same
 * three channels as everywhere else; `blockDepth: 'actual'` reads the time THIS
 * cell credited (the same local-honesty exception the time-blocks view takes —
 * a cell represents that stretch of time, not the task's whole life), while
 * `'estimate'` reads the dominant task's ROLLED-UP estimate (V3.1).
 */
export type SchedulePrefs = GraphPrefs;

export const DEFAULT_SCHEDULE_PREFS: SchedulePrefs = {
  titleColor: 'type',
  blockColor: 'type',
  blockDepth: 'actual',
};

/**
 * Schedule view's persisted *view state* — the schedule itself plus the two
 * knobs the user flips while reading it.
 *
 * The slot list lives HERE (not in a Dexie table) for the same reason the match
 * timeline's phase times do: it is one small record per device that the user
 * tunes and the views read on every render. The default is merely a SEED, and every field of every slot
 * is theirs to change (V1/V2). `lib/schedule.ts` owns the shape.
 */
export type ScheduleDayAlign = 'week' | 'today';

export interface ScheduleViewPrefs {
  /**
   * Where the rows come from (docs/views/schedule.md K7):
   *   - `timetable` the user's own periods + the gaps between them;
   *   - `hourly`    plain back-to-back clock rows, no breaks (`hourly` below),
   *                 for days without fixed periods.
   * Each note belongs to the mode it was written in (`ScheduleLog.layout`,
   * K7.1) and only shows up there — so looking back, a day's notes say which
   * mode that day was run in. Switching never moves or deletes a note.
   */
  layout: ScheduleLayout;
  /** Hourly mode's range + row length. User-adjustable, not a fixed 24 rows. */
  hourly: HourlyRange;
  /** The schedule. Seeded from `DEFAULT_TIMETABLE_SLOTS`, then user-owned. */
  slots: ScheduleSlot[];
  /** How many day columns are shown at once. Presets 1 / 3 / 4 / 7 plus any
   *  number the user types; paging moves by exactly this many days (V2). */
  windowDays: number;
  /**
   * Which day the window is built around (docs/views/schedule.md K3):
   *   - `week`  starts on the first weekday from Settings; the day count only
   *             grows it to the right (drag this week's leftovers into next
   *             week from a Sunday);
   *   - `today` today sits left of the middle (`todayColumnIndex`): an even
   *             count takes the left one of the two middle columns, an odd
   *             count one column left of the centre — the detail panel opens
   *             over the right side.
   */
  dayAlign: ScheduleDayAlign;
  /**
   * Row heights: `even` = every period is one content-sized row (the writing
   * surface — a 30-minute period and a 90-minute one hold a sentence equally
   * well), `duration` = height proportional to the period's length via
   * `hourPx` (the reading surface — the day's real shape). A toggle rather than
   * a decision made for the user, because the two answer different questions.
   */
  rowScale: 'even' | 'duration';
  /** Pixels per hour in `duration` mode. User-adjustable, no baked-in zoom. */
  hourPx: number;
  /** Whether each cell shows the time actually tracked in its window. Off is a
   *  valid taste: some days you only want to read your own words. */
  showTracked: boolean;
}

export const DEFAULT_SCHEDULE_VIEW_PREFS: ScheduleViewPrefs = {
  layout: 'timetable',
  hourly: DEFAULT_HOURLY_RANGE,
  slots: DEFAULT_SCHEDULE_SLOTS,
  // A week: the shape a 课表 is recognised by. One / three / four days are a
  // click away for writing-heavy days.
  windowDays: 7,
  dayAlign: 'week',
  rowScale: 'even',
  hourPx: 120,
  showTracked: true,
};

/**
 * Swimlane view's colour scheme. `titleColor` tints the bar's title text;
 * `blockColor` picks the bar's hue. `blockDepth` is intentionally IGNORED by
 * the swimlane — docs/views/swimlane.md G4 the bar's colour depth
 * always encodes the goal's intrinsic progress (完成的子任务按原估时计费),
 * so the palette only exposes the two hue rows there.
 */
export type SwimlanePrefs = GraphPrefs;

export const DEFAULT_SWIMLANE_PREFS: SwimlanePrefs = {
  titleColor: 'mono',
  blockColor: 'type',
  blockDepth: 'off',
};

/**
 * Analytics dashboard's colour scheme — drives the per-GOAL charts (the "By
 * goal" bar/pie and the time-history chart in goal mode). Goals are the one
 * series that has no colour of its own in a chart, so this scheme decides
 * where its hue comes from and how the hue's depth is modulated:
 *
 *   - `blockColor: 'type' | 'status'` — the goal's own type / status colour,
 *     so the chart speaks the same colour language as every other view;
 *     `'mono'` means "no semantic hue" → the charts fall back to the built-in
 *     distinct goal palette (the pre-2026-08 look), since a chart can't paint
 *     a slice with "no colour".
 *   - `blockDepth: 'actual' | 'estimate'` — what modulates the tint depth, so
 *     two goals sharing a type are still told apart: 'actual' = the time the
 *     chart is already showing (today's tracked ms / the window total),
 *     'estimate' = the goal's own estimate. `'off'` = every goal at full
 *     strength.
 *   - `depthMin` / `depthMax` — the band that depth maps onto (V2: no
 *     hardcoded range). Kept high and wide by default because chart marks are
 *     small: a 12px bar segment at 18% alpha would read as empty.
 */
export type AnalyticsPrefs = GraphPrefs;

export const DEFAULT_ANALYTICS_PREFS: AnalyticsPrefs = {
  titleColor: 'type',
  blockColor: 'type',
  blockDepth: 'actual',
  depthMin: 0.45,
  depthMax: 1,
};

/**
 * Timeline view's persisted *view state* — distinct from `TimelinePrefs`
 * above, which is only the colour scheme. This holds the two toggles the user
 * expects to stick across sessions: the zoom range (day … year) and whether
 * blocks are collapsed to their goal rows. The navigation anchor (which day /
 * week the user paged to) is deliberately NOT persisted — it's a transient
 * position that should default back to "now" on reopen.
 */
export interface TimelineViewPrefs {
  rangeKey: TimelineRangeKey;
  collapseToGoals: boolean;
}

export const DEFAULT_TIMELINE_VIEW_PREFS: TimelineViewPrefs = {
  rangeKey: 'day',
  collapseToGoals: false,
};

/**
 * Ranked-ladder tuning for the Analytics `rankClimb` block (see
 * `src/lib/rank.ts` for what each knob does to the curve).
 *
 * Every one of these is a pref rather than a constant on purpose: the two
 * duration thresholds decide what counts as a game at all, and "how long is a
 * real session" is exactly the thing that shifts as the user's habits change.
 * Baking 10 / 25 into the engine would be the hardcoded-window mistake again.
 *
 * `aramWeight` defaults to half a ranked game's swing; real LoL
 * gives ARAM no ranked LP at all, which `0` reproduces if they ever want it.
 */
export interface RankPrefs {
  /** Sessions shorter than this are remakes — no record, no LP. */
  remakeMaxMin: number;
  /** Sessions shorter than this (but past `remakeMaxMin`) are ARAM. */
  aramMaxMin: number;
  /** Share of a ranked game's LP swing an ARAM game carries, 0..1. */
  aramWeight: number;
  /** LP swing when hidden MMR sits exactly on the displayed LP. */
  baseLp: number;
  /** How many games the LP chart shows per page (paged backwards from now). */
  windowGames: number;
}

export const DEFAULT_RANK_PREFS: RankPrefs = {
  remakeMaxMin: 10,
  aramMaxMin: 25,
  aramWeight: 0.5,
  baseLp: 20,
  windowGames: 40,
};

/**
 * Stack view (`docs/views/stack.md`) — colour scheme plus the three numbers a
 * leg's projection depends on. Scheme-wise the row plays the table's part:
 * `titleColor` tints the task title, `blockColor` + `blockDepth` tint the row.
 */
export type StackPrefs = GraphPrefs;

export const DEFAULT_STACK_PREFS: StackPrefs = {
  titleColor: 'type',
  blockColor: 'type',
  blockDepth: 'estimate',
};

export interface StackTuning {
  /**
   * Hours per day every projection assumes, on every page. 0: as many as the
   * last weeks have really held (`dayCapacity`, lib/replan.ts); otherwise what
   * the user has set.
   */
  dailyHours: number;
  /**
   * Scope changes closer together than this fold into ONE version — sitting
   * down and picking up five tasks is one act of re-planning, not five.
   */
  versionGapMin: number;
  /**
   * What a task without an estimate counts as, on every page; on the stack, the
   * average of the other members where they have estimates
   * (`computeStackWeight`). Only ever used for display and projection; never
   * written to the task, or it would poison the estimate calibration.
   */
  fallbackEstimateMin: number;
  /** Whether the burn-down draws its even-pace reference line. Off is a valid
   *  taste: the line is a reference, never a verdict. */
  showPaceLine: boolean;
  /**
   * How many days the daily-input bars show at once. A preset the user picks
   * (7 / 14 / 30 / 90), not a baked-in window (V2) — "how have my days actually
   * been going" is a different question over a week than over a quarter, and
   * paging goes back as far as the records do.
   */
  dailyWindowDays: number;
  /** The two numbers above are the same for every page. Absent: saved before
   *  they were, when the stack alone had its own. */
  shared?: true;
}

export const DEFAULT_STACK_TUNING: StackTuning = {
  dailyHours: 0,
  versionGapMin: 10,
  fallbackEstimateMin: 60,
  showPaceLine: true,
  // Two weeks: long enough that one unusual day doesn't set the tone, short
  // enough to still be about how things are going NOW.
  dailyWindowDays: 14,
  shared: true,
};
/** As saved; a former default nobody has changed goes with the new one. */
export function stackTuningOf(raw: Partial<StackTuning> | undefined): StackTuning {
  const t = { ...DEFAULT_STACK_TUNING, ...raw };
  if (!raw || raw.shared) return t;
  return { ...t, shared: true, ...(raw.dailyHours === 7 ? { dailyHours: 0 } : {}), ...(raw.fallbackEstimateMin === 120 ? { fallbackEstimateMin: 60 } : {}) };
}

/**
 * Which weekday is treated as the first column / first day of a week.
 *
 * Matches `date-fns`' `weekStartsOn` parameter exactly:
 *   0 = Sunday, 1 = Monday, ..., 6 = Saturday.
 *
 * Drives both the date picker's grid layout (the `Sun Mon Tue …` header row
 * the user sees) and every `startOfWeek` / `endOfWeek` call in the views —
 * keeping the picker and the Calendar / Timeline / Time Blocks views in
 * lockstep instead of disagreeing about where a week begins.
 */
export type WeekStartDay = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/**
 * When the assistant calls a goal "falling behind" (docs/ai-agent.md C4 / C5).
 * Both numbers are the user's to change in Settings. (The code-built "day
 * card" these once also configured was removed 2026-10-25:
 * it interrupted and couldn't be reopened.)
 */
export interface DailyPrefs {
  /** Days in a row a goal gets less than it needs before the assistant offers
   *  a later date for it (C5 主动后挪). */
  deviationDays: number;
  /** Days of history "your recent pace" averages over. */
  paceDays: number;
}

export const DEFAULT_DAILY_PREFS: DailyPrefs = {
  deviationDays: 3,
  paceDays: 7,
};

export const WORLD_WATCH_DAYS = [7, 14, 30, 0];

export interface AppPrefs {
  /** Fill in missing estimates, criteria and dates, and lay planned dates out
   *  again when a day goes differently (lib/care.ts). */
  autoFill: boolean;
  /** What is dictated is tidied by a model before it is used (lib/voice.ts). */
  voiceTidy: boolean;
  /** Whether what the assistant proposes waits for the user (lib/agent/approval.ts). */
  approval: 'ask' | 'auto';
  /** That it may go ahead by itself has been offered once. */
  approvalOffered: boolean;
  /** Days between looks at what has changed in the world for the goals under
   *  way (lib/standing.ts); 0 = never. */
  worldWatch: number;
  /** By which side of them the sources are grouped (lib/agent/facets.ts). */
  sourcesBy: Side;
  theme: ThemeMode;
  typeface: Typeface;
  fontSize: FontSize;
  /** Pointers on Windows: the app's own pictures, or the system's (lib/cursors.ts). */
  cursors: CursorSource;
  language: Language;
  /** Which weekday a week starts on. See `WeekStartDay`. */
  weekStartsOn: WeekStartDay;
  /** The hour a new day begins in the Today view (0 = midnight). Before it, the
   *  evening before is still "today". */
  dayStartHour: number;
  /** Time Blocks view: how the week's blocks are grouped.
   *   - `blocks`   loose individual blocks on the hour grid
   *   - `sessions` blocks wrapped into continuous-session frames
   *   - `dayParts` the calendar's 3x7 shape, filled with what each third of
   *                the day was actually pushed forward (see lib/dayParts.ts)
   *  Replaced a `timeBlocksGroupBySessions` boolean; useAppPrefs migrates it. */
  timeBlocksMode: TimeBlocksMode;
  /** The two inner boundaries of the day thirds, in hours. */
  dayPartBounds: DayPartBounds;
  graph: GraphPrefs;
  table: TablePrefs;
  timeline: TimelinePrefs;
  board: BoardPrefs;
  calendar: CalendarPrefs;
  timeBlocks: TimeBlocksPrefs;
  /** Schedule view's colour scheme (per-cell tracked-time tint). */
  schedule: SchedulePrefs;
  /** Schedule view's periods + reading knobs. See `ScheduleViewPrefs`. */
  scheduleView: ScheduleViewPrefs;
  swimlane: SwimlanePrefs;
  analytics: AnalyticsPrefs;
  /** Stack view's colour scheme. */
  stack: StackPrefs;
  /** Stack projection knobs (daily hours, version folding). See `StackTuning`. */
  stackTuning: StackTuning;
  /** Timeline view's persisted toggles (range + collapse). See above. */
  timelineView: TimelineViewPrefs;
  /** Ranked-ladder tuning for the Analytics climb chart. See `RankPrefs`. */
  rank: RankPrefs;
  /** Morning brief / evening debrief / falling-behind knobs. See `DailyPrefs`. */
  daily: DailyPrefs;
  /**
   * The pace plan the Analytics work / rest cards measure against: which time
   * ranges can't be used at all (`away`) and which are desk time with what
   * share of strict work (`desk` + `strictPct`). A user asset edited from the
   * Daily schedule block; the default is only a seed. See lib/dailySchedule.ts.
   */
  paceSegments: PaceSegment[];
  /**
   * The League-of-Legends layer: the match clock and KDA row on the timer, the
   * ranked-climb block in Analytics (win/loss per session, LP, tiers). One
   * switch in Settings. Off for a fresh install, because it only suits people who enjoy
   * competitive games, and ON for anyone whose
   * stored prefs predate the switch (2026-10-22), so nobody loses it. Hiding
   * never deletes: KDA, verdicts and match settings stay in the database and
   * come back when it is switched on again.
   */
  gamification: boolean;
  /**
   * Which modules (views) this user has — the sidebar shows exactly these, in
   * `sidebarOrder` (lib/modules.ts; docs/ai-agent.md §1 C0). A fresh
   * install starts with BASIC_VIEWS and the assistant proposes more; prefs stored before modules existed get
   * EVERYDAY_VIEWS. Off = hidden, never deleted.
   */
  modules: { views: ViewKey[] };
  /** Every page on by default was too many: whoever had them all, having never
   *  chosen, was brought down to EVERYDAY_VIEWS once. Theirs to change since. */
  viewsTrimmed: boolean;
  /**
   * The sidebar's order, set by dragging a view up or down (2026-10-24). Lists
   * EVERY module, enabled or not, so switching one off and on keeps its slot;
   * `normaliseOrder` appends modules added to the catalog later. Kept apart
   * from `modules` so whoever rewrites the enabled set (the agent's setup,
   * Settings) can't wipe it, and "restore defaults" leaves it alone.
   */
  sidebarOrder: ViewKey[];
  /** Features without a page of their own that are on (lib/modules.ts EXTRAS).
   *  Prefs from before the catalog had them all, and keep them all. */
  extras: ExtraKey[];
  /** False from a fresh install until the assistant's first proposal is
   *  accepted: until then it treats the user as someone it is just meeting. */
  onboarded: boolean;
  /** The shape of the interface (fonts, corners, borders, colours), separate
   *  from light and dark. Values live in src/styles/looks.css. */
  look: Look;
  /** The conversation beside the workspace. */
  chat: ChatPanelPrefs;
  /** How the assistant appears: its name and its face (lib/assistant.ts). */
  assistant: AssistantLook;
}

export const FACES = ['bun', 'bob', 'short', 'glasses'] as const;
export type Face = (typeof FACES)[number];
export interface AssistantLook {
  /** Empty = the name it comes with, in the language of the interface. */
  name: string;
  /** One of the drawn faces, or a picture of the user's own as a data URL. */
  face: Face | `data:image/${string}`;
}
export const NAME_MAX = 16;
export function normaliseAssistant(p: Partial<AssistantLook> | undefined): AssistantLook {
  const face = p?.face as string | undefined;
  return {
    name: typeof p?.name === 'string' ? p.name.trim().slice(0, NAME_MAX) : '',
    face: (FACES as readonly string[]).includes(face ?? '') || (face ?? '').startsWith('data:image/') ? (face as AssistantLook['face']) : FACES[0],
  };
}

/** `certain` is the app as it was before looks existed. The others follow the
 *  products they are named after; how they were measured: docs/looks.md. */
export const LOOKS = ['certain', 'pi', 'notion', 'linear', 'things'] as const;
export type Look = (typeof LOOKS)[number];

export interface ChatPanelPrefs {
  open: boolean;
  /** A page of its own, called to the side of another view only when needed;
   *  always beside the workspace, on this side; or in a window over it. */
  place: 'page' | 'left' | 'right' | 'float';
  /** Pixels, for the two sides. */
  width: number;
  /** The contents beside the conversation, where there is room. */
  outline: boolean;
  /** Chosen since there has been a page of its own. */
  paged: true;
}
export const DEFAULT_CHAT_PANEL: ChatPanelPrefs = { open: true, place: 'page', width: 380, outline: true, paged: true };
export const CHAT_WIDTH_MIN = 300;
export function normaliseChatPanel(p: Partial<ChatPanelPrefs> | undefined): ChatPanelPrefs {
  const width = Number(p?.width);
  return {
    open: typeof p?.open === 'boolean' ? p.open : DEFAULT_CHAT_PANEL.open,
    // `left` was where it came; only a choice made since then stands.
    place: p?.place === 'right' || p?.place === 'float' || (p?.place === 'left' && p.paged) ? p.place : 'page',
    outline: p?.outline !== false,
    paged: true,
    width: Number.isFinite(width) && width >= CHAT_WIDTH_MIN ? Math.round(width) : DEFAULT_CHAT_PANEL.width,
  };
}

export const DEFAULT_APP_PREFS: AppPrefs = {
  autoFill: true,
  voiceTidy: true,
  approval: 'ask',
  approvalOffered: false,
  worldWatch: 7,
  sourcesBy: 'field',
  theme: 'system',
  look: 'pi',
  chat: DEFAULT_CHAT_PANEL,
  assistant: { name: '', face: 'bun' },
  typeface: 'look',
  fontSize: 'md',
  cursors: 'app',
  language: 'zh',
  // Monday by default — matches the existing Calendar / Timeline / Time
  // Blocks behaviour. Users on a Sunday-first locale (US) can flip in
  // settings.
  weekStartsOn: 1,
  dayStartHour: 5,
  timeBlocksMode: 'blocks',
  dayPartBounds: DEFAULT_DAY_PART_BOUNDS,
  graph: DEFAULT_GRAPH_PREFS,
  table: DEFAULT_TABLE_PREFS,
  timeline: DEFAULT_TIMELINE_PREFS,
  board: DEFAULT_BOARD_PREFS,
  calendar: DEFAULT_CALENDAR_PREFS,
  timeBlocks: DEFAULT_TIMEBLOCKS_PREFS,
  schedule: DEFAULT_SCHEDULE_PREFS,
  scheduleView: DEFAULT_SCHEDULE_VIEW_PREFS,
  swimlane: DEFAULT_SWIMLANE_PREFS,
  analytics: DEFAULT_ANALYTICS_PREFS,
  stack: DEFAULT_STACK_PREFS,
  stackTuning: DEFAULT_STACK_TUNING,
  timelineView: DEFAULT_TIMELINE_VIEW_PREFS,
  rank: DEFAULT_RANK_PREFS,
  daily: DEFAULT_DAILY_PREFS,
  paceSegments: DEFAULT_PACE_SEGMENTS,
  gamification: false,
  modules: { views: BASIC_VIEWS },
  viewsTrimmed: true,
  extras: [],
  sidebarOrder: ALL_VIEWS,
  onboarded: false,
};

export const POMODORO_PRESETS: Array<{ labelKey: string; minutes: number }> = [
  { labelKey: 'timer.preset.pomodoro', minutes: 25 },
  { labelKey: 'timer.preset.shortBreak', minutes: 5 },
  { labelKey: 'timer.preset.longBreak', minutes: 15 },
  { labelKey: 'timer.preset.deep', minutes: 50 },
  { labelKey: 'timer.preset.sprint', minutes: 90 },
];
