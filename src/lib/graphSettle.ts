import { textPx } from '@/lib/typeScale';
import type { Task, TaskRelation, TimeBlock } from '@/types/domain';
import type { TaskTreeIndex } from './taskTree';
import {
  autoSeedPositions,
  boxesOverlap,
  captureRebarVectors,
  computeLayout,
  enforceRebarVectors,
  resolveOverlaps,
  separateGroups,
  G,
} from './graphLayout';
import { computeTimeAxisLayout } from './graphTimeLayout';
import { countWrappedLines, textWidth } from './textMeasure';
import { loadLeafHeightCache } from './graphTitleHeightCache';

/**
 * View-independent graph settle — the SAME rigid re-anchor `TaskGraphView` runs
 * on enter/exit, extracted so it can run the moment data changes regardless of
 * the active view. docs/views/graph.md P4: positions are pre-computed off
 * the critical path, so opening the graph reads settled coords and shows
 * instantly (no in-view compute, no hidden-canvas wait).
 *
 * All inputs are plain data (no DOM), so this is callable from anywhere.
 */

/** The graph's title-measurement font string (matches TaskGraphView.measureFont). */
export function graphMeasureFont(): string {
  const family =
    (typeof document !== 'undefined'
      ? getComputedStyle(document.documentElement).getPropertyValue('--app-font').trim()
      : '') || 'sans-serif';
  return `500 ${textPx('body')}px ${family}`;
}

/** The width at which a title stands on one line (docs/views/graph.md P4.1). */
export const fittedWidth = (title: string, font: string): number =>
  Math.min(G.FIT_MAX_W, Math.max(G.LEAF_W, Math.ceil(textWidth(title, font)) + G.LEAF_CHROME_W + 4));

/**
 * Leaf content heights for the off-view settle, which runs with nothing
 * rendered and so cannot measure anything itself.
 *
 * Two sources, combined with `max`:
 *   - **derived**: a canvas text measurement of the wrapped title against
 *     `G.LEAF_CHROME_W`, the constant standing in for the title row's non-text
 *     chrome. Always available, but only ever as right as that constant.
 *   - **measured**: what the graph last observed on the real DOM, persisted in
 *     `graphTitleHeightCache`. The truth when it exists.
 *
 * `max` rather than "prefer measured" because a title the user has since
 * shortened would leave a stale, too-tall measurement — and because the one
 * thing that must never happen is a box shorter than its text. Erring tall is
 * invisible; erring short spills text out of the box.
 */
export function computeLeafHeights(tasks: Task[], font: string): Map<string, number> {
  const measured = loadLeafHeightCache();
  const map = new Map<string, number>();
  for (const task of tasks) {
    const w = Math.max(G.MIN_W, task.graphW ?? G.LEAF_W);
    const lines = countWrappedLines(task.title ?? '', w - G.LEAF_CHROME_W, font);
    const derived = G.LEAF_H + (lines - 1) * G.LEAF_LINE_H;
    map.set(task.id, Math.max(derived, measured.get(task.id) ?? 0));
  }
  return map;
}

/**
 * Which roots stay put while overlaps are cleared in view. Normally all of them:
 * whole groups have been pulled apart by then. But two goals joined by a line
 * between their CHILDREN are one group, so nothing had moved them apart, and once
 * one grew into the other they stayed on top of each other (2026-12-30). Then only
 * the roots the week line owns are kept, as in the settle below.
 */
export function rootsToPin(tasks: Task[], index: TaskTreeIndex, blocks: TimeBlock[], heights?: Map<string, number>, titleHeights?: Map<string, number>): Set<string> {
  const { byId } = computeLayout(tasks, index, heights, titleHeights);
  const boxes = index.rootIds.flatMap((id) => byId.get(id) ?? []).sort((a, b) => a.x - b.x);
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length && boxes[j]!.x < boxes[i]!.x + boxes[i]!.w; j++)
      if (boxesOverlap(boxes[i]!, boxes[j]!)) return computeTimeAxisLayout(tasks, index, blocks, heights, titleHeights).anchorRoots;
  return new Set(index.rootIds);
}

export interface GraphSettleResult {
  /** Task position diffs vs. what's stored (empty when already settled). */
  writes: Map<string, { graphX: number; graphY: number }>;
  /** Rebar vectors captured for `precedes` relations that have none stored yet
   *  (legacy line / created outside the graph) — persist via
   *  `store.updateRelation`. Produced only on an AT-REST pass (zero position
   *  writes); a shoved box's rebase (way ③) also lands here. Ports are fixed
   *  (always right→left), so only the vector is ever stored. */
  railWrites: Map<string, { railDx: number; railDy: number }>;
}

/**
 * Full settle pipeline, all rigid (docs/views/graph.md P0/P2):
 *
 *   1. `autoSeedPositions` — hand a position to anything that lacks one.
 *   2. `enforceRebarVectors` — a size change since the last settle (title
 *      re-wrap, child added from the table…) moved some ports; translate the
 *      other end of each stored line vector so no line stretched.
 *   3. `computeTimeAxisLayout` — re-pin EVERY root to its time-axis slot
 *      (pure whole-group translation, so step 2's corrections survive).
 *   4. `separateGroups` — pull overlapping envelopes apart (whole-group
 *      vertical translation).
 *   5. Only when steps 1-4 produced ZERO writes (the geometry is at rest and
 *      user-visible): `captureRebarVectors` for lines with no stored vector.
 *
 * Children are never touched. Idempotent: an already-settled layout yields
 * zero writes.
 */
export function settleGraphPositions(
  tasks: Task[],
  index: TaskTreeIndex,
  relations: TaskRelation[],
  blocks: TimeBlock[],
  heights?: Map<string, number>,
  titleHeights?: Map<string, number>,
): GraphSettleResult {
  if (tasks.length === 0) return { writes: new Map(), railWrites: new Map() };

  const apply = (
    base: Task[],
    diff: Map<string, { graphX: number; graphY: number }>,
  ): Task[] =>
    diff.size === 0
      ? base
      : base.map((t) => {
          const f = diff.get(t.id);
          return f ? { ...t, graphX: f.graphX, graphY: f.graphY } : t;
        });

  const afterSeeds = apply(tasks, autoSeedPositions(tasks, index, heights, titleHeights));
  const rebar = enforceRebarVectors(afterSeeds, index, relations, heights, titleHeights);
  const afterRebar = apply(afterSeeds, rebar.positions);
  // Re-pin EVERY root to its time-axis slot (not just missing ones) so past
  // chains stay rigid + week-aligned; children keep their in-container coords.
  const ax = computeTimeAxisLayout(afterRebar, index, blocks, heights, titleHeights);
  const afterAxis = apply(afterRebar, ax.positions);
  const sepFix = separateGroups(afterAxis, index, heights, titleHeights);
  const afterSep = apply(afterAxis, sepFix);
  // Now separate everything `separateGroups` can't: container-internal siblings,
  // AND two ROOTS of one group that overlap (root-level fan-out) — root lines
  // get no more protection than child lines. Pin only the WEEK-ANCHOR roots
  // (their X is week-owned, P3); every other box may be shoved apart, and a
  // shoved box's own line rebases (P0 way ③). This is what makes "no overlap at
  // rest" hold for the WHOLE tree off-view — the P4 no-wait guarantee covers
  // ANY change, at every level, not just the gaps between root envelopes.
  const sib = resolveOverlaps(afterSep, index, ax.anchorRoots, heights, titleHeights, {
    relations,
    deform: 'none',
  });
  // A box that went down inside its group may have made the group taller.
  const shoved = apply(afterSep, sib.positions);
  const cur = sib.positions.size ? apply(shoved, separateGroups(shoved, index, heights, titleHeights)) : shoved;

  const finalPos = new Map(cur.map((t) => [t.id, { x: t.graphX ?? 0, y: t.graphY ?? 0 }] as const));
  const writes = new Map<string, { graphX: number; graphY: number }>();
  for (const t of tasks) {
    const f = finalPos.get(t.id)!;
    // A task with NO stored coord must be written even when its final slot is
    // exactly (0,0) — comparing through `?? 0` once left such a root
    // undefined forever, re-seeded on every pass (2026-07-10 bug).
    if (t.graphX === undefined || t.graphY === undefined || f.x !== t.graphX || f.y !== t.graphY) {
      writes.set(t.id, { graphX: f.x, graphY: f.y });
    }
  }
  // Capture ONLY at rest — this pass wanted to move nothing, so the stored
  // geometry is the settled, user-visible truth. A pass with writes defers
  // capture to the next run (post-refresh), one debounce later.
  const railWrites: GraphSettleResult['railWrites'] =
    writes.size === 0
      ? captureRebarVectors(cur, index, relations, heights, titleHeights)
      : new Map();
  // A sibling shoved aside to clear an overlap had its line rebased (P0 way ③);
  // persist it so the next enforce keeps it clear instead of dragging it back.
  for (const [id, r] of sib.railRebases) railWrites.set(id, r);
  return { writes, railWrites };
}
