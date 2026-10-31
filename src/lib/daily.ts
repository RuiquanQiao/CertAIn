import { addDays, startOfDay } from 'date-fns';
import type { Task, TimeBlock } from '@/types/domain';
import { STATUS_DOING, STATUS_DONE, STATUS_DROPPED, isTerminalStatus } from '@/types/domain';
import { descendantsOf, type TaskTreeIndex } from '@/lib/taskTree';
import { orderSiblings } from '@/lib/checklist';

/**
 * The day, as numbers (docs/ai-agent.md C4 结算 / C5 主动后挪) — the evening
 * debrief, the morning brief and the "you've been falling behind on X" check
 * all read from here. Pure: code does the arithmetic, the assistant (when it
 * is asked) only puts it into words, and the debrief card shows it as is.
 *
 * Progress is the swimlane's INTRINSIC progress, computed the same way so the
 * two never disagree (TaskSwimlaneView, docs/ai-agent.md 2.3):
 *  - done      → its original estimate (an overrun doesn't inflate progress)
 *  - dropped   → out of scope (numerator and denominator)
 *  - otherwise → time invested, capped at its estimate
 * "Today ≈ 1/N of a big thing" = Σ over goals of (today's minutes on the goal
 * ÷ the goal's total estimate) — the swimlane's settlement line.
 */

const DAY_MS = 86_400_000;

export interface GoalDay {
  goalId: string;
  title: string;
  deadline?: number;
  /** Σ estimate over the goal's subtree (dropped excluded). */
  estimateMin: number;
  /** Intrinsic progress in minutes (see header). */
  doneMin: number;
  /** What is left: estimate − progress. */
  remainingMin: number;
  /** Minutes on the goal's subtree today. */
  todayMin: number;
  /** todayMin ÷ estimateMin — this goal's share of today's "1/N". */
  todayFrac: number;
  /** Calendar days from today to the deadline day, today counted (1 = due
   *  today). ≤ 0 = the date has passed. Undefined without a deadline. */
  daysLeft?: number;
  /** remaining ÷ days left: what a day needs from now on to land on time. */
  neededPerDayMin?: number;
  /** Average minutes a day on this goal over the `paceDays` before today. */
  recentPerDayMin: number;
  /** Consecutive days, counting back from yesterday, that got less than
   *  `neededPerDayMin` (80% tolerance). */
  shortDays: number;
  /** When it lands at the recent pace (× the personal buffer). Undefined when
   *  there's no recent pace to project from. */
  projectedFinishAt?: number;
  /**
   *  - `ahead`     on course (or nothing left)
   *  - `behind`    `shortDays ≥ deviationDays` and the projection misses the
   *                deadline → the moment to offer a later date (C5 主动后挪)
   *  - `late`      the deadline has passed with work left
   *  - `undated`   no deadline (nothing to fall behind)
   *  - `unsized`   no estimate anywhere in it (nothing to measure)
   */
  state: 'ahead' | 'behind' | 'late' | 'undated' | 'unsized';
  /** For `behind` / `late`: an honest new date — the recent pace (or, with no
   *  recent work, a fair share of the day) × the personal buffer. */
  suggestedDeadline?: number;
  /** Which pace `suggestedDeadline` was worked out from. */
  suggestedPerDayMin?: number;
}

export interface DayDigest {
  /** Local midnight of the day. */
  day: number;
  /** Minutes tracked that day, on anything. */
  totalMin: number;
  /** Per task, most first. */
  perTask: Array<{ taskId: string; title: string; minutes: number; goalId?: string }>;
  /** Tasks completed that day. */
  completed: Array<{ taskId: string; title: string; goalId?: string }>;
  /** Every unfinished goal (parentless task with work in it), most worked today first. */
  goals: GoalDay[];
  /** Σ todayFrac. */
  frac: number;
  /** round(1 / frac) — "≈ 1/N 件大事"; undefined when nothing moved. */
  oneOverN?: number;
  /** frac ≥ 1/10 — the swimlane's "问心无愧" line. */
  clearConscience: boolean;
}

export interface DigestOptions {
  tasks: Task[];
  index: TaskTreeIndex;
  blocks: TimeBlock[];
  now: number;
  /** Which day to settle (any ms inside it). Default: `now`'s day. */
  day?: number;
  /** Days of history the recent pace averages over (default 7). */
  paceDays?: number;
  /** Short days in a row before a goal counts as `behind` (default 3). */
  deviationDays?: number;
  /** Hours of real work in a day — the fair-share fallback for a suggested
   *  date when a goal had no recent work. */
  dailyHours?: number;
  /** The user's own over-run factor (actual ÷ estimate, ≥ 1) — see
   *  `personalBuffer` in estimateStats. Default 1.2. */
  buffer?: number;
}

/** The root a task rolls up to (itself when parentless). */
export function goalOf(id: string, index: TaskTreeIndex): string {
  let cur = id;
  const seen = new Set<string>();
  while (index.parentOf.has(cur) && !seen.has(cur)) {
    seen.add(cur);
    cur = index.parentOf.get(cur)!;
  }
  return cur;
}

/** Minutes per task per local day, for blocks overlapping [from, to). */
function minutesByTaskByDay(blocks: TimeBlock[], from: number, to: number, now: number) {
  const out = new Map<string, Map<number, number>>();
  for (const b of blocks) {
    const s0 = Math.max(b.startedAt, from);
    const e0 = Math.min(b.endedAt ?? now, to, now);
    if (e0 <= s0) continue;
    let s = s0;
    while (s < e0) {
      const d = startOfDay(s).getTime();
      const next = addDays(d, 1).getTime();
      const e = Math.min(e0, next);
      const per = out.get(b.taskId) ?? new Map<number, number>();
      per.set(d, (per.get(d) ?? 0) + (e - s) / 60_000);
      out.set(b.taskId, per);
      s = e;
    }
  }
  return out;
}

/** All minutes per task up to `until`. */
function investedUpTo(blocks: TimeBlock[], until: number) {
  const out = new Map<string, number>();
  for (const b of blocks) {
    const e = Math.min(b.endedAt ?? until, until);
    if (e <= b.startedAt) continue;
    out.set(b.taskId, (out.get(b.taskId) ?? 0) + (e - b.startedAt) / 60_000);
  }
  return out;
}

export function computeDayDigest(opts: DigestOptions): DayDigest {
  const { tasks, index, blocks, now } = opts;
  const paceDays = Math.max(1, opts.paceDays ?? 7);
  const deviationDays = Math.max(1, opts.deviationDays ?? 3);
  const buffer = Math.max(1, opts.buffer ?? 1.2);
  const dailyMin = Math.max(1, (opts.dailyHours ?? 7) * 60);
  const byId = new Map(tasks.map((t) => [t.id, t] as const));

  const day = startOfDay(opts.day ?? now).getTime();
  const dayEnd = addDays(day, 1).getTime();
  const histFrom = addDays(day, -paceDays).getTime();
  const perDay = minutesByTaskByDay(blocks, histFrom, dayEnd, now);
  const invested = investedUpTo(blocks, Math.min(dayEnd, now));

  // ── The day itself ──
  const perTask: DayDigest['perTask'] = [];
  let totalMin = 0;
  for (const [taskId, days] of perDay) {
    const m = days.get(day) ?? 0;
    if (m <= 0) continue;
    totalMin += m;
    perTask.push({ taskId, title: byId.get(taskId)?.title ?? taskId, minutes: m, goalId: goalOf(taskId, index) });
  }
  perTask.sort((a, b) => b.minutes - a.minutes);
  const completed = tasks
    .filter((t) => t.status === STATUS_DONE && t.completedAt !== undefined && t.completedAt >= day && t.completedAt < dayEnd)
    .sort((a, b) => a.completedAt! - b.completedAt!)
    .map((t) => ({ taskId: t.id, title: t.title, goalId: goalOf(t.id, index) }));

  // ── Per goal ──
  const goals: GoalDay[] = [];
  let frac = 0;
  for (const gid of index.rootIds) {
    const g = byId.get(gid);
    if (!g || isTerminalStatus(g.status)) continue;
    const subtree = descendantsOf(gid, index);
    subtree.add(gid);
    let est = 0;
    let done = 0;
    let todayMin = 0;
    const history = new Map<number, number>();
    for (const id of subtree) {
      const t = byId.get(id);
      if (!t) continue;
      const days = perDay.get(id);
      if (days) {
        for (const [d, m] of days) {
          if (d === day) todayMin += m;
          else history.set(d, (history.get(d) ?? 0) + m);
        }
      }
      if (t.status === STATUS_DROPPED) continue;
      const e = t.estimateMinutes ?? 0;
      if (e <= 0) continue;
      est += e;
      done += t.status === STATUS_DONE ? e : Math.min(invested.get(id) ?? 0, e);
    }
    // A goal that is just an empty shell (no estimate, nothing tracked) has
    // nothing to say tonight or tomorrow morning.
    if (est <= 0 && todayMin <= 0) {
      goals.push({
        goalId: gid,
        title: g.title,
        deadline: g.deadline,
        estimateMin: 0,
        doneMin: 0,
        remainingMin: 0,
        todayMin: 0,
        todayFrac: 0,
        recentPerDayMin: 0,
        shortDays: 0,
        state: 'unsized',
      });
      continue;
    }
    const remaining = Math.max(0, est - done);
    const todayFrac = est > 0 ? todayMin / est : 0;
    frac += todayFrac;
    let histSum = 0;
    for (const m of history.values()) histSum += m;
    const recent = histSum / paceDays;

    const out: GoalDay = {
      goalId: gid,
      title: g.title,
      deadline: g.deadline,
      estimateMin: est,
      doneMin: done,
      remainingMin: remaining,
      todayMin,
      todayFrac,
      recentPerDayMin: recent,
      shortDays: 0,
      state: est <= 0 ? 'unsized' : g.deadline === undefined ? 'undated' : 'ahead',
    };
    if (g.deadline !== undefined && est > 0) {
      const dueDay = startOfDay(g.deadline).getTime();
      const daysLeft = Math.round((dueDay - day) / DAY_MS) + 1;
      out.daysLeft = daysLeft;
      if (remaining > 0) {
        out.neededPerDayMin = daysLeft > 0 ? remaining / daysLeft : remaining;
        // Count back from yesterday while each day fell short of what's needed.
        // Days before the goal existed don't count against it.
        let short = 0;
        const born = startOfDay(g.createdAt).getTime();
        for (let k = 1; k <= paceDays; k++) {
          const d = addDays(day, -k).getTime();
          if (d < born) break;
          if ((history.get(d) ?? 0) < out.neededPerDayMin * 0.8) short++;
          else break;
        }
        out.shortDays = short;
        if (recent > 0) {
          out.projectedFinishAt = day + Math.ceil((remaining * buffer) / recent) * DAY_MS;
        }
        const misses = out.projectedFinishAt === undefined || out.projectedFinishAt > dueDay;
        if (daysLeft <= 0) out.state = 'late';
        else if (short >= deviationDays && misses) out.state = 'behind';
        if (out.state === 'late' || out.state === 'behind') {
          // Recent pace if there was one; otherwise a fair share of a working
          // day across the goals still open.
          const open = index.rootIds.filter((r) => {
            const t = byId.get(r);
            return t && !isTerminalStatus(t.status);
          }).length;
          const pace = recent > 0 ? recent : dailyMin / Math.max(1, open);
          out.suggestedPerDayMin = pace;
          const need = Math.max(1, Math.ceil((remaining * buffer) / pace));
          const d = addDays(day, need);
          out.suggestedDeadline = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59).getTime();
        }
      }
    }
    goals.push(out);
  }
  goals.sort((a, b) => b.todayMin - a.todayMin || (a.daysLeft ?? Infinity) - (b.daysLeft ?? Infinity));

  return {
    day,
    totalMin,
    perTask,
    completed,
    goals,
    frac,
    oneOverN: frac > 0 ? Math.max(1, Math.round(1 / frac)) : undefined,
    clearConscience: frac >= 0.1,
  };
}

// ── Morning brief: today's concrete slice ───────────────────────────────────

export interface BriefItem {
  taskId: string;
  title: string;
  goalId: string;
  /** What is left of its own estimate (imputed when it has none). */
  minutes: number;
  /** True when `minutes` is a stand-in (the task has no estimate). */
  imputed: boolean;
  /** Why it is on today's list. */
  because: 'stack' | 'doing' | 'deadline';
}

export interface MorningBrief {
  items: BriefItem[];
  /** Σ minutes of the items. */
  totalMin: number;
  /** If every item gets done: Σ over goals of (their minutes ÷ goal estimate). */
  fracIfDone: number;
  oneOverN?: number;
}

/**
 * Today's concrete list (C4 晨间简报): from each dated goal, enough of its next
 * doable tasks to cover what a day needs for it to land on time
 * (`neededPerDayMin`), plus whatever the user is carrying on the stack and
 * whatever they left mid-way (`doing`). A task is doable when it is a leaf, not
 * finished, and nothing it must follow is unfinished. Order inside a goal is
 * the order the work is done in (`orderSiblings`).
 */
export function computeMorningBrief(opts: {
  tasks: Task[];
  index: TaskTreeIndex;
  digest: DayDigest;
  blocks: TimeBlock[];
  now: number;
  /** Tasks on the stack right now (members and everything under them). */
  onStack?: ReadonlySet<string>;
  /** Stand-in minutes for a task with no estimate. */
  fallbackMin?: number;
}): MorningBrief {
  const { tasks, index, digest, now } = opts;
  const byId = new Map(tasks.map((t) => [t.id, t] as const));
  const invested = investedUpTo(opts.blocks, now);
  const onStack = opts.onStack ?? new Set<string>();
  const fallback = Math.max(1, opts.fallbackMin ?? 60);
  const unfinished = (id: string) => {
    const t = byId.get(id);
    return !!t && !isTerminalStatus(t.status);
  };
  const doable = (id: string) =>
    unfinished(id) &&
    !(index.childrenOf.get(id) ?? []).some(unfinished) &&
    !(index.predecessorsOf.get(id) ?? []).some(unfinished);
  const left = (t: Task) => {
    const e = t.estimateMinutes ?? 0;
    return e > 0 ? { m: Math.max(15, e - (invested.get(t.id) ?? 0)), imputed: false } : { m: fallback, imputed: true };
  };
  /** A goal's doable leaves, in doing order. */
  const leavesInOrder = (root: string): string[] => {
    const out: string[] = [];
    const walk = (id: string) => {
      const kids = index.childrenOf.get(id) ?? [];
      if (kids.length === 0) {
        if (doable(id)) out.push(id);
        return;
      }
      for (const k of orderSiblings(kids, index)) walk(k);
    };
    walk(root);
    return out;
  };

  const goalEst = new Map(digest.goals.map((g) => [g.goalId, g.estimateMin] as const));
  const picked = new Map<string, BriefItem>();
  const add = (id: string, because: BriefItem['because']) => {
    if (picked.has(id)) return;
    const t = byId.get(id);
    if (!t) return;
    const { m, imputed } = left(t);
    picked.set(id, { taskId: id, title: t.title, goalId: goalOf(id, index), minutes: m, imputed, because });
  };

  // 1. What you are carrying and what you left mid-way come first — those are
  //    promises already made.
  for (const id of onStack) if (doable(id)) add(id, 'stack');
  for (const t of tasks) if (t.status === STATUS_DOING && doable(t.id)) add(t.id, 'doing');

  // 2. Each dated goal: next doable tasks until today's need is covered.
  const dated = digest.goals
    .filter((g) => g.neededPerDayMin !== undefined && g.remainingMin > 0)
    .sort((a, b) => (a.daysLeft ?? Infinity) - (b.daysLeft ?? Infinity));
  for (const g of dated) {
    let covered = [...picked.values()].filter((i) => i.goalId === g.goalId).reduce((s, i) => s + i.minutes, 0);
    for (const id of leavesInOrder(g.goalId)) {
      if (covered >= g.neededPerDayMin!) break;
      if (picked.has(id)) continue;
      add(id, 'deadline');
      covered += picked.get(id)!.minutes;
    }
  }

  const items = [...picked.values()];
  const totalMin = items.reduce((s, i) => s + i.minutes, 0);
  let fracIfDone = 0;
  for (const i of items) {
    const e = goalEst.get(i.goalId) ?? 0;
    if (e > 0) fracIfDone += i.minutes / e;
  }
  return {
    items,
    totalMin,
    fracIfDone,
    oneOverN: fracIfDone > 0 ? Math.max(1, Math.round(1 / fracIfDone)) : undefined,
  };
}
