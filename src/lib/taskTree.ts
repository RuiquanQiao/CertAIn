import type { Task, TaskRelation, TaskType } from '@/types/domain';

/**
 * When a task becomes a child of `parent`, it inherits the parent's `type`
 * only if it has none of its own — an explicit child type is never
 * overwritten. Returns the type to set, or null if no write is needed.
 *
 * Why: keeps newly-created subtasks visually grouped with their parent by
 * default, while preserving the user's choice if they (or an earlier
 * grouping) had already assigned a type.
 */
export function inheritedChildType(
  child: Pick<Task, 'type'>,
  parent: Pick<Task, 'type'> | undefined,
): TaskType | null {
  if (!parent?.type) return null;
  if (child.type) return null;
  return parent.type;
}

export interface TaskTreeIndex {
  /** child taskId -> parent taskId (a task can only be contained by one parent) */
  parentOf: Map<string, string>;
  /** parent taskId -> child taskIds (in stable order by createdAt) */
  childrenOf: Map<string, string[]>;
  /** task IDs that have no parent — top-level rows */
  rootIds: string[];
  /** taskId -> ids of predecessors (tasks that must finish before this one) */
  predecessorsOf: Map<string, string[]>;
  /** taskId -> ids of successors (tasks that depend on this one) */
  successorsOf: Map<string, string[]>;
  /** Set only on a scoped index (`lib/taskScope.ts`): children the current scope
   *  does not show. Roll-ups still walk them, so a parent's total never drops
   *  because some of its children were archived (V3.1). */
  hiddenChildrenOf?: Map<string, string[]>;
  /** Own estimates (min) of the tasks the scope does not show. */
  hiddenEstimates?: Map<string, number>;
}

/** Every child of `id`, shown or not — for totals, never for drawing. */
export function allChildrenOf(id: string, index: TaskTreeIndex): string[] {
  const shown = index.childrenOf.get(id) ?? [];
  const hidden = index.hiddenChildrenOf?.get(id);
  return hidden ? [...shown, ...hidden] : shown;
}

/**
 * Is this one of the user's larger goals (docs/ai-agent.md X1)? Top-level, and
 * holding other tasks, or put on the goal lanes by hand. A single task with no
 * parent is just a task: most of what gets done is that.
 */
export function isGoalTask(task: Task, index: TaskTreeIndex): boolean {
  return (
    !index.parentOf.has(task.id) &&
    (allChildrenOf(task.id, index).length > 0 || task.planStartAt !== undefined || task.swimLane !== undefined)
  );
}

export function buildTaskTreeIndex(tasks: Task[], relations: TaskRelation[]): TaskTreeIndex {
  const byId = new Map(tasks.map((t) => [t.id, t] as const));
  const parentOf = new Map<string, string>();
  const childrenOf = new Map<string, string[]>();
  const predecessorsOf = new Map<string, string[]>();
  const successorsOf = new Map<string, string[]>();

  for (const rel of relations) {
    if (!byId.has(rel.fromTaskId) || !byId.has(rel.toTaskId)) continue;
    if (rel.type === 'contains') {
      // fromTask contains toTask  =>  toTask's parent is fromTask
      parentOf.set(rel.toTaskId, rel.fromTaskId);
      const arr = childrenOf.get(rel.fromTaskId) ?? [];
      arr.push(rel.toTaskId);
      childrenOf.set(rel.fromTaskId, arr);
    } else if (rel.type === 'precedes') {
      // fromTask precedes toTask  =>  fromTask is predecessor of toTask
      const pre = predecessorsOf.get(rel.toTaskId) ?? [];
      pre.push(rel.fromTaskId);
      predecessorsOf.set(rel.toTaskId, pre);
      const suc = successorsOf.get(rel.fromTaskId) ?? [];
      suc.push(rel.toTaskId);
      successorsOf.set(rel.fromTaskId, suc);
    }
  }

  // Sort children + relation lists by creation time for stability
  const byCreated = (a: string, b: string) => {
    const ta = byId.get(a)?.createdAt ?? 0;
    const tb = byId.get(b)?.createdAt ?? 0;
    return ta - tb;
  };
  for (const arr of childrenOf.values()) arr.sort(byCreated);

  const rootIds = tasks
    .filter((t) => !parentOf.has(t.id))
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((t) => t.id);

  return { parentOf, childrenOf, rootIds, predecessorsOf, successorsOf };
}

export interface FlatTreeRow {
  task: Task;
  depth: number;
  hasChildren: boolean;
  isExpanded: boolean;
  /** Shown only because a descendant matches the active filter — the task
   *  itself doesn't match, so it's rendered faded (like a done task) to keep
   *  the hierarchy visible without implying it passed the filter. */
  dimmed?: boolean;
}

/** Walk down the subtree starting at `id`, returning all descendant IDs (excluding self). */
export function descendantsOf(id: string, index: TaskTreeIndex): Set<string> {
  const out = new Set<string>();
  const stack = [...(index.childrenOf.get(id) ?? [])];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (out.has(cur)) continue;
    out.add(cur);
    for (const child of index.childrenOf.get(cur) ?? []) stack.push(child);
  }
  return out;
}

/**
 * Sum a per-task numeric metric (e.g. elapsed ms) for `taskId` plus every
 * descendant. Used to roll up children's actual time into the parent.
 */
export function rollupSum(
  taskId: string,
  ownMap: Map<string, number>,
  index: TaskTreeIndex,
): number {
  let total = ownMap.get(taskId) ?? 0;
  for (const childId of allChildrenOf(taskId, index)) {
    total += rollupSum(childId, ownMap, index);
  }
  return total;
}

/**
 * Max of a per-task numeric metric over `taskId` plus every descendant. Used
 * to rank a whole subtree by its most-recently-worked timestamp, so a single
 * recently-touched leaf lifts its entire family.
 */
export function rollupMax(
  taskId: string,
  ownMap: Map<string, number>,
  index: TaskTreeIndex,
): number {
  let max = ownMap.get(taskId) ?? 0;
  for (const childId of allChildrenOf(taskId, index)) {
    max = Math.max(max, rollupMax(childId, ownMap, index));
  }
  return max;
}

/**
 * Flatten the task forest into display rows, respecting collapsed state, with
 * optional sibling ordering and filtering — the single source of "tree mode"
 * rows for the table.
 *
 *  - `order(ids)`  reorders roots / a node's children (e.g. by recency). Omit
 *    to keep the index's natural (createdAt) order.
 *  - `isMatch(id)` is the filter predicate. A node is INCLUDED when it matches
 *    or any descendant matches, so the hierarchy above a matching task stays
 *    visible; an included node that doesn't itself match is flagged `dimmed`.
 *    Omit to include everything (no dimming).
 *
 * `expanded` is the set of open task IDs (others are collapsed).
 */
export function buildTreeRows(
  tasks: Task[],
  index: TaskTreeIndex,
  expanded: Set<string>,
  opts: {
    order?: (ids: string[]) => string[];
    isMatch?: (id: string) => boolean;
  } = {},
): FlatTreeRow[] {
  const byId = new Map(tasks.map((t) => [t.id, t] as const));
  const order = opts.order ?? ((ids) => ids);
  const isMatch = opts.isMatch ?? (() => true);
  const out: FlatTreeRow[] = [];

  // Memoised "self or any descendant matches" — decides whether a branch is
  // shown at all.
  const cache = new Map<string, boolean>();
  const subtreeMatches = (id: string): boolean => {
    const hit = cache.get(id);
    if (hit !== undefined) return hit;
    let res = isMatch(id);
    if (!res) {
      for (const childId of index.childrenOf.get(id) ?? []) {
        if (subtreeMatches(childId)) {
          res = true;
          break;
        }
      }
    }
    cache.set(id, res);
    return res;
  };

  const walk = (id: string, depth: number) => {
    const task = byId.get(id);
    if (!task) return;
    const visibleChildren = (index.childrenOf.get(id) ?? []).filter(subtreeMatches);
    out.push({
      task,
      depth,
      hasChildren: visibleChildren.length > 0,
      isExpanded: expanded.has(id),
      dimmed: !isMatch(id),
    });
    if (expanded.has(id)) {
      for (const childId of order(visibleChildren)) walk(childId, depth + 1);
    }
  };

  for (const rootId of order(index.rootIds.filter(subtreeMatches))) walk(rootId, 0);
  return out;
}

/**
 * The sibling-ordering callback for the table's "recently worked" sort, as a
 * pure function so the component and its regression test share one source of
 * truth. `recency` is a subtree-recency map (usually the FROZEN snapshot — see
 * `TaskTableView` / docs `relation-graph.md` T3). A task **absent** from the map
 * was created after the snapshot was taken, so it ranks `+∞` and lands at the
 * newest end — the top in the default `desc` order — surfacing as a fresh
 * dynamic without disturbing the frozen positions of the existing rows (T4).
 */
export function makeRecencyOrder(
  recency: Map<string, number>,
  dir: 'asc' | 'desc',
): (ids: string[]) => string[] {
  const mul = dir === 'desc' ? -1 : 1;
  const rank = (id: string) => recency.get(id) ?? Number.MAX_SAFE_INTEGER;
  return (ids) => [...ids].sort((a, b) => mul * (rank(a) - rank(b)));
}
