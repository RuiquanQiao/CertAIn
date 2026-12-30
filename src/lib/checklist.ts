import type { Task } from '@/types/domain';
import type { TaskTreeIndex } from '@/lib/taskTree';

/**
 * Ordering for the checklist view (docs/views/checklist.md 第九部分 L0–L3):
 * the order a list is read in is the order the work is done in.
 */

/** Siblings in the order they should be done: every task after the siblings
 *  it must follow (`precedes` between them), ties kept in their stored order
 *  (creation time). Cycles fall back to stored order for what's left. */
export function orderSiblings(ids: readonly string[], index: TaskTreeIndex): string[] {
  const set = new Set(ids);
  const indeg = new Map<string, number>(ids.map((id) => [id, 0]));
  for (const id of ids) {
    for (const p of index.predecessorsOf.get(id) ?? []) if (set.has(p)) indeg.set(id, indeg.get(id)! + 1);
  }
  const out: string[] = [];
  const done = new Set<string>();
  while (out.length < ids.length) {
    // The first (in stored order) sibling whose predecessors are all placed.
    const next = ids.find((id) => !done.has(id) && indeg.get(id) === 0) ?? ids.find((id) => !done.has(id))!;
    done.add(next);
    out.push(next);
    for (const s of index.successorsOf.get(next) ?? []) {
      if (set.has(s) && !done.has(s)) indeg.set(s, indeg.get(s)! - 1);
    }
  }
  return out;
}

const finished = (t: Task | undefined) => t?.status === 'done' || t?.status === 'dropped';

/** Top-level tasks: unfinished first, newest first within each group — so a
 *  goal the assistant just set up is at the top where you look. */
export function orderRoots(index: TaskTreeIndex, byId: Map<string, Task>): string[] {
  const roots = [...index.rootIds];
  return roots.sort((a, b) => {
    const fa = finished(byId.get(a)) ? 1 : 0;
    const fb = finished(byId.get(b)) ? 1 : 0;
    if (fa !== fb) return fa - fb;
    return (byId.get(b)?.createdAt ?? 0) - (byId.get(a)?.createdAt ?? 0);
  });
}

/** Ids whose rows must be open for `ids` to be visible: every ancestor. */
export function ancestorsToOpen(ids: readonly string[], index: TaskTreeIndex): Set<string> {
  const out = new Set<string>();
  for (const id of ids) {
    let p = index.parentOf.get(id);
    while (p && !out.has(p)) {
      out.add(p);
      p = index.parentOf.get(p);
    }
  }
  return out;
}
