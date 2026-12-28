import { Activity, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { store } from '@/db';
import { BUILD_TAG } from '@/buildTag';
import { DEMO } from '@/demo/demo';
import { Sidebar } from '@/components/Sidebar';
import { TaskDetailPanel, readDetailPanelRatio } from '@/components/TaskDetailPanel';
import { TaskTableView } from '@/components/views/TaskTableView';
import { TaskCalendarView } from '@/components/views/TaskCalendarView';
import { TaskKanbanView } from '@/components/views/TaskKanbanView';
import { TaskTimelineView } from '@/components/views/TaskTimelineView';
import { TaskTimeBlocksView } from '@/components/views/TaskTimeBlocksView';
import { TaskScheduleView } from '@/components/views/TaskScheduleView';
import { TaskGraphView } from '@/components/views/TaskGraphView';
import { TaskStackView } from '@/components/views/TaskStackView';
import { TaskSwimlaneView } from '@/components/views/TaskSwimlaneView';
import { TaskAnalyticsView } from '@/components/views/TaskAnalyticsView';
import { TaskTodayView } from './components/views/TaskTodayView';
import { TaskChecklistView } from '@/components/views/TaskChecklistView';
import { AgentFloatingDock } from '@/components/agent/AgentFloatingDock';
import { TaskAgentView } from '@/components/views/TaskAgentView';
import { TimerWidget, playCompletionBell } from '@/components/TimerWidget';
import { useTasks } from '@/hooks/useTasks';
import { ScopeBar } from '@/components/ScopeBar';
import { LibraryNotice } from '@/components/library/LibraryNotice';
import { ArchiveNotice, type ArchiveAction } from '@/components/ArchiveNotice';
import { archiveTargets, inScope, scopeTasks, type TaskScope } from '@/lib/taskScope';
import { useStack } from '@/hooks/useStack';
import { useGraphAutoSettle } from '@/hooks/useGraphAutoSettle';
import { useTimerPrefs } from '@/hooks/useTimerPrefs';
import { useActiveTimer } from '@/hooks/useActiveTimer';
import { useTimeBlocks } from '@/hooks/useTimeBlocks';
import { useAppPrefs } from '@/hooks/useAppPrefs';
import { onOpenAiSettings } from '@/lib/openAiSettings';
import { SettingsModal } from '@/components/SettingsModal';
import { UserProfileModal } from '@/components/UserProfileModal';
import { useT } from '@/lib/i18n';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import type { ViewKey } from '@/types/domain';
import { ask, loadChats, setChatEnvironment, suggestDraft } from '@/lib/agent/chats';
import { PROPOSAL_FOCUS_ID } from '@/lib/agent/pendingProposal';
import { useAgentMemory } from '@/hooks/useAgentMemory';
import { useToday } from '@/hooks/useToday';
import { useTaskTypes } from '@/hooks/useTaskTypes';
import { useTaskStatuses } from '@/hooks/useTaskStatuses';
import { registerModulesApplier, registerStackApplier } from '@/lib/agent/changeset';
import { aiProvider } from '@/lib/ai';
import { checkClaude, useAiSource } from '@/lib/ai/source';
import { CascadeOffer } from '@/components/agent/CascadeOffer';
import { moveInOrder, normaliseViews } from '@/lib/modules';

// Memoised view components. Because they're now KEPT ALIVE (all mounted at
// once), a plain view switch — or App's 1 Hz clock tick — would otherwise
// re-render EVERY mounted view on each App render, adding a per-switch tax that
// grew with the number of kept-alive views (measured: switching cost jumped
// from ~0 to ~140 ms once a second heavy view was alive). Their props are stable
// across a switch (data + the useCallback/​setState handlers don't change), so
// memo lets a switch re-render nothing but flip <Activity> visibility. `active`
// still changes for the table, so it alone re-renders on switch (cheap —
// virtualised). This is a pure perf wrapper: a view still re-renders whenever
// any prop actually changes, exactly as before.
const TableView = memo(TaskTableView);
const GraphView = memo(TaskGraphView);
const CalendarView = memo(TaskCalendarView);
const KanbanView = memo(TaskKanbanView);
const StackView = memo(TaskStackView);
const SwimlaneView = memo(TaskSwimlaneView);
const TimelineView = memo(TaskTimelineView);
const TimeBlocksView = memo(TaskTimeBlocksView);
const ScheduleView = memo(TaskScheduleView);
const AnalyticsView = memo(TaskAnalyticsView);
const TodayView = memo(TaskTodayView);
const ChecklistView = memo(TaskChecklistView);

/** Browsing views rendered through the lazy <Activity> keep-alive block above.
 *  When the current view is one of these, the trailing conditional renders
 *  nothing (its Activity handles it); the "todo" fallback is only for a genuinely
 *  unknown view key. Agent is deliberately excluded (see the render comment). */
const KEEP_ALIVE_VIEWS = new Set<ViewKey>([
  'today',
  'checklist',
  'table',
  'graph',
  'calendar',
  'kanban',
  'stack',
  'swimlane',
  'timeline',
  'timeBlocks',
  'schedule',
  'analytics',
]);

/** Views that show what is on the plate, and so follow the current / archive
 *  switch. The rest are records and always cover every task (V6). */
const SCOPED_VIEWS = new Set<ViewKey>(['checklist', 'table', 'graph', 'calendar', 'kanban', 'swimlane']);

export function App() {
  const t = useT();
  const { prefs: appPrefs, update: updateAppPrefs, reset: resetAppPrefs } = useAppPrefs();
  useAiSource();
  useEffect(() => void checkClaude(), []);
  const enabledViews = appPrefs.modules.views;
  // Where the app opens: the setup conversation for a fresh install, else the
  // user's first module (the table when they have it, as before).
  // The website demo (src/demo/) opens on the graph, the view it exists to show.
  const [view, setView] = useState<ViewKey>(() =>
    DEMO
      ? 'graph'
      : !appPrefs.onboarded
      ? 'agent'
      : enabledViews.includes('today')
        ? 'today'
      : enabledViews.includes('table')
        ? 'table'
        : (enabledViews.find((v) => v !== 'agent') ?? 'agent'),
  );
  // A module switched off while it is on screen: move to one that's still on.
  useEffect(() => {
    if (!enabledViews.includes(view)) setView(enabledViews.find((v) => v !== 'agent') ?? 'agent');
  }, [enabledViews, view]);
  // Views the user has actually opened. Each browsing view is mounted the first
  // time it's visited and then KEPT ALIVE (via <Activity>, hidden when not
  // current) — so the first visit pays the render once and every later switch
  // back is just a display flip (~0 ms, measured). Lazy so unopened views never
  // mount and we don't hold every view's DOM from launch. The agent view is
  // excluded (it has its own persisted state + a floating dock that can render a
  // second instance).
  const [visitedViews, setVisitedViews] = useState<Set<ViewKey>>(() => new Set([view]));
  useEffect(() => {
    setVisitedViews((prev) => (prev.has(view) ? prev : new Set(prev).add(view)));
  }, [view]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [timeBlocksVersion, setTimeBlocksVersion] = useState(0);
  const [showSettings, setShowSettings] = useState(false);
  useEffect(() => onOpenAiSettings(() => setShowSettings(true)), []);
  const [showProfile, setShowProfile] = useState(false);
  // When true, the agent view is rendered in a draggable floating dock on top
  // of whatever other view the user is browsing. Toggled from the agent
  // header's minimise / maximise buttons. The agent's full state
  // (transcript, pending changes, …) lives inside TaskAgentView and
  // persists across mount/unmount, so the docked / full-screen swap is just
  // a layout change.
  const [agentDocked, setAgentDocked] = useState(false);
  const { tasks, relations, index, refresh, loading } = useTasks();
  const { prefs: timerPrefs } = useTimerPrefs();
  const { blocks: allTimeBlocks, ownElapsedByTaskId } = useTimeBlocks(timeBlocksVersion);
  // One stack instance for the whole app: the view renders it, and every view's
  // context menu / the detail panel write to it. A second `useStack` would mean
  // two copies of the event stream drifting apart.
  const stack = useStack(tasks, index, refresh, appPrefs.stackTuning.versionGapMin * 60_000);
  const today = useToday(tasks, appPrefs.dayStartHour, refresh);
  // ── Current / archive ─────────────────────────────────────────────────────
  // Not remembered across launches: the app opens on what is current.
  const [scope, setScope] = useState<TaskScope>('current');
  const scoped = useMemo(() => scopeTasks(tasks, relations, index, scope), [tasks, relations, index, scope]);
  const toggleShowArchived = useCallback(() => setScope((s) => (s === 'archive' ? 'current' : 'archive')), []);
  const treeIds = useMemo(() => new Set(scoped.tree.tasks.map((x) => x.id)), [scoped]);
  const scopeCounts = useMemo(() => {
    const archive = tasks.filter((x) => inScope(x, 'archive')).length;
    return { current: tasks.length - archive, archive, all: tasks.length };
  }, [tasks]);
  const [archiveAction, setArchiveAction] = useState<ArchiveAction | null>(null);
  const closeArchiveNotice = useCallback(() => setArchiveAction(null), []);
  const toggleArchive = useCallback(
    async (taskId: string) => {
      const byId = new Map(tasks.map((x) => [x.id, x] as const));
      const task = byId.get(taskId);
      if (!task) return;
      const archived = task.archivedAt === undefined;
      const ids = archiveTargets(taskId, byId, index, archived);
      const at = Date.now();
      await store.setArchived(ids, archived ? at : undefined);
      setArchiveAction({ ids, archived, at });
      await refresh();
    },
    [tasks, index, refresh],
  );
  const undoArchive = async () => {
    if (!archiveAction) return;
    await store.setArchived(archiveAction.ids, archiveAction.archived ? undefined : Date.now());
    setArchiveAction(null);
    await refresh();
  };
  // A task made while looking at the archive is a current one: follow it there
  // rather than let it vanish the moment it is created.
  const knownIdsRef = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (loading) return;
    const known = knownIdsRef.current;
    knownIdsRef.current = new Set(tasks.map((x) => x.id));
    if (known && scope === 'archive' && tasks.some((x) => !known.has(x.id) && inScope(x, 'current'))) setScope('current');
  }, [tasks, loading, scope]);
  /** Make sure the planning views can show this task before pointing at it. */
  const revealScope = useCallback(
    (taskId: string) => {
      const task = tasks.find((x) => x.id === taskId);
      if (task) setScope((s) => (inScope(task, s) ? s : task.archivedAt !== undefined ? 'archive' : 'current'));
    },
    [tasks],
  );

  // Toggling always acts on the MEMBER: pushing takes the subtree, popping puts
  // the subtree down. A task that's on the stack only because an ancestor is
  // has nothing of its own to toggle — the menu shows it as such instead.
  const toggleStack = useCallback(
    (taskId: string) => {
      if (!tasks.some((x) => x.id === taskId)) return;
      void (stack.stackedIds.has(taskId) ? stack.drop(taskId) : stack.push(taskId));
    },
    [tasks, stack],
  );

  // ── Startup: build marker + one-time rebar self-heal ──────────────────────
  // Runs in APPLICATION code on mount (not tied to the Dexie version upgrade,
  // which only fires when the DB reopens — under HMR the DB connection is a
  // module singleton that never reopens, so the v12 migration can silently
  // skip). Keyed on a KV flag so it clears every stored rebar vector exactly
  // ONCE per database: the next layout pass re-captures them from the settled,
  // on-screen geometry (docs/relation-graph.md). This is what makes a DB that
  // went through the buggy build (garbage vectors) heal itself with zero user
  // action, even when only HMR — not a full reload — delivered the fix.
  const healRanRef = useRef(false);
  useEffect(() => {
    if (healRanRef.current) return;
    healRanRef.current = true;
    void (async () => {
      // eslint-disable-next-line no-console
      console.info(`[CertAIn] build ${BUILD_TAG}`);
      const FLAG = 'railHeal.v1';
      const done = await store.getKV<boolean>(FLAG);
      if (done) return;
      const rels = await store.listRelations();
      let n = 0;
      for (const r of rels) {
        if (r.type !== 'precedes') continue;
        if (r.railDx === undefined && r.railDy === undefined) continue;
        await store.updateRelation(r.id, { railDx: undefined, railDy: undefined });
        n++;
      }
      await store.setKV(FLAG, true);
      // eslint-disable-next-line no-console
      console.info(`[CertAIn] rebar self-heal: cleared ${n} stored line vector(s); they re-capture from current geometry on the next graph pass`);
      if (n > 0) await refresh();
    })();
  }, [refresh]);

  // Keep graph positions pre-settled while the graph ISN'T open, so switching to
  // it is instant (no in-view compute). Off while the graph is active — that
  // view owns its own layout and re-anchoring under the user would move things
  // mid-view (docs/relation-graph.md P4).
  useGraphAutoSettle(view !== 'graph', scoped.tree.tasks, scoped.tree.relations, scoped.tree.index, allTimeBlocks, refresh);

  // Bump time-blocks reload counter alongside the task refresh, so the
  // timeline view picks up new/closed blocks even when no task fields change.
  // (Goals are just parentless tasks since X1 — one refresh covers
  // everything.)
  const onTimerMutation = useCallback(() => {
    setTimeBlocksVersion((v) => v + 1);
    void refresh();
  }, [refresh]);

  const {
    active,
    start: startTimer,
    stop: stopTimer,
  } = useActiveTimer(timerPrefs, playCompletionBell, onTimerMutation);

  // Esc closes the detail panel
  useEffect(() => {
    if (!selectedId) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedId(null);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [selectedId]);

  // If the selected task gets deleted, close the panel
  useEffect(() => {
    if (selectedId && !tasks.some((t) => t.id === selectedId)) {
      setSelectedId(null);
    }
  }, [tasks, selectedId]);

  const selectedTask = selectedId ? tasks.find((t) => t.id === selectedId) : undefined;
  const activeTask = active ? tasks.find((t) => t.id === active.block.taskId) : undefined;
  // taskId → title for the timer widget's session-lap list (resolves each
  // block's task without shipping the whole tasks array into the widget).
  const taskTitleById = useMemo(() => new Map(tasks.map((t) => [t.id, t.title])), [tasks]);

  // Detail-panel width (reported up from the panel) so the graph can centre a
  // focused task in the area NOT covered by the panel overlay. Seeded from the
  // panel's own persisted share of the window so the FIRST focus (before the
  // panel mounts and reports its measured px) already offsets about right.
  const [detailPanelWidth, setDetailPanelWidth] = useState(() => {
    if (typeof window === 'undefined') return 460;
    return Math.round(readDetailPanelRatio(window.innerWidth) * window.innerWidth);
  });
  // "Centre this task in the graph" request — a strictly increasing nonce
  // re-triggers even for the same task (or a rapid double-click). Set when a
  // timer-widget lap is clicked (which also opens the detail panel).
  const [focusRequest, setFocusRequest] = useState<{ taskId: string; nonce: number; fit?: boolean } | null>(null);
  const navigateToTask = useCallback((taskId: string) => {
    setSelectedId(taskId);
    revealScope(taskId);
    setView('graph'); // jump to the graph so the centring is actually visible
    setFocusRequest((prev) => ({ taskId, nonce: (prev?.nonce ?? 0) + 1 }));
  }, [revealScope]);
  // The conversations are read at start-up, not when the chat opens: an
  // undecided proposal is reviewable on the graph, and questions can be sent
  // from anywhere. Replies are written outside the chat page (lib/agent/chats),
  // so what they need of the app is handed over here.
  useEffect(() => void loadChats(), []);
  const { memory } = useAgentMemory();
  const { options: chatTypes } = useTaskTypes();
  const { options: chatStatuses } = useTaskStatuses();
  useLayoutEffect(() => {
    setChatEnvironment({
      tasks, index, blocks: allTimeBlocks, stackEvents: stack.events, typeOptions: chatTypes, statusOptions: chatStatuses, memory, prefs: appPrefs, t, onChange: refresh,
    });
  });
  // A module setup the user accepted in the chat (docs/ai-agent.md C0) lands
  // in the prefs; the first one also ends onboarding.
  // Returns the modules as they were, so an accepted setup can be undone.
  const prefsRef = useRef(appPrefs);
  prefsRef.current = appPrefs;
  useEffect(
    () =>
      registerModulesApplier((op) => {
        const prev = { views: prefsRef.current.modules.views, gamification: prefsRef.current.gamification };
        updateAppPrefs({
          modules: { views: normaliseViews(op.views) },
          onboarded: true,
          replay: undefined,
          ...(op.gamification !== undefined ? { gamification: op.gamification } : {}),
        });
        return prev;
      }),
    [updateAppPrefs],
  );
  // The assistant's stack proposals go through the one `useStack`.
  const stackRef = useRef(stack);
  stackRef.current = stack;
  useEffect(
    () =>
      registerStackApplier(async (kind, taskId) => {
        const s = stackRef.current;
        const on = s.stackedIds.has(taskId);
        if (kind === 'stackPush') {
          // Already carried (itself, or under a member) → nothing to do.
          if (on || s.memberOf(taskId) !== undefined) return false;
          await s.push(taskId);
          return true;
        }
        if (!on) return false;
        await s.drop(taskId);
        return true;
      }),
    [],
  );
  // "在关系图里看" on a review card: open the graph with the chat docked
  // beside it, centred on where the proposal would land.
  const showProposalInGraph = useCallback(() => {
    setAgentDocked(true);
    setView('graph');
    setFocusRequest((prev) => ({ taskId: PROPOSAL_FOCUS_ID, nonce: (prev?.nonce ?? 0) + 1 }));
  }, []);
  // Hand-over after the user accepts the assistant's plan (docs/ai-agent.md
  // X5): open the view they asked for with the chat docked beside it, and
  // bring the new tasks into view there — the graph centres on the first one,
  // the table and checklist unfold, scroll to and light up all of them.
  // Text handed to the assistant from elsewhere (Settings → "ask the AI to
  // pick again"): opens the chat with it in the composer, ready to send.
  const askAgent = useCallback((text: string) => {
    setShowSettings(false);
    setAgentDocked(false);
    setView('agent');
    suggestDraft(text);
  }, []);
  // One-tap asks from elsewhere (the day card, a goal's way-out buttons): sent
  // at once, with the chat docked beside the view the user is on.
  const askAgentNow = useCallback(
    (text: string) => {
      if (view !== 'agent') setAgentDocked(true);
      void ask(text);
    },
    [view],
  );

  const [handoff, setHandoff] = useState<{ view: ViewKey; ids: string[]; nonce: number } | null>(null);
  const showTasksIn = useCallback((target: ViewKey, ids: string[]) => {
    setAgentDocked(true);
    setView(target);
    if (ids.length === 0) return;
    setScope('current');
    setHandoff((prev) => ({ view: target, ids, nonce: (prev?.nonce ?? 0) + 1 }));
    if (target === 'graph') {
      setFocusRequest((prev) => ({ taskId: ids[0]!, nonce: (prev?.nonce ?? 0) + 1, fit: true }));
    }
  }, []);

  return (
    <>
      <div className="flex h-full w-full">
        <Sidebar
          active={view}
          views={enabledViews}
          order={appPrefs.sidebarOrder}
          onReorder={(from, to) =>
            updateAppPrefs({ sidebarOrder: moveInOrder(appPrefs.sidebarOrder, from, to) })
          }
          onSelect={setView}
          taskCount={scopeCounts[scope]}
          onOpenProfile={() => setShowProfile(true)}
          onOpenSettings={() => setShowSettings(true)}
        />
        <div className="flex min-w-0 flex-1 flex-col">
        <LibraryNotice />
        {!loading && SCOPED_VIEWS.has(view) && <ScopeBar scope={scope} counts={scopeCounts} onChange={setScope} />}
        <main className="relative min-h-0 flex-1 overflow-hidden">
          {loading ? (
            <div className="flex h-full items-center justify-center text-[var(--color-fg-dim)]">
              Loading…
            </div>
          ) : (
            <>
              {/* Every browsing view is KEPT ALIVE via <Activity>: mounted on
               *  first visit (lazy — `visitedViews`), then hidden (not
               *  unmounted) when you switch away. Re-entry is a display flip, so
               *  the reconciliation + browser re-layout/paint that made the
               *  first open cost hundreds of ms (measured: kanban ~310 ms/switch
               *  unvirtualized, table ~290 ms) is paid ONCE, not every switch.
               *  It was that rebuild — not any computation (single-digit ms) —
               *  that the user felt on entry.
               *
               *  Activity still runs each view's EFFECT cleanup while hidden and
               *  re-mounts effects on show, so enter/exit lifecycles are intact:
               *  the graph's exit-settle fires on leave, `useGraphAutoSettle
               *  (view!=='graph')` keeps pre-settling it while hidden, and the
               *  table re-freezes its recency snapshot when it becomes visible
               *  (via `active`). Nothing moves under the user's eyes —
               *  docs/relation-graph.md V0. (Graph is the one view Activity
               *  can't fully speed up: hidden it culls to a 0-size viewport, so
               *  showing it still re-renders its nodes + re-runs layout/focus
               *  effects — that cost is its own, not the mount teardown.)
               *
               *  The agent view is intentionally NOT kept alive here: it owns a
               *  floating dock that can render a second instance, so it stays
               *  mount/unmount to avoid two live copies. */}
              {visitedViews.has('today') && (
                <Activity mode={view === 'today' ? 'visible' : 'hidden'}>
                  <ErrorBoundary name={t('view.today')}>
                    <TodayView
                      tasks={tasks}
                      index={index}
                      blocks={allTimeBlocks}
                      today={today}
                      onChange={refresh}
                      onSelect={setSelectedId}
                      activeTimerTaskId={active?.block.taskId ?? null}
                      onStartTimer={startTimer}
                      onStopTimer={stopTimer}
                    />
                  </ErrorBoundary>
                </Activity>
              )}
              {visitedViews.has('checklist') && (
                <Activity mode={view === 'checklist' ? 'visible' : 'hidden'}>
                  <ErrorBoundary name={t('view.checklist')}>
                    <ChecklistView
                      tasks={scoped.tree.tasks}
                      index={scoped.tree.index}
                      onChange={refresh}
                      onSelect={setSelectedId}
                      activeTimerTaskId={active?.block.taskId ?? null}
                      onStartTimer={startTimer}
                      onStopTimer={stopTimer}
                      highlight={handoff?.view === 'checklist' ? handoff : null}
                    />
                  </ErrorBoundary>
                </Activity>
              )}
              {visitedViews.has('table') && (
                <Activity mode={view === 'table' ? 'visible' : 'hidden'}>
                  <ErrorBoundary name={t('view.table')}>
                    <TableView
                      active={view === 'table'}
                      showArchived={scope === 'archive'}
                      onShowArchived={toggleShowArchived}
                      tasks={scoped.tree.tasks}
                      relations={scoped.tree.relations}
                      index={scoped.tree.index}
                      blocks={allTimeBlocks}
                      ownElapsedByTaskId={ownElapsedByTaskId}
                      selectedId={selectedId}
                      onSelect={setSelectedId}
                      onChange={refresh}
                      activeTimerTaskId={active?.block.taskId ?? null}
                      onStartTimer={startTimer}
                      onStopTimer={stopTimer}
                      onToggleStack={toggleStack}
                      onToggleArchive={toggleArchive}
                      today={today}
                      stackMemberOf={stack.memberOf}
                      highlight={handoff?.view === 'table' ? handoff : null}
                    />
                  </ErrorBoundary>
                </Activity>
              )}
              {visitedViews.has('graph') && (
                <Activity mode={view === 'graph' ? 'visible' : 'hidden'}>
                  <ErrorBoundary name={t('view.graph')}>
                    <GraphView
                      // A scope is its own canvas: leaving one settles it, entering
                      // the next lays that one out, exactly like leaving the view.
                      key={scope}
                      active={view === 'graph'}
                      tasks={scoped.tree.tasks}
                      relations={scoped.tree.relations}
                      index={scoped.tree.index}
                      blocks={allTimeBlocks}
                      ownElapsedByTaskId={ownElapsedByTaskId}
                      selectedId={selectedId}
                      onSelect={setSelectedId}
                      onChange={refresh}
                      activeTimerTaskId={active?.block.taskId ?? null}
                      activeStartedAt={active?.block.startedAt ?? null}
                      focusRequest={focusRequest}
                      reservedRight={selectedTask ? detailPanelWidth : 0}
                      onStartTimer={startTimer}
                      onStopTimer={stopTimer}
                      onToggleStack={toggleStack}
                      onToggleArchive={toggleArchive}
                      today={today}
                      stackMemberOf={stack.memberOf}
                      onStackIds={stack.onStackIds}
                    />
                  </ErrorBoundary>
                </Activity>
              )}
              {visitedViews.has('calendar') && (
                <Activity mode={view === 'calendar' ? 'visible' : 'hidden'}>
                  <ErrorBoundary name={t('view.calendar')}>
                    <CalendarView tasks={scoped.flat.tasks} index={scoped.flat.index} onChange={refresh} onSelect={setSelectedId} />
                  </ErrorBoundary>
                </Activity>
              )}
              {visitedViews.has('kanban') && (
                <Activity mode={view === 'kanban' ? 'visible' : 'hidden'}>
                  <ErrorBoundary name={t('view.kanban')}>
                    <KanbanView
                      tasks={scoped.flat.tasks}
                      index={scoped.flat.index}
                      onChange={refresh}
                      activeTimerTaskId={active?.block.taskId ?? null}
                      ownElapsedByTaskId={ownElapsedByTaskId}
                      onStartTimer={startTimer}
                      onStopTimer={stopTimer}
                    />
                  </ErrorBoundary>
                </Activity>
              )}
              {visitedViews.has('stack') && (
                <Activity mode={view === 'stack' ? 'visible' : 'hidden'}>
                  <ErrorBoundary name={t('view.stack')}>
                    <StackView
                      tasks={tasks}
                      index={index}
                      blocks={allTimeBlocks}
                      ownElapsedByTaskId={ownElapsedByTaskId}
                      activeTimerTaskId={active?.block.taskId ?? null}
                      stack={stack}
                      onSelect={setSelectedId}
                      onStartTimer={startTimer}
                      onStopTimer={stopTimer}
                      onAskAgent={aiProvider.isAvailable() ? askAgentNow : undefined}
                    />
                  </ErrorBoundary>
                </Activity>
              )}
              {visitedViews.has('swimlane') && (
                <Activity mode={view === 'swimlane' ? 'visible' : 'hidden'}>
                  <ErrorBoundary name={t('view.swimlane')}>
                    <SwimlaneView
                      shownIds={treeIds}
                      showArchived={scope === 'archive'}
                      onShowArchived={toggleShowArchived}
                      tasks={tasks}
                      index={index}
                      blocks={allTimeBlocks}
                      onSelect={setSelectedId}
                      onChange={refresh}
                    />
                  </ErrorBoundary>
                </Activity>
              )}
              {visitedViews.has('timeline') && (
                <Activity mode={view === 'timeline' ? 'visible' : 'hidden'}>
                  <ErrorBoundary name={t('view.timeline')}>
                    <TimelineView
                      tasks={tasks}
                      index={index}
                      activeTimerTaskId={active?.block.taskId ?? null}
                      refreshKey={timeBlocksVersion}
                      onSelect={setSelectedId}
                      onStartTimer={startTimer}
                      onStopTimer={stopTimer}
                    />
                  </ErrorBoundary>
                </Activity>
              )}
              {visitedViews.has('timeBlocks') && (
                <Activity mode={view === 'timeBlocks' ? 'visible' : 'hidden'}>
                  <ErrorBoundary name={t('view.timeBlocks')}>
                    <TimeBlocksView
                      tasks={tasks}
                      index={index}
                      activeTimerTaskId={active?.block.taskId ?? null}
                      refreshKey={timeBlocksVersion}
                      onSelect={setSelectedId}
                      onMutation={onTimerMutation}
                    />
                  </ErrorBoundary>
                </Activity>
              )}
              {visitedViews.has('schedule') && (
                <Activity mode={view === 'schedule' ? 'visible' : 'hidden'}>
                  <ErrorBoundary name={t('view.schedule')}>
                    <ScheduleView
                      tasks={tasks}
                      index={index}
                      blocks={allTimeBlocks}
                      onSelect={setSelectedId}
                    />
                  </ErrorBoundary>
                </Activity>
              )}
              {visitedViews.has('analytics') && (
                <Activity mode={view === 'analytics' ? 'visible' : 'hidden'}>
                  <ErrorBoundary name={t('view.analytics')}>
                    <AnalyticsView
                      tasks={tasks}
                      blocks={allTimeBlocks}
                      index={index}
                      ownElapsedByTaskId={ownElapsedByTaskId}
                      onChange={refresh}
                    />
                  </ErrorBoundary>
                </Activity>
              )}
              {view === 'agent' ? (
                <ErrorBoundary name={t('view.agent')}>
                  <TaskAgentView
                    tasks={tasks}
                    relations={relations}
                    index={index}
                    onChange={refresh}
                    onSelectTask={setSelectedId}
                    reservedRight={selectedTask ? detailPanelWidth : 0}
                    onMinimize={() => {
                      setAgentDocked(true);
                      setView(enabledViews.find((v) => v !== 'agent') ?? 'agent');
                    }}
                    onShowInGraph={showProposalInGraph}
                    onShowTasks={showTasksIn}
                    views={enabledViews}
                  />
                </ErrorBoundary>
              ) : KEEP_ALIVE_VIEWS.has(view) ? null : (
                <div className="flex h-full items-center justify-center text-[var(--color-fg-dim)] flex-col gap-2">
                  <div>{t('app.viewTodo', { view })}</div>
                  <div className="text-label">{t('app.relationCount', { n: relations.length })}</div>
                </div>
              )}
            </>
          )}

          {/* "Push the tasks after it too?" after a hand-moved deadline. */}
          <div className="pointer-events-none absolute inset-x-0 bottom-4 z-30 flex flex-col items-center gap-2">
            {archiveAction && (
              <ArchiveNotice action={archiveAction} onUndo={() => void undoArchive()} onClose={closeArchiveNotice} />
            )}
            <CascadeOffer dailyHours={appPrefs.stackTuning.dailyHours} onChange={refresh} />
          </div>

          {selectedTask && (
            <ErrorBoundary
              name={t('error.detail')}
              resetKey={selectedTask.id}
              onClose={() => setSelectedId(null)}
              className="absolute inset-y-0 right-0 z-40 w-[380px] border-l border-[var(--color-border)] bg-[var(--color-bg-elev)] shadow-2xl"
            >
              <TaskDetailPanel
                task={selectedTask}
                allTasks={tasks}
                relations={relations}
                index={index}
                ownElapsedByTaskId={ownElapsedByTaskId}
                activeTimerTaskId={active?.block.taskId ?? null}
                activeStartedAt={active?.block.startedAt ?? null}
                onStartTimer={startTimer}
                onStopTimer={stopTimer}
                onClose={() => setSelectedId(null)}
                onChange={refresh}
                onSelectTask={setSelectedId}
                onWidthChange={setDetailPanelWidth}
                onToggleStack={toggleStack}
                      onToggleArchive={toggleArchive}
                      today={today}
                stackMemberOf={stack.memberOf}
                onAskAgent={aiProvider.isAvailable() ? askAgentNow : undefined}
              />
            </ErrorBoundary>
          )}
        </main>
        </div>
      </div>

      {/* Floating agent dock — visible whenever `agentDocked` is true and the
       *  agent isn't already filling the main area. Lives outside the sidebar
       *  + main flex row so it can land anywhere on screen. */}
      {agentDocked && view !== 'agent' && (
        <AgentFloatingDock>
          <ErrorBoundary name={t('view.agent')}>
            <TaskAgentView
              tasks={tasks}
              relations={relations}
              index={index}
              onChange={refresh}
              onSelectTask={setSelectedId}
              onMaximize={() => {
                setAgentDocked(false);
                setView('agent');
              }}
              onShowInGraph={showProposalInGraph}
              onShowTasks={showTasksIn}
              views={enabledViews}
            />
          </ErrorBoundary>
        </AgentFloatingDock>
      )}

      {active && (
        <ErrorBoundary
          name={t('error.timer')}
          className="fixed bottom-4 right-4 z-50 w-80 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-elev)] shadow-2xl"
        >
          <TimerWidget
            active={active}
            task={activeTask}
            blocks={allTimeBlocks}
            taskTitleById={taskTitleById}
            onStop={stopTimer}
            onSelectTask={setSelectedId}
            onNavigateToTask={navigateToTask}
            onSwitchToTask={startTimer}
          />
        </ErrorBoundary>
      )}

      <ErrorBoundary
        name={t('settings.title')}
        resetKey={showSettings}
        onClose={() => setShowSettings(false)}
        className={
          showSettings
            ? 'fixed inset-0 z-50 m-auto h-fit w-[480px] rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-elev)] shadow-2xl'
            : 'hidden'
        }
      >
        <SettingsModal
          open={showSettings}
          prefs={appPrefs}
          onChange={updateAppPrefs}
          onReset={resetAppPrefs}
          onClose={() => setShowSettings(false)}
          onAskAgent={askAgent}
          onReplayOnboarding={() => {
            updateAppPrefs({
              replay: { views: appPrefs.modules.views, since: Date.now() },
              modules: { views: ['agent'] },
              onboarded: false,
            });
            setShowSettings(false);
            setAgentDocked(false);
            setView('agent');
          }}
        />
      </ErrorBoundary>
      <ErrorBoundary
        name={t('profile.title')}
        resetKey={showProfile}
        onClose={() => setShowProfile(false)}
        className={
          showProfile
            ? 'fixed inset-0 z-50 m-auto h-fit w-[480px] rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-elev)] shadow-2xl'
            : 'hidden'
        }
      >
        <UserProfileModal
          open={showProfile}
          tasks={tasks}
          blocks={allTimeBlocks}
          index={index}
          ownElapsedByTaskId={ownElapsedByTaskId}
          onClose={() => setShowProfile(false)}
        />
      </ErrorBoundary>
    </>
  );
}
