import { useEffect, useRef } from 'react';
import type { AppPrefs } from '@/types/prefs';
import type { Task } from '@/types/domain';
import { store } from '@/db';
import { buildTaskTreeIndex, type TaskTreeIndex } from '@/lib/taskTree';
import { aiProvider } from '@/lib/ai';
import { toFill } from '@/lib/agent/autofill';
import { dateContainers, fillMissing, loadCare, replan, type CareInput } from '@/lib/care';

/** Quiet for this long before new tasks are filled in: several are often typed in a row. */
const SETTLE_MS = 12_000;
const RETRY_MS = 10 * 60_000;

/** Runs lib/care.ts in the background while the app is open. */
export function useTaskCare(o: { tasks: Task[]; index: TaskTreeIndex; prefs: AppPrefs; memory: string; loading: boolean; day: number; onChange: () => Promise<void> }): void {
  const { tasks, loading, day } = o;
  const on = o.prefs.autoFill;
  const latest = useRef(o);
  latest.current = o;
  const busy = useRef(false);
  const notBefore = useRef(0);

  useEffect(() => void loadCare(), []);

  const run = useRef(async (job: (i: CareInput) => Promise<number>) => {
    if (busy.current) return;
    busy.current = true;
    try {
      // Read afresh: what is on screen may be a step behind.
      const [list, relations, blocks] = await Promise.all([store.listTasks(), store.listRelations(), store.listTimeBlocks()]);
      const { prefs, memory } = latest.current;
      if (await job({ tasks: list, index: buildTaskTreeIndex(list, relations), blocks, prefs, memory, now: Date.now() })) await latest.current.onChange();
    } finally {
      busy.current = false;
    }
  });

  useEffect(() => {
    if (on && !loading) void run.current(async (i) => (await replan(i)) + (await dateContainers(i)));
  }, [on, loading, tasks, day]);

  const waiting = on && !loading && toFill(tasks, o.index).length > 0;
  useEffect(() => {
    if (!waiting) return;
    let id: number;
    const go = () => {
      if (!aiProvider.isAvailable()) return;
      void run.current((i) => fillMissing(i, aiProvider)).catch(() => {
        // Offline, no key, over quota: the chat says so when it is used.
        notBefore.current = Date.now() + RETRY_MS;
        id = window.setTimeout(go, RETRY_MS);
      });
    };
    id = window.setTimeout(go, Math.max(SETTLE_MS, notBefore.current - Date.now()));
    return () => window.clearTimeout(id);
  }, [waiting, tasks]);
}
