import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Task } from '@/types/domain';
import { isOutOfPlay } from '@/types/domain';
import { store } from '@/db';
import { givesWay, isPicked, picksOf, planDayOf, stillOurs, toLayOut, withPick, withoutPick, type LaidOut } from '@/lib/today';
import { goalOf } from '@/lib/taskTree';
import type { TaskTreeIndex } from '@/lib/taskTree';
import type { Outlook } from '@/lib/blueprint';

export interface TodayControl {
  /** Key of the day that is "today" right now. */
  day: number;
  ids: ReadonlySet<string>;
  toggle: (taskId: string) => void;
  /** Put a task on a day, today or later, and on no other; null = wherever the
   *  plan has it. */
  put: (taskId: string, day: number | null) => void;
}

const LAID_OUT = 'certain.today.laidOut';

/** Today's list for the whole app: the view, the detail panel and every task
 *  menu read and write the same one. The app sees to it until the user first
 *  changes it or finishes something, and from then on leaves it alone
 *  (docs/views/today.md D1). */
export function useToday(o: { tasks: Task[]; index: TaskTreeIndex; startHour: number; ready: boolean; auto: boolean; plan: (tasks: Task[]) => Outlook; refresh: () => Promise<void> | void }): TodayControl {
  const { tasks, startHour, ready, auto, refresh } = o;
  const [day, setDay] = useState(() => planDayOf(Date.now(), startHour));
  useEffect(() => {
    const check = () => setDay(planDayOf(Date.now(), startHour));
    check();
    const timer = setInterval(check, 30_000);
    return () => clearInterval(timer);
  }, [startHour]);

  const latest = useRef(o);
  latest.current = o;
  const doing = useRef(false);
  useEffect(() => {
    // With no task yet there is no day to lay out: it waits for the first.
    if (!ready || !auto || doing.current || !tasks.some((t) => !isOutOfPlay(t))) return;
    doing.current = true;
    void (async () => {
      try {
        const was = await store.getKV<LaidOut>(LAID_OUT);
        const { tasks: now, plan, index } = latest.current;
        const begun = was?.day === day;
        if (begun && !stillOurs(now, was)) return;
        const at = Date.now();
        // One that has since been split, or has turned out too big for a day, gives way.
        const out = givesWay(now, day, index, plan(now).whole);
        const next = now.map((t) => (out.includes(t.id) ? { ...t, plannedFor: withoutPick(t, day) } : t));
        const ids = toLayOut(next, day, plan(next).days.get(day), (id) => goalOf(id, index));
        if (begun && !ids.length && !out.length) return;
        const byId = new Map(next.map((t) => [t.id, t] as const));
        for (const id of out) await store.updateTask(id, { plannedFor: byId.get(id)!.plannedFor });
        for (const [i, id] of ids.entries()) await store.updateTask(id, { plannedFor: withPick(byId.get(id)!, day, at + i, true) });
        // All that stands there, also what was put there when the app was closed
        // half way through: taken off by the user, it is missed (`stillOurs`).
        await store.setKV(LAID_OUT, { day, ids: [...new Set([...picksOf(next, day).map((t) => t.id), ...ids])] } satisfies LaidOut);
        if (ids.length || out.length) await latest.current.refresh();
      } finally {
        doing.current = false;
      }
    })();
  }, [ready, auto, tasks, day]);

  const ids = useMemo(() => new Set(picksOf(tasks, day).map((t) => t.id)), [tasks, day]);
  const toggle = useCallback(
    (taskId: string) => {
      const task = tasks.find((t) => t.id === taskId);
      if (!task) return;
      void store
        .updateTask(taskId, { plannedFor: isPicked(task, day) ? withoutPick(task, day) : withPick(task, day, Date.now()) })
        .then(() => refresh());
    },
    [tasks, day, refresh],
  );
  const put = useCallback(
    (taskId: string, on: number | null) => {
      const task = tasks.find((t) => t.id === taskId);
      if (!task) return;
      const past = { plannedFor: task.plannedFor?.filter((p) => p.day < day) };
      const next = on === null ? past.plannedFor : withPick(past, on, Date.now());
      void store.updateTask(taskId, { plannedFor: next?.length ? next : undefined }).then(() => refresh());
    },
    [tasks, day, refresh],
  );
  return useMemo(() => ({ day, ids, toggle, put }), [day, ids, toggle, put]);
}
