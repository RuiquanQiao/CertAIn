import { digits } from '../ui/digits';
import { dayCapacity } from '@/lib/replan';
import { planDayOf } from '@/lib/today';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useFontTick } from '@/hooks/useFontTick';
import { textPx } from '@/lib/typeScale';
import {
  ChevronLeft,
  ChevronRight,
  Flag,
  HelpCircle,
  Layers,
  Palette,
  Settings2,
  ArrowUpFromLine,
  MessageCircle,
} from 'lucide-react';
import {
  addDays,
  addMonths,
  addWeeks,
  endOfMonth,
  endOfWeek,
  format as dfFormat,
  isSameDay,
  isSameMonth,
  startOfDay,
  startOfMonth,
  startOfWeek,
  subDays,
  type Locale,
} from 'date-fns';
import clsx from 'clsx';
import type { Task } from '@/types/domain';
import type { StackLeg } from '@/lib/stack';
import {
  buildBurndown,
  computeStackWeight,
  memberSpans,
  spentUpTo,
  projectDays,
  projectFinishAt,
} from '@/lib/stack';
import type { TimeBlock } from '@/types/domain';
import { rollupSum, type TaskTreeIndex } from '@/lib/taskTree';
import { isTerminalStatus, STATUS_DONE, type EstimateRecord } from '@/types/domain';
import { buildEstimateHistory, ownEstimatesAsOf } from '@/lib/estimateHistory';
import { flowText } from '@/lib/textFlow';
import { store } from '@/db';
import type { UseStackResult } from '@/hooks/useStack';
import { useT, useDateFmt } from '@/lib/i18n';
import { formatDurationMin, formatDurationMs } from '@/lib/duration';
import { useAppPrefs } from '@/hooks/useAppPrefs';
import { useTaskTypes } from '@/hooks/useTaskTypes';
import { useTaskStatuses } from '@/hooks/useTaskStatuses';
import {
  blockProgressBackground,
  blockTintLayer,
  intensityRangeOf,
  resolveTitleColor,
  solidTint,
} from '@/lib/colorScheme';
import { ColorSchemePalette } from '../ui/ColorSchemePalette';
import { Modal } from '../ui/Modal';
import { StatusBadge } from '../StatusBadge';
import { TimerCell } from '../TimerCell';
import { tip } from '../ui/tip';
import { DropPanel } from '@/components/ui/DropPanel';
import { ICON } from '@/lib/iconSize';

/**
 * 任务栈 (the Stack view) — docs/views/stack.md.
 *
 * The app already had feedback at one session (~30 min, the ranked ladder) and
 * at one goal (~100 h, the swimlane). Neither is the size of an achievement you
 * can feel: a day is too small to contain one, a goal takes a month to deliver
 * one. This view is the missing middle — the several-day stretch you decide to
 * make mean something.
 *
 * Three rules it is built on:
 *
 *  1. **No preset length.** The projected days are computed FROM the weight you
 *     picked up, and they move when you change what you're carrying. They are
 *     never a length agreed in advance.
 *  2. **Only closing ends it.** An empty stack doesn't; the button just gets loud.
 *  3. **Changing scope is a new version.** `26.1` → `26.1.1` records
 *     that you took two more things on and that it cost you 1.7 days. C5's
 *     wording discipline applies: that is a prediction updated, never a failure.
 *
 * Nothing here interrupts: no timer-side popup, no checkpoint, no ritual to
 * perform mid-flow. It's a thing you look at afterwards: encouragement that
 * interrupts the work it is meant to encourage defeats itself.
 *
 * The single dialog in the file doesn't break that rule — it opens on closing,
 * i.e. on a button you pressed to END something, at the one moment there is
 * nothing left to interrupt. It asks for a name, and takes "no name" for an
 * answer.
 */

const DAY_MS = 86_400_000;

/** Shared empty list, so a leaf member's `childRows` prop is referentially
 *  stable across renders (a fresh `[]` would defeat `StackRow`'s memo). */
const EMPTY_ROWS: SubtreeRow[] = [];

/** One task inside a member's subtree, ready to render as an indented row. */
interface SubtreeRow {
  task: Task;
  /** 0 = a direct child of the member. */
  depth: number;
  /** Rolled up over its own subtree; undefined when nothing under it is estimated. */
  estimateMin: number | undefined;
  spentMs: number;
  /** Finished **as of the moment this campaign is being asked about** — now for
   *  a running leg, closing for a closed one. Not `isTerminalStatus(task.status)`:
   *  a leftover you finished last night must not make last week's campaign look
   *  like it finished it. */
  doneThen: boolean;
  /** Resolved here, where the option lists live, so the row can wear the SAME
   *  colour language as everything else (V3) instead of a hardcoded grey. */
  typeColor: string | undefined;
  statusColor: string | undefined;
}

export function TaskStackView({
  tasks,
  index,
  blocks,
  ownElapsedByTaskId,
  activeTimerTaskId,
  stack,
  onSelect,
  onStartTimer,
  onStopTimer,
  onAskAgent,
}: {
  tasks: Task[];
  index: TaskTreeIndex;
  blocks: TimeBlock[];
  ownElapsedByTaskId: Map<string, number>;
  activeTimerTaskId: string | null;
  stack: UseStackResult;
  onSelect: (id: string) => void;
  onStartTimer: (taskId: string) => Promise<void> | void;
  onStopTimer: () => Promise<void> | void;
  /** Hand a one-tap question to the assistant (a closed leg's debrief). */
  onAskAgent?: (text: string) => void;
}) {
  const t = useT();
  const { locale, fmt } = useDateFmt();
  // Chart axes need short ad-hoc patterns the named set doesn't carry; the
  // locale keeps them language-correct all the same.
  const fmtDay = useMemo(() => (ms: number) => dfFormat(ms, 'M/d', { locale }), [locale]);
  const fmtDayTime = useMemo(
    () => (ms: number) => dfFormat(ms, 'M/d HH:mm', { locale }),
    [locale],
  );
  const { prefs, update: updatePrefs } = useAppPrefs();
  const scheme = prefs.stack;
  const today = planDayOf(Date.now(), prefs.dayStartHour);
  /** What a day holds: the number every page works with. */
  const tuning = useMemo(
    () => ({ ...prefs.stackTuning, dailyHours: dayCapacity(blocks, Date.now(), prefs.stackTuning.dailyHours, prefs.dayStartHour) / 60 }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `today`: the record moves on at the turn of the day
    [blocks, prefs.stackTuning, prefs.dayStartHour, today],
  );
  const set = prefs.stackTuning.dailyHours > 0;
  const { byId: typeById } = useTaskTypes();
  const { byId: statusById } = useTaskStatuses();

  const [showPalette, setShowPalette] = useState(false);
  const [showTuning, setShowTuning] = useState(false);
  // closing opens the naming dialog rather than ending the leg on the spot: the one
  // moment a campaign is over is the only moment its name can be honest, and
  // the dialog is also the confirmation step that ending it deserves. `mode`
  // says which of the two ways in we came through — closing, or renaming a leg
  // that ended some time ago.
  const [naming, setNaming] = useState<{ mode: 'close' | 'rename'; draft: string } | null>(null);
  // Which leg is on screen: null = the live one, otherwise an index into `legs`.
  // Transient by design — reopening the view should land on the campaign you're
  // actually in, not wherever you were browsing.
  const [legCursor, setLegCursor] = useState<number | null>(null);
  // Which month the band is showing. Transient like `legCursor` — you come back
  // to this view to see where you are, not where you were browsing. Paging is
  // unbounded in both directions (V2): the history goes back as far as it goes.
  const [monthStartMs, setMonthStartMs] = useState(() => startOfMonth(Date.now()).getTime());

  const { legs, leg: liveLeg } = stack;
  const shownIdx = legCursor ?? legs.length - 1;
  const shown: StackLeg | undefined = legs[shownIdx];
  const isLive = shown !== undefined && shown === liveLeg;

  const tasksById = useMemo(() => new Map(tasks.map((task) => [task.id, task])), [tasks]);
  const now = Date.now();

  // ── 盖棺定论 also means the numbers stop moving ───────────────────────────
  //
  // A campaign that has been closed is a RECORD, and a record that reads
  // differently every time you open it is not one (2026-09-01): whenever it is
  // opened, it shows how far things stood when it was called. So every
  // number on this screen is asked about ONE moment: now while the leg runs, and `closedAt` forever
  // after (`legClosedAt` below is that moment, undefined while it runs).
  //
  // **Nothing is snapshotted to achieve that.** Hours already carry their own
  // timestamps (`TimeBlock`), "was it finished by then" is the leg's own
  // `clearedIds` (sliced at closing by construction), and the estimate has a
  // timestamped log of its own (`EstimateRecord` → `lib/estimateHistory`). All
  // three are replays, exactly like the legs themselves (S4) — a stored per-leg
  // snapshot would be the one number in here that could go stale.
  /** True once this leg is closed: what's on screen is history, not state. */
  const frozen = shown?.closedAt !== undefined;

  const [estimateRecords, setEstimateRecords] = useState<EstimateRecord[]>([]);
  useEffect(() => {
    let alive = true;
    void store.listAllEstimates().then((rows) => {
      if (alive) setEstimateRecords(rows);
    });
    return () => {
      alive = false;
    };
    // Re-read alongside the task list: an estimate is only ever changed
    // together with the task that carries it.
  }, [tasks]);
  const estimateHistory = useMemo(() => buildEstimateHistory(estimateRecords), [estimateRecords]);

  // ── Rolled-up numbers ────────────────────────────────────────────────────
  // Both estimate and time-spent are own + EVERY descendant, matching the table
  // and the detail panel. Picking a parent up is a commitment to its subtree:
  // you haven't finished it until its children are done, so its weight can't
  // pretend they aren't there (the first cut read `ownElapsedByTaskId` raw,
  // which made a parent with all its hours logged on children look untouched).
  const ownEstimateLive = useMemo(() => {
    const m = new Map<string, number>();
    for (const task of tasks) {
      if (task.estimateMinutes !== undefined) m.set(task.id, task.estimateMinutes);
    }
    return m;
  }, [tasks]);
  const ownEstimateByTask = useMemo(
    () =>
      shown?.closedAt === undefined
        ? ownEstimateLive
        : ownEstimatesAsOf(estimateHistory, tasks, shown.closedAt),
    [ownEstimateLive, estimateHistory, tasks, shown?.closedAt],
  );
  /** Own minutes spent per task, capped at closing on a closed leg. Undefined
   *  while the leg runs, where the app-wide live totals are already right. */
  const ownSpentMinFrozen = useMemo(
    () => (shown?.closedAt === undefined ? undefined : spentUpTo(blocks, shown.closedAt, now)),
    // `now` only matters for a still-open block, which cannot exist before a
    // close that already happened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [blocks, shown?.closedAt],
  );
  const spentMinOf = useMemo(
    () =>
      ownSpentMinFrozen
        ? (id: string) => rollupSum(id, ownSpentMinFrozen, index)
        : (id: string) => rollupSum(id, ownElapsedByTaskId, index) / 60_000,
    [ownSpentMinFrozen, ownElapsedByTaskId, index],
  );
  /** The same figure the rows draw their bars from. */
  const spentMsOf = useMemo(
    () => (id: string) => spentMinOf(id) * 60_000,
    [spentMinOf],
  );
  /**
   * The status colour a row should wear, given what we can actually know about
   * the past. Status has no history table — only `completedAt` — so the one
   * thing recoverable is whether a task was finished by closing, and that is
   * exactly the claim a terminal colour makes. When it wasn't finished then, the
   * current terminal hue would be a lie, so the row falls back to the default
   * foreground rather than inventing whichever live status it actually held.
   */
  const statusColorThen = useCallback(
    (task: Task, doneThen: boolean) =>
      frozen && !doneThen && isTerminalStatus(task.status)
        ? undefined
        : statusById(task.status)?.color,
    [frozen, statusById],
  );
  /**
   * Was this task finished by the moment this campaign is asked about?
   *
   * MEMBERS don't come through here — the leg's own `clearedIds` answers for
   * them, and it is the better witness (the reconcile effect records a `pop`
   * the moment a member goes terminal, and only while the leg is live). This is
   * for the subtree rows underneath, where the only date available is
   * `completedAt`.
   *
   * A DROPPED task carries no timestamp, so on a closed leg it reads as "not
   * finished then". That is the safe direction: it under-claims rather than
   * back-dating an abandonment into a campaign that may have ended before it.
   *
   * Keyed on `closedAt`, never on `now`, so the callback identity holds still
   * and `childRowsByMember` keeps its memo (and with it `StackRow`'s).
   */
  const legClosedAt = shown?.closedAt;
  const doneThenOf = useCallback(
    (task: Task) => {
      if (!isTerminalStatus(task.status)) return false;
      if (legClosedAt === undefined) return true;
      return task.completedAt !== undefined && task.completedAt <= legClosedAt;
    },
    [legClosedAt],
  );
  const estimateOf = useMemo(
    () => (id: string) => {
      // Undefined only when NOTHING in the subtree carries an estimate — that's
      // what "unestimated" means on this screen, and what the counter counts.
      const rolled = rollupSum(id, ownEstimateByTask, index);
      return rolled > 0 ? rolled : undefined;
    },
    [ownEstimateByTask, index],
  );

  const members = useMemo(
    () => (shown?.memberIds ?? []).filter((id) => tasksById.has(id)),
    [shown, tasksById],
  );

  // What the left column lists: what you're still carrying, PLUS what this
  // campaign finished — in the order you picked things up.
  //
  // Finishing something pops it off the stack (S4's reconcile), so it stops
  // being a member; the first cut therefore had it vanish from the list and
  // reappear below as a chip in a "cleared" strip of its own. That was wrong
  // twice over: the chip drew itself in the task's type colour no matter what
  // the palette said (V3 / A1 — one colour language, no exceptions), and more
  // basically, a finished task is a RESULT of this campaign, not an appendix to
  // it. It stays in the ranks, struck through, in its scheme colour and with its
  // bar full (2026-08-23).
  const listIds = useMemo(() => {
    if (!shown) return [];
    const order: string[] = [];
    for (const ev of shown.events) {
      if (ev.kind === 'push' && ev.taskId && !order.includes(ev.taskId)) order.push(ev.taskId);
    }
    const keep = new Set(shown.memberIds);
    for (const id of keep) if (!order.includes(id)) order.push(id);
    return order.filter((id) => keep.has(id) && tasksById.has(id));
  }, [shown, tasksById]);
  const clearedSet = useMemo(() => new Set(shown?.clearedIds ?? []), [shown]);
  // What's still on your back. Finished members keep their place in the ranks
  // (and in the scope), but they weigh nothing — that's the difference between
  // "what this campaign is" and "what's left of it".
  const stillCarrying = useMemo(
    () => members.filter((id) => !clearedSet.has(id)),
    [members, clearedSet],
  );
  const weight = useMemo(
    () =>
      computeStackWeight(members, estimateOf, spentMinOf, tuning.fallbackEstimateMin, (id) =>
        clearedSet.has(id),
      ),
    [members, clearedSet, estimateOf, spentMinOf, tuning.fallbackEstimateMin],
  );
  const daysLeft = projectDays(weight.remainingMin, tuning.dailyHours);
  const finishAt = projectFinishAt(weight.remainingMin, tuning.dailyHours, now, prefs.dayStartHour);
  const elapsedDays = shown
    ? ((shown.closedAt ?? now) - shown.startedAt) / DAY_MS
    : 0;

  // Hours this campaign has actually consumed: every block logged inside the
  // leg's window on a task that belongs to it (a member, or anything under one
  // — S5's rollup rule). "3 天" alone says how long the campaign has been open,
  // which is not the same question as how much of yourself went into it
  // (2026-08-24) — a 7-day leg with 4 hours in it and one with 40 read very
  // differently, and only one of those numbers was on screen.
  const investedMs = useMemo(() => {
    if (!shown) return 0;
    const memberSet = new Set(shown.memberIds);
    const belongs = (taskId: string) => {
      let cur: string | undefined = taskId;
      const seen = new Set<string>();
      while (cur && !seen.has(cur)) {
        seen.add(cur);
        if (memberSet.has(cur)) return true;
        cur = index.parentOf.get(cur);
      }
      return false;
    };
    const from = shown.startedAt;
    const to = shown.closedAt ?? now;
    let ms = 0;
    for (const b of blocks) {
      const start = Math.max(b.startedAt, from);
      const end = Math.min(b.endedAt ?? now, to);
      if (end <= start) continue;
      if (belongs(b.taskId)) ms += end - start;
    }
    return ms;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, blocks, index]);

  const burndown = useMemo(
    () =>
      shown
        ? buildBurndown(
            shown,
            tasksById,
            blocks,
            now,
            tuning.fallbackEstimateMin,
            index,
            // A closed leg draws itself in the estimates it had at closing, so the
            // curve's HEIGHT stops moving the way its dates already did.
            frozen ? ownEstimateByTask : undefined,
          )
        : [],
    // `now` is deliberately not a dep: the curve redraws on data changes, not
    // on every clock tick — the last point is close enough to "now" always.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [shown, tasksById, blocks, tuning.fallbackEstimateMin, index, frozen, ownEstimateByTask],
  );

  // Members with no estimate anywhere in their subtree. Surfaced as a header
  // stat you can click open, because "how solid is this projection?" is exactly
  // the question a projected date invites — and the honest answer is "three of
  // these numbers are guesses".
  const unestimated = useMemo(
    () =>
      weight.imputedIds
        .map((id) => tasksById.get(id))
        .filter((task): task is Task => !!task),
    [weight.imputedIds, tasksById],
  );
  const [showUnestimated, setShowUnestimated] = useState(false);

  // ── Expanding a member ───────────────────────────────────────────────────
  // A member carries its whole subtree, so the row alone doesn't say what you
  // actually took on. Expanding lists it — indented, with each task's own
  // rolled-up estimate and time — without adding those tasks to the stack as
  // separate members (they never were; the parent is the one thing you picked
  // up). Transient state: it's a way of looking, not a setting.
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const toggleExpanded = useCallback((id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }, []);

  /** Each member's flattened subtree, depth-tagged for indentation.
   *
   *  Built once per member into a Map rather than on the fly per render: a
   *  fresh array on every pass would hand `StackRow` a new `childRows` prop
   *  each time and quietly defeat its `memo`, which is the only reason the
   *  app's 1 Hz tick doesn't re-render every row on the stack. */
  const childRowsByMember = useMemo(() => {
    const build = (rootId: string): SubtreeRow[] => {
      const rows: SubtreeRow[] = [];
      const walk = (id: string, depth: number) => {
        for (const childId of index.childrenOf.get(id) ?? []) {
          const child = tasksById.get(childId);
          if (!child) continue;
          const doneThen = doneThenOf(child);
          rows.push({
            task: child,
            depth,
            estimateMin: estimateOf(childId),
            spentMs: spentMsOf(childId),
            doneThen,
            typeColor: typeById(child.type)?.color,
            statusColor: statusColorThen(child, doneThen),
          });
          walk(childId, depth + 1);
        }
      };
      walk(rootId, 0);
      return rows;
    };
    return new Map(members.map((id) => [id, build(id)] as const));
  }, [members, index, tasksById, estimateOf, spentMsOf, doneThenOf, statusColorThen, typeById]);

  // The GOAL a member belongs to — the root of its containment chain (X1: a
  // goal is any task with no parent). That's what the sub-line under a title
  // says now: on a stack of six week-N revision tasks, "week5" tells you
  // nothing you can't see, while the course they all hang under is the thing
  // you're actually carrying (2026-08-24). A member that IS a goal shows
  // nothing — it would only be repeating its own title.
  const goalTitleOf = useMemo(
    () => (id: string) => {
      let rootId = id;
      const seen = new Set<string>();
      while (index.parentOf.has(rootId) && !seen.has(rootId)) {
        seen.add(rootId);
        rootId = index.parentOf.get(rootId)!;
      }
      return rootId === id ? undefined : tasksById.get(rootId)?.title;
    },
    [index, tasksById],
  );

  // What this leg had already cleared as of `at` — replayed from its `pop`
  // events. Every historical projection needs it: since finishing something
  // stopped taking it off the stack (S2.2), a cleared member is still a member,
  // and only `isCleared` tells the weight to stop counting it. Without this a
  // task you finished on Tuesday goes on weighing its full estimate in every
  // number that looks back at Tuesday — the burn-down was given this fix at the
  // time; the version strip and the tide marks were not.
  const clearedByAt = useMemo(
    () => (leg: StackLeg, at: number) => {
      const out = new Set<string>();
      for (const ev of leg.events) {
        if (ev.at > at || !ev.taskId) continue;
        if (ev.kind === 'pop') out.add(ev.taskId);
        else if (ev.kind === 'drop') out.delete(ev.taskId);
      }
      return out;
    },
    [],
  );

  // Per-version weight + projection, for the history strip. Each version is
  // priced with the estimates this campaign is being asked about — today's while
  // it runs, closing's once it's closed — so a finished campaign's strip stops
  // rewriting itself every time you re-estimate something it contained.
  //
  // TWO numbers per version, and they answer different questions:
  //  - **scope** (`totalMin`): the whole of what that version signed up for,
  //    time already spent NOT deducted. It has to stay put as you work, or the
  //    history becomes unreadable — a row shrinking overnight can't be told
  //    apart from a row that was always small.
  //  - **left at the time** (`remainingMin`): what was still on your back at
  //    the moment you signed it — that version's scope minus the hours already
  //    in the bank BY THEN. Read down the column and you get the trajectory:
  //    how much a re-plan actually cost you at the moment you made it. Same
  //    arithmetic as the curve at that instant (`spentUpTo`), so the strip and
  //    the chart can never disagree about the same timestamp.
  const versionRows = useMemo(() => {
    if (!shown) return [];
    const weightAt = (memberIds: string[], at: number) => {
      const spent = spentUpTo(blocks, at, now);
      const cleared = clearedByAt(shown, at);
      return computeStackWeight(
        memberIds.filter((id) => tasksById.has(id)),
        estimateOf,
        (id) => rollupSum(id, spent, index),
        tuning.fallbackEstimateMin,
        (id) => cleared.has(id),
      );
    };
    return shown.versions.map((v, i) => {
      const w = weightAt(v.memberIds, v.at);
      const days = projectDays(w.totalMin, tuning.dailyHours);
      const leftDays = projectDays(w.remainingMin, tuning.dailyHours);
      const prev = shown.versions[i - 1];
      let deltaDays: number | undefined;
      if (prev) {
        const pw = weightAt(prev.memberIds, prev.at);
        deltaDays = days - projectDays(pw.totalMin, tuning.dailyHours);
      }
      return { ...v, totalMin: w.totalMin, days, remainingMin: w.remainingMin, leftDays, deltaDays };
    });
    // `now` only bounds a still-open block's contribution to a PAST instant, so
    // it can't move any of these numbers as the clock ticks — deliberately not
    // a dep, exactly as the burn-down does it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, tasksById, blocks, index, estimateOf, clearedByAt, tuning.fallbackEstimateMin, tuning.dailyHours]);

  // ── Every leg as a shape on the calendar ─────────────────────────────────
  // For the month band. A leg is a stretch of days, but the interesting part is
  // that its FAR EDGE moved: every time you took something on or re-estimated,
  // the date it was expected to end walked further up the calendar. So each leg
  // carries the finish date it projected at every version — the tide marks —
  // plus the furthest any of them ever reached.
  const legTides = useMemo(() => {
    // Every leg on the band is priced in ITS OWN estimates — the ones it had at
    // closing, or today's for the one still running. `estimateOf` up top only knows
    // about the leg on screen, and pricing five closed campaigns with the sixth
    // one's numbers is exactly the drift this whole pass removes. Built once per
    // leg and reused across that leg's versions.
    const estimateOfCache = new Map<StackLeg, (id: string) => number | undefined>();
    const estimateOfLeg = (leg: StackLeg) => {
      let fn = estimateOfCache.get(leg);
      if (!fn) {
        const own =
          leg.closedAt === undefined
            ? ownEstimateLive
            : ownEstimatesAsOf(estimateHistory, tasks, leg.closedAt);
        fn = (id: string) => {
          const rolled = rollupSum(id, own, index);
          return rolled > 0 ? rolled : undefined;
        };
        estimateOfCache.set(leg, fn);
      }
      return fn;
    };
    const weightAt = (leg: StackLeg, memberIds: string[], at: number) => {
      const spent = spentUpTo(blocks, at, now);
      const cleared = clearedByAt(leg, at);
      return computeStackWeight(
        memberIds.filter((id) => tasksById.has(id)),
        estimateOfLeg(leg),
        (id) => rollupSum(id, spent, index),
        tuning.fallbackEstimateMin,
        (id) => cleared.has(id),
      );
    };
    /** Projected finish for a given scope, asked of a moment in the past —
     *  that moment plus the days its remaining weight implied. Exactly the
     *  arithmetic the header's "projected" does. */
    const reachOf = (leg: StackLeg, memberIds: string[], at: number) =>
      projectFinishAt(weightAt(leg, memberIds, at).remainingMin, tuning.dailyHours, at, prefs.dayStartHour);

    return legs.map((leg) => {
      const marks = leg.versions.map((v, i) => {
        const reachAt = reachOf(leg, v.memberIds, v.at);
        const prev = leg.versions[i - 1];
        // WHY the finish date moved, split into its two causes:
        //
        //   pace  — the date the OLD scope now implies. If you put in the
        //           assumed hours it hasn't budged; short of them it walks
        //           later all by itself, just from the clock running.
        //   scope — what re-planning did on top of that: taking more on, or
        //           re-estimating what you already had.
        //
        // Coloured by cause (2026-08-24): a finish that
        // slipped because a day held 2 hours instead of 7 is a completely
        // different fact from one that slipped because you signed up for more,
        // and a bar that draws them identically is hiding the only thing you
        // would change your behaviour over.
        let cause: TideCause = 'start';
        if (prev) {
          const prevReach = reachOf(leg, prev.memberIds, prev.at);
          const paceOnly = reachOf(leg, prev.memberIds, v.at);
          const paceDelta = paceOnly - prevReach;
          const scopeDelta = reachAt - paceOnly;
          const total = reachAt - prevReach;
          cause =
            total < -TIDE_TOL_MS
              ? 'earlier'
              : total > TIDE_TOL_MS
                ? Math.abs(scopeDelta) >= Math.abs(paceDelta)
                  ? 'scope'
                  : 'pace'
                : 'flat';
        }
        return { at: v.at, version: v.version, reachAt, cause };
      });
      // Lived: the part that actually happened. For a closed leg that's all of
      // it; for the running one it stops at now, and everything past now is a
      // prediction, drawn as one.
      const livedEnd = leg.closedAt ?? now;
      const projectedEnd =
        leg.closedAt === undefined
          ? projectFinishAt(
              computeStackWeight(
                leg.memberIds.filter((id) => tasksById.has(id)),
                estimateOfLeg(leg),
                // The live totals, NOT the screen's `spentMinOf` — that one is
                // capped at the shown leg's closing while you browse history, and
                // this branch only ever runs for the leg still going.
                (id) => rollupSum(id, ownElapsedByTaskId, index) / 60_000,
                tuning.fallbackEstimateMin,
                (id) => leg.clearedIds.includes(id),
              ).remainingMin,
              tuning.dailyHours,
              now,
              prefs.dayStartHour,
            )
          : undefined;
      const edge = projectedEnd ?? livedEnd;
      // The high-water mark: the furthest this campaign was EVER expected to
      // run. Past the current edge it's dry sand — where the tide reached once
      // and has since pulled back (scope cut, or the work went faster).
      const beachEnd = Math.max(edge, ...marks.map((m) => m.reachAt));
      return { leg, marks, livedEnd, projectedEnd, edge, beachEnd };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [legs, tasks, tasksById, blocks, index, ownEstimateLive, estimateHistory, ownElapsedByTaskId, clearedByAt, tuning.fallbackEstimateMin, tuning.dailyHours, prefs.dayStartHour]);

  // ── Where each day's hours actually went ─────────────────────────────────
  // The projection divides by `dailyHours`, a number the user PICKED. Whether
  // the days actually hold that much is a fact, and it lives in the time blocks.
  //
  // "On the stack" is judged **as the day ended** — not at the instant each
  // block ran, and not by today's stack either.
  //
  // The middle option is the one that matches the burn-down, which is the whole
  // point of this chart: the curve prices a member's ENTIRE spent time, including
  // hours logged before you got round to pushing it. Judging block by block
  // would file this morning's three hours as "off-stack" merely because you
  // pushed the task at dinner — while the curve counted them. Two pictures of
  // the same hours, disagreeing (V3).
  //
  // So: a day counts an hour as on-stack if the task — or an ancestor carrying
  // it (S6) — was on the stack when that day ended. Today is judged as of now.
  // When membership ends: see `memberSpans` (lib/stack.ts).
  const spans = useMemo(() => memberSpans(stack.events), [stack.events]);

  const wasOnStackAt = useMemo(
    () => (taskId: string, at: number) => {
      let cur: string | undefined = taskId;
      const seen = new Set<string>();
      while (cur && !seen.has(cur)) {
        seen.add(cur);
        if ((spans.get(cur) ?? []).some((s) => at >= s.from && at < s.to)) return true;
        cur = index.parentOf.get(cur);
      }
      return false;
    },
    [spans, index],
  );

  // Which stretch of days the bars show. The window is a pref (V2), the page is
  // transient — you come back to this view to see the days you're in.
  const [dayPage, setDayPage] = useState(0);
  const dailyDays = useMemo(() => {
    const span = Math.max(1, Math.round(tuning.dailyWindowDays));
    // Calendar days, never `± n × 24 h`: across a DST switch a day is 23 or 25
    // hours long, and a key built by millisecond arithmetic stops landing on
    // the local midnight `startOfDay` hands back below — every bucket before
    // the switch then silently matched nothing (2026-10-05, the Sydney spring-
    // forward emptied the whole chart). Same rule everywhere a day is a key.
    const lastDay = subDays(startOfDay(now), dayPage * span).getTime();
    const firstDay = subDays(lastDay, span - 1).getTime();
    const buckets = new Map<number, { onMs: number; offMs: number }>();
    for (let i = 0; i < span; i++) buckets.set(addDays(firstDay, i).getTime(), { onMs: 0, offMs: 0 });
    for (const b of blocks) {
      const end = Math.min(b.endedAt ?? now, addDays(lastDay, 1).getTime());
      const start = Math.max(b.startedAt, firstDay);
      if (end <= start) continue;
      // Split across midnights so a block that ran past 24:00 lands on both
      // days — the bars are about days, and a day is where the hours fell.
      let cursor = start;
      while (cursor < end) {
        const dayStart = startOfDay(cursor).getTime();
        const nextDay = addDays(dayStart, 1).getTime();
        const sliceEnd = Math.min(end, nextDay);
        const bucket = buckets.get(dayStart);
        if (bucket) {
          const ms = sliceEnd - cursor;
          const judgeAt = Math.min(nextDay - 1, now);
          if (wasOnStackAt(b.taskId, judgeAt)) bucket.onMs += ms;
          else bucket.offMs += ms;
        }
        cursor = sliceEnd;
      }
    }
    return [...buckets.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([dayMs, v]) => ({ dayMs, onMin: v.onMs / 60_000, offMin: v.offMs / 60_000 }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blocks, wasOnStackAt, tuning.dailyWindowDays, dayPage]);

  // What the days in view actually held, on the stack. This is the number the
  // projection's divisor is a bet on — put them side by side and the bet is
  // either confirmed or quietly corrected.
  const dailyStackAvgH = useMemo(() => {
    if (dailyDays.length === 0) return 0;
    const total = dailyDays.reduce((sum, d) => sum + d.onMin, 0);
    return total / 60 / dailyDays.length;
  }, [dailyDays]);

  // What this leg pushed forward, rolled up to the goals the tasks belong to
  // (X1: a goal is any task without a parent). Cleared work is priced at its
  // ORIGINAL estimate, exactly as the swimlane prices progress — a task that
  // overran doesn't earn extra credit, and fixing the estimate is C2's job.
  const goalRollup = useMemo(() => {
    if (!shown) return [];
    const byGoal = new Map<string, number>();
    for (const id of shown.clearedIds) {
      const task = tasksById.get(id);
      if (!task) continue;
      let rootId = id;
      const seen = new Set<string>();
      while (index.parentOf.has(rootId) && !seen.has(rootId)) {
        seen.add(rootId);
        rootId = index.parentOf.get(rootId)!;
      }
      // Priced at the cleared task's rolled-up estimate — the same number its
      // row carried while it was on the stack.
      const est = estimateOf(id) ?? weight.imputedMin;
      byGoal.set(rootId, (byGoal.get(rootId) ?? 0) + est);
    }
    return [...byGoal.entries()]
      .map(([goalId, min]) => ({ goalId, title: tasksById.get(goalId)?.title ?? '—', min }))
      .sort((a, b) => b.min - a.min);
  }, [shown, tasksById, index, estimateOf, weight.imputedMin]);

  const intensity = useMemo(
    () =>
      intensityRangeOf(
        // Both metrics ROLLED UP, and the estimate is the same number the row
        // prints (imputed fill included) — the depth of a block has to be the
        // depth of the figure next to it.
        // Over every row on screen, cleared ones included — they share the
        // column, so they have to share the scale that says "how heavy".
        listIds.map((id) => ({
          elapsedMs: rollupSum(id, ownElapsedByTaskId, index),
          estimateMin: estimateOf(id) ?? weight.imputedMin,
        })),
        scheme,
      ),
    [listIds, scheme, ownElapsedByTaskId, index, estimateOf, weight.imputedMin],
  );

  // Close the two popovers on an outside press.
  useEffect(() => {
    if (!showPalette && !showTuning && !showUnestimated) return;
    const onDown = (e: PointerEvent) => {
      const el = e.target as HTMLElement;
      if (el.closest('[data-stack-pop]')) return;
      setShowPalette(false);
      setShowTuning(false);
      setShowUnestimated(false);
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, [showPalette, showTuning, showUnestimated]);

  const fmtDays = (d: number) => (d < 10 ? d.toFixed(1) : String(Math.round(d)));

  if (!shown) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-10 text-center">
        <Layers size={ICON.xxl} className="text-[var(--color-fg-dim)]" />
        <div className="max-w-lg text-body text-[var(--color-fg-dim)] leading-relaxed">
          {t('stack.empty')}
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* ── Header: the whole campaign in one line ───────────────────────── */}
      <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-[var(--color-border)] px-4 py-3">
        <div className="flex items-center gap-1">
          <button
            disabled={shownIdx <= 0}
            onClick={() => setLegCursor(Math.max(0, shownIdx - 1))}
            {...tip(t('stack.prevLeg'))}
            className="rounded p-1.5 text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)] disabled:opacity-30 disabled:hover:bg-transparent"
          >
            <ChevronLeft size={ICON.md} />
          </button>
          {/* The version number IS the naming handle (2026-10-01: a
           *  click names it), on every leg — running or called. A campaign can be
           *  named the moment it starts, so you know what this stretch is FOR
           *  while you're in it; and it can be renamed any time after, since you
           *  don't always know what a campaign was until a week later. closing no
           *  longer asks for a name: it only ends the leg. */}
          <button
            onClick={() => setNaming({ mode: 'rename', draft: shown.name ?? '' })}
            {...tip(t('stack.renameTip'))}
            className="rounded px-1 text-title font-semibold tracking-tight transition-colors hover:bg-[var(--color-bg-hover)]"
          >
            {shown.version}
          </button>
          {/* The name beside it — same click target, and an empty slot invites
           *  one on a leg that has none yet. */}
          <button
            onClick={() => setNaming({ mode: 'rename', draft: shown.name ?? '' })}
            // The header truncates at 22rem, and since the name has no length
            // limit any more, the hover card is the only place a long one can
            // be read in full without opening the rename dialog.
            {...tip(shown.name ? `${shown.name}\n${t('stack.renameTip')}` : t('stack.renameTip'))}
            className={clsx(
              'max-w-[22rem] truncate rounded px-1.5 py-0.5 text-left text-body transition-colors hover:bg-[var(--color-bg-hover)]',
              shown.name
                ? 'text-[var(--color-fg)]'
                : 'text-[var(--color-fg-dim)] opacity-60',
            )}
          >
            {shown.name ?? t('stack.nameIt')}
          </button>
          <button
            disabled={shownIdx >= legs.length - 1}
            onClick={() => setLegCursor(Math.min(legs.length - 1, shownIdx + 1))}
            {...tip(t('stack.nextLeg'))}
            className="rounded p-1.5 text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)] disabled:opacity-30 disabled:hover:bg-transparent"
          >
            <ChevronRight size={ICON.md} />
          </button>
        </div>

        <Stat label={t('stack.stat.running')} value={t('stack.days', { n: fmtDays(elapsedDays) })} />
        <Stat
          label={t('stack.stat.invested')}
          value={formatDurationMs(investedMs)}
          {...tip(t('stack.investedTip'))}
        />
        <Stat label={t('stack.stat.carrying')} value={t('stack.items', { n: stillCarrying.length })} />
        <Stat label={t('stack.stat.weight')} value={formatDurationMin(Math.round(weight.remainingMin))} />
        <Stat label={t('stack.stat.cleared')} value={t('stack.items', { n: shown.clearedIds.length })} />
        {isLive && (
          <Stat
            label={t('stack.stat.projected')}
            value={
              weight.remainingMin <= 0
                ? t('stack.clear')
                : t('stack.daysAnd', { n: fmtDays(daysLeft), date: fmt(finishAt, 'monthDay') })
            }
            {...tip(t('stack.projectedTip', { h: Number(tuning.dailyHours.toFixed(1)) }))}
          />
        )}
        {!isLive && shown.closedAt && (
          <Stat
            label={t('stack.stat.took')}
            value={t('stack.days', { n: fmtDays(elapsedDays) })}
          />
        )}
        {/* One light line, and only on a closed leg: these numbers are a
         *  snapshot, not a reading. Deliberately not a badge, a banner or a
         *  colour — it explains the row it sits in and then gets out of the
         *  way. The full account is on hover. */}
        {frozen && (
          <span
            {...tip(t('stack.frozenTip'))}
            className="cursor-default self-center text-caption italic text-[var(--color-fg-dim)] opacity-70"
          >
            {t('stack.frozenNote')}
          </span>
        )}
        {unestimated.length > 0 && (
          <div className="relative" data-stack-pop>
            <button
              onClick={() => setShowUnestimated((v) => !v)}
              className={clsx(
                'flex flex-col rounded px-1.5 py-0.5 text-left leading-tight transition-colors',
                showUnestimated ? 'bg-[var(--color-bg-hover)]' : 'hover:bg-[var(--color-bg-hover)]',
              )}
              {...tip(t('stack.unestimatedTip'))}
            >
              <span className="text-micro text-[var(--color-fg-dim)]">
                {t('stack.stat.unestimated')}
              </span>
              <span className="flex items-center gap-1 text-body text-[var(--color-fg-dim)]">
                <HelpCircle size={ICON.sm} />
                {t('stack.items', { n: unestimated.length })}
              </span>
            </button>
            {showUnestimated && (
              <DropPanel className="w-72 rounded-md border border-[var(--color-border)] bg-[var(--color-bg-elev)] p-2 shadow-xl">
                <div className="mb-1.5 px-1 text-caption leading-snug text-[var(--color-fg-dim)]">
                  {t('stack.unestimatedNote', {
                    w: formatDurationMin(Math.round(weight.imputedMin)),
                  })}
                </div>
                {unestimated.map((task) => (
                  <button
                    key={task.id}
                    onClick={() => {
                      setShowUnestimated(false);
                      onSelect(task.id);
                    }}
                    className="block w-full truncate rounded px-1 py-1 text-left text-label transition-colors hover:bg-[var(--color-bg-hover)]"
                    style={{ color: typeById(task.type)?.color }}
                  >
                    {task.title}
                  </button>
                ))}
              </DropPanel>
            )}
          </div>
        )}

        <div className="ml-auto flex items-center gap-1">
          {isLive && (
            <button
              onClick={() => setNaming({ mode: 'close', draft: shown.name ?? '' })}
              className={clsx(
                'flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-label transition-colors',
                // When nothing on the stack is unfinished any more, the button
                // gets loud. That is the moment this whole feature is built
                // around — and it is still only a CUE: nothing here ever ends a
                // leg by itself, no matter how done everything looks.
                stillCarrying.length === 0
                  ? 'border-[var(--color-accent)] text-[var(--color-accent)] hover:bg-[var(--color-bg-hover)]'
                  : 'border-[var(--color-border)] text-[var(--color-fg-dim)] hover:text-[var(--color-fg)] hover:bg-[var(--color-bg-hover)]',
              )}
              {...tip(t('stack.musterTip'))}
            >
              <Flag size={ICON.md} />
              {t('stack.muster')}
            </button>
          )}
          <button
            data-stack-pop
            onClick={() => {
              setShowTuning((v) => !v);
              setShowPalette(false);
            }}
            {...tip(t('stack.tuning'))}
            className={clsx(
              'rounded-md p-1.5 transition-colors',
              showTuning
                ? 'bg-[var(--color-bg-hover)] text-[var(--color-accent)]'
                : 'text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]',
            )}
          >
            <Settings2 size={ICON.md} />
          </button>
          <button
            data-stack-pop
            onClick={() => {
              setShowPalette((v) => !v);
              setShowTuning(false);
            }}
            {...tip(t('graph.palette'))}
            className={clsx(
              'rounded-md p-1.5 transition-colors',
              showPalette
                ? 'bg-[var(--color-bg-hover)] text-[var(--color-accent)]'
                : 'text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]',
            )}
          >
            <Palette size={ICON.md} />
          </button>
        </div>
      </div>

      {showPalette && (
        <div
          data-stack-pop
          className="absolute right-3 top-14 z-30 max-h-[calc(100%-4rem)] w-56 overflow-y-auto rounded-md border border-[var(--color-border)] bg-[var(--color-bg-elev)] p-3 text-label shadow-xl"
        >
          <ColorSchemePalette scheme={scheme} onChange={(patch) => updatePrefs({ stack: patch })} />
        </div>
      )}
      {showTuning && (
        <div
          data-stack-pop
          className="absolute right-3 top-14 z-30 w-72 space-y-3 rounded-md border border-[var(--color-border)] bg-[var(--color-bg-elev)] p-3 text-label shadow-xl"
        >
          <NumberKnob
            label={t('stack.knob.dailyHours')}
            hint={t(set ? 'stack.knob.dailyHoursHint' : 'stack.knob.dailyHoursAuto')}
            back={set ? { label: t('stack.knob.dailyHoursBack'), on: () => updatePrefs({ stackTuning: { dailyHours: 0 } }) } : undefined}
            value={Number(tuning.dailyHours.toFixed(1))}
            min={0.5}
            max={16}
            step={0.5}
            onChange={(dailyHours) => updatePrefs({ stackTuning: { dailyHours } })}
          />
          <NumberKnob
            label={t('stack.knob.versionGap')}
            hint={t('stack.knob.versionGapHint')}
            value={tuning.versionGapMin}
            min={0}
            max={240}
            step={5}
            onChange={(versionGapMin) => updatePrefs({ stackTuning: { versionGapMin } })}
          />
          <NumberKnob
            label={t('stack.knob.fallback')}
            hint={t('stack.knob.fallbackHint')}
            value={tuning.fallbackEstimateMin}
            min={15}
            max={960}
            step={15}
            onChange={(fallbackEstimateMin) => updatePrefs({ stackTuning: { fallbackEstimateMin } })}
          />
          <label className="flex cursor-pointer items-center gap-2 pt-1">
            <input
              type="checkbox"
              checked={tuning.showPaceLine}
              onChange={(e) => updatePrefs({ stackTuning: { showPaceLine: e.target.checked } })}
              className="accent-[var(--color-accent)]"
            />
            <span>{t('stack.knob.paceLine')}</span>
          </label>
        </div>
      )}

      {/* ── Body: what's on your back (left) + how it's going (right) ────── */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="flex min-w-0 flex-[3] flex-col overflow-y-auto border-r border-[var(--color-border)]">
          {listIds.length === 0 ? (
            <div className="px-4 py-8 text-center text-label text-[var(--color-fg-dim)]">
              {isLive ? t('stack.clearHint') : t('stack.legEnded')}
            </div>
          ) : (
            listIds.map((id) => {
              const task = tasksById.get(id)!;
              const typeColor = typeById(task.type)?.color;
              // A member's "was it done then" is the leg's own record, never the
              // task's current status: `clearedIds` is sliced at closing, so a
              // leftover finished afterwards leaves this campaign untouched.
              const cleared = clearedSet.has(id);
              return (
                <StackRow
                  key={id}
                  task={task}
                  goalTitle={goalTitleOf(id)}
                  typeColor={typeColor}
                  statusColor={statusColorThen(task, cleared)}
                  scheme={scheme}
                  intensity={intensity}
                  elapsedMs={spentMsOf(id)}
                  estimateMin={estimateOf(id) ?? weight.imputedMin}
                  isActive={activeTimerTaskId === id}
                  isCleared={cleared}
                  frozen={frozen}
                  canDrop={isLive}
                  childRows={childRowsByMember.get(id) ?? EMPTY_ROWS}
                  expanded={expandedIds.has(id)}
                  onToggleExpand={() => toggleExpanded(id)}
                  activeTimerTaskId={activeTimerTaskId}
                  onOpen={() => onSelect(id)}
                  onOpenTask={onSelect}
                  onDrop={() => void stack.drop(id)}
                  onStart={() => void onStartTimer(id)}
                  onStop={() => void onStopTimer()}
                />
              );
            })
          )}

        </div>

        <div className="flex min-w-0 flex-[4] flex-col gap-4 overflow-y-auto p-4">
          <Burndown
            leg={shown}
            points={burndown}
            tasksById={tasksById}
            doneColor={statusById(STATUS_DONE)?.color ?? 'var(--color-accent)'}
            dailyHours={tuning.dailyHours}
            showPaceLine={tuning.showPaceLine}
            nowMs={now}
            fmtDay={fmtDay}
            fmtDayTime={fmtDayTime}
            t={t}
          />

          <LegMonthBand
            tides={legTides}
            monthStartMs={monthStartMs}
            weekStartsOn={prefs.weekStartsOn}
            shownLeg={shown}
            nowMs={now}
            onPickLeg={(leg) => {
              const i = legs.indexOf(leg);
              if (i >= 0) setLegCursor(i);
            }}
            onShiftMonth={(delta) =>
              setMonthStartMs((ms) => startOfMonth(addMonths(ms, delta)).getTime())
            }
            onThisMonth={() => setMonthStartMs(startOfMonth(Date.now()).getTime())}
            locale={locale}
            t={t}
          />

          <DailyInputBars
            days={dailyDays}
            dailyHours={tuning.dailyHours}
            windowDays={tuning.dailyWindowDays}
            page={dayPage}
            avgStackH={dailyStackAvgH}
            onWindow={(dailyWindowDays) => {
              setDayPage(0);
              updatePrefs({ stackTuning: { dailyWindowDays } });
            }}
            onPage={(delta) => setDayPage((p) => Math.max(0, p + delta))}
            onAdoptAverage={() =>
              updatePrefs({
                stackTuning: { dailyHours: Math.max(0.5, Number(dailyStackAvgH.toFixed(1))) },
              })
            }
            fmtDay={fmtDay}
            t={t}
          />

          <section>
            <SectionTitle>{t('stack.versionsHeading')}</SectionTitle>
            <div className="space-y-1">
              {versionRows.map((v) => (
                <div
                  key={v.version}
                  className="flex items-baseline gap-2 rounded px-2 py-1 text-label hover:bg-[var(--color-bg-hover)]"
                >
                  <span className="text-[var(--color-fg)]">{v.version}</span>
                  <span className="text-[var(--color-fg-dim)]">{fmtDayTime(v.at)}</span>
                  <span className="text-[var(--color-fg-dim)]">
                    {t('stack.versionScope', {
                      n: v.memberIds.length,
                      w: formatDurationMin(Math.round(v.totalMin)),
                      d: fmtDays(v.days),
                    })}
                  </span>
                  {/* What was still ahead of you at that moment. Kept a shade
                   *  quieter than the scope: the scope is what this row IS, the
                   *  remainder is where you stood when you signed it. */}
                  <span className="text-[var(--color-fg-dim)] opacity-70" {...tip(t('stack.versionLeftTip'))}>
                    {t('stack.versionLeft', {
                      w: formatDurationMin(Math.round(v.remainingMin)),
                      d: fmtDays(v.leftDays),
                    })}
                  </span>
                  {v.deltaDays !== undefined && Math.abs(v.deltaDays) >= 0.05 && (
                    <span
                      className="ml-auto shrink-0 text-[var(--color-fg-dim)]"
                      {...tip(t('stack.deltaTip'))}
                    >
                      {v.deltaDays > 0 ? '+' : '−'}
                      {fmtDays(Math.abs(v.deltaDays))}
                      {t('stack.dayUnit')}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </section>

          {goalRollup.length > 0 && (
            <section>
              <SectionTitle>{t('stack.rollupHeading')}</SectionTitle>
              <div className="space-y-1">
                {goalRollup.map((g) => (
                  <div key={g.goalId} className="flex items-baseline gap-2 px-2 text-label">
                    <span className="min-w-0 flex-1 truncate">{g.title}</span>
                    <span className="shrink-0 text-[var(--color-fg-dim)]">
                      {formatDurationMin(Math.round(g.min))}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* A campaign that's been called: the assistant can write its
           *  debrief on request (2.8 程末结算). Asked for, never offered at the
           *  moment of closing — that moment stays the user's. */}
          {shown.closedAt !== undefined && onAskAgent && (
            <button
              onClick={() => onAskAgent(t('agent.ask.leg', { v: shown.version, name: shown.name ? `「${shown.name}」` : '' }))}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--color-border)] px-2 py-1 text-label text-[var(--color-fg-dim)] hover:border-[var(--color-accent)]/60 hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
            >
              <MessageCircle size={ICON.sm} />
              {t('stack.askDebrief')}
            </button>
          )}
        </div>
      </div>

      {/* Naming (any leg, any time) and closing's confirmation share one dialog. */}
      <LegNameDialog
        open={naming !== null}
        mode={naming?.mode ?? 'close'}
        draft={naming?.draft ?? ''}
        onDraft={(draft) => setNaming((prev) => (prev ? { ...prev, draft } : prev))}
        summary={
          naming?.mode === 'close'
            ? t('stack.callItSummary', {
                d: fmtDays(elapsedDays),
                cleared: shown.clearedIds.length,
                // The UNFINISHED ones — `members` now includes what was
                // finished, and saying "4 unfinished come off" about 3
                // unfinished and 1 done is just wrong.
                carrying: stillCarrying.length,
              })
            : shown.closedAt
              ? t('stack.renameSummary', { v: shown.version, date: fmt(shown.closedAt, 'monthDay') })
              : t('stack.renameSummaryLive', { v: shown.version })
        }
        onCancel={() => setNaming(null)}
        onSubmit={() => {
          if (naming?.mode === 'rename') {
            void stack.rename(shown, naming.draft);
          } else {
            void stack.close();
            // Follow the campaign that just ended rather than jumping to the
            // fresh empty one: you were looking at it when you called it.
            setLegCursor(shownIdx);
          }
          setNaming(null);
        }}
      />
    </div>
  );
}

// ── Pieces ──────────────────────────────────────────────────────────────────

/** Day-window presets for the daily-input bars. V2: a knob, never a constant. */
const DAILY_WINDOW_PRESETS = [7, 14, 30, 90];

/**
 * Where the days actually went — one stacked bar per day, hours on the stack
 * against hours everywhere else.
 *
 * The projection divides the remaining weight by `dailyHours`, and that number
 * is a **bet**: the default is 7 because a day rarely holds the 10 it looks
 * like it should. This is the ledger that settles the bet. The dashed line is
 * the assumption; the bars are what happened; the gap between them is exactly
 * why a projected finish date drifts.
 *
 * The two colours matter as much as the heights. A day with six hours in it is
 * a good day — but if five of them went somewhere other than what you're
 * carrying, the campaign didn't move, and a single-series "hours worked" chart
 * would have called that day a success. Off-stack time is drawn, not hidden:
 * it isn't waste, it's the rest of a life, and it's the reason the divisor is
 * seven rather than ten.
 *
 * Deliberately NOT automatic: nothing here rewrites `dailyHours` behind the
 * user's back. The observed average sits next to the assumption with a button
 * that adopts it, and the user presses it or doesn't (V1 — the machine never
 * quietly changes a setting the user chose).
 */
function DailyInputBars({
  days,
  dailyHours,
  windowDays,
  page,
  avgStackH,
  onWindow,
  onPage,
  onAdoptAverage,
  fmtDay,
  t,
}: {
  days: { dayMs: number; onMin: number; offMin: number }[];
  dailyHours: number;
  windowDays: number;
  page: number;
  avgStackH: number;
  onWindow: (n: number) => void;
  onPage: (delta: number) => void;
  onAdoptAverage: () => void;
  fmtDay: (ms: number) => string;
  t: (key: string, vars?: Record<string, string | number>) => string;
}) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(560);
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      if (entry) setWidth(entry.contentRect.width);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const H = 150;
  const PAD_L = 30;
  const PAD_R = 6;
  const PAD_T = 8;
  const PAD_B = 18;
  const plotW = Math.max(40, width - PAD_L - PAD_R);
  const plotH = H - PAD_T - PAD_B;

  const maxH = Math.max(
    dailyHours * 1.15,
    ...days.map((d) => (d.onMin + d.offMin) / 60),
  );
  const sy = (h: number) => PAD_T + (1 - h / maxH) * plotH;
  const slot = plotW / Math.max(1, days.length);
  const barW = Math.max(2, Math.min(18, slot * 0.68));
  // One label per day while they fit, thinning out on a long window so they can
  // never collide — the burn-down's rule, same arithmetic.
  const stride = Math.max(1, Math.ceil(days.length / Math.max(1, Math.floor(plotW / 34))));

  return (
    <section ref={wrapRef}>
      <div className="mb-1.5 flex flex-wrap items-center gap-2">
        <SectionTitle>{t('stack.dailyHeading')}</SectionTitle>
        <div className="ml-auto flex items-center gap-1 pb-1.5">
          {DAILY_WINDOW_PRESETS.map((n) => (
            <button
              key={n}
              onClick={() => onWindow(n)}
              className={clsx(
                'rounded px-1.5 py-0.5 text-micro tabular-nums transition-colors',
                n === windowDays
                  ? 'bg-[var(--color-bg-hover)] text-[var(--color-fg)]'
                  : 'text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]',
              )}
            >
              {t('stack.days', { n })}
            </button>
          ))}
          <button
            onClick={() => onPage(1)}
            {...tip(t('stack.dailyOlder'))}
            className="rounded p-0.5 text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
          >
            <ChevronLeft size={ICON.md} />
          </button>
          <button
            onClick={() => onPage(-1)}
            disabled={page <= 0}
            {...tip(t('stack.dailyNewer'))}
            className="rounded p-0.5 text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)] disabled:opacity-30 disabled:hover:bg-transparent"
          >
            <ChevronRight size={ICON.md} />
          </button>
        </div>
      </div>

      <svg width={width} height={H} className="overflow-visible">
        {/* Whole-hour rules, thinned so a 12-hour day doesn't turn into a fence. */}
        {Array.from({ length: Math.floor(maxH) + 1 }, (_, h) => h)
          .filter((h) => h % (maxH > 8 ? 2 : 1) === 0)
          .map((h) => (
            <g key={h}>
              <line
                x1={PAD_L}
                x2={PAD_L + plotW}
                y1={sy(h)}
                y2={sy(h)}
                stroke="var(--color-border)"
                strokeWidth={1}
              />
              <text
                x={PAD_L - 5}
                y={sy(h) + 3}
                textAnchor="end"
                className="fill-[var(--color-fg-dim)] text-micro"
              >
                {h}
              </text>
            </g>
          ))}

        {/* The assumption the projection runs on. A reference, never a verdict —
         *  same wording discipline as the burn-down's pace line (C5). */}
        <line
          x1={PAD_L}
          x2={PAD_L + plotW}
          y1={sy(dailyHours)}
          y2={sy(dailyHours)}
          stroke="var(--color-accent)"
          strokeWidth={1}
          strokeDasharray="4 4"
          opacity={0.75}
        />

        {days.map((d, i) => {
          const x = PAD_L + i * slot + (slot - barW) / 2;
          const onH = d.onMin / 60;
          const offH = d.offMin / 60;
          const onTop = sy(onH);
          const offTop = sy(onH + offH);
          return (
            <g
              key={d.dayMs}
              {...tip(
                t('stack.dailyBarTip', {
                  date: fmtDay(d.dayMs),
                  on: formatDurationMin(Math.round(d.onMin)),
                  off: formatDurationMin(Math.round(d.offMin)),
                }),
              )}
            >
              {/* An invisible full-height target, so a 6-minute day is still
               *  hoverable — the bar it draws is two pixels tall. */}
              <rect
                x={PAD_L + i * slot}
                y={PAD_T}
                width={slot}
                height={plotH}
                fill="transparent"
              />
              {offH > 0 && (
                <rect
                  x={x}
                  y={offTop}
                  width={barW}
                  height={Math.max(1, sy(onH) - offTop)}
                  rx={1.5}
                  fill="color-mix(in srgb, var(--color-fg-dim) 30%, transparent)"
                />
              )}
              {onH > 0 && (
                <rect
                  x={x}
                  y={onTop}
                  width={barW}
                  height={Math.max(1, sy(0) - onTop)}
                  rx={1.5}
                  fill="color-mix(in srgb, var(--color-accent) 72%, transparent)"
                />
              )}
              {i % stride === 0 && (
                <text
                  x={x + barW / 2}
                  y={H - 6}
                  textAnchor="middle"
                  className="fill-[var(--color-fg-dim)] text-micro"
                >
                  {fmtDay(d.dayMs)}
                </text>
              )}
            </g>
          );
        })}
      </svg>

      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-[var(--color-fg-dim)]">
        <span className="flex items-center gap-1">
          <span
            className="inline-block h-2 w-2 rounded-[2px]"
            style={{ background: 'color-mix(in srgb, var(--color-accent) 72%, transparent)' }}
          />
          {t('stack.dailyOnStack')}
        </span>
        <span className="flex items-center gap-1">
          <span
            className="inline-block h-2 w-2 rounded-[2px]"
            style={{ background: 'color-mix(in srgb, var(--color-fg-dim) 30%, transparent)' }}
          />
          {t('stack.dailyOffStack')}
        </span>
        <span className="ml-auto flex items-center gap-2">
          <span {...tip(t('stack.dailyAvgTip'))}>
            {t('stack.dailyAvg', { h: avgStackH.toFixed(1), assumed: Number(dailyHours.toFixed(1)) })}
          </span>
          {Math.abs(avgStackH - dailyHours) >= 0.2 && avgStackH > 0 && (
            <button
              onClick={onAdoptAverage}
              {...tip(t('stack.dailyAdoptTip'))}
              className="rounded border border-[var(--color-border)] px-1.5 py-0.5 text-micro transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
            >
              {t('stack.dailyAdopt', { h: avgStackH.toFixed(1) })}
            </button>
          )}
        </span>
      </div>
    </section>
  );
}

/** One leg's calendar shape — see `legTides` in the view. */
export interface LegTide {
  leg: StackLeg;
  /** Every finish date this campaign ever projected, oldest first, each with
   *  WHY it moved from the one before it. */
  marks: { at: number; version: string; reachAt: number; cause: TideCause }[];
  /** End of the part that actually happened (closing, or now for a running leg). */
  livedEnd: number;
  /** Running legs only: where the projection stands right now. */
  projectedEnd: number | undefined;
  /** The bar's current far edge — `projectedEnd ?? livedEnd`. */
  edge: number;
  /** Furthest this leg was ever expected to reach. Dry sand past `edge`. */
  beachEnd: number;
}

/** Why a projected finish moved between two versions — see `legTides`. */
type TideCause = 'start' | 'flat' | 'pace' | 'scope' | 'earlier';

/** Under half an hour either way isn't a move worth a colour. */
const TIDE_TOL_MS = 30 * 60_000;

/**
 * The three answers to "why did the end date move", as colours.
 *
 * Literals rather than theme tokens, for the same reason the ladder's win/loss
 * are: these say one fixed thing each, and they must not drift with whatever
 * the accent happens to be.
 */
const TIDE_COLORS: Record<TideCause, string> = {
  // 没投够时间 — the day didn't hold the hours the projection assumes.
  pace: '#e05555',
  // 范围变大 — more taken on, or an estimate raised.
  scope: '#a1662f',
  // 提前了 — finished under the estimate, or put in more than the assumption.
  earlier: '#3b82f6',
  // The opening projection, and moves too small to mean anything.
  start: 'var(--color-fg-dim)',
  flat: 'var(--color-fg-dim)',
};

const WEEK_MS = 7 * DAY_MS;
/** Height of one leg's bar, and the gap under it, inside a week row. */
const BAR_H = 22;
const BAR_GAP = 3;
/** The month band's label: font size and the inset from each end of a bar
 *  piece. Shared by the text-flow measurement and the render, which must agree
 *  or the name would be split for one width and drawn in another. */
const LABEL_PAD = 6;
/** A past projection's line, and the current one's. The whole point of the band
 *  is where these stand and how they moved, so they are the boldest marks on
 *  it — the first cut drew hairlines that vanished into the zone beneath. */
const TIDE_W = 3;
const EDGE_W = 5;

/**
 * The month band — every campaign as a bar on a real calendar.
 *
 * The burn-down answers "how is THIS one going". This answers a question no
 * other view in the app could: **how did these several days actually sit in my
 * month, and how far did each one's ending keep moving?**
 *
 * The wave (2026-08-22), like the sea climbing a beach: almost every
 * campaign's expected finish moves, because you take more on or re-estimate
 * what you have. So the bar isn't one flat block. Each version left a tide mark
 * where the finish stood at that moment, and the marks read left to right like
 * water climbing the sand:
 *
 *  - **lived** (solid) — the days that actually happened;
 *  - **projected** (paler, only on the running leg) — now to the current
 *    projected finish. It's a prediction, so it doesn't get to look like a fact;
 *  - **dry sand** (faintest, past the current edge) — where the tide once
 *    reached and has since pulled back. A campaign that stopped short of what
 *    it once feared should be able to SEE that it did;
 *  - **tide marks** — one line per version, older ones fainter, at the date that
 *    version expected to finish on.
 *
 * A leg that crosses a week wraps onto the next row and keeps its lane, so it
 * reads as one thing broken across lines rather than as several campaigns.
 */
function LegMonthBand({
  tides,
  monthStartMs,
  weekStartsOn,
  shownLeg,
  nowMs,
  onPickLeg,
  onShiftMonth,
  onThisMonth,
  locale,
  t,
}: {
  tides: LegTide[];
  monthStartMs: number;
  weekStartsOn: 0 | 1 | 2 | 3 | 4 | 5 | 6;
  shownLeg: StackLeg | undefined;
  nowMs: number;
  onPickLeg: (leg: StackLeg) => void;
  onShiftMonth: (delta: number) => void;
  onThisMonth: () => void;
  locale: Locale;
  t: (key: string, vars?: Record<string, string | number>) => string;
}) {
  const gridStart = startOfWeek(startOfMonth(monthStartMs), { weekStartsOn }).getTime();
  const gridEnd = endOfWeek(endOfMonth(monthStartMs), { weekStartsOn }).getTime() + 1;
  const weekCount = Math.max(1, Math.round((gridEnd - gridStart) / WEEK_MS));

  // Legs with anything to draw inside this month's grid — the bar runs from the
  // day it started to the furthest it ever expected to reach.
  const visible = tides.filter((x) => x.leg.startedAt < gridEnd && x.beachEnd >= gridStart);

  // Lanes, first-fit over the whole grid: two campaigns that never overlap in
  // time share a lane, so a quiet month stays one row tall. A leg keeps its lane
  // for the whole month, which is what lets a wrapped bar read as one bar.
  const laneEnds: number[] = [];
  const laneOf = new Map<StackLeg, number>();
  for (const x of [...visible].sort((a, b) => a.leg.startedAt - b.leg.startedAt)) {
    let lane = laneEnds.findIndex((end) => end <= x.leg.startedAt);
    if (lane === -1) lane = laneEnds.length;
    laneEnds[lane] = x.beachEnd;
    laneOf.set(x.leg, lane);
  }

  // Week rows and day cells step by calendar weeks/days, not by `× WEEK_MS`:
  // the week a DST switch falls in is 167 or 169 hours, and millisecond steps
  // would put every later row off midnight (and, at the autumn fall-back,
  // label each day with the date before it).
  const weekStartOf = (wi: number) => addWeeks(gridStart, wi).getTime();
  const dayNames = Array.from({ length: 7 }, (_, i) =>
    dfFormat(addDays(gridStart, i), 'EEEEE', { locale }),
  );

  // ── The name flows with the bar ────────────────────────────────────────────
  // A bar that crosses a week wraps onto the next row, and its name wraps with
  // it: whatever doesn't fit on this week's piece of the bar carries on along
  // the next week's piece, like a sentence onto the next line (2026-10-01: a long
  // name must be readable in full, not squeezed into one row). The
  // first cut wrote the name only on the starting week's LIVED stretch and cut
  // it off there, leaving every later row of the same bar blank.
  //
  // Splitting needs real pixel widths, so the grid's width is observed and the
  // text measured on a canvas in the label's own font. Until the first
  // measurement lands, the whole name sits on the first piece, truncated — the
  // old look, for one frame.
  const gridRef = useRef<HTMLDivElement>(null);
  const [gridW, setGridW] = useState(0);
  const [labelFont, setLabelFont] = useState('');
  const fontTick = useFontTick();
  useLayoutEffect(() => {
    const el = gridRef.current;
    if (!el) return;
    setGridW(el.clientWidth);
    setLabelFont(`${textPx('micro')}px ${getComputedStyle(el).fontFamily}`);
    const ro = new ResizeObserver(() => setGridW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [fontTick]);

  /** leg → week index → its piece of the name. */
  const labelPieces = useMemo(() => {
    const out = new Map<StackLeg, Map<number, string>>();
    const ctx = gridW > 0 && labelFont ? document.createElement('canvas').getContext('2d') : null;
    if (ctx) ctx.font = labelFont;
    for (const x of visible) {
      const label = legLabel(x.leg);
      const weeks: number[] = [];
      const widths: number[] = [];
      for (let wi = 0; wi < weekCount; wi++) {
        const ws = weekStartOf(wi);
        const we = weekStartOf(wi + 1);
        if (!(x.leg.startedAt < we && x.beachEnd >= ws)) continue;
        const clamp = (ms: number) => Math.min(we, Math.max(ws, ms));
        const frac = (clamp(x.beachEnd) - clamp(x.leg.startedAt)) / (we - ws);
        weeks.push(wi);
        widths.push(frac * gridW - LABEL_PAD * 2);
      }
      const pieces = ctx
        ? flowText(label, widths, (s) => ctx.measureText(s).width)
        : weeks.map((_, i) => (i === 0 ? label : ''));
      out.set(x.leg, new Map(weeks.map((wi, i) => [wi, pieces[i] ?? ''])));
    }
    return out;
    // `visible` is rebuilt every render; what it's built from is what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tides, gridStart, gridEnd, weekCount, gridW, labelFont]);

  return (
    <section>
      <div className="mb-1.5 flex items-center gap-2">
        <SectionTitle>{t('stack.monthHeading')}</SectionTitle>
        <div className="ml-auto flex items-center gap-1 pb-1.5">
          <button
            onClick={() => onShiftMonth(-1)}
            {...tip(t('stack.monthPrev'))}
            className="rounded p-0.5 text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
          >
            <ChevronLeft size={ICON.md} />
          </button>
          <button
            onClick={onThisMonth}
            className="min-w-[5.5rem] rounded px-1.5 py-0.5 text-center text-caption tabular-nums text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
            {...tip(t('stack.monthToday'))}
          >
            {dfFormat(monthStartMs, 'yyyy-MM', { locale })}
          </button>
          <button
            onClick={() => onShiftMonth(1)}
            {...tip(t('stack.monthNext'))}
            className="rounded p-0.5 text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
          >
            <ChevronRight size={ICON.md} />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-7 pb-0.5">
        {dayNames.map((d, i) => (
          <div key={i} className="text-center text-micro text-[var(--color-fg-dim)]">
            {d}
          </div>
        ))}
      </div>

      <div ref={gridRef} className="overflow-hidden rounded-md border border-[var(--color-border)]">
        {Array.from({ length: weekCount }, (_, wi) => {
          const weekStart = weekStartOf(wi);
          const weekEnd = weekStartOf(wi + 1);
          const inWeek = visible.filter((x) => x.leg.startedAt < weekEnd && x.beachEnd >= weekStart);
          const lanes = inWeek.length > 0 ? Math.max(...inWeek.map((x) => laneOf.get(x.leg) ?? 0)) + 1 : 0;
          const bodyH = lanes * (BAR_H + BAR_GAP) + 4;
          /** Timestamp → 0..100% across this week row. */
          const pct = (ms: number) =>
            ((Math.min(weekEnd, Math.max(weekStart, ms)) - weekStart) / (weekEnd - weekStart)) * 100;
          return (
            <div
              key={wi}
              className={clsx(
                'relative',
                wi > 0 && 'border-t border-[var(--color-border)]',
              )}
              style={{ height: 16 + bodyH }}
            >
              {/* Day cells: the calendar itself, kept quiet — the bars are the
               *  subject, the dates are only there to say where. */}
              <div className="absolute inset-0 grid grid-cols-7">
                {Array.from({ length: 7 }, (_, di) => {
                  const dayMs = addDays(weekStart, di).getTime();
                  const isThisMonth = isSameMonth(dayMs, monthStartMs);
                  const isToday = isSameDay(dayMs, nowMs);
                  return (
                    <div
                      key={di}
                      className={clsx(
                        'border-l border-[var(--color-border)]/60 px-1 pt-0.5 first:border-l-0',
                        !isThisMonth && 'bg-[var(--color-bg)]/40',
                      )}
                    >
                      <span
                        className={clsx(
                          'text-micro tabular-nums',
                          isToday
                            ? 'font-semibold text-[var(--color-accent)]'
                            : isThisMonth
                              ? 'text-[var(--color-fg-dim)]'
                              : 'text-[var(--color-fg-dim)] opacity-40',
                        )}
                      >
                        {dfFormat(dayMs, 'd', { locale })}
                      </span>
                    </div>
                  );
                })}
              </div>

              {/* now */}
              {nowMs >= weekStart && nowMs < weekEnd && (
                <div
                  className="absolute top-0 bottom-0 w-px bg-[var(--color-accent)] opacity-40"
                  style={{ left: `${pct(nowMs)}%` }}
                />
              )}

              {inWeek.map((x) => (
                <LegBar
                  key={x.leg.version + x.leg.startedAt}
                  tide={x}
                  top={16 + (laneOf.get(x.leg) ?? 0) * (BAR_H + BAR_GAP)}
                  weekStart={weekStart}
                  weekEnd={weekEnd}
                  pct={pct}
                  isShown={x.leg === shownLeg}
                  labelPiece={labelPieces.get(x.leg)?.get(wi) ?? ''}
                  onPick={() => onPickLeg(x.leg)}
                  locale={locale}
                  t={t}
                />
              ))}
            </div>
          );
        })}
      </div>

      {visible.length === 0 ? (
        <div className="pt-1.5 text-center text-caption text-[var(--color-fg-dim)]">
          {t('stack.monthEmpty')}
        </div>
      ) : (
        // Three colours carrying three different facts need saying once, in
        // words, where they're used — a legend beats a tooltip nobody hovers.
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1.5 text-micro text-[var(--color-fg-dim)]">
          {(['pace', 'scope', 'earlier'] as const).map((c) => (
            <span key={c} className="flex items-center gap-1">
              <span
                className="inline-block h-2.5 w-[3px] rounded-full"
                style={{ background: TIDE_COLORS[c] }}
              />
              {t(`stack.tide.${c}`)}
            </span>
          ))}
        </div>
      )}
    </section>
  );
}

/** One leg's slice of one week row. See `LegMonthBand` for the four zones. */
function LegBar({
  tide,
  top,
  weekStart,
  weekEnd,
  pct,
  isShown,
  labelPiece,
  onPick,
  locale,
  t,
}: {
  tide: LegTide;
  top: number;
  weekStart: number;
  weekEnd: number;
  pct: (ms: number) => number;
  isShown: boolean;
  /** This week's share of the name (see `labelPieces` in `LegMonthBand`). */
  labelPiece: string;
  onPick: () => void;
  locale: Locale;
  t: (key: string, vars?: Record<string, string | number>) => string;
}) {
  const { leg, marks, livedEnd, projectedEnd, edge, beachEnd } = tide;
  const isLive = leg.closedAt === undefined;
  const startsHere = leg.startedAt >= weekStart;
  const endsHere = beachEnd < weekEnd;

  // The button is exactly as wide as what it draws — not the whole row. A
  // full-width hit box would hand every click in the empty half of a week to
  // whichever campaign happened to be in that lane, and would pop this bar's
  // hover card while you were reading the calendar next to it.
  const spanLeft = pct(leg.startedAt);
  const spanRight = pct(beachEnd);
  const spanWidth = Math.max(0.0001, spanRight - spanLeft);
  /** Row-relative % → button-relative %, so the zones sit inside the hit box. */
  const rel = (rowPct: number) => ((rowPct - spanLeft) / spanWidth) * 100;
  // Where each zone begins and ends inside THIS week; a zone that lies entirely
  // in another row simply comes out zero-width and isn't drawn.
  const seg = (from: number, to: number) => {
    const a = Math.max(from, weekStart);
    const b = Math.min(to, weekEnd);
    return b > a ? { left: rel(pct(a)), width: rel(pct(b)) - rel(pct(a)) } : null;
  };
  const lived = seg(leg.startedAt, livedEnd);
  const ahead = projectedEnd !== undefined ? seg(livedEnd, projectedEnd) : null;
  const sand = seg(edge, beachEnd);

  const hue = isLive ? 'var(--color-accent)' : 'var(--color-fg-dim)';

  return (
    <button
      onClick={onPick}
      {...tip(
        // The full name leads the card: it's the one place a name too long
        // for every row of its bar can still be read whole.
        (leg.name ? `${legLabel(leg)}\n` : '') +
          t('stack.legBarTip', {
            v: leg.version,
            from: dfFormat(leg.startedAt, 'M/d', { locale }),
            to: dfFormat(edge, 'M/d', { locale }),
            n: marks.length,
          }),
      )}
      className="absolute cursor-pointer"
      style={{ top, height: BAR_H, left: `${spanLeft}%`, width: `${spanWidth}%` }}
    >
      {/* dry sand — where the tide once reached */}
      {sand && (
        <span
          className="absolute top-0 bottom-0 border-y border-dashed"
          style={{
            left: `${sand.left}%`,
            width: `${sand.width}%`,
            borderColor: `color-mix(in srgb, ${hue} 35%, transparent)`,
            background: `color-mix(in srgb, ${hue} 7%, transparent)`,
          }}
        />
      )}
      {/* the projection ahead of now — a prediction, drawn as one */}
      {ahead && (
        <span
          className="absolute top-0 bottom-0"
          style={{
            left: `${ahead.left}%`,
            width: `${ahead.width}%`,
            background: `repeating-linear-gradient(115deg, color-mix(in srgb, ${hue} 26%, transparent) 0 5px, transparent 5px 10px)`,
          }}
        />
      )}
      {/* the days that actually happened */}
      {lived && (
        <span
          className={clsx(
            'absolute top-0 bottom-0',
            startsHere && 'rounded-l-md',
            endsHere && !ahead && !sand && 'rounded-r-md',
          )}
          style={{
            left: `${lived.left}%`,
            width: `${lived.width}%`,
            background: `color-mix(in srgb, ${hue} ${isShown ? 42 : 26}%, transparent)`,
            boxShadow: isShown ? `inset 0 0 0 1px ${hue}` : undefined,
          }}
        />
      )}
      {/* The tide marks: one per version, older ones fainter. Both these and the
       *  edge below are drawn thick enough to read at a glance — at 1px they
       *  disappeared into the hatching of the zone they sit on, which made the
       *  one thing this band exists to show the hardest thing on it to see.
       *  Centred on the date (`translateX(-50%)`), so widening a line doesn't
       *  quietly shift the day it claims to mark. */}
      {marks.map((m, i) => {
        if (m.reachAt < weekStart || m.reachAt >= weekEnd) return null;
        // Colour says WHY it moved (red = the hours didn't go in, brown = the
        // scope grew, blue = it came in early); age only fades the older ones a
        // little, so the newest wave still reads as the newest.
        const age = marks.length > 1 ? i / (marks.length - 1) : 1;
        return (
          <span
            key={m.version}
            className="absolute top-0 bottom-0 rounded-full"
            style={{
              left: `${rel(pct(m.reachAt))}%`,
              width: TIDE_W,
              transform: 'translateX(-50%)',
              background: `color-mix(in srgb, ${TIDE_COLORS[m.cause]} ${Math.round(65 + 35 * age)}%, transparent)`,
            }}
          />
        );
      })}
      {/* the current edge — the line the whole bar is walking towards */}
      {edge >= weekStart && edge < weekEnd && (
        <span
          className="absolute top-0 bottom-0 rounded-full"
          style={{
            left: `${rel(pct(edge))}%`,
            width: EDGE_W,
            transform: 'translateX(-50%)',
            background: hue,
          }}
        />
      )}
      {/* This week's piece of the name, written along the whole piece of bar
       *  in this row (lived, projected and dry sand alike) and drawn last so
       *  the tide marks never cut through a word. `truncate` stays as a safety
       *  net: if the browser's text ever comes out a hair wider than the canvas
       *  measured, it clips with "…" instead of spilling past the bar. */}
      {labelPiece && (
        <span
          className="pointer-events-none absolute inset-0 flex items-center"
          style={{ paddingLeft: LABEL_PAD, paddingRight: LABEL_PAD }}
        >
          <span
            className="truncate leading-none text-[var(--color-fg)]"
          >
            {labelPiece}
          </span>
        </span>
      )}
    </button>
  );
}

/** What a leg is called on the month band: its version, plus its name. */
function legLabel(leg: StackLeg): string {
  return leg.name ? `${leg.version} · ${leg.name}` : leg.version;
}

/**
 * The naming dialog, which doubles as closing's confirmation.
 *
 * `rename` — opened by clicking the version number (or the name beside it), on
 * any leg, running or called. A campaign gets its name whenever the user wants
 * to give it one, from the very start (2026-10-01).
 *
 * `close` — closing only ENDS the leg now; it asks for no name. The dialog stays
 * as a one-step confirmation because closing empties the stack and has no undo,
 * and a stray click on the header must not end a campaign. Enter confirms. It
 * shows the leg's name so you can see which campaign you're calling.
 *
 * Neither interrupts anything (docs/views/stack.md):
 * both open only from a button the user pressed.
 *
 * The field GROWS with what you write (2026-08-31). A campaign's name is a
 * sentence about a week of your life —
 * "CS301 week5 Wed meeting & Fri CS402 meeting" is a perfectly ordinary
 * one — and a one-line box that scrolls its own beginning out of sight makes you
 * name the thing blind. It's still a single-line name (Enter submits, never
 * inserts a newline); the box only wraps and gains rows so the whole name is on
 * screen while you write it, and stops growing at the modal's own height limit,
 * where it scrolls instead of pushing the buttons off the bottom.
 */
function LegNameDialog({
  open,
  mode,
  draft,
  summary,
  onDraft,
  onCancel,
  onSubmit,
}: {
  open: boolean;
  mode: 'close' | 'rename';
  draft: string;
  /** One line of what this leg was — the reason a name suggests itself. */
  summary: string;
  onDraft: (v: string) => void;
  onCancel: () => void;
  onSubmit: () => void;
}) {
  const t = useT();
  const fieldRef = useRef<HTMLTextAreaElement>(null);

  // Grow to fit. Measured rather than computed from the character count: the
  // name wraps at word boundaries in the app's own font, so only the browser
  // knows how many rows it actually takes. Reset to `auto` first or
  // `scrollHeight` can only ever report the height we last set — a box that
  // grows and never shrinks again when you delete a word.
  //
  // The scrollbar is forced OFF for the measurement and only allowed back once
  // the text genuinely exceeds `max-height`. Left on `auto`, the two feed each
  // other: a name one word too long wraps → the box grows → a scrollbar appears
  // → the box is ~10px narrower → the name wraps EARLIER → measured against a
  // width it no longer has. That flip-flop is what clipped the last word of a
  // 47-character name behind a scrollbar in a box that claimed to fit it.
  //
  // Layout effect, not effect: this runs before paint, so the box is already
  // the right height on the first frame the dialog is visible (it opens with a
  // name in it when renaming) and no row ever appears a frame late while typing.
  useLayoutEffect(() => {
    const el = fieldRef.current;
    if (!el) return;
    el.style.overflowY = 'hidden';
    el.style.height = 'auto';
    const wanted = el.scrollHeight;
    const max = parseFloat(getComputedStyle(el).maxHeight);
    el.style.height = `${wanted}px`;
    if (Number.isFinite(max) && wanted > max) el.style.overflowY = 'auto';
  }, [draft, open]);

  // Caret at the END of the existing name. `autofocus` on an <input> lands
  // there by itself; on a <textarea> it lands at offset 0, which would put you
  // in front of the name you opened the dialog to add a word to. Keyed on
  // `open` alone so it fires once per opening and never fights the caret while
  // you type.
  useLayoutEffect(() => {
    if (!open) return;
    const el = fieldRef.current;
    if (!el) return;
    el.setSelectionRange(el.value.length, el.value.length);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  return (
    <Modal
      open={open}
      title={t(mode === 'close' ? 'stack.callItTitle' : 'stack.renameTitle')}
      onClose={onCancel}
      widthClass="w-[420px]"
    >
      <div className="space-y-3 px-4 py-3">
        {mode === 'close' && draft && (
          <div className="whitespace-pre-wrap break-words text-body leading-relaxed">{draft}</div>
        )}
        <div className="text-label leading-relaxed text-[var(--color-fg-dim)]">{summary}</div>
        {mode === 'rename' && (
          <>
            <textarea
              ref={fieldRef}
              // Land in the field: this dialog exists to be typed into. `autoFocus`
              // rather than a ref + rAF because the whole subtree is unmounted while
              // the dialog is closed (Modal renders null), so the field is created
              // fresh on every open — which is exactly when autoFocus fires.
              autoFocus
              rows={1}
              value={draft}
              onChange={(e) => onDraft(e.target.value)}
              onKeyDown={(e) => {
                // Enter INSIDE an IME composition is "accept this candidate", not
                // "I'm done" — closing firing there would end the campaign on the
                // keystroke that was only picking 「周」 out of a candidate list.
                // Every Chinese name typed into this box passes through that state.
                if (e.nativeEvent.isComposing) return;
                // A name is one line, so Enter still means "done" here and never
                // opens a row — the growing box is about SEEING the name, not about
                // writing paragraphs into it.
                if (e.key === 'Enter') {
                  e.preventDefault();
                  onSubmit();
                }
              }}
              placeholder={t('stack.namePlaceholder')}
              // No length cap (the 80-character one went 2026-08-31). A campaign's
              // name is the one sentence you get to write about a week of your life
              // and nothing downstream needs it short — the header truncates at
              // 22rem on its own, the hover card shows the rest, and the box above
              // grows to hold however much you wrote. See V2 (docs/views/principles.md).
              // `resize-none`: the height is already the text's own, so the grip
              // would only fight the measurement on the next keystroke. `max-h`
              // keeps an absurdly long name from pushing closing and 取消 off the
              // bottom of the dialog; the effect above turns scrolling back on at
              // exactly that point and not one pixel earlier.
              className="max-h-[40vh] w-full resize-none overflow-y-hidden rounded-md border border-[var(--color-border)] bg-[var(--color-bg)] px-2.5 py-1.5 text-body leading-relaxed outline-none focus:border-[var(--color-accent)]"
            />
            <div className="text-caption leading-snug text-[var(--color-fg-dim)]">
              {t('stack.nameHint')}
            </div>
          </>
        )}
        <div className="flex justify-end gap-2 pt-1">
          <button
            onClick={onCancel}
            className="rounded-md border border-[var(--color-border)] px-3 py-1 text-label text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
          >
            {t('common.cancel')}
          </button>
          <button
            onClick={onSubmit}
            // No field to land in when confirming closing, so land here: Enter
            // confirms, Esc (the Modal's) backs out.
            autoFocus={mode === 'close'}
            className="rounded-md border border-[var(--color-accent)] px-3 py-1 text-label text-[var(--color-accent)] transition-colors hover:bg-[var(--color-bg-hover)]"
          >
            {t(mode === 'close' ? 'stack.muster' : 'common.save')}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function Stat({ label, value, ...rest }: { label: string; value: string } & Record<string, unknown>) {
  return (
    <div className="flex flex-col leading-tight" {...rest}>
      <span className="text-micro text-[var(--color-fg-dim)]">
        {label}
      </span>
      <span className="text-body">{value}</span>
    </div>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <div className="mb-1.5 text-caption text-[var(--color-fg-dim)]">
      {children}
    </div>
  );
}

/** A labelled number field. Native `input[type=number]` is kept per U4 — it
 *  takes typing, which a custom stepper would take away. */
function NumberKnob({
  label,
  hint,
  back,
  value,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  hint: string;
  back?: { label: string; on: () => void };
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
}) {
  return (
    <div>
      <div className="flex items-center gap-2">
        <span className="flex-1">{label}</span>
        <input
          type="number"
          value={value}
          min={min}
          max={max}
          step={step}
          onChange={(e) => {
            const v = Number(e.target.value);
            if (Number.isFinite(v)) onChange(Math.min(max, Math.max(min, v)));
          }}
          style={digits(max, step < 1 ? 1 : 0)}
          className="num-field rounded border border-[var(--color-border)] bg-[var(--color-bg)] py-0.5"
        />
      </div>
      <div className="mt-0.5 text-micro leading-snug text-[var(--color-fg-dim)]">
        {hint}
        {back && <button type="button" onClick={back.on} className="ml-1.5 text-[var(--color-accent)] hover:underline">{back.label}</button>}
      </div>
    </div>
  );
}

/** One task on the stack. Memoised so the app's 1 Hz tick only re-renders the
 *  row whose timer is actually running. */
const StackRow = memo(function StackRow({
  task,
  goalTitle,
  typeColor,
  statusColor,
  scheme,
  intensity,
  elapsedMs,
  estimateMin,
  isActive,
  isCleared,
  frozen,
  canDrop,
  childRows,
  expanded,
  onToggleExpand,
  activeTimerTaskId,
  onOpen,
  onOpenTask,
  onDrop,
  onStart,
  onStop,
}: {
  task: Task;
  /** The goal this member hangs under (its root ancestor), or undefined when
   *  the member is itself a goal. */
  goalTitle: string | undefined;
  typeColor: string | undefined;
  statusColor: string | undefined;
  scheme: import('@/types/prefs').StackPrefs;
  intensity: { min: number; max: number } | undefined;
  /** Rolled up: this task's own time PLUS every descendant's. */
  elapsedMs: number;
  /** Rolled up the same way (or the imputed fill when nothing is estimated). */
  estimateMin: number;
  isActive: boolean;
  /** Finished during this campaign: still in the ranks, struck through, full. */
  isCleared: boolean;
  /** This leg has been closed, so the row shows what was true THEN. */
  frozen: boolean;
  canDrop: boolean;
  /** The member's subtree, flattened and depth-tagged. Empty for a leaf. */
  childRows: SubtreeRow[];
  expanded: boolean;
  onToggleExpand: () => void;
  activeTimerTaskId: string | null;
  onOpen: () => void;
  onOpenTask: (taskId: string) => void;
  onDrop: () => void;
  onStart: () => void;
  onStop: () => void;
}) {
  const t = useT();
  const spentMin = elapsedMs / 60_000;
  // Done is done: the bar goes to the end even when the hours came in under the
  // estimate. The bar answers "how far along is this", and there is no answer
  // past finished — the figures beside it still say what it actually cost.
  //
  // On a CLOSED leg the current status doesn't get a vote: `isCleared` is this
  // campaign's own record of what it finished, and something you got round to
  // last night belongs to whatever campaign you were in last night — not to this
  // one (2026-09-01).
  const done = isCleared || (!frozen && isTerminalStatus(task.status));
  const pct = done ? 1 : estimateMin > 0 ? Math.min(1, spentMin / estimateMin) : 0;
  const titleColor = resolveTitleColor(task, typeColor, scheme, statusColor);
  // The row's block IS the progress bar: the scheme's depth still says how
  // heavy this task is, and how far the fill reaches says how far along it is.
  // It sits on the header row rather than on the wrapper, so expanding a member
  // doesn't stretch its fill down over its children — those rows are blocks of
  // their own now.
  const background = blockProgressBackground(
    { elapsedMs, estimateMin },
    typeColor,
    0,
    scheme,
    statusColor,
    intensity,
    pct,
  );

  return (
    <div className="border-b border-[var(--color-border)]">
    <div
      // The whole block opens the task, not just the letters of its title. The
      // row is a big coloured target and every pixel of it is about this one
      // task; the text alone was too small a target (same judgement
      // as A3's "hover targets follow the content, not the glyph"). Buttons
      // inside it opt out through the app-wide `data-stop-row-click` guard —
      // the same line the table's rows use.
      onClick={(e) => {
        if ((e.target as HTMLElement).closest('button, input, a, [data-stop-row-click]')) return;
        onOpen();
      }}
      className="group flex cursor-pointer items-center gap-3 px-4 py-2.5"
      style={{ background }}
    >
      {/* Expander. Always occupies its slot, even on a leaf, so every title
       *  starts on the same x — a column of titles that jogs left and right by
       *  whether a task happens to have children is worse than a little air. */}
      {childRows.length > 0 ? (
        <button
          onClick={onToggleExpand}
          {...tip(t(expanded ? 'stack.collapse' : 'stack.expand', { n: childRows.length }))}
          className="-ml-1 shrink-0 rounded p-0.5 text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
        >
          <ChevronRight
            size={ICON.md}
            className={clsx('transition-transform', expanded && 'rotate-90')}
          />
        </button>
      ) : (
        <span className="-ml-1 w-[22px] shrink-0" />
      )}
      <div className="min-w-0 flex-1">
        {/* Struck through when finished — the ONLY thing that marks it out.
         *  Hue and depth stay with the palette like every other row. */}
        <div
          className={clsx('max-w-full truncate text-body', done && 'line-through')}
          style={titleColor ? { color: titleColor } : undefined}
        >
          {task.title}
        </div>
        {/* Status + the GOAL this hangs under, and nothing else. The times and
         *  the open-subtask count both left (2026-08-24): the block IS
         *  the progress bar (S7) and the detail page holds the figures, while
         *  a goal title is long and was being squeezed into a corner by
         *  numbers you could already read off the bar. */}
        <div className="mt-1 flex items-center gap-2 text-caption text-[var(--color-fg-dim)]">
          <StatusBadge status={task.status} />
          {goalTitle && <span className="min-w-0 flex-1 truncate">{goalTitle}</span>}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {/* The app's one timer button (`TimerCell`) — same solid glyph, same
         *  pulse while running, same hit box as the graph / table / kanban /
         *  timeline. This view had grown its own outline-icon copy, which is
         *  exactly the kind of near-duplicate that drifts (2026-08-24: every view
         *  starts a timer through the same code). */}
        <TimerCell
          taskId={task.id}
          isActive={isActive}
          onStart={() => onStart()}
          onStop={onStop}
        />
        {canDrop && (
          <button
            onClick={onDrop}
            {...tip(t('stack.dropTip'))}
            className="rounded p-1.5 text-[var(--color-fg-dim)] opacity-0 transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)] group-hover:opacity-100"
          >
            <ArrowUpFromLine size={ICON.lg} strokeWidth={3} />
          </button>
        )}
      </div>
    </div>
    {expanded && childRows.length > 0 && (
      <div className="pb-2">
        {childRows.map((row) => {
          // A subtree row is a block like any other: its OWN type/status picks
          // the hue, the same scheme picks the title colour, and the same
          // intensity scale picks the depth. Sharing the members' scale is what
          // makes a parent read deeper than the children it contains — its
          // rolled-up metric is theirs plus its own. No progress fill down
          // here: the member row is the one that carries the campaign's weight,
          // and a ladder of half-filled bars would drown it out.
          const rowTitleColor = resolveTitleColor(
            row.task,
            row.typeColor,
            scheme,
            row.statusColor,
          );
          // As a `background-image` layer, not the shorthand: the row keeps its
          // `hover:bg-…` class working underneath instead of having it buried
          // by an inline opaque base.
          const rowTint = blockTintLayer(
            { elapsedMs: row.spentMs, estimateMin: row.estimateMin ?? 0 },
            row.typeColor,
            0,
            scheme,
            row.statusColor,
            intensity,
          );
          // As of the moment this campaign is being asked about — see
          // `SubtreeRow.doneThen`.
          const terminal = row.doneThen;
          return (
          <button
            key={row.task.id}
            onClick={() => onOpenTask(row.task.id)}
            className="flex w-full items-center gap-2 py-1 pr-4 text-left text-caption transition-colors hover:bg-[var(--color-bg-hover)]"
            style={{ paddingLeft: 42 + row.depth * 14, backgroundImage: rowTint ?? undefined }}
          >
            <StatusBadge status={row.task.status} />
            <span
              className={clsx(
                'min-w-0 flex-1 truncate',
                terminal && 'line-through',
                !rowTitleColor && (terminal ? 'text-[var(--color-fg-dim)]' : 'text-[var(--color-fg)]'),
              )}
              style={
                rowTitleColor
                  ? { color: rowTitleColor, opacity: terminal ? 0.55 : undefined }
                  : undefined
              }
            >
              {row.task.title}
            </span>
            {row.task.id === activeTimerTaskId && (
              <span className="shrink-0 text-micro text-[var(--color-accent)]">●</span>
            )}
            <span className="shrink-0 tabular-nums text-[var(--color-fg-dim)]">
              {formatDurationMs(row.spentMs)} /{' '}
              {row.estimateMin ? formatDurationMin(Math.round(row.estimateMin)) : '—'}
            </span>
          </button>
          );
        })}
      </div>
    )}
    </div>
  );
});

/**
 * The burn-down: how much you were carrying, over the days of the campaign.
 *
 * It falls continuously as hours go in and STEPS at each finished task — those
 * steps are the milestones, and they are labelled with what
 * was actually finished. The dashed line is an even-pace reference from the
 * latest version's scope, not a verdict: being above it means the campaign is
 * longer than planned, which is information, not a rebuke.
 */
function Burndown({
  leg,
  points,
  tasksById,
  doneColor,
  dailyHours,
  showPaceLine,
  nowMs,
  fmtDay,
  fmtDayTime,
  t,
}: {
  leg: StackLeg;
  points: { at: number; remainingMin: number; event?: { kind: string; taskId?: string } }[];
  tasksById: Map<string, Task>;
  /** The `done` status's colour — what a finished milestone is drawn in. */
  doneColor: string;
  dailyHours: number;
  showPaceLine: boolean;
  nowMs: number;
  fmtDay: (ms: number) => string;
  fmtDayTime: (ms: number) => string;
  t: (key: string, vars?: Record<string, string | number>) => string;
}) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(640);
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      if (entry) setWidth(entry.contentRect.width);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const H = 190;
  const PAD_L = 44;
  const PAD_R = 12;
  const PAD_T = 12;
  const PAD_B = 24;
  const plotW = Math.max(40, width - PAD_L - PAD_R);
  const plotH = H - PAD_T - PAD_B;

  const last = points[points.length - 1];
  const endMs = leg.closedAt ?? nowMs;
  // The pace reference starts at the latest version and descends at the
  // assumed daily pace, so the x-axis reaches the date that pace implies.
  const paceStart = leg.versions[leg.versions.length - 1]?.at ?? leg.startedAt;
  const paceStartWeight =
    points.find((p) => p.at >= paceStart)?.remainingMin ?? last?.remainingMin ?? 0;
  const paceEnd = paceStart + (paceStartWeight / (dailyHours * 60)) * DAY_MS;

  const x0 = leg.startedAt;
  const x1 = Math.max(endMs, showPaceLine ? paceEnd : endMs, x0 + DAY_MS);
  const maxW = Math.max(60, ...points.map((p) => p.remainingMin));

  const sx = (ms: number) => PAD_L + ((ms - x0) / (x1 - x0)) * plotW;
  const sy = (min: number) => PAD_T + (1 - min / maxW) * plotH;

  const path = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${sx(p.at).toFixed(1)},${sy(p.remainingMin).toFixed(1)}`)
    .join(' ');

  // One tick per day while that stays readable, thinning out on a long campaign
  // so labels can never collide (the swimlane's rule, same arithmetic).
  const totalDays = Math.max(1, Math.ceil((x1 - x0) / DAY_MS));
  const stride = Math.max(1, Math.ceil(totalDays / Math.max(1, Math.floor(plotW / 52))));
  const ticks: number[] = [];
  for (let d = 0; d <= totalDays; d += stride) ticks.push(x0 + d * DAY_MS);

  return (
    <section ref={wrapRef}>
      <SectionTitle>{t('stack.burndownHeading')}</SectionTitle>
      <svg width={width} height={H} className="overflow-visible">
        {/* y grid: a line every whole day of work at the assumed pace, so the
         *  vertical axis reads in days rather than in abstract hours. */}
        {Array.from({ length: Math.floor(maxW / (dailyHours * 60)) + 1 }, (_, i) => {
          const min = i * dailyHours * 60;
          return (
            <g key={i}>
              <line
                x1={PAD_L}
                x2={PAD_L + plotW}
                y1={sy(min)}
                y2={sy(min)}
                stroke="var(--color-border)"
                strokeWidth={1}
              />
              <text
                x={PAD_L - 6}
                y={sy(min) + 3}
                textAnchor="end"
                className="fill-[var(--color-fg-dim)] text-micro"
              >
                {i === 0 ? '0' : t('stack.days', { n: i })}
              </text>
            </g>
          );
        })}

        {ticks.map((ms) => (
          <text
            key={ms}
            x={sx(ms)}
            y={H - 8}
            textAnchor="middle"
            className="fill-[var(--color-fg-dim)] text-micro"
          >
            {fmtDay(ms)}
          </text>
        ))}

        {showPaceLine && paceStartWeight > 0 && (
          <line
            x1={sx(paceStart)}
            y1={sy(paceStartWeight)}
            x2={sx(paceEnd)}
            y2={sy(0)}
            stroke="var(--color-fg-dim)"
            strokeWidth={1}
            strokeDasharray="4 4"
            opacity={0.6}
          />
        )}

        {/* today */}
        {nowMs > x0 && nowMs < x1 && (
          <line
            x1={sx(nowMs)}
            x2={sx(nowMs)}
            y1={PAD_T}
            y2={PAD_T + plotH}
            stroke="var(--color-accent)"
            strokeWidth={1}
            opacity={0.35}
          />
        )}

        <path d={path} fill="none" stroke="var(--color-accent)" strokeWidth={1.8} />

        {/* Milestones: every task this campaign put down for good.
         *
         *  The dot is coloured by what it MEANS — something got finished — so
         *  it wears the `done` status colour (green out of the box, whatever
         *  the user has set it to since). It used to take the task's TYPE
         *  colour, which made finishing a mission-type task show up as a red
         *  dot on the curve: the app's own colour language saying "blocked /
         *  danger" at the exact moment something went right (2026-08-24).
         *  Hue by meaning, not by whichever axis the block palette happens to
         *  be on. */}
        {points.map((p, i) => {
          if (p.event?.kind !== 'pop' || !p.event.taskId) return null;
          const task = tasksById.get(p.event.taskId);
          const color = doneColor;
          return (
            <circle
              key={i}
              cx={sx(p.at)}
              cy={sy(p.remainingMin)}
              r={4}
              fill={solidTint(color, 0.9)}
              stroke="var(--color-bg)"
              strokeWidth={1.5}
              {...tip(
                task
                  ? t('stack.milestoneTip', { title: task.title, date: fmtDayTime(p.at) })
                  : undefined,
              )}
            />
          );
        })}
      </svg>
    </section>
  );
}
