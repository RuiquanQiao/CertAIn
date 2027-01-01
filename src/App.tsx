import { Activity, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { store } from '@/db';
import { BUILD_TAG } from '@/buildTag';
import { DEMO } from '@/demo/demo';
import { WorkspaceBar } from '@/components/WorkspaceBar';
import { ChatColumn, NARROW, useNarrow } from '@/components/chat/ChatColumn';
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
import { DiaryView as DiaryViewBase } from './components/diary/DiaryView';
import { TaskTodayView } from './components/views/TaskTodayView';
import { TaskChecklistView } from '@/components/views/TaskChecklistView';
import { AgentFloatingDock } from '@/components/agent/AgentFloatingDock';
import { TaskAgentView } from '@/components/views/TaskAgentView';
import { AssistantPage, type Section } from '@/components/desk/AssistantPage';
import { BlueprintPage } from '@/components/desk/BlueprintPage';
import { TimerWidget, playCompletionBell } from '@/components/TimerWidget';
import { useTasks } from '@/hooks/useTasks';
import { ScopeBar } from '@/components/ScopeBar';
import { LibraryNotice } from '@/components/library/LibraryNotice';
import { ArchiveNotice, type ArchiveAction } from '@/components/ArchiveNotice';
import { archiveTargets, inScope, scopeTasks, type TaskScope } from '@/lib/taskScope';
import { useStack } from '@/hooks/useStack';
import { useTaskCare } from '@/hooks/useTaskCare';
import { useStandingBy } from '@/hooks/useStandingBy';
import { useGraphAutoSettle } from '@/hooks/useGraphAutoSettle';
import { useTimerPrefs } from '@/hooks/useTimerPrefs';
import { useActiveTimer } from '@/hooks/useActiveTimer';
import { useTimeBlocks } from '@/hooks/useTimeBlocks';
import { useAppPrefs } from '@/hooks/useAppPrefs';
import { onOpenAssistant } from '@/lib/openAssistant';
import { onOpenSettings, type SettingsPage } from '@/lib/openSettings';
import { SettingsModal } from '@/components/SettingsModal';
import { onRecords, registerDesk } from '@/lib/agent/records';
import { registerRhythm } from '@/lib/agent/rhythm';
import { UserProfile } from '@/components/UserProfile';
import { useT } from '@/lib/i18n';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import type { ViewKey } from '@/types/domain';
import { ask, loadChats, post, setChatEnvironment, setDraft, suggestDraft, theDraft } from '@/lib/agent/chats';
import { loadNotebook } from '@/lib/agent/notebook';
import { PROPOSAL_FOCUS_ID } from '@/lib/agent/pendingProposal';
import { useAgentMemory } from '@/hooks/useAgentMemory';
import { useToday } from '@/hooks/useToday';
import { outlookOf } from '@/lib/standing';
import { useTaskTypes } from '@/hooks/useTaskTypes';
import { useTaskStatuses } from '@/hooks/useTaskStatuses';
import { registerModulesApplier, registerStackApplier, setupFeatures } from '@/lib/agent/changeset';
import { aiProvider } from '@/lib/ai';
import { checkClaude, useAiSource } from '@/lib/ai/source';
import { CascadeOffer } from '@/components/agent/CascadeOffer';
import { featureOn, moveInOrder } from '@/lib/modules';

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
const DiaryView = memo(DiaryViewBase);
const ChecklistView = memo(TaskChecklistView);

/** Views that show what is on the plate, and so follow the current / archive
 *  switch. The rest are records and always cover every task (V6). */
const SCOPED_VIEWS = new Set<ViewKey>(['checklist', 'table', 'graph', 'calendar', 'kanban', 'swimlane']);

export function App() {
  const t = useT();
  const { prefs: appPrefs, update: updateAppPrefs, reset: resetAppPrefs } = useAppPrefs();
  useAiSource();
  useEffect(() => void checkClaude(), []);
  const enabledViews = appPrefs.modules.views;
  // Opens on the user's first view, ready for work; the first time of all, on the
  // assistant, who is what the rest is for (docs/users.md §3). The website demo opens on the graph, the view it
  // exists to show. `agent` = the conversation over the whole window.
  const firstView: ViewKey =
    enabledViews.includes('today')
        ? 'today'
      : enabledViews.includes('table')
        ? 'table'
        : (enabledViews.find((v) => v !== 'agent') ?? 'today');
  const [view, setView] = useState<ViewKey>(() => (DEMO ? 'graph' : appPrefs.onboarded || appPrefs.chat.place !== 'page' ? firstView : 'agent'));
  // A module switched off while it is on screen: move to one that's still on.
  // With none on, the way to switch some on covers the workspace (below).
  useEffect(() => {
    if (!enabledViews.includes(view)) setView(enabledViews.find((v) => v !== 'agent') ?? 'today');
  }, [enabledViews, view]);
  // Views the user has actually opened. Each browsing view is mounted the first
  // time it's visited and then KEPT ALIVE (via <Activity>, hidden when not
  // current) — so the first visit pays the render once and every later switch
  // back is just a display flip (~0 ms, measured). Lazy so unopened views never
  // mount and we don't hold every view's DOM from launch.
  const [visitedViews, setVisitedViews] = useState<Set<ViewKey>>(() => new Set([view]));
  useEffect(() => {
    setVisitedViews((prev) => (prev.has(view) ? prev : new Set(prev).add(view)));
  }, [view]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [timeBlocksVersion, setTimeBlocksVersion] = useState(0);
  const [settingsPage, setSettingsPage] = useState<SettingsPage | null>(null);
  const lastSettingsPage = useRef<SettingsPage>('features');
  if (settingsPage) lastSettingsPage.current = settingsPage;
  useEffect(() => onOpenSettings(setSettingsPage), []);
  /** What of the assistant's page is open. */
  const [section, setSection] = useState<Section>('talk');
  // ── The conversation ──────────────────────────────────────────────────────
  // Beside the workspace, or in a window over it; `view === 'agent'` fills the
  // app with it: its own page, unless the user keeps it beside the views for
  // good. As a page it still comes to the side when something there is about to
  // be talked over (`beside`), until it is closed. It is drawn once, and its state lives outside it
  // (lib/agent/chats), so moving it loses nothing. In a window too narrow for
  // two columns it covers the workspace, and starts out closed.
  const narrow = useNarrow();
  const chatPanel = appPrefs.chat;
  const [coverOpen, setCoverOpen] = useState(false);
  const chatFull = view === 'agent';
  const paged = chatPanel.place === 'page';
  const [beside, setBeside] = useState(false);
  const chatShown = chatFull || (narrow ? coverOpen : paged ? beside : chatPanel.open);
  const showChat = useCallback(
    (open: boolean) => {
      if (window.innerWidth < NARROW) setCoverOpen(open);
      else if (paged) setBeside(open);
      else updateAppPrefs({ chat: { open } });
    },
    [updateAppPrefs, paged],
  );
  const lastView = useRef<ViewKey>(firstView);
  if (view !== 'agent') lastView.current = view;
  const leaveFull = useCallback(() => setView((v) => (v === 'agent' ? lastView.current : v)), []);
  /** Any way of picking a view also uncovers it. */
  const openView = useCallback((v: ViewKey) => {
    setCoverOpen(false);
    setView(v);
  }, []);
  const openPlan = useCallback(() => openView('desk'), [openView]);
  const openAssistant = useCallback((s: Section = 'talk') => {
    setBeside(false);
    setSection(s);
    openView('agent');
  }, [openView]);
  useEffect(() => onOpenAssistant(() => openAssistant()), [openAssistant]);
  const { tasks, relations, index, refresh, loading } = useTasks();
  const { prefs: timerPrefs } = useTimerPrefs();
  const { blocks: allTimeBlocks, ownElapsedByTaskId } = useTimeBlocks(timeBlocksVersion);
  // One stack instance for the whole app: the view renders it, and every view's
  // context menu / the detail panel write to it. A second `useStack` would mean
  // two copies of the event stream drifting apart.
  const stack = useStack(tasks, index, refresh, appPrefs.stackTuning.versionGapMin * 60_000);
  const today = useToday({
    tasks,
    index,
    startHour: appPrefs.dayStartHour,
    ready: !loading,
    auto: appPrefs.autoFill,
    plan: () => outlookOf({ tasks, index, blocks: allTimeBlocks, now: Date.now(), prefs: appPrefs }),
    refresh,
  });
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
  // on-screen geometry (docs/views/graph.md). This is what makes a DB that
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
  // mid-view (docs/views/graph.md P4).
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
      // Not when something inside already used it: a menu that closed, a block selected.
      if (e.key === 'Escape' && !e.defaultPrevented) setSelectedId(null);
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
  useEffect(() => {
    void loadChats();
    void loadNotebook();
  }, []);
  const { memory } = useAgentMemory();
  useTaskCare({ tasks, index, prefs: appPrefs, memory, loading, day: today.day, onChange: refresh });
  const { options: chatTypes } = useTaskTypes();
  useStandingBy({ prefs: appPrefs, memory, loading, typeOptions: chatTypes, t, onChange: refresh });
  const { options: chatStatuses } = useTaskStatuses();
  useLayoutEffect(() => {
    setChatEnvironment({
      tasks, index, blocks: allTimeBlocks, stackEvents: stack.events, typeOptions: chatTypes, statusOptions: chatStatuses, memory, prefs: appPrefs, t, onChange: refresh,
    });
  });
  // Features the user agreed to in the chat (docs/ai-agent.md C0) land in the
  // prefs. Returns the change that takes them back.
  const prefsRef = useRef(appPrefs);
  prefsRef.current = appPrefs;
  useEffect(
    () =>
      registerModulesApplier((op) => {
        const { next, undo } = setupFeatures(prefsRef.current, op);
        updateAppPrefs({ ...next, onboarded: true });
        return undo;
      }),
    [updateAppPrefs],
  );
  useEffect(() => registerRhythm((paceSegments) => updateAppPrefs({ paceSegments })), [updateAppPrefs]);
  // What it does on the pages themselves, on being told (docs/ai-agent.md 4.7).
  const deskRef = useRef<Parameters<typeof registerDesk>[0] | null>(null);
  deskRef.current = {
    timer: (id) => (id ? startTimer(id) : stopTimer()),
    archive: async (id, on) => {
      const ids = archiveTargets(id, new Map(tasks.map((x) => [x.id, x] as const)), index, on);
      await store.setArchived(ids, on ? Date.now() : undefined);
      return ids;
    },
    setting: (change) => {
      const before = Object.fromEntries(Object.keys(change).map((k) => [k, prefsRef.current[k as keyof typeof change]])) as typeof change;
      updateAppPrefs(change);
      return before;
    },
    open: (v, id) => {
      if (v === 'agent') openAssistant();
      else {
        if (window.innerWidth >= NARROW) showChat(true);
        openView(v);
      }
      if (id) {
        revealScope(id);
        setSelectedId(id);
      }
    },
  };
  useEffect(
    () => registerDesk({
      timer: (id) => deskRef.current!.timer(id),
      archive: (id, on) => deskRef.current!.archive(id, on),
      setting: (c) => deskRef.current!.setting(c),
      open: (v, id) => deskRef.current!.open(v, id),
    }),
    [],
  );
  useEffect(() => onRecords(onTimerMutation), [onTimerMutation]);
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
    if (window.innerWidth >= NARROW) showChat(true);
    openView('graph');
    setFocusRequest((prev) => ({ taskId: PROPOSAL_FOCUS_ID, nonce: (prev?.nonce ?? 0) + 1 }));
  }, [showChat, openView]);
  // Hand-over after the user accepts the assistant's plan (docs/ai-agent.md
  // X5): open the view they asked for with the chat docked beside it, and
  // bring the new tasks into view there — the graph centres on the first one,
  // the table and checklist unfold, scroll to and light up all of them.
  // Text handed to the assistant from elsewhere (Settings → "ask the AI to
  // pick again"): opens the chat with it in the composer, ready to send.
  const askAgent = useCallback((text: string) => {
    setSettingsPage(null);
    if (view !== 'agent') showChat(true);
    setSection('talk');
    suggestDraft(text);
  }, [view, showChat]);
  // One-tap asks from elsewhere (the day card, a goal's way-out buttons): sent
  // at once, with the chat docked beside the view the user is on.
  const askAgentNow = useCallback(
    (text: string) => {
      if (view !== 'agent') showChat(true);
      setSection('talk');
      void ask(text);
    },
    [view, showChat],
  );

  const [handoff, setHandoff] = useState<{ view: ViewKey; ids: string[]; nonce: number } | null>(null);
  const showTasksIn = useCallback((target: ViewKey, ids: string[]) => {
    if (window.innerWidth >= NARROW && !paged) showChat(true);
    openView(target);
    if (ids.length === 0) return;
    setScope('current');
    setHandoff((prev) => ({ view: target, ids, nonce: (prev?.nonce ?? 0) + 1 }));
    if (target === 'graph') {
      setFocusRequest((prev) => ({ taskId: ids[0]!, nonce: (prev?.nonce ?? 0) + 1, fit: true }));
    }
  }, [showChat, openView, paged]);

  const detailPanel = selectedTask && (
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
        onToggleStack={featureOn(appPrefs, 'stack') ? toggleStack : undefined}
              onToggleArchive={toggleArchive}
              today={today}
        stackMemberOf={stack.memberOf}
        onAskAgent={aiProvider.isAvailable() ? askAgentNow : undefined}
      />
    </ErrorBoundary>
  );
  const chatView = (
    <ErrorBoundary name={t('view.agent')}>
      <TaskAgentView
        tasks={tasks}
        index={index}
        onChange={refresh}
        onSelectTask={(id) => {
          setCoverOpen(false);
          setSelectedId(id);
        }}
        reservedRight={chatFull && selectedTask ? detailPanelWidth : 0}
        place={narrow ? 'cover' : chatFull ? 'full' : chatPanel.place === 'page' ? 'left' : chatPanel.place}
        onPlace={(place) => {
          if (place === 'full') return openAssistant();
          if (place === 'page') return updateAppPrefs({ chat: { place } }), openAssistant();
          leaveFull();
          if (place === 'beside') return showChat(true);
          updateAppPrefs({ chat: { place, open: true } });
        }}
        onHide={() => {
          leaveFull();
          showChat(false);
        }}
        onShowInGraph={showProposalInGraph}
        onShowTasks={showTasksIn}
        onOpenAssistant={chatFull ? undefined : () => openAssistant()}
        views={enabledViews}
      />
    </ErrorBoundary>
  );
  const chatSide = chatPanel.place === 'right' ? 'right' : 'left';
  const inColumn = chatShown && (chatFull || narrow || chatPanel.place !== 'float');
  const column = inColumn && (
    <ChatColumn
      key="chat"
      side={chatSide}
      width={chatPanel.width}
      fill={chatFull && !narrow}
      narrow={narrow}
      onWidth={(width) => updateAppPrefs({ chat: { width } })}
    >
      {!chatFull ? chatView : (
        <AssistantPage
          section={section}
          onSection={setSection}
          chat={chatView}
          profile={<UserProfile tasks={tasks} blocks={allTimeBlocks} index={index} ownElapsedByTaskId={ownElapsedByTaskId} />}
          tasks={tasks}
          blocks={allTimeBlocks}
          views={enabledViews}
          onView={openView}
          onSelectTask={setSelectedId}
          onChange={refresh}
          onDiscuss={(q) => {
            setSection('talk');
            setDraft({ quotes: [...theDraft().quotes, q] });
          }}
        />
      )}
    </ChatColumn>
  );

  return (
    <>
      <div className="flex h-full w-full flex-col">
        <WorkspaceBar
          active={view}
          views={enabledViews}
          order={appPrefs.sidebarOrder}
          onReorder={(from, to) =>
            updateAppPrefs({ sidebarOrder: moveInOrder(appPrefs.sidebarOrder, from, to) })
          }
          onSelect={openView}
          chatShown={chatShown}
          chatSide={chatSide}
          chatPage={paged}
          onToggleChat={() => {
            if (paged) return openAssistant();
            leaveFull();
            showChat(!chatShown);
          }}
          onOpenSettings={() => setSettingsPage(lastSettingsPage.current)}
          onAddFeature={() => setSettingsPage('features')}
        />
        <div className="relative flex min-h-0 flex-1">
        {chatSide === 'left' && column}
        <div className={`min-w-0 flex-1 flex-col ${chatFull ? 'hidden' : 'flex'}`}>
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
               *  docs/views/principles.md V0. (Graph is the one view Activity
               *  can't fully speed up: hidden it culls to a 0-size viewport, so
               *  showing it still re-renders its nodes + re-runs layout/focus
               *  effects — that cost is its own, not the mount teardown.)
               *
               *  The conversation is not one of these: it sits beside them. */}
              {visitedViews.has('today') && (
                <Activity mode={view === 'today' ? 'visible' : 'hidden'}>
                  <ErrorBoundary name={t('view.today')}>
                    <TodayView
                      tasks={tasks}
                      onAskAgent={aiProvider.isAvailable() ? askAgentNow : undefined}
                      onOpenPlan={enabledViews.includes('desk') ? openPlan : undefined}
                      onConclude={aiProvider.isAvailable() ? askAgent : undefined}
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
              {visitedViews.has('desk') && (
                <Activity mode={view === 'desk' ? 'visible' : 'hidden'}>
                  <ErrorBoundary name={t('view.desk')}>
                    <BlueprintPage tasks={tasks} index={index} blocks={allTimeBlocks} onChange={refresh} onSelectTask={setSelectedId} onAsk={askAgent} />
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
              {visitedViews.has('diary') && (
                <Activity mode={view === 'diary' ? 'visible' : 'hidden'}>
                  <ErrorBoundary name={t('view.diary')}>
                    <DiaryView tasks={tasks} index={index} blocks={allTimeBlocks} onChange={refresh} />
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
                      onSelectTask={setSelectedId}
                    />
                  </ErrorBoundary>
                </Activity>
              )}
              {enabledViews.length === 1 && (
                <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-3 bg-[var(--color-bg)] px-6 text-center text-body text-[var(--color-fg-dim)]">
                  {t('features.nothingOn')}
                  <button
                    type="button"
                    className="rounded-md bg-[var(--color-accent-fill)] px-3 py-1.5 text-label font-medium text-[var(--color-on-accent)] hover:opacity-90"
                    onClick={() => setSettingsPage('features')}
                  >
                    {t('features.open')}
                  </button>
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

          {!chatFull && detailPanel}
        </main>
        </div>
        {chatFull && detailPanel}
        {chatSide === 'right' && column}
        </div>
      </div>

      {chatShown && !inColumn && <AgentFloatingDock>{chatView}</AgentFloatingDock>}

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
            clearRight={inColumn && chatSide === 'right' && !chatFull && !narrow ? chatPanel.width : 0}
          />
        </ErrorBoundary>
      )}

      <ErrorBoundary
        name={t('settings.title')}
        resetKey={settingsPage}
        onClose={() => setSettingsPage(null)}
        className={
          settingsPage
            ? 'fixed inset-0 z-50 m-auto h-fit w-[480px] rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-elev)] shadow-2xl'
            : 'hidden'
        }
      >
        <SettingsModal
          page={settingsPage}
          onPage={setSettingsPage}
          prefs={appPrefs}
          onChange={updateAppPrefs}
          onReset={resetAppPrefs}
          onClose={() => setSettingsPage(null)}
          onAskAgent={askAgent}
          onReplayOnboarding={() => {
            void post({
              key: 'welcome',
              content: `**${t('agent.welcome.title')}**\n\n${t('agent.welcome.body')}`,
              choices: (['tooMuch', 'putOff', 'behind', 'tired'] as const).map((k) => ({ label: t(`agent.welcome.starter.${k}`), say: t(`agent.welcome.starter.${k}`) })),
            });
            updateAppPrefs({ onboarded: false });
            setSettingsPage(null);
            openAssistant();
          }}
          taskCount={tasks.length}
        />
      </ErrorBoundary>
    </>
  );
}
