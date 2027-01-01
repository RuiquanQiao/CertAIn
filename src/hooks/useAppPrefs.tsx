import { SIDES, type Side } from '@/lib/agent/facets';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  DEFAULT_ANALYTICS_PREFS,
  DEFAULT_APP_PREFS,
  WORLD_WATCH_DAYS,
  DEFAULT_BOARD_PREFS,
  DEFAULT_CALENDAR_PREFS,
  DEFAULT_GRAPH_PREFS,
  DEFAULT_RANK_PREFS,
  DEFAULT_DAILY_PREFS,
  DEFAULT_STACK_PREFS,
  DEFAULT_STACK_TUNING,
  DEFAULT_SWIMLANE_PREFS,
  DEFAULT_TABLE_PREFS,
  DEFAULT_TIMEBLOCKS_PREFS,
  DEFAULT_TIMELINE_PREFS,
  DEFAULT_TIMELINE_VIEW_PREFS,
  DEFAULT_SCHEDULE_PREFS,
  DEFAULT_SCHEDULE_VIEW_PREFS,
  LOOKS,
  TYPEFACES,
  normaliseAssistant,
  normaliseChatPanel,
  type AppPrefs,
  type Look,
  type Typeface,
  type ThemeMode,
} from '@/types/prefs';
import { normaliseBounds } from '@/lib/dayParts';
import {
  normaliseHourlyRange,
  normaliseSlots,
  normaliseWindowDays,
  renewDefaultSlots,
} from '@/lib/schedule';
import { normalisePaceSegments } from '@/lib/dailySchedule';
import { loadPersisted, persistPersisted } from '@/lib/persistedPrefs';
import { ALL_EXTRAS, ASKED_FOR, ALL_VIEWS, BASIC_VIEWS, EVERYDAY_VIEWS, normaliseExtras, normaliseOrder, normaliseViews } from '@/lib/modules';
import { installCursors } from '@/lib/cursors';

const STORAGE_KEY = 'certain.appPrefs.v1';

type NestedPrefs =
  | 'graph' | 'table' | 'timeline' | 'board' | 'calendar' | 'timeBlocks' | 'schedule' | 'scheduleView' | 'swimlane'
  | 'analytics' | 'stack' | 'stackTuning' | 'timelineView' | 'rank' | 'daily' | 'chat';
/** Any preference; for the nested blocks, only the fields that change. */
export type AppPrefsPatch = Partial<Omit<AppPrefs, NestedPrefs>> & { [K in NestedPrefs]?: Partial<AppPrefs[K]> };

interface AppPrefsContextValue {
  prefs: AppPrefs;
  /** Per-view scheme blocks are intentionally `Partial` so callers can patch
   *  a single sub-field (e.g. `{ graph: { titleColor: 'status' } }`) without
   *  having to spread the full block themselves; the hook does the merge. */
  update: (
    patch: AppPrefsPatch,
  ) => void;
  reset: () => void;
}

const AppPrefsContext = createContext<AppPrefsContextValue | null>(null);

/**
 * Provider 鈥?wraps the whole app so any component can read/subscribe to
 * appearance + language prefs without losing in-sync state to its own
 * useState copy.
 */
/**
 * Migrate one stored blob into the current `AppPrefs` shape.
 *
 * Pulled out of the component so it is a plain, testable function, and so the
 * load path can run it inside `loadPersisted` 鈥?which is what makes a throw in
 * here non-destructive (see lib/persistedPrefs.ts).
 */
export function migrateAppPrefs(stored: unknown): AppPrefs {
  const parsed = (stored ?? {}) as Partial<AppPrefs>;
  // Clamp `weekStartsOn` to 0..6 defensively 鈥?hand-edited storage or a future
  // schema change shouldn't leak a bogus value into the date-fns calls
  // downstream (they'd throw).
  const rawWS = Number(parsed.weekStartsOn);
  const weekStartsOn = (
    rawWS >= 0 && rawWS <= 6 ? Math.round(rawWS) : DEFAULT_APP_PREFS.weekStartsOn
  ) as AppPrefs['weekStartsOn'];
  // The Time Blocks grouping used to be a boolean; it is now a three-way mode.
  // Carry the old value over so anyone who had chosen Sessions stays there.
  const legacySessions = (parsed as { timeBlocksGroupBySessions?: boolean })
    .timeBlocksGroupBySessions;
  const timeBlocksMode: AppPrefs['timeBlocksMode'] =
    parsed.timeBlocksMode ??
    (legacySessions === true ? 'sessions' : DEFAULT_APP_PREFS.timeBlocksMode);
  // The schedule view shipped for one day under the name "timetable"
  // (2026-09-18, renamed 2026-09-19). Carry the old keys
  // over so an edited schedule — the periods someone re-timed by hand — isn't
  // silently reset to the seed by a rename.
  const legacySchedule = {
    scheme: (parsed as { timetable?: AppPrefs['schedule'] }).timetable,
    view: (parsed as { timetableView?: AppPrefs['scheduleView'] }).timetableView,
  };
  const beforeDesk = Array.isArray(parsed.sidebarOrder) && !parsed.sidebarOrder.includes('desk');
  const beforeToday = Array.isArray(parsed.sidebarOrder) && !parsed.sidebarOrder.includes('today');
  // The old "go through setup again" put the sidebar aside under `replay`.
  const { replay, font: oldFont, ...current } = parsed as Partial<AppPrefs> & { replay?: { views?: unknown }; font?: string };
  const replayed = Array.isArray(replay?.views) ? (replay.views as unknown[]) : undefined;
  const neverSetUp = parsed.onboarded === false && !(parsed.modules?.views ?? []).some((v) => v !== 'agent');
  const had = new Set<unknown>(Array.isArray(parsed.modules?.views) ? parsed.modules.views : ALL_VIEWS);
  // `today` and `desk` came later and are added below.
  const neverChose = !Array.isArray(parsed.modules?.views) || (!parsed.viewsTrimmed && ALL_VIEWS.every((v) => had.has(v) || v === 'today' || v === 'desk' || v === 'diary'));
  return {
    ...DEFAULT_APP_PREFS,
    ...current,
    viewsTrimmed: true,
    weekStartsOn,
    dayStartHour: Number.isInteger(parsed.dayStartHour) && parsed.dayStartHour! >= 0 && parsed.dayStartHour! <= 12 ? parsed.dayStartHour! : DEFAULT_APP_PREFS.dayStartHour,
    timeBlocksMode,
    dayPartBounds: normaliseBounds({
      ...DEFAULT_APP_PREFS.dayPartBounds,
      ...(parsed.dayPartBounds ?? {}),
    }),
    // Nested merges so older stored prefs missing a sub-field pick up its new
    // default rather than leaving it undefined.
    graph: { ...DEFAULT_GRAPH_PREFS, ...(parsed.graph ?? {}) },
    table: { ...DEFAULT_TABLE_PREFS, ...(parsed.table ?? {}) },
    timeline: { ...DEFAULT_TIMELINE_PREFS, ...(parsed.timeline ?? {}) },
    board: { ...DEFAULT_BOARD_PREFS, ...(parsed.board ?? {}) },
    calendar: { ...DEFAULT_CALENDAR_PREFS, ...(parsed.calendar ?? {}) },
    timeBlocks: { ...DEFAULT_TIMEBLOCKS_PREFS, ...(parsed.timeBlocks ?? {}) },
    schedule: { ...DEFAULT_SCHEDULE_PREFS, ...(parsed.schedule ?? legacySchedule.scheme ?? {}) },
    // The stored slot list is the user's schedule, so it is kept as-is and only
    // NORMALISED (clamped + sorted); a missing list means "never touched it" and
    // seeds from the default. An EMPTY list is left empty on purpose 鈥?deleting
    // every period is a thing the user is allowed to do, and silently re-seeding
    // it would overwrite that decision every reload.
    scheduleView: (() => {
      const stored = parsed.scheduleView ?? legacySchedule.view;
      return {
        ...DEFAULT_SCHEDULE_VIEW_PREFS,
        ...(stored ?? {}),
        slots: Array.isArray(stored?.slots)
          ? renewDefaultSlots(normaliseSlots(stored.slots))
          : DEFAULT_SCHEDULE_VIEW_PREFS.slots,
        windowDays: normaliseWindowDays(
          stored?.windowDays ?? DEFAULT_SCHEDULE_VIEW_PREFS.windowDays,
        ),
        layout: stored?.layout === 'hourly' ? 'hourly' : 'timetable',
        dayAlign: stored?.dayAlign === 'today' ? 'today' : 'week',
        hourly: normaliseHourlyRange(stored?.hourly),
      };
    })(),
    swimlane: { ...DEFAULT_SWIMLANE_PREFS, ...(parsed.swimlane ?? {}) },
    analytics: { ...DEFAULT_ANALYTICS_PREFS, ...(parsed.analytics ?? {}) },
    stack: { ...DEFAULT_STACK_PREFS, ...(parsed.stack ?? {}) },
    stackTuning: { ...DEFAULT_STACK_TUNING, ...(parsed.stackTuning ?? {}) },
    timelineView: { ...DEFAULT_TIMELINE_VIEW_PREFS, ...(parsed.timelineView ?? {}) },
    rank: { ...DEFAULT_RANK_PREFS, ...(parsed.rank ?? {}) },
    daily: { ...DEFAULT_DAILY_PREFS, ...(parsed.daily ?? {}) },
    // The pace plan is the user's (lib/dailySchedule.ts): kept and normalised;
    // missing = never touched → the seed. An empty list stays empty.
    paceSegments: normalisePaceSegments(parsed.paceSegments),
    // Stored prefs from before the switch existed belong to someone already
    // using the game layer: keep it on for them. Only a fresh install (no
    // stored prefs at all: DEFAULT_APP_PREFS) starts with it off.
    gamification: typeof parsed.gamification === 'boolean' ? parsed.gamification : true,
    // Stored prefs without modules belong to someone who had every view and
    // never chose among them: they get the everyday ones, once, as does whoever
    // has kept every view since. They skip the setup chat.
    // A stored order without `today` was written before that view existed: it is
    // switched on once, at the top, for whoever has already set the app up (and
    // `desk`, the assistant's page, likewise, as the last tab). The
    // order written next names it, so switching it off again sticks.
    // Whoever had stopped at the old first screen (the assistant alone, or a
    // replay of it) gets the basics, or what they had before the replay.
    modules: {
      views: normaliseViews(
        neverSetUp
          ? replayed ?? BASIC_VIEWS
          : [
              ...(beforeToday && parsed.onboarded !== false ? ['today'] : []),
              ...(beforeDesk && parsed.onboarded !== false ? ['desk'] : []),
              ...(neverChose ? EVERYDAY_VIEWS : parsed.modules!.views),
            ],
      ),
    },
    extras: Array.isArray(parsed.extras)
      ? normaliseExtras(parsed.extras)
      : neverSetUp && !replayed ? [] : normaliseExtras(ALL_EXTRAS.filter((k) => !ASKED_FOR.has(k))),
    look: LOOKS.includes(parsed.look as Look) ? (parsed.look as Look) : 'certain',
    // `font` was from before a style brought its own face, and overrode all of
    // them. It is kept only by someone still on the style of that time.
    typeface: TYPEFACES.includes(parsed.typeface as Typeface)
      ? (parsed.typeface as Typeface)
      : (parsed.look ?? 'certain') === 'certain' && (oldFont === 'serif' || oldFont === 'mono') ? oldFont : 'look',
    cursors: parsed.cursors === 'system' ? 'system' : 'app',
    sourcesBy: SIDES.includes(parsed.sourcesBy as Side) ? (parsed.sourcesBy as Side) : DEFAULT_APP_PREFS.sourcesBy,
    worldWatch: WORLD_WATCH_DAYS.includes(parsed.worldWatch as number) ? (parsed.worldWatch as number) : DEFAULT_APP_PREFS.worldWatch,
    chat: normaliseChatPanel(parsed.chat),
    assistant: normaliseAssistant(parsed.assistant),
    sidebarOrder: normaliseOrder([...(beforeToday ? ['today'] : []), ...(Array.isArray(parsed.sidebarOrder) ? parsed.sidebarOrder : [])]),
    onboarded: replayed ? true : typeof parsed.onboarded === 'boolean' ? parsed.onboarded : true,
  };
}

export function AppPrefsProvider({ children }: { children: ReactNode }) {
  // `loadOk` is the safety interlock: false means these prefs are a fallback
  // after a failed read, and the persist effect below must leave the stored
  // bytes alone so the next start can recover them.
  const [{ value: initial, ok: initialOk }] = useState(() =>
    loadPersisted(STORAGE_KEY, DEFAULT_APP_PREFS, migrateAppPrefs),
  );
  const [prefs, setPrefs] = useState<AppPrefs>(initial);
  const loadOk = useRef(initialOk);

  useEffect(() => {
    persistPersisted(STORAGE_KEY, prefs, loadOk.current);
  }, [prefs]);

  // Apply theme to <html data-theme=...>
  useEffect(() => {
    const root = document.documentElement;
    const applied = resolveTheme(prefs.theme);
    root.setAttribute('data-theme', applied);
  }, [prefs.theme]);

  // Respond to system theme changes when in 'system' mode
  useEffect(() => {
    if (prefs.theme !== 'system') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = () => {
      document.documentElement.setAttribute('data-theme', mq.matches ? 'dark' : 'light');
    };
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, [prefs.theme]);

  useEffect(() => {
    document.documentElement.setAttribute('data-look', prefs.look);
  }, [prefs.look]);

  // Apply font + size
  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-typeface', prefs.typeface);
    root.setAttribute('data-font-size', prefs.fontSize);
  }, [prefs.typeface, prefs.fontSize]);

  useEffect(() => installCursors(prefs.cursors === 'app'), [prefs.cursors]);

  // Apply language to <html lang=...>
  useEffect(() => {
    document.documentElement.setAttribute('lang', prefs.language);
  }, [prefs.language]);

  const update = useCallback(
    (
      patch: AppPrefsPatch,
    ) => {
      setPrefs((prev) => {
        // Per-view scheme blocks are nested objects; merge their sub-fields
        // so a caller can pass `{ graph: { titleColor: 'status' } }` without
        // having to spread the whole block themselves.
        const {
          graph: graphPatch,
          table: tablePatch,
          timeline: timelinePatch,
          board: boardPatch,
          calendar: calendarPatch,
          timeBlocks: timeBlocksPatch,
          schedule: schedulePatch,
          scheduleView: scheduleViewPatch,
          swimlane: swimlanePatch,
          analytics: analyticsPatch,
          stack: stackPatch,
          stackTuning: stackTuningPatch,
          timelineView: timelineViewPatch,
          rank: rankPatch,
          daily: dailyPatch,
          chat: chatPatch,
          ...rest
        } = patch;
        const next: AppPrefs = { ...prev, ...rest };
        if (graphPatch) next.graph = { ...prev.graph, ...graphPatch };
        if (tablePatch) next.table = { ...prev.table, ...tablePatch };
        if (timelinePatch) next.timeline = { ...prev.timeline, ...timelinePatch };
        if (boardPatch) next.board = { ...prev.board, ...boardPatch };
        if (calendarPatch) next.calendar = { ...prev.calendar, ...calendarPatch };
        if (timeBlocksPatch) next.timeBlocks = { ...prev.timeBlocks, ...timeBlocksPatch };
        if (schedulePatch) next.schedule = { ...prev.schedule, ...schedulePatch };
        // `slots` is an array, so a patch REPLACES it wholesale (that is what an
        // edit to the schedule means); the editor always hands over the full,
        // already-normalised list.
        if (scheduleViewPatch) next.scheduleView = { ...prev.scheduleView, ...scheduleViewPatch };
        if (swimlanePatch) next.swimlane = { ...prev.swimlane, ...swimlanePatch };
        if (analyticsPatch) next.analytics = { ...prev.analytics, ...analyticsPatch };
        if (stackPatch) next.stack = { ...prev.stack, ...stackPatch };
        if (stackTuningPatch) next.stackTuning = { ...prev.stackTuning, ...stackTuningPatch };
        if (timelineViewPatch) next.timelineView = { ...prev.timelineView, ...timelineViewPatch };
        if (rankPatch) next.rank = { ...prev.rank, ...rankPatch };
        if (dailyPatch) next.daily = { ...prev.daily, ...dailyPatch };
        if (chatPatch) next.chat = { ...prev.chat, ...chatPatch };
        return next;
      });
    },
    [],
  );

  // An explicit "restore defaults" IS a write the user asked for, so it clears
  // the interlock even if this session started from a failed read.
  // Modules are not appearance: "restore defaults" leaves the user's set of
  // views 鈥?and the order they dragged them into 鈥?alone instead of shrinking
  // the sidebar to a fresh install's.
  const reset = useCallback(() => {
    loadOk.current = true;
    setPrefs((prev) => ({
      ...DEFAULT_APP_PREFS,
      modules: prev.modules,
      extras: prev.extras,
      gamification: prev.gamification,
      sidebarOrder: prev.sidebarOrder,
      // The pace plan is the user's day, not appearance.
      paceSegments: prev.paceSegments,
      onboarded: prev.onboarded,
      // Nor is how far the assistant may go.
      approval: prev.approval,
      approvalOffered: prev.approvalOffered,
    }));
  }, []);

  const value = useMemo(() => ({ prefs, update, reset }), [prefs, update, reset]);
  return <AppPrefsContext.Provider value={value}>{children}</AppPrefsContext.Provider>;
}

export function useAppPrefs(): AppPrefsContextValue {
  const ctx = useContext(AppPrefsContext);
  if (!ctx) {
    throw new Error('useAppPrefs must be used within <AppPrefsProvider>');
  }
  return ctx;
}

type AppliedTheme = 'dark' | 'light' | 'sepia' | 'mint';

export function resolveTheme(t: ThemeMode): AppliedTheme {
  if (t === 'system') {
    return typeof window !== 'undefined' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light';
  }
  return t;
}
