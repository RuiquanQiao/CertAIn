import type { Task } from '@/types/domain';
import { STATUS_DONE, STATUS_DROPPED, STATUS_TODO, isOutOfPlay } from '@/types/domain';
import { toDayKey } from '@/lib/calendarDays';
import { goalOf } from '@/lib/daily';
import { isGoalTask, type TaskTreeIndex } from '@/lib/taskTree';

/**
 * "Today" (docs/relation-graph.md 第十部分 D0–D6): the few things that, once
 * finished, make the day done. It counts finished things and nothing else.
 * Time is recorded elsewhere and never decides whether a day was enough: the
 * old measure divided minutes by an estimate, so the slower the work, the more
 * a day was worth.
 */

/** One thing per third of the waking day. A ceiling, not a target. */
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

export const withPick = (task: Pick<Task, 'plannedFor'>, day: number, at: number): NonNullable<Task['plannedFor']> => [
  ...(task.plannedFor ?? []).filter((p) => p.day !== day),
  { day, at },
];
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

export function dayResult(tasks: Task[], day: number, startHour: number): DayResult {
  const picks = picksOf(tasks, day);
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
