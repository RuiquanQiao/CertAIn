import type { Task, TimeBlock } from '@/types/domain';
import { STATUS_ONHOLD, isOutOfPlay } from '@/types/domain';
import { daySlices, fromDayKey } from '@/lib/calendarDays';
import { planDayOf } from '@/lib/today';
import { dateLocked } from '@/lib/lockedDates';
import type { TaskTreeIndex } from '@/lib/taskTree';

/**
 * Laying planned dates out again after a day did not go as planned
 * (docs/ai-agent.md 3.2). Two kinds of date live in `Task.deadline`:
 *  - fixed: the user, or the outside world, set it. Never moved here.
 *  - planned (`auto.deadline`): the app worked it out. Moved here, by itself,
 *    whether or not the tasks are linked to each other.
 *
 * Fixed work is given its room first, as late as it can go; planned work then
 * fills what is left from today on, in the order it already had. A planned date
 * only ever moves later, and only when it no longer holds.
 */

const DAY_MS = 86_400_000;
/** With too little on record: a modest day, not an ideal one. */
const DEFAULT_DAY_MIN = 180;
/** More than this is a timer left running. */
const FULL_DAY_MIN = 720;
const HORIZON_DAYS = 730;

export const dueAt = (day: number): number => {
  const d = new Date(fromDayKey(day));
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59).getTime();
};

/** Minutes of work a day holds: what the user has set, or with 0 what a calendar
 *  day has really held over the last four weeks. Every page and the assistant
 *  take it from here, so that none of them promises another date. */
export function dayCapacity(blocks: TimeBlock[], now: number, dailyHours: number, startHour: number): number {
  if (dailyHours > 0) return Math.max(30, dailyHours * 60);
  const today = planDayOf(now, startHour);
  const since = today - 29 * DAY_MS;
  const perDay = new Map<number, number>();
  for (const b of blocks) {
    if (b.endedAt === undefined || b.endedAt <= b.startedAt || b.endedAt < since) continue;
    for (const { from, ms } of daySlices(b.startedAt, b.endedAt, startHour)) {
      const d = planDayOf(from, startHour);
      if (d < today && d >= today - 28 * DAY_MS) perDay.set(d, (perDay.get(d) ?? 0) + ms / 60_000);
    }
  }
  if (perDay.size < 5) return DEFAULT_DAY_MIN;
  const span = (today - Math.min(...perDay.keys())) / DAY_MS;
  const sum = [...perDay.values()].reduce((a, b) => a + b, 0);
  return Math.min(FULL_DAY_MIN, Math.max(30, sum / Math.max(1, span)));
}

export interface PlanMove {
  taskId: string;
  from?: number;
  to: number;
}
export interface Plan {
  moves: PlanMove[];
  /** Fixed dates that the work before them does not fit into. */
  late: Array<{ taskId: string; due: number; shortMin: number }>;
}

export function planDates(o: {
  tasks: Task[];
  index: TaskTreeIndex;
  now: number;
  startHour: number;
  perDayMin: number;
  /** What a task without an estimate counts as. */
  unsizedMin: number;
  spentMin?: (id: string) => number;
  /** Tasks to be given a date for the first time; `true` = soon. */
  fresh?: ReadonlyMap<string, boolean>;
}): Plan {
  const { index, now, startHour } = o;
  const today = planDayOf(now, startHour);
  const byId = new Map(o.tasks.map((t) => [t.id, t] as const));
  const live = (t: Task | undefined): t is Task => !!t && !isOutOfPlay(t) && t.status !== STATUS_ONHOLD;
  const dayOf = (t: Task) => (t.deadline === undefined ? undefined : planDayOf(t.deadline, 0));
  const isPlanned = (t: Task) => !!t.auto?.deadline && !dateLocked(t);
  const need = (t: Task): number => {
    const open = (index.childrenOf.get(t.id) ?? []).some((c) => live(byId.get(c)));
    if (t.estimateMinutes === undefined && open) return 0; // the work is in its parts
    return Math.max(15, (t.estimateMinutes ?? o.unsizedMin) - (o.spentMin?.(t.id) ?? 0));
  };
  /** The fixed day a task has to be ready by: its own, or a container's. */
  const bound = (t: Task): number | undefined => {
    let min: number | undefined = isPlanned(t) ? undefined : dayOf(t);
    const seen = new Set<string>([t.id]);
    for (let p = index.parentOf.get(t.id); p && !seen.has(p); p = index.parentOf.get(p)) {
      seen.add(p);
      const parent = byId.get(p);
      if (live(parent) && !isPlanned(parent) && parent.deadline !== undefined) min = Math.min(min ?? Infinity, dayOf(parent)!);
    }
    return min;
  };

  const left = new Map<number, number>();
  const room = (d: number) => left.get(d) ?? o.perDayMin;
  const use = (d: number, m: number) => left.set(d, room(d) - m);

  /** Past midnight and still this evening: nothing new is dated to a time gone by. */
  const first = dueAt(today) > now ? today : today + DAY_MS;

  const plan: Plan = { moves: [], late: [] };
  // ── Fixed work, from its date backwards. ──
  const fixed = o.tasks
    .filter((t) => live(t) && !isPlanned(t) && !o.fresh?.has(t.id))
    .map((t) => ({ t, by: bound(t) }))
    .filter((x): x is { t: Task; by: number } => x.by !== undefined && x.by >= today)
    .sort((a, b) => a.by - b.by);
  for (const { t, by } of fixed) {
    let rest = need(t);
    for (let d = Math.min(by, today + HORIZON_DAYS * DAY_MS); d >= today && rest > 0; d -= DAY_MS) {
      const m = Math.min(rest, Math.max(0, room(d)));
      use(d, m);
      rest -= m;
    }
    if (rest >= 1) plan.late.push({ taskId: t.id, due: t.deadline ?? dueAt(by), shortMin: Math.round(rest) });
  }

  // ── Planned work, forwards from today, in its present order. ──
  const planned = o.tasks
    .filter((t) => live(t) && (isPlanned(t) || o.fresh?.has(t.id)))
    .map((t, i) => {
      const was = o.fresh?.has(t.id) ? undefined : dayOf(t);
      const by = bound(t);
      const key = was ?? (o.fresh?.get(t.id) ? today : Infinity);
      return { t, i, was, by, key: Math.min(key, by ?? Infinity) };
    })
    .sort((a, b) => a.key - b.key || a.i - b.i);
  const ends = new Map<string, number>();
  const queue = [...planned];
  const waiting = new Set(queue.map((x) => x.t.id));
  while (queue.length) {
    // The first whose predecessors have been placed (a loop of them: the first).
    const at = Math.max(0, queue.findIndex((x) => !(index.predecessorsOf.get(x.t.id) ?? []).some((p) => waiting.has(p))));
    const { t, was, by } = queue.splice(at, 1)[0]!;
    waiting.delete(t.id);
    let d = was === today ? today : first;
    for (const p of index.predecessorsOf.get(t.id) ?? []) {
      const before = byId.get(p);
      if (live(before)) d = Math.max(d, ends.get(p) ?? dayOf(before) ?? today);
    }
    let rest = need(t);
    const stop = d + HORIZON_DAYS * DAY_MS;
    for (; d < stop; d += DAY_MS) {
      const m = Math.min(rest, Math.max(0, room(d)));
      use(d, m);
      rest -= m;
      if (rest < 1) break;
    }
    const end = Math.max(was ?? -Infinity, d);
    ends.set(t.id, end);
    if (by !== undefined && end > by) plan.late.push({ taskId: t.id, due: dueAt(by), shortMin: Math.round(need(t)) });
    if (was !== end) plan.moves.push({ taskId: t.id, from: t.deadline, to: dueAt(end) });
  }
  return plan;
}

/** A planned date has gone by with the task still open. */
export const planBroken = (tasks: Task[], now: number, startHour: number): boolean => {
  const today = planDayOf(now, startHour);
  return tasks.some((t) => t.auto?.deadline && !dateLocked(t) && t.deadline !== undefined && !isOutOfPlay(t) && t.status !== STATUS_ONHOLD && planDayOf(t.deadline, 0) < today);
};
