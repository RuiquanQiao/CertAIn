import { describe, expect, it } from 'vitest';
import { buildTaskTreeIndex } from './taskTree';
import {
  boxesOverlap,
  captureRebarVectors,
  computeLayout,
  enforceRebarVectors,
  G,
  precedencePorts,
  REBAR_SOFT_CASES,
  resolveOverlaps,
} from './graphLayout';
import { settleGraphPositions } from './graphSettle';
import type { RelationSide, Task, TaskRelation } from '@/types/domain';

// ── Fixtures ────────────────────────────────────────────────────────────────
const NOW = 1_700_000_000_000;
function T(id: string, extra: Partial<Task> = {}): Task {
  return {
    id,
    title: id,
    status: 'todo',
    createdAt: NOW,
    updatedAt: NOW,
    ...extra,
  } as Task;
}
function R(
  id: string,
  from: string,
  to: string,
  type: 'contains' | 'precedes',
  rail?: Partial<TaskRelation>,
): TaskRelation {
  return { id, fromTaskId: from, toTaskId: to, type, createdAt: NOW, ...(rail ?? {}) };
}

/** The port→port vector of one precedes edge under a given task set. Uses the
 *  FULL relation set so containment layout (a container growing to wrap its
 *  children) is reflected in the box geometry — a leaf-only layout would put
 *  the ports in the wrong place. */
function edgeVector(
  tasks: Task[],
  rels: TaskRelation[],
  rel: TaskRelation,
  heights?: Map<string, number>,
): { dx: number; dy: number } {
  const index = buildTaskTreeIndex(tasks, rels);
  const layout = computeLayout(tasks, index, heights);
  const a = layout.byId.get(rel.fromTaskId)!;
  const b = layout.byId.get(rel.toTaskId)!;
  // Ports are always right→left (THE PRECEDENCE PORT LAW).
  const { s, t } = precedencePorts(a, b);
  return { dx: t.x - s.x, dy: t.y - s.y };
}

/**
 * Faithful replay of `commitResize`'s function sequence:
 *   1. capture-on-first-touch — fill uncaptured rails from PRE-op geometry.
 *   2. apply the width change to the resized task.
 *   3. resolveOverlaps(deform:'none') pins the resized root, line-mates follow.
 * Returns the post-commit tasks + the rails as they'd be persisted.
 */
function replayResize(
  tasks: Task[],
  relations: TaskRelation[],
  resizeId: string,
  dW: number,
): { tasks: Task[]; rels: TaskRelation[] } {
  const index = buildTaskTreeIndex(tasks, relations);
  const fill = captureRebarVectors(tasks, index, relations);
  const railRels = relations.map((r) => {
    const v = fill.get(r.id);
    return v ? { ...r, ...v } : r;
  });
  const lay = computeLayout(tasks, index);
  const w0 = lay.byId.get(resizeId)!.w;
  const nextTasks = tasks.map((t) =>
    t.id === resizeId ? { ...t, graphW: w0 + dW } : t,
  );
  const { positions: fixes } = resolveOverlaps(nextTasks, index, resizeId, undefined, undefined, {
    relations: railRels,
    deform: 'none',
  });
  const out = nextTasks.map((t) => {
    const f = fixes.get(t.id);
    return f ? { ...t, graphX: f.graphX, graphY: f.graphY } : t;
  });
  return { tasks: out, rels: railRels };
}

/** Assert every precedes line's vector is unchanged (rigid) between two states. */
function expectRigid(before: Task[], after: Task[], rels: TaskRelation[]) {
  for (const r of rels.filter((x) => x.type === 'precedes')) {
    const v0 = edgeVector(before, rels, r);
    const v1 = edgeVector(after, rels, r);
    expect(
      Math.hypot(v1.dx - v0.dx, v1.dy - v0.dy),
      `edge ${r.id} deformed: (${v0.dx},${v0.dy}) → (${v1.dx},${v1.dy})`,
    ).toBeLessThanOrEqual(1);
  }
}
const xOf = (tasks: Task[], id: string) => tasks.find((t) => t.id === id)!.graphX ?? 0;
const yOf = (tasks: Task[], id: string) => tasks.find((t) => t.id === id)!.graphY ?? 0;

function applyPos(
  tasks: Task[],
  pos: Map<string, { graphX: number; graphY: number }>,
): Task[] {
  return tasks.map((t) => {
    const f = pos.get(t.id);
    return f ? { ...t, graphX: f.graphX, graphY: f.graphY } : t;
  });
}
/** Do two nodes' rendered (absolute) boxes overlap under this task set? */
function overlaps(tasks: Task[], rels: TaskRelation[], a: string, b: string): boolean {
  const index = buildTaskTreeIndex(tasks, rels);
  const layout = computeLayout(tasks, index);
  return boxesOverlap(layout.byId.get(a)!, layout.byId.get(b)!);
}

/** THE core invariant, machine-checked: under `heights`, every CAPTURED precedes
 *  line's rendered port→port vector must still equal its stored rail (P0 — a
 *  rigid line, not one of the 3 sanctioned exceptions, may never drift). Returns
 *  a human-readable list of violations (empty = the graph obeyed the rule). */
function railViolations(
  tasks: Task[],
  rels: TaskRelation[],
  heights?: Map<string, number>,
): string[] {
  const bad: string[] = [];
  for (const r of rels) {
    if (r.type !== 'precedes' || r.railDx === undefined || r.railDy === undefined) continue;
    const v = edgeVector(tasks, rels, r, heights);
    const drift = Math.hypot(v.dx - r.railDx, v.dy - r.railDy);
    if (drift > 1) {
      bad.push(
        `${r.id} ${r.fromTaskId}→${r.toTaskId}: stored (${r.railDx},${r.railDy}) ` +
          `rendered (${Math.round(v.dx)},${Math.round(v.dy)}) drift ${Math.round(drift)}`,
      );
    }
  }
  return bad;
}

/** `commitResize` with a title-re-wrap height change: capture rails under the
 *  PRE-resize heights, apply the new width, resolve under the POST-resize
 *  heights (what `measureHeights` yields once the title re-wraps). */
function replayResizeH(
  tasks: Task[],
  relations: TaskRelation[],
  resizeId: string,
  newW: number,
  hBefore: Map<string, number>,
  hAfter: Map<string, number>,
): { tasks: Task[]; rels: TaskRelation[] } {
  const index = buildTaskTreeIndex(tasks, relations);
  const fill = captureRebarVectors(tasks, index, relations, hBefore);
  const rels = relations.map((r) => {
    const v = fill.get(r.id);
    return v ? { ...r, ...v } : r;
  });
  const nextTasks = tasks.map((t) => (t.id === resizeId ? { ...t, graphW: newW } : t));
  const { positions } = resolveOverlaps(nextTasks, index, resizeId, hAfter, undefined, {
    relations: rels,
    deform: 'none',
  });
  const out = nextTasks.map((t) => {
    const f = positions.get(t.id);
    return f ? { ...t, graphX: f.graphX, graphY: f.graphY } : t;
  });
  return { tasks: out, rels };
}

// ── Tests ─────────────────────────────────────────────────────────────────
describe('rebar: capture-on-first-touch during resize (uncaptured rails)', () => {
  it('linear chain A→B→C: widening A carries B and C by exactly +ΔW', () => {
    const tasks = [
      T('A', { graphX: 0, graphY: 0 }),
      T('B', { graphX: 290, graphY: 0 }),
      T('C', { graphX: 580, graphY: 0 }),
    ];
    const rels = [R('ab', 'A', 'B', 'precedes'), R('bc', 'B', 'C', 'precedes')];
    const before = tasks.map((t) => ({ ...t }));
    const { tasks: after } = replayResize(tasks, rels, 'A', 100);
    expect(xOf(after, 'A')).toBe(0); // pinned
    expect(xOf(after, 'B') - xOf(before, 'B')).toBeCloseTo(100, 5);
    expect(xOf(after, 'C') - xOf(before, 'C')).toBeCloseTo(100, 5);
    expectRigid(before, after, rels);
  });

  it("user's screenshot topology (containers + fan-out) carries the whole downstream", () => {
    const tasks = [
      T('oop', { graphX: 0, graphY: 300 }),
      T('methods', { graphX: 0, graphY: 0 }), // child of oop
      T('exc', { graphX: 500, graphY: 100 }),
      T('gen', { graphX: 450, graphY: 350 }),
      T('util', { graphX: 750, graphY: 300 }),
      T('list', { graphX: 0, graphY: 0 }), // child of util
      T('set', { graphX: 0, graphY: 90 }), // child of util
      T('io', { graphX: 1120, graphY: 350 }),
    ];
    const rels = [
      R('c1', 'oop', 'methods', 'contains'),
      R('c2', 'util', 'list', 'contains'),
      R('c3', 'util', 'set', 'contains'),
      R('p1', 'oop', 'exc', 'precedes'),
      R('p2', 'oop', 'gen', 'precedes'),
      R('p3', 'gen', 'util', 'precedes'),
      R('p4', 'util', 'io', 'precedes'),
    ];
    const before = tasks.map((t) => ({ ...t }));
    const { tasks: after } = replayResize(tasks, rels, 'oop', 100);
    for (const id of ['exc', 'gen', 'util', 'io']) {
      expect(xOf(after, id) - xOf(before, id), `${id} follow`).toBeCloseTo(100, 5);
    }
    expect(xOf(after, 'oop')).toBe(0); // grown container pinned
    expectRigid(before, after, rels);
  });

  it('shrink (negative ΔW) pulls the downstream back by the same amount', () => {
    const tasks = [
      T('A', { graphX: 0, graphY: 0, graphW: 300 }),
      T('B', { graphX: 400, graphY: 0 }),
    ];
    const rels = [R('ab', 'A', 'B', 'precedes')];
    const before = tasks.map((t) => ({ ...t }));
    const { tasks: after } = replayResize(tasks, rels, 'A', -80);
    expect(xOf(after, 'B') - xOf(before, 'B')).toBeCloseTo(-80, 5);
    expectRigid(before, after, rels);
  });
});

describe('rebar: enforcement preserves EXISTING stored vectors (no size change)', () => {
  it('is idempotent when geometry already satisfies the stored vectors', () => {
    const tasks = [
      T('A', { graphX: 0, graphY: 0 }),
      T('B', { graphX: 256, graphY: 0 }),
    ];
    const rels = [R('ab', 'A', 'B', 'precedes', { railDx: 56, railDy: 0 })];
    const index = buildTaskTreeIndex(tasks, rels);
    const out = enforceRebarVectors(tasks, index, rels);
    expect(out.positions.size).toBe(0);
  });

  it('a stored vector wins over the current gap: enforcement restores it', () => {
    // B sits 500 to the right, but the stored rail says the gap should be 56.
    const tasks = [
      T('A', { graphX: 0, graphY: 0 }),
      T('B', { graphX: 700, graphY: 0 }),
    ];
    const rels = [R('ab', 'A', 'B', 'precedes', { railDx: 56, railDy: 0 })];
    const index = buildTaskTreeIndex(tasks, rels);
    const out = enforceRebarVectors(tasks, index, rels, undefined, undefined, {
      pinnedNode: 'A',
    });
    // A pinned, B pulled to A.right + 56 = 200 + 56 = 256.
    expect(out.positions.get('B')?.graphX).toBeCloseTo(256, 5);
  });
});

describe('rebar: mixed DB state (some garbage vectors, some uncaptured)', () => {
  it('after a full reset+recapture the chain is consistent and rigid on resize', () => {
    // Models the user's real DB: it went through the buggy build. Simulate the
    // v12 migration having cleared every rail (all undefined), then a resize —
    // capture-on-first-touch refills from the on-screen geometry and the whole
    // chain follows. (A leftover garbage vector could only survive if migration
    // DIDN'T clear it; this proves the post-migration path is clean.)
    const tasks = [
      T('A', { graphX: 0, graphY: 0 }),
      T('B', { graphX: 260, graphY: 40 }),
      T('C', { graphX: 520, graphY: -30 }),
    ];
    // Rails intentionally ALL undefined (post-migration state).
    const rels = [R('ab', 'A', 'B', 'precedes'), R('bc', 'B', 'C', 'precedes')];
    const before = tasks.map((t) => ({ ...t }));
    const { tasks: after, rels: filled } = replayResize(tasks, rels, 'A', 120);
    // Every rail got captured.
    expect(filled.every((r) => r.type !== 'precedes' || r.railDx !== undefined)).toBe(true);
    expect(xOf(after, 'B') - xOf(before, 'B')).toBeCloseTo(120, 5);
    expect(xOf(after, 'C') - xOf(before, 'C')).toBeCloseTo(120, 5);
    expectRigid(before, after, rels);
  });

  it('an already-captured edge is respected, not re-captured', () => {
    const tasks = [
      T('A', { graphX: 0, graphY: 0 }),
      T('B', { graphX: 256, graphY: 0 }),
      T('C', { graphX: 512, graphY: 0 }),
    ];
    const rels = [
      R('ab', 'A', 'B', 'precedes'), // uncaptured → captured
      R('bc', 'B', 'C', 'precedes', { railDx: 56, railDy: 0 }), // has a vector → untouched
    ];
    const index = buildTaskTreeIndex(tasks, rels);
    const fill = captureRebarVectors(tasks, index, rels);
    expect(fill.has('ab')).toBe(true);
    expect(fill.has('bc')).toBe(false); // never re-capture a vectored line
  });
});

describe('rebar: vertical growth drifts downstream vertically (P0 beats P5)', () => {
  it('growing a predecessor taller shifts a right-side successor down by ΔH/2', () => {
    // A leaf grows taller (graphH). Its right-edge port sits at mid-height, so
    // it moves down by ΔH/2; a successor joined right→left follows by ΔH/2.
    const tasks = [
      T('A', { graphX: 0, graphY: 0 }),
      T('B', { graphX: 260, graphY: 0 }),
    ];
    const rels = [R('ab', 'A', 'B', 'precedes')];
    const index = buildTaskTreeIndex(tasks, rels);
    const fill = captureRebarVectors(tasks, index, rels);
    const railRels = rels.map((r) => ({ ...r, ...(fill.get(r.id) ?? {}) }));
    const h0 = computeLayout(tasks, index).byId.get('A')!.h;
    const grownH = h0 + 80;
    const nextTasks = tasks.map((t) => (t.id === 'A' ? { ...t, graphH: grownH } : t));
    const { positions: fixes } = resolveOverlaps(nextTasks, index, 'A', undefined, undefined, {
      relations: railRels,
      deform: 'none',
    });
    const after = nextTasks.map((t) => {
      const f = fixes.get(t.id);
      return f ? { ...t, graphX: f.graphX, graphY: f.graphY } : t;
    });
    expect(yOf(after, 'B') - yOf(tasks, 'B')).toBeCloseTo(40, 0); // ΔH/2
    expectRigid(tasks, after, rels);
  });
});

describe('rebar: intra-container precedence is rigid too (children follow)', () => {
  // Regression: OOP → Generic are both CHILDREN of one container
  // ("Java Syntax"). Resizing OOP must carry Generic (a sibling) inside the
  // container, keeping the line rigid — the whole reason for this change.
  it('fan-out inside a container: resizing a child carries its sibling successors', () => {
    const tasks = [
      T('java', { graphX: 0, graphY: 0 }), // container
      T('oop', { graphX: 0, graphY: 0, graphW: 180 }), // child
      T('gen', { graphX: 290, graphY: 0, graphW: 180 }), // child (right of oop)
      T('exc', { graphX: 290, graphY: 120, graphW: 180 }), // child (right + below)
    ];
    const rels = [
      R('cj1', 'java', 'oop', 'contains'),
      R('cj2', 'java', 'gen', 'contains'),
      R('cj3', 'java', 'exc', 'contains'),
      R('p1', 'oop', 'gen', 'precedes'),
      R('p2', 'oop', 'exc', 'precedes'),
    ];
    const before = tasks.map((t) => ({ ...t }));
    const { tasks: after } = replayResize(tasks, rels, 'oop', 100);
    // Siblings translate WITHIN the container by +100 in their local X.
    expect(xOf(after, 'gen') - xOf(before, 'gen')).toBeCloseTo(100, 5);
    expect(xOf(after, 'exc') - xOf(before, 'exc')).toBeCloseTo(100, 5);
    expect(xOf(after, 'oop')).toBe(0); // pinned child stays
    expectRigid(before, after, rels);
  });

  it('chain inside a container: OOP→Generic→Util all follow, line rigid', () => {
    const tasks = [
      T('java', { graphX: 0, graphY: 0 }),
      T('oop', { graphX: 0, graphY: 0, graphW: 180 }),
      T('gen', { graphX: 290, graphY: 0, graphW: 180 }),
      T('util', { graphX: 580, graphY: 0, graphW: 180 }),
    ];
    const rels = [
      R('cj1', 'java', 'oop', 'contains'),
      R('cj2', 'java', 'gen', 'contains'),
      R('cj3', 'java', 'util', 'contains'),
      R('p1', 'oop', 'gen', 'precedes'),
      R('p2', 'gen', 'util', 'precedes'),
    ];
    const before = tasks.map((t) => ({ ...t }));
    const { tasks: after } = replayResize(tasks, rels, 'oop', 120);
    expect(xOf(after, 'gen') - xOf(before, 'gen')).toBeCloseTo(120, 5);
    expect(xOf(after, 'util') - xOf(before, 'util')).toBeCloseTo(120, 5);
    expectRigid(before, after, rels);
  });

  it('nested two levels: sub-container child carries its sibling (LCA = sub-container)', () => {
    // root J ⊃ sub-container S ⊃ {oop, gen}. Resizing oop follows gen inside S,
    // and S (then J) grow to wrap — the LCA of oop→gen is S, not the root.
    const tasks = [
      T('J', { graphX: 0, graphY: 0 }),
      T('S', { graphX: 0, graphY: 0 }), // child of J, container
      T('oop', { graphX: 0, graphY: 0, graphW: 180 }), // child of S
      T('gen', { graphX: 290, graphY: 0, graphW: 180 }), // child of S
    ];
    const rels = [
      R('cj', 'J', 'S', 'contains'),
      R('cs1', 'S', 'oop', 'contains'),
      R('cs2', 'S', 'gen', 'contains'),
      R('p1', 'oop', 'gen', 'precedes'),
    ];
    const before = tasks.map((t) => ({ ...t }));
    const { tasks: after } = replayResize(tasks, rels, 'oop', 90);
    expect(xOf(after, 'gen') - xOf(before, 'gen')).toBeCloseTo(90, 5);
    expectRigid(before, after, rels);
  });

  it('captureRebarVectors now captures an intra-container edge', () => {
    const tasks = [
      T('java', { graphX: 0, graphY: 0 }),
      T('oop', { graphX: 0, graphY: 0, graphW: 180 }),
      T('gen', { graphX: 290, graphY: 0, graphW: 180 }),
    ];
    const rels = [
      R('cj1', 'java', 'oop', 'contains'),
      R('cj2', 'java', 'gen', 'contains'),
      R('p1', 'oop', 'gen', 'precedes'),
    ];
    const index = buildTaskTreeIndex(tasks, rels);
    const fill = captureRebarVectors(tasks, index, rels);
    expect(fill.has('p1')).toBe(true); // intra-container edge captured (was skipped before)
  });
});

describe('rebar: settle-style separation clears FAN-OUT sibling overlaps (roots pinned)', () => {
  // The settle runs `resolveOverlaps` with the roots pinned so only container
  // siblings move. Only NON-directly-linked siblings are separable (a direct
  // line is rigid — see the "directly-linked pair is never separated" test). A
  // fan-out — `pred→x` and `pred→y`, with NO x–y line — is the separable case:
  // the shoved sibling's own line rebases (P0 way ③).
  it('a fan-out sibling pair (no direct x–y line) is separated and the shoved line rebased', () => {
    const tasks = [
      T('J', { graphX: 0, graphY: 0 }), // root container
      T('pred', { graphX: 0, graphY: 300, graphW: 180 }),
      T('x', { graphX: 290, graphY: 0, graphW: 180 }),
      T('y', { graphX: 300, graphY: 10, graphW: 180 }), // overlaps x, NO x–y line
    ];
    const rels0 = [
      R('cj1', 'J', 'pred', 'contains'),
      R('cj2', 'J', 'x', 'contains'),
      R('cj3', 'J', 'y', 'contains'),
      R('px', 'pred', 'x', 'precedes'),
      R('py', 'pred', 'y', 'precedes'),
    ];
    const index = buildTaskTreeIndex(tasks, rels0);
    const fill = captureRebarVectors(tasks, index, rels0);
    const rels = rels0.map((r) => ({ ...r, ...(fill.get(r.id) ?? {}) }));
    expect(overlaps(tasks, rels, 'x', 'y')).toBe(true); // precondition

    const { positions, railRebases } = resolveOverlaps(
      tasks,
      index,
      new Set(index.rootIds),
      undefined,
      undefined,
      { relations: rels, deform: 'none' },
    );
    const after = applyPos(tasks, positions);
    expect(overlaps(after, rels, 'x', 'y')).toBe(false); // siblings cleared
    expect(positions.has('J')).toBe(false); // root untouched (week-X safe)
    // Whichever sibling was shoved, its incident line (px or py) rebased.
    expect(railRebases.has('px') || railRebases.has('py')).toBe(true);
  });
});

describe('rebar: separation may bend the shoved box\'s line (P0 way ③)', () => {
  // Regression: `scenic` fans out to two siblings (Murrays, hotel) with
  // NO direct line between them. Growing Murrays overlaps hotel; the separation
  // shoves hotel aside — but the stored `scenic→hotel` vector would drag it back
  // onto Murrays next enforce. Fix: de-overlapping is a sanctioned line
  // deformation — the shoved box's incident lines rebase to the cleared spot.
  it('shoved fan-out sibling gets its line rebased, so it stays clear (durable)', () => {
    const tasks = [
      T('C', { graphX: 0, graphY: 0 }), // container
      T('scenic', { graphX: 0, graphY: 300, graphW: 180 }),
      T('murrays', { graphX: 290, graphY: 0, graphW: 180 }),
      T('hotel', { graphX: 300, graphY: 10, graphW: 180 }), // overlaps murrays
    ];
    const rels = [
      R('cc1', 'C', 'scenic', 'contains'),
      R('cc2', 'C', 'murrays', 'contains'),
      R('cc3', 'C', 'hotel', 'contains'),
      R('ps', 'scenic', 'murrays', 'precedes'),
      R('ph', 'scenic', 'hotel', 'precedes'),
    ];
    const index = buildTaskTreeIndex(tasks, rels);
    // Capture clean vectors from the (murrays-vs-hotel-overlapping) geometry.
    const fill = captureRebarVectors(tasks, index, rels);
    const railRels = rels.map((r) => ({ ...r, ...(fill.get(r.id) ?? {}) }));
    expect(overlaps(tasks, rels, 'murrays', 'hotel')).toBe(true); // precondition

    // Separate, pinning murrays (the box the user is working on).
    const { positions, railRebases } = resolveOverlaps(tasks, index, 'murrays', undefined, undefined, {
      relations: railRels,
      deform: 'none',
    });
    const after = applyPos(tasks, positions);
    expect(overlaps(after, rels, 'murrays', 'hotel')).toBe(false); // shoved clear
    expect(positions.has('hotel')).toBe(true); // hotel moved, not murrays
    expect(positions.has('murrays')).toBe(false);
    expect(railRebases.has('ph')).toBe(true); // scenic→hotel rebased to the new spot
    expect(railRebases.has('ps')).toBe(false); // murrays' own line untouched (rigid)

    // DURABILITY: persist the rebased vector, then run the enforcement that used
    // to drag hotel back — it must now leave hotel where the separation put it.
    const healedRels = railRels.map((r) => ({ ...r, ...(railRebases.get(r.id) ?? {}) }));
    const enforced = enforceRebarVectors(after, index, healedRels, undefined, undefined, {
      pinnedNode: 'murrays',
    });
    const settled = applyPos(after, enforced.positions);
    expect(overlaps(settled, rels, 'murrays', 'hotel')).toBe(false); // stays clear
  });
});

describe('rebar: root lines get no more protection than child lines', () => {
  // The bug: enlarging a child grew its root into ANOTHER root, and it was NOT
  // pushed apart — root-to-root lines had a "same-group roots never separate"
  // skip + group-wide pinning that sibling lines never had. Now root lines and
  // child lines are treated identically: a NON-directly-linked overlapping root
  // (root fan-out) is shoved clear (alone) + its line rebases; a DIRECTLY-linked
  // pair is rigid at every level (see the last test).
  it('a NON-directly-linked overlapping root (root fan-out) is shoved apart + line rebased', () => {
    // S→A and S→B, NO A–B line. B overlaps A. Pin A → B gives way (alone) and
    // its line S→B rebases; A (holds the operated task) and A's line stay put.
    const tasks = [
      T('S', { graphX: 0, graphY: 300, graphW: 200 }),
      T('A', { graphX: 290, graphY: 0, graphW: 200 }),
      T('B', { graphX: 300, graphY: 10, graphW: 200 }), // overlaps A, no A–B line
    ];
    const rels0 = [R('sa', 'S', 'A', 'precedes'), R('sb', 'S', 'B', 'precedes')];
    const index = buildTaskTreeIndex(tasks, rels0);
    const fill = captureRebarVectors(tasks, index, rels0);
    const rels = rels0.map((r) => ({ ...r, ...(fill.get(r.id) ?? {}) }));
    expect(overlaps(tasks, rels, 'A', 'B')).toBe(true); // precondition

    const { positions, railRebases } = resolveOverlaps(tasks, index, 'A', undefined, undefined, {
      relations: rels,
      deform: 'none',
    });
    const after = applyPos(tasks, positions);
    expect(overlaps(after, rels, 'A', 'B')).toBe(false); // shoved clear
    expect(positions.has('B')).toBe(true); // B moved alone
    expect(positions.has('A')).toBe(false); // A (holds the operated task) stayed
    expect(railRebases.has('sb')).toBe(true); // B's line rebased (way ③)
    expect(railRebases.has('sa')).toBe(false); // A's line untouched (rigid)
  });

  it('the OFF-VIEW settle also separates a fan-out root overlap (whole-tree no-overlap)', () => {
    // S→A, S→B, no A–B line, B overlapping A — as if grown from another view.
    // `settleGraphPositions` pins only the week-anchor (S) and shoves B clear.
    const tasks = [
      T('S', { graphX: 0, graphY: 300, graphW: 200 }),
      T('A', { graphX: 290, graphY: 0, graphW: 200 }),
      T('B', { graphX: 300, graphY: 10, graphW: 200 }),
    ];
    const rels = [R('sa', 'S', 'A', 'precedes'), R('sb', 'S', 'B', 'precedes')];
    const index = buildTaskTreeIndex(tasks, rels);
    expect(overlaps(tasks, rels, 'A', 'B')).toBe(true); // precondition

    const { writes } = settleGraphPositions(tasks, index, rels, []);
    const after = tasks.map((t) => {
      const f = writes.get(t.id);
      return f ? { ...t, graphX: f.graphX, graphY: f.graphY } : t;
    });
    expect(overlaps(after, rels, 'A', 'B')).toBe(false); // settled clear off-view
  });

  it('two DIFFERENT-group roots still translate as whole rigid groups (no line bent)', () => {
    // A→B (group 1) and C→D (group 2). Group 2 overlaps group 1. Pinning A must
    // move group 2 as ONE unit — C→D stays rigid (no rebase), only the envelope
    // slides.
    const tasks = [
      T('A', { graphX: 0, graphY: 0, graphW: 200 }),
      T('B', { graphX: 260, graphY: 0, graphW: 200 }),
      T('C', { graphX: 20, graphY: 20, graphW: 200 }), // overlaps A
      T('D', { graphX: 280, graphY: 20, graphW: 200 }),
    ];
    const rels0 = [R('ab', 'A', 'B', 'precedes'), R('cd', 'C', 'D', 'precedes')];
    const index = buildTaskTreeIndex(tasks, rels0);
    const fill = captureRebarVectors(tasks, index, rels0);
    const rels = rels0.map((r) => ({ ...r, ...(fill.get(r.id) ?? {}) }));

    const before = tasks.map((t) => ({ ...t }));
    const { positions, railRebases } = resolveOverlaps(tasks, index, 'A', undefined, undefined, {
      relations: rels,
      deform: 'none',
    });
    const after = applyPos(tasks, positions);
    expect(overlaps(after, rels, 'A', 'C')).toBe(false); // groups pulled apart
    // C and D moved by the SAME delta (whole-group translation) → C→D rigid.
    expect(railRebases.has('cd')).toBe(false);
    expectRigid(before, after, rels);
  });

  it('a DIRECTLY-linked reversed pair is pushed FORWARD, not bent (port law)', () => {
    // Old philosophy (now superseded by the user's positional law): a directly-
    // linked pair was NEVER separated — left overlapping — because the separator
    // could only shove in arbitrary directions and would BEND their line. Under
    // THE PRECEDENCE PORT LAW the line is always right→left (unbendable), so a
    // reversed/overlapping directly-linked pair is corrected the only legal way:
    // the successor is floored FORWARD (successor.left ≥ predecessor.right). No
    // overlap at rest, and the line still leaves right / enters left (not bent).
    const tasks = [
      T('A', { graphX: 0, graphY: 0, graphW: 200 }),
      T('B', { graphX: 40, graphY: 20, graphW: 200 }), // overlaps A, A→B DIRECT, reversed
    ];
    const rels0 = [R('ab', 'A', 'B', 'precedes')];
    const index = buildTaskTreeIndex(tasks, rels0);
    const fill = captureRebarVectors(tasks, index, rels0);
    expect(fill.get('ab')!.railDx).toBeGreaterThanOrEqual(0); // healed forward at capture
    const rels = rels0.map((r) => ({ ...r, ...(fill.get(r.id) ?? {}) }));

    const { positions } = resolveOverlaps(tasks, index, 'A', undefined, undefined, {
      relations: rels,
      deform: 'none',
    });
    const after = applyPos(tasks, positions);
    const lay = computeLayout(after, index);
    const A = lay.byId.get('A')!, B = lay.byId.get('B')!;
    expect(B.x).toBeGreaterThanOrEqual(A.x + A.w - 1); // forward, not reversed
    expect(overlaps(after, rels, 'A', 'B')).toBe(false); // no overlap at rest
  });
});

describe('rebar: chain-in-container resize keeps the chain rigid (user regression)', () => {
  // "Enlarge a MIDDLE chain task; the rightmost hits the parent's right edge,
  // pushes it out, then the edge RETREATS and squeezes the chain — bending its
  // rigid lines." The chain lines are steel; NONE of the 3 non-rigid cases apply.
  it('resize a middle chain member — chain lines stay rigid, container just grows', () => {
    const tasks = [
      T('P', { graphX: 0, graphY: 0 }), // container, auto-grows to fit children
      T('a', { graphX: 0, graphY: 0, graphW: 160 }),
      T('b', { graphX: 220, graphY: 0, graphW: 160 }),
      T('c', { graphX: 440, graphY: 0, graphW: 160 }),
      T('d', { graphX: 660, graphY: 0, graphW: 160 }),
    ];
    const rels = [
      R('pa', 'P', 'a', 'contains'), R('pb', 'P', 'b', 'contains'),
      R('pc', 'P', 'c', 'contains'), R('pd', 'P', 'd', 'contains'),
      R('ab', 'a', 'b', 'precedes'), R('bc', 'b', 'c', 'precedes'), R('cd', 'c', 'd', 'precedes'),
    ];
    const before = tasks.map((t) => ({ ...t }));
    const { tasks: after } = replayResize(tasks, rels, 'b', 200); // widen the MIDDLE
    expect(xOf(after, 'a')).toBe(xOf(before, 'a')); // predecessor of b stays
    expect(xOf(after, 'c') - xOf(before, 'c')).toBeCloseTo(200, 5); // follows +ΔW
    expect(xOf(after, 'd') - xOf(before, 'd')).toBeCloseTo(200, 5);
    expectRigid(before, after, rels); // every chain line unbent
  });

  it('resize that SHRINKS the box (title re-wrap) keeps EVERY chain line rigid', () => {
    // b is a tall 2-line box in a chain a→b→c→d. Widening b re-wraps its title
    // to 1 line → b shrinks; its edge-midpoint ports move UP. Every line must
    // track the moved port (P0). This is the long-title Chapter-9 case.
    const tasks = [
      T('P', { graphX: 0, graphY: 0 }),
      T('a', { graphX: 0, graphY: 40, graphW: 160 }),
      T('b', { graphX: 220, graphY: 0, graphW: 160 }),
      T('c', { graphX: 440, graphY: 40, graphW: 160 }),
      T('d', { graphX: 660, graphY: 40, graphW: 160 }),
    ];
    const rels = [
      R('pa', 'P', 'a', 'contains'), R('pb', 'P', 'b', 'contains'),
      R('pc', 'P', 'c', 'contains'), R('pd', 'P', 'd', 'contains'),
      R('ab', 'a', 'b', 'precedes'), R('bc', 'b', 'c', 'precedes'), R('cd', 'c', 'd', 'precedes'),
    ];
    const hBefore = new Map([['a', 64], ['b', 140], ['c', 64], ['d', 64]]);
    const hAfter = new Map([['a', 64], ['b', 64], ['c', 64], ['d', 64]]); // b shrank
    const { tasks: after, rels: railRels } = replayResizeH(tasks, rels, 'b', 400, hBefore, hAfter);
    expect(railViolations(after, railRels, hAfter)).toEqual([]);
  });

  it('DIAMOND a→b→c + a→c: b goes down out of the line a→c, and the lines it is on are written anew', () => {
    const tasks = [
      T('P', { graphX: 0, graphY: 0 }),
      T('a', { graphX: 0, graphY: 0, graphW: 360 }),
      T('b', { graphX: 420, graphY: 0, graphW: 160 }),
      T('c', { graphX: 640, graphY: 0, graphW: 160 }),
    ];
    const rels = [
      R('pa', 'P', 'a', 'contains'), R('pb', 'P', 'b', 'contains'), R('pc', 'P', 'c', 'contains'),
      R('ab', 'a', 'b', 'precedes'), R('bc', 'b', 'c', 'precedes'), R('ac', 'a', 'c', 'precedes'),
    ];
    const index = buildTaskTreeIndex(tasks, rels);
    const fill = captureRebarVectors(tasks, index, rels);
    const railRels = rels.map((r) => ({ ...r, ...fill.get(r.id) }));
    const { positions, railRebases } = resolveOverlaps(tasks, index, 'a', undefined, undefined, { relations: railRels, deform: 'none' });
    expect([...positions.keys()]).toEqual(['b']);
    expect([...railRebases.keys()].sort()).toEqual(['ab', 'bc']);
    const after = tasks.map((t) => ({ ...t, ...positions.get(t.id) }));
    expect(railViolations(after, railRels.map((r) => ({ ...r, ...railRebases.get(r.id) })))).toEqual([]);
  });

  it('resize middle c2 across a WIDTH SWEEP — chain rigid at every width (live-jump repro)', () => {
    // Reproduces the browser finding: widening the middle task, at some widths a
    // LATER chain member leaps LEFT past its predecessor. Sweep the width and
    // let `railViolations` name the first width that bends a line.
    const mk = (): Task[] => [
      T('P', { graphX: 100, graphY: 120, graphW: 1400 }),
      T('c1', { graphX: 0, graphY: 60, graphW: 180 }),
      T('c2', { graphX: 240, graphY: 0, graphW: 200 }),
      T('c3', { graphX: 700, graphY: 60, graphW: 180 }),
      T('c4', { graphX: 940, graphY: 60, graphW: 180 }),
      T('c5', { graphX: 1180, graphY: 60, graphW: 180 }),
    ];
    const rels = [
      R('pc1', 'P', 'c1', 'contains'), R('pc2', 'P', 'c2', 'contains'), R('pc3', 'P', 'c3', 'contains'),
      R('pc4', 'P', 'c4', 'contains'), R('pc5', 'P', 'c5', 'contains'),
      R('e12', 'c1', 'c2', 'precedes'), R('e23', 'c2', 'c3', 'precedes'),
      R('e34', 'c3', 'c4', 'precedes'), R('e45', 'c4', 'c5', 'precedes'),
    ];
    const heights = new Map([['c1', 64], ['c2', 140], ['c3', 64], ['c4', 64], ['c5', 64]]);
    const index = buildTaskTreeIndex(mk(), rels);
    const fill = captureRebarVectors(mk(), index, rels, heights);
    const railRels = rels.map((r) => ({ ...r, ...(fill.get(r.id) ?? {}) }));
    for (let W = 240; W <= 960; W += 30) {
      const next = mk().map((t) => (t.id === 'c2' ? { ...t, graphW: W } : t));
      const { positions } = resolveOverlaps(next, index, 'c2', heights, undefined, {
        relations: railRels, deform: 'none',
      });
      const after = next.map((t) => {
        const f = positions.get(t.id);
        return f ? { ...t, graphX: f.graphX, graphY: f.graphY } : t;
      });
      expect(railViolations(after, railRels, heights), `width ${W}`).toEqual([]);
    }
  });

  it("a stored to:bottom port is IGNORED — precedence is always right→left, no teleport (real ch9→ch10 bug)", () => {
    // The REAL user regression, extracted from the live DB: in the chapters
    // chain, every edge is right→left EXCEPT Chapter 9 → Chapter 10, whose stored
    // port is from:right, to:BOTTOM. Widening ONLY Chapter 9 made its successor
    // teleport left — Chapters 8 and 10 (right→left) never did. Cause: port
    // resolution toggled the to:bottom port against `fullyRight` under resize.
    // Fix (THE PRECEDENCE PORT LAW): ports are a CONSTANT — always right→left;
    // the stored to:bottom is ignored entirely, so nothing can flip. The
    // successor must never retreat as the middle box widens.
    const side = (from: RelationSide, to: RelationSide) => ({ fromSide: from, toSide: to });
    const h9 = (w: number) => 56 + (Math.max(1, Math.ceil(700 / Math.max(1, w - 66))) - 1) * 20;
    const mk = (w9: number): Task[] => [
      T('P', { graphX: 100, graphY: 100, graphW: 1400 }),
      T('c8', { graphX: 0, graphY: 60, graphW: 200 }),
      T('c9', { graphX: 260, graphY: 0, graphW: w9 }), // tall long title, widening
      T('c10', { graphX: 560, graphY: 60, graphW: 200 }),
      T('c11', { graphX: 820, graphY: 60, graphW: 200 }),
    ];
    const rels = [
      R('p8', 'P', 'c8', 'contains'), R('p9', 'P', 'c9', 'contains'),
      R('p10', 'P', 'c10', 'contains'), R('p11', 'P', 'c11', 'contains'),
      R('e89', 'c8', 'c9', 'precedes', side('right', 'left')),
      R('e910', 'c9', 'c10', 'precedes', side('right', 'bottom')), // ← the quirk
      R('e1011', 'c10', 'c11', 'precedes', side('right', 'left')),
    ];
    const index = buildTaskTreeIndex(mk(300), rels);
    const h0 = new Map([['c8', 56], ['c9', h9(300)], ['c10', 56], ['c11', 56]]);
    const fill = captureRebarVectors(mk(300), index, rels, h0);
    const railRels = rels.map((r) => ({ ...r, ...(fill.get(r.id) ?? {}) }));
    let prevX = -Infinity;
    for (let w9 = 300; w9 <= 1000; w9 += 20) {
      const h = new Map(h0); h.set('c9', h9(w9));
      const next = mk(w9);
      const { positions } = resolveOverlaps(next, index, 'c9', h, undefined, {
        relations: railRels, deform: 'none',
      });
      const after = next.map((t) => {
        const f = positions.get(t.id);
        return f ? { ...t, graphX: f.graphX, graphY: f.graphY } : t;
      });
      const x10 = computeLayout(after, index, h).byId.get('c10')!.x;
      expect(x10, `c10 retreated @ w9=${w9}`).toBeGreaterThanOrEqual(prevX - 1);
      prevX = x10;
    }
  });

  it('chain grows its container into a NEIGHBOUR root — chain stays rigid, neighbour yields', () => {
    // P (container + chain a→b→c) sits left of an unrelated root Q. Widening b
    // grows P rightward into Q. Q must yield; the a→b→c lines must NOT bend.
    const tasks = [
      T('P', { graphX: 0, graphY: 0 }),
      T('a', { graphX: 0, graphY: 0, graphW: 160 }),
      T('b', { graphX: 220, graphY: 0, graphW: 160 }),
      T('c', { graphX: 440, graphY: 0, graphW: 160 }),
      T('Q', { graphX: 700, graphY: 40, graphW: 200 }), // unrelated root, just right of P
    ];
    const rels = [
      R('pa', 'P', 'a', 'contains'), R('pb', 'P', 'b', 'contains'), R('pc', 'P', 'c', 'contains'),
      R('ab', 'a', 'b', 'precedes'), R('bc', 'b', 'c', 'precedes'),
    ];
    const before = tasks.map((t) => ({ ...t }));
    const { tasks: after } = replayResize(tasks, rels, 'b', 200);
    expect(xOf(after, 'c') - xOf(before, 'c')).toBeCloseTo(200, 5); // chain followed
    expectRigid(before, after, rels); // a→b→c never bent
  });

  it('WIDTH SWEEP with title re-wrap: middle resize never flips a port side (no left-jump)', () => {
    // The exact user regression: widen a MIDDLE chain member whose long title
    // re-wraps (so its HEIGHT changes with width, like Chapter 9). At some width
    // the successor's box, still un-shifted in the enforce stable layout, made
    // the resized predecessor's CENTRE drift within |Δy| of it — flipping the
    // auto side-resolution right→left → bottom→top, so the successor teleported
    // LEFT and the container's right edge "retreated". The rail-vector-pinned
    // axis kills the flip. Two independent guards, swept finely:
    //   1) railViolations (now resolves sides from the STORED vector, so a flip
    //      surfaces instead of self-concealing), and
    //   2) NO downstream box may move LEFT as the drag widens monotonically —
    //      a guard that doesn't touch precedenceAnchors at all, so it can't be
    //      fooled by the same side-resolution the bug lived in.
    const wrappedHeight = (width: number): number => {
      const lines = Math.max(1, Math.ceil(600 / Math.max(1, width - G.LEAF_CHROME_W)));
      return G.LEAF_H + (lines - 1) * G.LEAF_LINE_H;
    };
    const mk = (): Task[] => [
      T('P', { graphX: 100, graphY: 120, graphW: 1200 }), // user-set width: slack on the right
      T('a', { graphX: 0, graphY: 60, graphW: 200 }),
      T('b', { graphX: 260, graphY: 0, graphW: 200 }), // middle, long re-wrapping title
      T('c', { graphX: 520, graphY: 60, graphW: 200 }),
      T('d', { graphX: 780, graphY: 60, graphW: 200 }),
      T('e', { graphX: 1040, graphY: 60, graphW: 200 }),
    ];
    const rels = [
      R('pa', 'P', 'a', 'contains'), R('pb', 'P', 'b', 'contains'), R('pc', 'P', 'c', 'contains'),
      R('pd', 'P', 'd', 'contains'), R('pe', 'P', 'e', 'contains'),
      R('ab', 'a', 'b', 'precedes'), R('bc', 'b', 'c', 'precedes'),
      R('cd', 'c', 'd', 'precedes'), R('de', 'd', 'e', 'precedes'),
    ];
    const h0 = new Map<string, number>([
      ['a', 56], ['b', wrappedHeight(200)], ['c', 56], ['d', 56], ['e', 56],
    ]);
    const index = buildTaskTreeIndex(mk(), rels);
    const fill = captureRebarVectors(mk(), index, rels, h0);
    const railRels = rels.map((r) => ({ ...r, ...(fill.get(r.id) ?? {}) }));

    // Sweep FAR past the box's own width (to 1500 = 7.5× a leaf): earlier the
    // fix only pinned the AXIS from the rail, so the DIRECTION still flipped once
    // the widened predecessor's centre crossed the successor's (~W=730) and the
    // bug returned. Both axis and direction now come from the rail, so no width
    // flips a side.
    let prevX: Map<string, number> | null = null;
    for (let W = 200; W <= 1500; W += 10) {
      const h = new Map(h0);
      h.set('b', wrappedHeight(W)); // title re-wraps as it widens (live-path fidelity)
      const next = mk().map((t) => (t.id === 'b' ? { ...t, graphW: W } : t));
      const { positions } = resolveOverlaps(next, index, 'b', h, undefined, {
        relations: railRels, deform: 'none',
      });
      const after = next.map((t) => {
        const f = positions.get(t.id);
        return f ? { ...t, graphX: f.graphX, graphY: f.graphY } : t;
      });
      expect(railViolations(after, railRels, h), `rail @ W=${W}`).toEqual([]);
      const layout = computeLayout(after, index, h);
      const curX = new Map(['a', 'b', 'c', 'd', 'e'].map((id) => [id, layout.byId.get(id)!.x]));
      if (prevX) {
        for (const id of ['c', 'd', 'e']) {
          expect(curX.get(id)!, `${id} retreated left @ W=${W}`).toBeGreaterThanOrEqual(
            prevX.get(id)! - 1,
          );
        }
      }
      prevX = curX;
    }
  });
});

describe('precedence POSITIONAL law: successor.left ≥ predecessor.right', () => {
  // The user's mandate + the last real-DB bug after __graphResetRails: one edge
  // had its successor stored LEFT of its predecessor (reversed arrow, overlap).
  // A capture then froze a railDx < 0. Fix: enforce floors railDx < 0 to a
  // forward gap (successor pushed right, never left of predecessor.right), and
  // capture heals the stored negative. Directly-linked, so the old separator's
  // directLink guard couldn't clear it — this is why it lingered.
  it('a reversed/overlapping directly-linked pair is pushed forward + the rail healed', () => {
    const tasks = [
      T('P', { graphX: 0, graphY: 0 }),
      T('a', { graphX: 300, graphY: 0, graphW: 200 }), // a.right = 500 (local)
      T('b', { graphX: 380, graphY: 20, graphW: 200 }), // b.left = 380 < a.right → reversed+overlap
    ];
    const rels = [
      R('pa', 'P', 'a', 'contains'), R('pb', 'P', 'b', 'contains'),
      R('ab', 'a', 'b', 'precedes'),
    ];
    const index = buildTaskTreeIndex(tasks, rels);
    // capture heals the reversed geometry → a forward gap, not a negative dx.
    const fill = captureRebarVectors(tasks, index, rels);
    expect(fill.get('ab')!.railDx).toBeGreaterThanOrEqual(0);
    const railRels = rels.map((r) => ({ ...r, ...(fill.get(r.id) ?? {}) }));
    expect(overlaps(tasks, railRels, 'a', 'b')).toBe(true); // precondition (stored positions)

    const { positions } = resolveOverlaps(tasks, index, new Set(index.rootIds), undefined, undefined, {
      relations: railRels, deform: 'none',
    });
    const after = applyPos(tasks, positions);
    const lay = computeLayout(after, index);
    const A = lay.byId.get('a')!, B = lay.byId.get('b')!;
    expect(B.x, 'b.left must be ≥ a.right').toBeGreaterThanOrEqual(A.x + A.w - 1); // forward, not reversed
    expect(overlaps(after, railRels, 'a', 'b')).toBe(false); // no overlap
  });

  it('enforce floors a stored NEGATIVE railDx (heals corrupted data without re-reset)', () => {
    const tasks = [
      T('P', { graphX: 0, graphY: 0 }),
      T('a', { graphX: 300, graphY: 0, graphW: 200 }),
      T('b', { graphX: 380, graphY: 0, graphW: 200 }),
    ];
    // A pre-existing corrupted rail: railDx = -120 (successor left of predecessor).
    const rels = [
      R('pa', 'P', 'a', 'contains'), R('pb', 'P', 'b', 'contains'),
      { ...R('ab', 'a', 'b', 'precedes'), railDx: -120, railDy: 0 },
    ];
    const index = buildTaskTreeIndex(tasks, rels);
    const { positions } = enforceRebarVectors(tasks, index, rels, undefined, undefined, {
      pinnedNode: 'a',
    });
    const after = applyPos(tasks, positions);
    const lay = computeLayout(after, index);
    const A = lay.byId.get('a')!, B = lay.byId.get('b')!;
    expect(B.x).toBeGreaterThanOrEqual(A.x + A.w - 1); // floored forward despite the negative store
  });
});

describe('THE REBAR LAW: a line may soften in these cases only', () => {
  // Tripwire: the whole point is that this list is CLOSED. If a future change
  // adds another path that can bend a rigid line, it must consciously come here —
  // it can't slip in silently. The runtime enforcement is `auditRebarVectors`.
  it('REBAR_SOFT_CASES is exactly {user-drag, user-edit-line, shoved-aside, arranged}', () => {
    expect([...REBAR_SOFT_CASES].sort()).toEqual(
      ['arranged', 'shoved-aside', 'user-drag', 'user-edit-line'],
    );
  });
});

describe('rebar: large graph (parallel chains at scale)', () => {
  it('50 independent 4-long chains: resizing each head carries only its own chain, rigidly', () => {
    const tasks: Task[] = [];
    const rels: TaskRelation[] = [];
    const N = 50;
    for (let c = 0; c < N; c++) {
      const y = c * 120;
      for (let i = 0; i < 4; i++) {
        tasks.push(T(`c${c}_${i}`, { graphX: i * 290, graphY: y }));
        if (i > 0) rels.push(R(`e${c}_${i}`, `c${c}_${i - 1}`, `c${c}_${i}`, 'precedes'));
      }
    }
    const before = tasks.map((t) => ({ ...t }));
    // Widen the head of chain 17 by 60.
    const { tasks: after } = replayResize(tasks, rels, 'c17_0', 60);
    // Chain 17's tail members shift +60; a bystander chain does not move.
    expect(xOf(after, 'c17_1') - xOf(before, 'c17_1')).toBeCloseTo(60, 5);
    expect(xOf(after, 'c17_3') - xOf(before, 'c17_3')).toBeCloseTo(60, 5);
    expect(xOf(after, 'c4_2')).toBe(xOf(before, 'c4_2')); // untouched chain
    expectRigid(before, after, rels);
  });
});
