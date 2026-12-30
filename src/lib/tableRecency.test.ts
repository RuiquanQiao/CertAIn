import { describe, expect, it } from 'vitest';
import { buildTaskTreeIndex, buildTreeRows, makeRecencyOrder, rollupMax } from './taskTree';
import type { Task, TaskRelation } from '@/types/domain';

// Regression tests for the table's "recently worked" order — specifically the
// two bugs from docs/views/principles.md V0 (机器绝不在用户眼皮底下挪东西) and the
// table axioms T3 (frozen snapshot) / T4 (new task to top). The freeze itself
// lives in the component (a ref captured on mount), but the DISPLAYED order is
// produced by these two pure helpers — so feeding them a FROZEN map reproduces
// exactly what the user sees, and pins it against future drift.

const DAY = 86_400_000;
const T0 = 1_700_000_000_000;

function T(id: string, createdAt: number): Task {
  return { id, title: id, status: 'todo', createdAt, updatedAt: createdAt } as Task;
}
function contains(id: string, parent: string, child: string): TaskRelation {
  return { id, fromTaskId: parent, toTaskId: child, type: 'contains', createdAt: T0 };
}

/** Flatten to visible row ids under a given recency map (all rows expanded). */
function orderedIds(
  tasks: Task[],
  index: ReturnType<typeof buildTaskTreeIndex>,
  recency: Map<string, number>,
  dir: 'asc' | 'desc' = 'desc',
): string[] {
  const expanded = new Set(tasks.map((t) => t.id));
  return buildTreeRows(tasks, index, expanded, {
    order: makeRecencyOrder(recency, dir),
  }).map((r) => r.task.id);
}

describe('table recency order — frozen snapshot semantics', () => {
  it('desc lists most-recent first; unworked tasks fall back to createdAt', () => {
    const A = T('A', T0);
    const B = T('B', T0 + DAY);
    const C = T('C', T0 + 2 * DAY);
    const tasks = [A, B, C];
    const index = buildTaskTreeIndex(tasks, []);
    // No time blocks → recency == createdAt for each.
    const recency = new Map([
      ['A', A.createdAt],
      ['B', B.createdAt],
      ['C', C.createdAt],
    ]);
    expect(orderedIds(tasks, index, recency)).toEqual(['C', 'B', 'A']);
  });

  it('BUG 2 — a timer click must NOT reorder under the eyes: the frozen snapshot ignores live recency', () => {
    const A = T('A', T0);
    const B = T('B', T0 + DAY);
    const C = T('C', T0 + 2 * DAY);
    const tasks = [A, B, C];
    const index = buildTaskTreeIndex(tasks, []);

    // Order frozen on entry: newest-created first.
    const frozen = new Map([
      ['A', A.createdAt],
      ['B', B.createdAt],
      ['C', C.createdAt],
    ]);
    // User scrolls down and clicks the timer on A (the oldest, bottom row).
    // LIVE recency would now make A the most-recent of all…
    const live = new Map([
      ['A', T0 + 10 * DAY],
      ['B', B.createdAt],
      ['C', C.createdAt],
    ]);

    // …but the component renders from the FROZEN map, so nothing jumps.
    expect(orderedIds(tasks, index, frozen)).toEqual(['C', 'B', 'A']);
    // Sanity: had it used live data (the old bug), A would have shot to the top.
    expect(orderedIds(tasks, index, live)).toEqual(['A', 'C', 'B']);
  });

  it('BUG 1 — a new task created while a timer runs lands on TOP, above the active family', () => {
    const A = T('A', T0);
    const B = T('B', T0 + DAY);
    const C = T('C', T0 + 2 * DAY);
    // Snapshot taken on entry while a timer runs on C (its open block ≈ now
    // makes C the freshest — no artificial pin needed).
    const frozen = new Map([
      ['A', A.createdAt],
      ['B', B.createdAt],
      ['C', T0 + 10 * DAY],
    ]);
    // User now creates D — absent from the frozen snapshot.
    const D = T('D', T0 + 11 * DAY);
    const tasks = [A, B, C, D];
    const index = buildTaskTreeIndex(tasks, []);

    // D (rank +∞) sits above even the active C — the exact regression that
    // used to drop the new task just below the running task's root.
    expect(orderedIds(tasks, index, frozen)).toEqual(['D', 'C', 'B', 'A']);
  });

  it('recency lifts a whole family: a worked child raises its parent via rollupMax', () => {
    const P = T('P', T0);
    const c1 = T('c1', T0);
    const Q = T('Q', T0 + DAY);
    const tasks = [P, c1, Q];
    const index = buildTaskTreeIndex(tasks, [contains('r1', 'P', 'c1')]);

    // Only the child c1 was worked recently; P itself is old.
    const lastWorked = new Map([
      ['P', P.createdAt],
      ['c1', T0 + 5 * DAY],
      ['Q', Q.createdAt],
    ]);
    const subtree = new Map(tasks.map((t) => [t.id, rollupMax(t.id, lastWorked, index)]));

    // P's whole family outranks Q, and c1 stays nested under P.
    expect(orderedIds(tasks, index, subtree)).toEqual(['P', 'c1', 'Q']);
  });
});
