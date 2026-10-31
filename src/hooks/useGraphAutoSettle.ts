import { useEffect, useRef } from 'react';
import { store } from '@/db';
import type { Task, TaskRelation, TimeBlock } from '@/types/domain';
import type { TaskTreeIndex } from '@/lib/taskTree';
import { computeLeafHeights, graphMeasureFont, settleGraphPositions } from '@/lib/graphSettle';
import { loadTitleHeightCache } from '@/lib/graphTitleHeightCache';

/**
 * Keeps graph positions settled the moment data changes — but only WHILE THE
 * GRAPH ISN'T THE ACTIVE VIEW. So switching to the graph reads pre-computed
 * coordinates and renders instantly, with nothing to compute in-view
 * (docs/relation-graph.md P4). When the graph IS active it owns its own live
 * layout + exit-settle, and re-anchoring under the user would yank tasks mid-
 * view — so this stays off.
 *
 * Idempotent + debounced: an already-settled layout writes nothing; rapid edits
 * coalesce into one pass. The extra background compute/storage is deliberate —
 * it's off the critical "open the view" path.
 */
export function useGraphAutoSettle(
  enabled: boolean,
  tasks: Task[],
  relations: TaskRelation[],
  index: TaskTreeIndex,
  blocks: TimeBlock[],
  refresh: () => Promise<void>,
): void {
  const runningRef = useRef(false);
  useEffect(() => {
    if (!enabled || tasks.length === 0) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (runningRef.current) return;
      const heights = computeLeafHeights(tasks, graphMeasureFont());
      const titleHeights = loadTitleHeightCache();
      const { writes, railWrites } = settleGraphPositions(
        tasks,
        index,
        relations,
        blocks,
        heights,
        titleHeights,
      );
      if (writes.size === 0 && railWrites.size === 0) return;
      runningRef.current = true;
      void (async () => {
        try {
          for (const [id, p] of writes) await store.updateTask(id, p);
          // First-capture of legacy line vectors — current geometry becomes
          // the rebar's stored truth (one-time per relation).
          for (const [id, v] of railWrites) await store.updateRelation(id, v);
          if (!cancelled) await refresh();
        } catch (err) {
          console.warn('[graph] background settle failed', err);
        } finally {
          runningRef.current = false;
        }
      })();
    }, 400);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [enabled, tasks, relations, index, blocks, refresh]);
}
