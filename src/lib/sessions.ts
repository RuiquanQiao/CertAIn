import type { Task, TimeBlock } from '@/types/domain';
import type { TaskTreeIndex } from '@/lib/taskTree';

/**
 * Two consecutive blocks belong to the same continuous desk-session when the gap
 * between one ending and the next starting is under this. A task SWITCH closes
 * the old block and opens the new one within a couple of DB round-trips (a few
 * ms); a deliberate Stop → later Start leaves a real human-scale gap. Shared by
 * the timer widget (session mode) and the Time Blocks view (sessions display).
 */
export const SESSION_GAP_MS = 3_000;

export interface Session {
  /** id of the session's first block (stable key). */
  id: string;
  /** Member blocks in chronological order. */
  blocks: TimeBlock[];
  /** First block's start. */
  startedAt: number;
  /** Last block's end (open blocks use the `nowMs` passed in). */
  endedAt: number;
}

/**
 * Group time blocks into continuous sessions: a maximal run of blocks where each
 * starts within `SESSION_GAP_MS` of the previous one ending. Input order doesn't
 * matter (sorted internally). Open blocks (no `endedAt`) extend to `nowMs`.
 */
export function groupIntoSessions(blocks: TimeBlock[], nowMs: number): Session[] {
  const sorted = [...blocks].sort((a, b) => a.startedAt - b.startedAt);
  const sessions: Session[] = [];
  for (const b of sorted) {
    const end = b.endedAt ?? nowMs;
    const last = sessions[sessions.length - 1];
    if (last && b.startedAt - last.endedAt < SESSION_GAP_MS) {
      last.blocks.push(b);
      if (end > last.endedAt) last.endedAt = end;
    } else {
      sessions.push({ id: b.id, blocks: [b], startedAt: b.startedAt, endedAt: end });
    }
  }
  return sessions;
}

// — What a session was actually spent on ————————————————————————————————

/** One worked task under a goal, coloured by its OWN type (a subtask's type can
 *  differ from its goal's) and placed at its real depth in the containment tree. */
export interface SessionTaskRow {
  taskId: string;
  title: string;
  /** Own laps PLUS every worked descendant's — the number matches what the
   *  indentation claims, so a parent row always covers the rows under it. */
  ms: number;
  color: string;
  /** 0 = a direct child of the goal row. Rows arrive depth-first, so rendering
   *  is a flat map with `paddingLeft: depth * n`. */
  depth: number;
}

/** A goal (root task) and the tasks worked under it this session, as a FOREST
 *  flattened depth-first. `totalMs` covers the goal's own direct time plus every
 *  worked descendant. */
export interface SessionGoalGroup {
  goalId: string;
  title: string;
  color: string;
  totalMs: number;
  tasks: SessionTaskRow[];
}

/**
 * Cut every block down to what falls inside `[startMs, endMs)`, dropping the
 * ones that miss the window entirely. Open blocks (no `endedAt`) run to `nowMs`.
 *
 * A window (a day, a third of a day) is not a session: a block can start before
 * it and end after it, and only the overlap belongs to it. Clipping here means
 * every downstream consumer — the totals, the goal → task tree, the lap count —
 * reads the same trimmed blocks, so the tree's numbers always add up to the
 * total the window advertises.
 */
export function clipBlocksToWindow(
  blocks: TimeBlock[],
  startMs: number,
  endMs: number,
  nowMs: number,
): TimeBlock[] {
  const out: TimeBlock[] = [];
  for (const b of blocks) {
    const start = Math.max(startMs, b.startedAt);
    const end = Math.min(endMs, b.endedAt ?? nowMs);
    if (end <= start) continue;
    out.push({ ...b, startedAt: start, endedAt: end });
  }
  return out;
}

/**
 * The same goal → task tree as `sessionGoalBreakdown`, but for an arbitrary
 * wall-clock WINDOW instead of one continuous sitting — a whole day, a third of
 * a day, anything with two edges.
 *
 * It is deliberately a thin wrapper (clip, then delegate) rather than a second
 * algorithm: "what did this stretch of time go into" must be answered by ONE
 * piece of code, or the day card and the session card would drift apart in
 * exactly the way `docs/views/analytics.md` A9 forbids.
 */
export function windowGoalBreakdown(opts: {
  /** Blocks that may overlap the window; clipped to it internally. */
  blocks: TimeBlock[];
  startMs: number;
  endMs: number;
  tasksById: Map<string, Task>;
  index: TaskTreeIndex;
  typeColorOf: (task: Task) => string | undefined;
  nowMs: number;
  deletedLabel: string;
}): SessionGoalGroup[] {
  const { blocks, startMs, endMs, tasksById, index, typeColorOf, nowMs, deletedLabel } = opts;
  const clipped = clipBlocksToWindow(blocks, startMs, endMs, nowMs);
  if (clipped.length === 0) return [];
  return sessionGoalBreakdown(
    { id: `window-${startMs}`, blocks: clipped, startedAt: startMs, endedAt: endMs },
    { tasksById, index, typeColorOf, nowMs, deletedLabel },
  );
}

/** Walk up `parentOf` to the root (a task with no parent) — the task's goal
 *  (X1 目标即任务). `seen` guards against a cyclic `contains` chain. */
function rootIdOf(taskId: string, index: TaskTreeIndex): string {
  let cur = taskId;
  const seen = new Set<string>();
  for (let p = index.parentOf.get(cur); p !== undefined; p = index.parentOf.get(cur)) {
    if (seen.has(cur)) break;
    seen.add(cur);
    cur = p;
  }
  return cur;
}

/**
 * A session's goal → task tree: what this sitting actually went into, rolled up
 * to goals and sorted heaviest-first.
 *
 * Lives here rather than in a view because TWO surfaces render it and they must
 * agree exactly — the Time Blocks session card and the Analytics ranked queue's
 * expanded row. Same colours, same indentation, same numbers; if it ever needs
 * to change, it changes once.
 *
 * ── Why the tasks form a real tree, not one flat list under the goal ──
 *
 * The first version indented every worked task one level under its root goal,
 * which made a five-lap session read as five equal siblings even when four of
 * them were subtasks of the fifth. That throws away exactly the information the
 * card exists to give: whether a sitting was scattered or was really one thing.
 *
 * Nesting follows the same rule the completion block uses (`docs/views/analytics.md`
 * A7): a task hangs under its nearest `contains` ancestor **that was also worked
 * in this same session**. An ancestor nobody touched is SKIPPED rather than
 * drawn as empty scaffolding — the indentation only ever claims a relationship
 * that is really on screen. Every row's `ms` is its subtree total, so a parent's
 * number always covers the rows nested under it.
 *
 * A goal whose ONLY worked task is the goal itself gets an empty `tasks` list:
 * the goal line already shows that time, and repeating it indented would just
 * be a duplicate row.
 */
export function sessionGoalBreakdown(
  session: Session,
  opts: {
    tasksById: Map<string, Task>;
    index: TaskTreeIndex;
    /** A task's type colour; falsy → the dimmed foreground. */
    typeColorOf: (task: Task) => string | undefined;
    /** Clock for still-open blocks. */
    nowMs: number;
    /** Label for a block whose task has since been deleted. */
    deletedLabel: string;
  },
): SessionGoalGroup[] {
  const { tasksById, index, typeColorOf, nowMs, deletedLabel } = opts;
  const ownMs = new Map<string, number>();
  for (const b of session.blocks) {
    const ms = Math.max(0, (b.endedAt ?? nowMs) - b.startedAt);
    ownMs.set(b.taskId, (ownMs.get(b.taskId) ?? 0) + ms);
  }
  const worked = new Set(ownMs.keys());

  /** Nearest ancestor that was ALSO worked this session, or null. */
  const workedParentOf = (taskId: string): string | null => {
    const seen = new Set<string>();
    let cur = index.parentOf.get(taskId);
    while (cur !== undefined && !seen.has(cur)) {
      if (worked.has(cur)) return cur;
      seen.add(cur);
      cur = index.parentOf.get(cur);
    }
    return null;
  };

  // Bucket the worked tasks by goal, and wire up the worked-only forest inside
  // each. The goal itself is the group's header row, never one of its children.
  const goalOf = new Map<string, string>();
  const childrenOf = new Map<string, string[]>();
  const rootsOf = new Map<string, string[]>();
  for (const taskId of worked) {
    const goalId = rootIdOf(taskId, index);
    goalOf.set(taskId, goalId);
    if (taskId === goalId) continue;
    const parent = workedParentOf(taskId);
    if (parent === null || parent === goalId) {
      rootsOf.set(goalId, [...(rootsOf.get(goalId) ?? []), taskId]);
    } else {
      childrenOf.set(parent, [...(childrenOf.get(parent) ?? []), taskId]);
    }
  }

  /** Own time plus every worked descendant's. Memoised — a deep chain would
   *  otherwise re-walk the same subtrees once per ancestor. */
  const subtreeCache = new Map<string, number>();
  const subtreeMs = (taskId: string): number => {
    const hit = subtreeCache.get(taskId);
    if (hit !== undefined) return hit;
    subtreeCache.set(taskId, 0); // cycle guard while recursing
    const total =
      (ownMs.get(taskId) ?? 0) +
      (childrenOf.get(taskId) ?? []).reduce((sum, c) => sum + subtreeMs(c), 0);
    subtreeCache.set(taskId, total);
    return total;
  };

  const rowOf = (taskId: string, depth: number): SessionTaskRow => {
    const task = tasksById.get(taskId);
    return {
      taskId,
      title: task?.title ?? deletedLabel,
      ms: subtreeMs(taskId),
      color: (task ? typeColorOf(task) : undefined) ?? 'var(--color-fg-dim)',
      depth,
    };
  };

  /** Depth-first, heaviest sibling first. */
  const flatten = (ids: string[], depth: number): SessionTaskRow[] =>
    [...ids]
      .sort((a, b) => subtreeMs(b) - subtreeMs(a))
      .flatMap((id) => [rowOf(id, depth), ...flatten(childrenOf.get(id) ?? [], depth + 1)]);

  const goalIds = new Set(goalOf.values());
  return [...goalIds]
    .map((goalId) => {
      const goal = tasksById.get(goalId);
      const roots = rootsOf.get(goalId) ?? [];
      return {
        goalId,
        title: goal?.title ?? deletedLabel,
        color: (goal ? typeColorOf(goal) : undefined) ?? 'var(--color-fg-dim)',
        totalMs:
          (ownMs.get(goalId) ?? 0) + roots.reduce((sum, id) => sum + subtreeMs(id), 0),
        tasks: flatten(roots, 0),
      };
    })
    .sort((a, b) => b.totalMs - a.totalMs);
}
