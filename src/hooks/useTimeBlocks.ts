import { useEffect, useMemo, useState } from 'react';
import { store } from '@/db';
import type { TimeBlock } from '@/types/domain';

/**
 * Loads all TimeBlocks and computes per-task own-elapsed totals (in ms).
 * Re-fetches whenever `version` changes (App bumps this on timer mutations).
 *
 * ⚠️ Deliberately does NOT tick every second. This hook is called in `App`, so
 * a 1 Hz `useNow` here re-rendered the ENTIRE app every second — and because
 * `ownElapsedByTaskId` was rebuilt each tick, every view's derived data was
 * invalidated and every visible view fully re-rendered once a second. That was
 * the app-wide "everything feels laggy / delayed" cost (idle on a heavy view =
 * one long task per second), and it defeated every render memo once a second.
 *
 * The running block therefore contributes only its CLOSED portion to the
 * aggregate (open block counts up to `startedAt`, i.e. 0 live growth); the total
 * jumps to include the session when the timer stops (`version` bumps → reload).
 * The LIVE running clock is unaffected — `TimerWidget` / `TimerDisplay` own their
 * own leaf-local `useNow`, so only they re-render each second, not the app.
 *
 * Any consumer that wants a LIVE-growing total (e.g. the detail panel's "Actual"
 * field) must add `now − activeStartedAt` in a leaf-local ticking child too — do
 * NOT make this hook tick, or the app-wide 1 Hz re-render returns. See
 * `TaskDetailPanel`'s `ActualValue` / `TickingActual` for the pattern.
 *
 * Rolling up children into parents is done by the consumer using
 * `rollupSum(taskId, ownElapsedByTaskId, taskTreeIndex)` so we keep this
 * hook stateless about the task tree.
 */
export function useTimeBlocks(version: number): {
  blocks: TimeBlock[];
  ownElapsedByTaskId: Map<string, number>;
} {
  const [blocks, setBlocks] = useState<TimeBlock[]>([]);

  useEffect(() => {
    let alive = true;
    void store.listTimeBlocks().then((all) => {
      if (alive) setBlocks(all);
    });
    return () => {
      alive = false;
    };
  }, [version]);

  const ownElapsedByTaskId = useMemo(() => {
    const m = new Map<string, number>();
    for (const b of blocks) {
      // Open (running) block: count up to startedAt (0 live growth) so this map
      // stays stable between timer mutations — see the note above.
      const end = b.endedAt ?? b.startedAt;
      const dur = Math.max(0, end - b.startedAt);
      m.set(b.taskId, (m.get(b.taskId) ?? 0) + dur);
    }
    return m;
  }, [blocks]);

  return { blocks, ownElapsedByTaskId };
}
