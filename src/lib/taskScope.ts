import type { Task, TaskRelation } from '@/types/domain';
import { buildTaskTreeIndex, descendantsOf, type TaskTreeIndex } from './taskTree';

/** Which tasks the planning views show. The record views (statistics, time
 *  blocks, timeline, schedule, campaigns) always cover everything: archiving
 *  tidies the plate, it does not rewrite history (docs/views/principles.md V6). */
export type TaskScope = 'current' | 'archive' | 'all';

export const inScope = (task: Task, scope: TaskScope): boolean =>
  scope === 'all' || (task.archivedAt !== undefined) === (scope === 'archive');

export interface ScopedTasks {
  /** In scope, plus the ancestors needed to show where they belong. For views
   *  that draw the hierarchy. */
  tree: { tasks: Task[]; relations: TaskRelation[]; index: TaskTreeIndex };
  /** Exactly the tasks in scope. For views that draw loose cards, where an
   *  ancestor from the other side would read as a member. */
  flat: { tasks: Task[]; index: TaskTreeIndex };
}

export function scopeTasks(
  tasks: Task[],
  relations: TaskRelation[],
  index: TaskTreeIndex,
  scope: TaskScope,
): ScopedTasks {
  const members = scope === 'all' ? tasks : tasks.filter((t) => inScope(t, scope));
  // Nothing hidden: hand back the very same objects so memoised views stay put.
  if (members.length === tasks.length) {
    return { tree: { tasks, relations, index }, flat: { tasks, index } };
  }

  const memberIds = new Set(members.map((t) => t.id));
  const shown = new Set(memberIds);
  for (const id of memberIds) {
    for (let p = index.parentOf.get(id); p !== undefined && !shown.has(p); p = index.parentOf.get(p)) shown.add(p);
  }
  const estimatesOutside = (ids: Set<string>) => {
    const m = new Map<string, number>();
    for (const t of tasks) if (!ids.has(t.id) && t.estimateMinutes !== undefined) m.set(t.id, t.estimateMinutes);
    return m;
  };

  const treeTasks = tasks.filter((t) => shown.has(t.id));
  const treeRelations = relations.filter((r) => shown.has(r.fromTaskId) && shown.has(r.toTaskId));
  // `shown` is closed upwards, so everything under a hidden task is hidden too.
  const hiddenChildrenOf = new Map<string, string[]>();
  for (const [parent, kids] of index.childrenOf) {
    const hidden = kids.filter((k) => !shown.has(k));
    if (hidden.length > 0) hiddenChildrenOf.set(parent, hidden);
  }
  return {
    tree: {
      tasks: treeTasks,
      relations: treeRelations,
      index: {
        ...buildTaskTreeIndex(treeTasks, treeRelations),
        // What is hidden does not change what a goal is.
        staged: index.staged,
        hiddenChildrenOf,
        hiddenEstimates: estimatesOutside(shown),
      },
    },
    flat: { tasks: members, index: { ...index, hiddenEstimates: estimatesOutside(memberIds) } },
  };
}

/** The ids an archive / restore of `id` touches: itself and its whole subtree,
 *  minus those already where they are going. */
export function archiveTargets(id: string, byId: Map<string, Task>, index: TaskTreeIndex, archive: boolean): string[] {
  return [id, ...descendantsOf(id, index)].filter((x) => {
    const t = byId.get(x);
    return t !== undefined && (t.archivedAt !== undefined) !== archive;
  });
}
