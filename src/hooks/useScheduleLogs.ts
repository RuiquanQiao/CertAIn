import { useCallback, useEffect, useMemo, useState } from 'react';
import { store } from '@/db';
import { onRecords } from '@/lib/agent/records';
import type { ScheduleLog, ScheduleLogPatch } from '@/types/domain';
import { fromDayKey, toDayKey } from '@/lib/calendarDays';

/**
 * The schedule view's notes — what the user WROTE in each cell.
 *
 * Loads every note once (they are short strings, a couple of dozen per day) and
 * then keeps the in-memory list in step with each write **locally**, instead of
 * re-reading the table after every keystroke-batch. Two reasons, both about not
 * moving things under the user's eyes (`docs/views/principles.md` V0):
 *
 *   - a refetch would re-order nothing visibly today, but it would re-create
 *     every row object and re-render the whole grid on each save;
 *   - the save happens on blur while the user is often already clicking into the
 *     NEXT cell — a list swap mid-click is exactly the kind of flicker this
 *     project treats as a bug, not a detail.
 *
 * `refresh` is exposed for the rare case where something else wrote (an import,
 * a future agent tool); nothing in the view calls it on a normal edit.
 *
 * **The day is translated at this boundary** (docs/views/principles.md V4,
 * lib/calendarDays.ts): the store keeps a zone-independent `toDayKey`, the
 * view only ever sees that date's local midnight in the CURRENT zone. Notes
 * written before the rule hold a Sydney local midnight; `fromDayKey` reads
 * those too, so after a flight every note is still on the date it was written.
 */
const toView = (l: ScheduleLog): ScheduleLog => ({ ...l, day: fromDayKey(l.day) });

export function useScheduleLogs(): {
  logs: ScheduleLog[];
  /** day (startOfDay ms) → that day's notes. Order inside a day is left to the
   *  caller (`groupLogsBySlot` sorts by window then write time). */
  byDay: Map<number, ScheduleLog[]>;
  create: (input: Omit<ScheduleLog, 'id' | 'createdAt' | 'updatedAt'>) => Promise<ScheduleLog>;
  update: (id: string, patch: ScheduleLogPatch) => Promise<void>;
  remove: (id: string) => Promise<void>;
  refresh: () => Promise<void>;
  loading: boolean;
} {
  const [logs, setLogs] = useState<ScheduleLog[]>([]);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    const all = await store.listScheduleLogs();
    setLogs(all.map(toView));
    setLoading(false);
  }, []);

  useEffect(() => {
    void refresh();
    return onRecords(() => void refresh());
  }, [refresh]);

  const create = useCallback<
    (input: Omit<ScheduleLog, 'id' | 'createdAt' | 'updatedAt'>) => Promise<ScheduleLog>
  >(async (input) => {
    const row = toView(await store.createScheduleLog({ ...input, day: toDayKey(input.day) }));
    setLogs((prev) => [...prev, row]);
    return row;
  }, []);

  const update = useCallback(
    async (id: string, patch: ScheduleLogPatch) => {
      // 先在内存里改，再落库：拖一块过去、勾一下，都必须当场生效——等写库回来
      // 才动，这一块会先弹回原处再跳过去（V0 不许的那种闪）。落库失败就重读。
      setLogs((prev) => prev.map((l) => (l.id === id ? { ...l, ...patch } : l)));
      try {
        const row = await store.updateScheduleLog(
          id,
          patch.day === undefined ? patch : { ...patch, day: toDayKey(patch.day) },
        );
        setLogs((prev) => prev.map((l) => (l.id === id ? toView(row) : l)));
      } catch (err) {
        await refresh();
        throw err;
      }
    },
    [refresh],
  );

  const remove = useCallback(async (id: string) => {
    await store.deleteScheduleLog(id);
    setLogs((prev) => prev.filter((l) => l.id !== id));
  }, []);

  const byDay = useMemo(() => {
    const m = new Map<number, ScheduleLog[]>();
    for (const l of logs) {
      const bucket = m.get(l.day);
      if (bucket) bucket.push(l);
      else m.set(l.day, [l]);
    }
    return m;
  }, [logs]);

  return { logs, byDay, create, update, remove, refresh, loading };
}
