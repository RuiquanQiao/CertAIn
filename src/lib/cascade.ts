import type { Task } from '@/types/domain';
import { isOutOfPlay, isTerminalStatus } from '@/types/domain';
import { dateLocked } from '@/lib/lockedDates';
import { rollupSum, type TaskTreeIndex } from '@/lib/taskTree';

const DAY_MS = 86_400_000;

/**
 * Cascade re-planning (docs/ai-agent.md C5): one task's deadline moves later,
 * and everything that has to come after it moves with it — so the user never
 * pushes a row of tasks back by hand (the "Type A" learned helplessness the
 * product exists to cure).
 *
 * Pure and deterministic: the code works the dates out, the agent only
 * explains them, and the user approves the whole chain in one go.
 *
 * Rules (each one is what a person moving the chain by hand would do):
 *  1. **After-links.** A task that must come after a moved one (`precedes`)
 *     and now has to move keeps the gap it had before: if it was due 3 days
 *     after its predecessor, it is still due 3 days after the new date. When
 *     there was no gap to keep (it had no deadline of its own, or it was due
 *     before its predecessor) it gets the days its own remaining work needs at
 *     `dailyHours`.
 *  2. **Containers.** A parent that would now end before one of its children
 *     ends on that child's new date instead.
 *  3. **Only when it has to, never earlier.** A follower that still leaves
 *     itself room after the new date — the days its own work needs, or the
 *     tighter gap the user had planned — stays exactly where it is (a
 *     deadline is a promise to the world; it isn't moved for nothing), and
 *     nothing is ever pulled forward.
 *  4. **Finished work stays put.** Done and dropped tasks are never moved and
 *     do not pass the push on.
 *  5. A task with no deadline gets no new deadline — but the push still passes
 *     through it to whatever comes after it, as if it ended once its own work
 *     was done.
 *  6. **A locked date stays** (lib/lockedDates.ts). It is reported through
 *     `onLocked` when the push would have moved it, and what comes after it
 *     keeps its place.
 */

export interface CascadeShift {
  taskId: string;
  /** Deadline before the cascade (undefined: the task had none — only for the
   *  origin, which the caller is giving a date). */
  from?: number;
  to: number;
  /** Why it moves: the task the caller moved, after a predecessor, or to
   *  contain a child. */
  reason: 'origin' | 'after' | 'parent';
  /** The task whose move caused this one (absent for the origin). */
  causeId?: string;
  /** For `after`: the gap kept, in whole days (rounded). */
  gapDays?: number;
}

export function remainingOwnMin(task: Task, spentMin: (id: string) => number): number {
  if (isTerminalStatus(task.status)) return 0;
  const est = task.estimateMinutes ?? 0;
  return Math.max(0, est - spentMin(task.id));
}

export function planCascade(opts: {
  tasks: Task[];
  index: TaskTreeIndex;
  /** The deadlines the caller is setting. */
  changes: Array<{ taskId: string; newDeadline: number }>;
  /** Hours of real work a day, for gaps that have to be invented. */
  dailyHours: number;
  /** Own minutes already spent per task (time blocks). Optional. */
  spentMin?: (taskId: string) => number;
  /** A task whose date is locked no longer has the room it needs. */
  onLocked?: (taskId: string) => void;
}): CascadeShift[] {
  const { tasks, index, changes } = opts;
  const byId = new Map(tasks.map((t) => [t.id, t] as const));
  const spent = opts.spentMin ?? (() => 0);
  const perDay = Math.max(1, opts.dailyHours * 60);

  const remainingOwn = new Map<string, number>();
  for (const t of tasks) remainingOwn.set(t.id, remainingOwnMin(t, spent));
  /** Days the task's own remaining work (and its subtree's) needs, at least 1. */
  const needDays = (id: string) => Math.max(1, Math.ceil(rollupSum(id, remainingOwn, index) / perDay));

  // `oldEnd` / `newEnd`: when each task ends, before and after. A task with a
  // deadline ends on it; one without ends `needDays` after its latest
  // predecessor (rule 5) — computed lazily, only when the push reaches it.
  const newEnd = new Map<string, number>();
  const shifts = new Map<string, CascadeShift>();
  const queue: string[] = [];
  const visits = new Map<string, number>();

  for (const c of changes) {
    const t = byId.get(c.taskId);
    if (!t) continue;
    newEnd.set(c.taskId, c.newDeadline);
    shifts.set(c.taskId, { taskId: c.taskId, from: t.deadline, to: c.newDeadline, reason: 'origin' });
    queue.push(c.taskId);
  }

  const oldEndOf = (id: string): number | undefined => byId.get(id)?.deadline;
  const currentEnd = (id: string): number | undefined => newEnd.get(id) ?? oldEndOf(id);

  // Each task's date only ever grows, so this terminates on any acyclic graph;
  // the visit cap is the guard for a precedes cycle (which the graph UI
  // forbids, but data from elsewhere might still hold).
  const cap = Math.max(4, tasks.length + 1);
  while (queue.length) {
    const id = queue.shift()!;
    const n = (visits.get(id) ?? 0) + 1;
    visits.set(id, n);
    if (n > cap) continue;
    const end = newEnd.get(id);
    if (end === undefined) continue;
    const before = oldEndOf(id);

    // Rule 1 — what comes after it.
    for (const s of index.successorsOf.get(id) ?? []) {
      const st = byId.get(s);
      if (!st || isOutOfPlay(st)) continue;
      const sOld = st.deadline;
      const keptGap =
        sOld !== undefined && before !== undefined && sOld >= before ? sOld - before : undefined;
      const need = needDays(s) * DAY_MS;
      const gap = keptGap ?? need;
      const required = end + gap;
      const cur = currentEnd(s);
      // Rule 3: it only has to move when it no longer leaves itself room for
      // its own work after the new date (or the tighter gap the user planned).
      const room = keptGap !== undefined ? Math.min(keptGap, need) : need;
      if (st.deadline !== undefined && cur !== undefined && end + room <= cur) continue;
      if (st.deadline === undefined) {
        // Rule 5: no date to move, but the push passes through.
        if (newEnd.get(s) === undefined || required > newEnd.get(s)!) {
          newEnd.set(s, required);
          queue.push(s);
        }
        continue;
      }
      if (cur !== undefined && required <= cur) continue; // rule 3
      if (dateLocked(st)) {
        opts.onLocked?.(s);
        continue;
      }
      newEnd.set(s, required);
      shifts.set(s, {
        taskId: s,
        from: sOld,
        to: required,
        reason: 'after',
        causeId: id,
        gapDays: Math.round(gap / DAY_MS),
      });
      queue.push(s);
    }

    // Rule 2 — the container it sits in.
    const p = index.parentOf.get(id);
    if (p) {
      const pt = byId.get(p);
      if (pt && !isOutOfPlay(pt) && pt.deadline !== undefined) {
        const cur = currentEnd(p)!;
        if (end > cur && dateLocked(pt)) opts.onLocked?.(p);
        else if (end > cur) {
          newEnd.set(p, end);
          shifts.set(p, { taskId: p, from: pt.deadline, to: end, reason: 'parent', causeId: id });
          queue.push(p);
        }
      }
    }
  }

  // Origins first (in the caller's order), then the rest by new date.
  const origins = changes.map((c) => shifts.get(c.taskId)).filter((s): s is CascadeShift => !!s);
  const rest = [...shifts.values()].filter((s) => s.reason !== 'origin').sort((a, b) => a.to - b.to);
  return [...origins, ...rest];
}

/** The tasks a move would make late, without the move itself — what the
 *  cascade offer asks about after the user moved something by hand. */
export function followOnShifts(opts: {
  tasks: Task[];
  index: TaskTreeIndex;
  /** Tasks whose deadline the user just moved, with the date each had before
   *  (from the `DelayRecord` the move wrote). */
  moves: Array<{ taskId: string; previousDeadline: number }>;
  dailyHours: number;
  spentMin?: (taskId: string) => number;
}): CascadeShift[] {
  const byId = new Map(opts.tasks.map((t) => [t.id, t] as const));
  // The moved tasks already sit at their new dates in the data. Rewind them to
  // where they were, then replay the move: that way rule 1 keeps each
  // follower's ORIGINAL gap to the task it follows.
  const prev = new Map(opts.moves.map((m) => [m.taskId, m.previousDeadline] as const));
  const changes = opts.moves.flatMap((m) => {
    const dl = byId.get(m.taskId)?.deadline;
    return dl === undefined || dl <= m.previousDeadline ? [] : [{ taskId: m.taskId, newDeadline: dl }];
  });
  if (changes.length === 0) return [];
  const rewound = opts.tasks.map((t) => (prev.has(t.id) ? { ...t, deadline: prev.get(t.id) } : t));
  const shifted = planCascade({ ...opts, tasks: rewound, changes });
  // A task the user moved in the same burst (the swimlane pushes its row
  // neighbours itself) is theirs, not the cascade's.
  return shifted.filter((s) => s.reason !== 'origin' && !prev.has(s.taskId));
}
