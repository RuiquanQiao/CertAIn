import type { Task, TimeBlock } from '@/types/domain';
import { STATUS_DONE } from '@/types/domain';
import { goalOf } from '@/lib/taskTree';
import { planDayOf } from '@/lib/today';
import { isGoalTask, type TaskTreeIndex } from '@/lib/taskTree';

/** What one goal got on one day: what was finished, and what was worked on. */
export interface DayOnGoal {
  done: Task[];
  /** Not finished that day, with the minutes it was given. */
  worked: { task: Task; min: number }[];
  /** Minutes in all, on what was finished too. */
  min: number;
}
export interface GoalDaysRow {
  /** Undefined: tasks that stand on their own. */
  goal?: Task;
  days: ReadonlyMap<number, DayOnGoal>;
}

/** What moved each goal on, day by day, over the days [from, to] (day keys);
 *  goals that nothing happened to are left out (docs/views/analytics.md A16). */
export function goalDays(o: { tasks: Task[]; index: TaskTreeIndex; blocks: TimeBlock[]; from: number; to: number; startHour: number; now: number }): GoalDaysRow[] {
  const byId = new Map(o.tasks.map((t) => [t.id, t] as const));
  const rows = new Map<string, Map<number, DayOnGoal>>();
  const cell = (t: Task, day: number): DayOnGoal => {
    const root = byId.get(goalOf(t.id, o.index));
    const key = root && isGoalTask(root, o.index) ? root.id : '';
    const days = rows.get(key) ?? new Map<number, DayOnGoal>();
    rows.set(key, days);
    const c = days.get(day) ?? { done: [], worked: [], min: 0 };
    days.set(day, c);
    return c;
  };
  for (const t of o.tasks) {
    if (t.status !== STATUS_DONE || t.completedAt === undefined) continue;
    const day = planDayOf(t.completedAt, o.startHour);
    if (day >= o.from && day <= o.to) cell(t, day).done.push(t);
  }
  for (const b of o.blocks) {
    const t = byId.get(b.taskId);
    const end = b.endedAt ?? o.now;
    if (!t || end <= b.startedAt) continue;
    const day = planDayOf(b.startedAt, o.startHour);
    if (day < o.from || day > o.to) continue;
    const c = cell(t, day);
    const min = (end - b.startedAt) / 60_000;
    c.min += min;
    if (c.done.includes(t)) continue;
    const had = c.worked.find((w) => w.task === t);
    if (had) had.min += min;
    else c.worked.push({ task: t, min });
  }
  for (const days of rows.values()) for (const c of days.values()) {
    c.done.sort((a, b) => a.completedAt! - b.completedAt!);
    c.worked = c.worked.filter((w) => w.min >= 1).sort((a, b) => b.min - a.min);
  }
  const all = (d: ReadonlyMap<number, DayOnGoal>) => [...d.values()].reduce((n, c) => n + c.min + c.done.length, 0);
  return [...rows]
    .map(([id, days]) => ({ ...(id ? { goal: byId.get(id)! } : {}), days: new Map([...days].filter(([, c]) => c.done.length || c.worked.length)) }))
    .filter((r) => r.days.size)
    .sort((a, b) => Number(!a.goal) - Number(!b.goal) || all(b.days) - all(a.days));
}
