import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Task } from '@/types/domain';
import { store } from '@/db';
import { MAX_PICKS, isPicked, picksOf, planDayOf, withPick, withoutPick } from '@/lib/today';

export interface TodayControl {
  /** Key of the day that is "today" right now. */
  day: number;
  ids: ReadonlySet<string>;
  /** As many picks as a day takes. */
  full: boolean;
  toggle: (taskId: string) => void;
}

/** Today's picks for the whole app: the view, the detail panel and every task
 *  menu read and write the same ones. */
export function useToday(tasks: Task[], startHour: number, refresh: () => Promise<void> | void): TodayControl {
  const [day, setDay] = useState(() => planDayOf(Date.now(), startHour));
  useEffect(() => {
    const check = () => setDay(planDayOf(Date.now(), startHour));
    check();
    const timer = setInterval(check, 30_000);
    return () => clearInterval(timer);
  }, [startHour]);
  const picks = useMemo(() => picksOf(tasks, day), [tasks, day]);
  const ids = useMemo(() => new Set(picks.map((t) => t.id)), [picks]);
  const full = picks.length >= MAX_PICKS;
  const toggle = useCallback(
    (taskId: string) => {
      const task = tasks.find((t) => t.id === taskId);
      if (!task) return;
      const on = isPicked(task, day);
      if (!on && full) return;
      void store
        .updateTask(taskId, { plannedFor: on ? withoutPick(task, day) : withPick(task, day, Date.now()) })
        .then(() => refresh());
    },
    [tasks, day, full, refresh],
  );
  return useMemo(() => ({ day, ids, full, toggle }), [day, ids, full, toggle]);
}
