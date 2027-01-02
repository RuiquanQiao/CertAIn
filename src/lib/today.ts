import type { Task } from '@/types/domain';
import { STATUS_DONE, STATUS_DROPPED, STATUS_TODO, isOutOfPlay } from '@/types/domain';
import { toDayKey } from '@/lib/calendarDays';
import { goalOf } from '@/lib/taskTree';
import type { DayShare } from '@/lib/blueprint';
import { isGoalTask, type TaskTreeIndex } from '@/lib/taskTree';

/**
 * "Today" (docs/views/today.md D0–D6): the few things that, once
 * finished, make the day done. It counts finished things and nothing else.
 * Time is recorded elsewhere and never decides whether a day was enough: the
 * old measure divided minutes by an estimate, so the slower the work, the more
 * a day was worth.
 */

/** One thing per third of the waking day: what the app lays out for a day, and
 *  the assistant proposes. The user may put any number on it. */
export const MAX_PICKS = 3;

/** Longer than this and a pick is unlikely to be finished in one sitting. */
export const LONG_PICK_MIN = 300;

/** Which day `ms` belongs to. The day turns over at `startHour`, not midnight:
 *  work finished at 1 am still belongs to the evening before. */
export function planDayOf(ms: number, startHour: number): number {
  const d = new Date(ms);
  return toDayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours() - startHour, d.getMinutes()).getTime());
}

export const isPicked = (task: Task, day: number): boolean => !!task.plannedFor?.some((p) => p.day === day);

/** The day's picks, in the order they were chosen. */
export function picksOf(tasks: Task[], day: number): Task[] {
  const at = (t: Task) => t.plannedFor!.find((p) => p.day === day)!.at;
  return tasks.filter((t) => isPicked(t, day)).sort((a, b) => at(a) - at(b));
}

export const withPick = (task: Pick<Task, 'plannedFor'>, day: number, at: number, auto?: true): NonNullable<Task['plannedFor']> => [
  ...(task.plannedFor ?? []).filter((p) => p.day !== day),
  { day, at, ...(auto ? { auto } : {}) },
];
/** A day's list, laid out by the app: what is on it already, and from the plan
 *  as much as makes three. Nothing for a day that is spoken for. */
export function toLayOut(tasks: Task[], day: number, shares: readonly DayShare[] | undefined, goalOf: (id: string) => string = (id) => id): string[] {
  const on = new Set(picksOf(tasks, day).map((t) => t.id));
  const ids = (shares ?? []).filter((x) => !on.has(x.id)).slice(0, Math.max(0, MAX_PICKS - on.size)).map((x) => x.id);
  // The same goal's side by side: fewer turns from one thing to another.
  const goals = [...new Set(ids.map(goalOf))];
  return goals.flatMap((g) => ids.filter((id) => goalOf(id) === g));
}
/** What the app put on the day that no longer belongs there: split since, so
 *  that its parts stand for it, or more than a day can hold (`whole`). */
export function givesWay(tasks: Task[], day: number, index: TaskTreeIndex, whole: readonly { id: string }[]): string[] {
  const open = new Set(tasks.filter((t) => !isOutOfPlay(t)).map((t) => t.id));
  const big = new Set(whole.map((w) => w.id));
  return picksOf(tasks, day)
    .filter((t) => t.plannedFor!.some((p) => p.day === day && p.auto) && (big.has(t.id) || (index.childrenOf.get(t.id) ?? []).some((c) => open.has(c))))
    .map((t) => t.id);
}
/** What the app has put on a day so far, and the day. */
export interface LaidOut {
  day: number;
  ids: string[];
}
/** Whether the app may still see to today's list: until the user has touched it
 *  or finished something on it, tasks that come in later find their way onto it. */
export function stillOurs(tasks: Task[], was: LaidOut): boolean {
  const on = picksOf(tasks, was.day);
  const there = new Set(on.map((t) => t.id));
  return on.every((t) => t.plannedFor!.some((p) => p.day === was.day && p.auto) && !isOutOfPlay(t)) && was.ids.every((id) => there.has(id));
}
export const withoutPick = (task: Task, day: number): Task['plannedFor'] => {
  const rest = (task.plannedFor ?? []).filter((p) => p.day !== day);
  return rest.length ? rest : undefined;
};

/** Finished by the end of that day. Finished later counts for the later day. */
export const doneOn = (task: Task, day: number, startHour: number): boolean =>
  task.status === STATUS_DONE && (task.completedAt === undefined || planDayOf(task.completedAt, startHour) <= day);

export interface DayResult {
  picks: Task[];
  /** Picks that still count (an abandoned one no longer does). */
  total: number;
  done: number;
  /** Everything chosen for the day is finished. */
  complete: boolean;
}

/** `past`: the day is over. What the app put there and nobody took up was no
 *  promise, so it is not held against the day. */
export function dayResult(tasks: Task[], day: number, startHour: number, past = false): DayResult {
  const picks = picksOf(tasks, day).filter((t) => !past || doneOn(t, day, startHour) || !t.plannedFor!.some((p) => p.day === day && p.auto));
  const counted = picks.filter((t) => t.status !== STATUS_DROPPED);
  const done = counted.filter((t) => doneOn(t, day, startHour)).length;
  return { picks, total: counted.length, done, complete: counted.length > 0 && done === counted.length };
}

/** What the last planned day before `day` left unfinished. */
export function carriedOver(tasks: Task[], day: number): Task[] {
  let last = -Infinity;
  for (const t of tasks) for (const p of t.plannedFor ?? []) if (p.day < day && p.day > last) last = p.day;
  if (last === -Infinity) return [];
  return picksOf(tasks, last).filter((t) => !isOutOfPlay(t) && !isPicked(t, day));
}

export interface FinishedGroup {
  /** What it was for; undefined = tasks that stand on their own. */
  goal?: Task;
  tasks: Task[];
}

/** Tasks finished on days [from, to] (day keys), by what they were for. */
export function finishedByGoal(tasks: Task[], index: TaskTreeIndex, from: number, to: number, startHour: number): FinishedGroup[] {
  const byId = new Map(tasks.map((t) => [t.id, t] as const));
  const groups = new Map<string | undefined, Task[]>();
  const done = tasks
    .filter((t) => {
      if (t.status !== STATUS_DONE || t.completedAt === undefined) return false;
      const d = planDayOf(t.completedAt, startHour);
      return d >= from && d <= to;
    })
    .sort((a, b) => a.completedAt! - b.completedAt!);
  for (const t of done) {
    const root = byId.get(goalOf(t.id, index));
    const key = root && isGoalTask(root, index) ? root.id : undefined;
    groups.set(key, [...(groups.get(key) ?? []), t]);
  }
  return [...groups]
    .map(([id, ts]) => ({ goal: id === undefined ? undefined : byId.get(id), tasks: ts }))
    .sort((a, b) => Number(!a.goal) - Number(!b.goal) || b.tasks.length - a.tasks.length);
}

/** The patch that ticks a task off, or reopens it. */
export function donePatch(task: Task, done: boolean, now: number): Partial<Task> {
  return {
    status: done ? STATUS_DONE : STATUS_TODO,
    ...(done && !task.completedAt ? { completedAt: now } : {}),
    ...(!done && task.completedAt ? { completedAt: undefined } : {}),
  };
}
