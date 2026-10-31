import type { Box } from '@/lib/graphLayout';
import type { ChangeOp } from './changeset';
import type { ProposalPlacement } from './placement';

/**
 * What to draw for the agent's pending proposal on the relation graph — the
 * "ghost" overlay (docs/ai-agent.md 4.3.1 + X6, docs/relation-graph.md P4.1).
 *
 * Positions come from `placeProposal` (placement.ts): each ghost is drawn
 * exactly where the task will be once accepted, at the size it will have —
 * new boxes holding their new children, chains in rows. This file only turns
 * that into drawable pieces:
 *  - a dashed card per new task (container or leaf);
 *  - a dashed arrow per proposed `precedes`, on the graph's fixed ports
 *    (predecessor's right middle → successor's left middle);
 *  - a dashed outline round each existing task the proposal changes, and the
 *    size an existing box will grow to when new children go into it.
 *
 * Display only: nothing here is in the graph's layout and no real node moves
 * (P0 / V0).
 */

export interface GhostCard extends Box {
  /** Index of the `createTask` op in the proposal. */
  opIndex: number;
  tempId: string;
  isContainer: boolean;
}

export interface GhostArrow {
  opIndex: number;
  from: { x: number; y: number };
  to: { x: number; y: number };
}

export interface GhostOutline {
  opIndex: number;
  taskId: string;
  box: Box;
}

export interface ProposalLayout {
  cards: GhostCard[];
  arrows: GhostArrow[];
  /** Existing tasks the proposal changes. */
  outlines: GhostOutline[];
  /** Existing boxes that will grow to hold new children: their future size. */
  growth: Array<{ taskId: string; box: Box }>;
  /** Where to centre the camera to see the proposal; null if nothing in it is
   *  drawable on the graph (e.g. only a journal entry). */
  focus: { x: number; y: number } | null;
  /** Everything the proposal draws, as one box — what "show me" fits into
   *  view. Null when nothing is drawable. */
  bounds: Box | null;
}

export function layoutProposal(
  ops: ChangeOp[],
  placement: ProposalPlacement,
  boxOf: (taskId: string) => Box | undefined,
): ProposalLayout {
  const cards: GhostCard[] = [];
  ops.forEach((op, i) => {
    if (op.kind !== 'createTask') return;
    const b = placement.boxes.get(op.tempId);
    if (b) cards.push({ ...b, opIndex: i, tempId: op.tempId });
  });
  // Outer boxes first, so a new container is drawn under its new children.
  cards.sort((a, b) => Number(b.isContainer) - Number(a.isContainer));

  const boxFor = (ref: string): Box | undefined => placement.boxes.get(ref) ?? boxOf(ref);
  const arrows: GhostArrow[] = [];
  const outlines: GhostOutline[] = [];
  ops.forEach((op, i) => {
    if (op.kind === 'linkPrecedes') {
      const a = boxFor(op.fromRef);
      const b = boxFor(op.toRef);
      if (a && b) arrows.push({ opIndex: i, from: { x: a.x + a.w, y: a.y + a.h / 2 }, to: { x: b.x, y: b.y + b.h / 2 } });
    } else if (op.kind === 'updateTask' || (op.kind === 'linkContains' && !placement.boxes.has(op.childRef))) {
      const taskId = op.kind === 'updateTask' ? op.taskId : op.childRef;
      const box = placement.boxes.has(taskId) ? undefined : boxOf(taskId);
      if (box) outlines.push({ opIndex: i, taskId, box });
    }
  });
  const growth = [...placement.grow].map(([taskId, box]) => ({ taskId, box }));

  const first: Box | undefined =
    growth[0]?.box ?? cards.find((c) => c.isContainer) ?? cards[0] ?? outlines[0]?.box;
  const all: Box[] = [...growth.map((g) => g.box), ...cards, ...outlines.map((o) => o.box)];
  const bounds = all.length
    ? (() => {
        const x0 = Math.min(...all.map((b) => b.x));
        const y0 = Math.min(...all.map((b) => b.y));
        const x1 = Math.max(...all.map((b) => b.x + b.w));
        const y1 = Math.max(...all.map((b) => b.y + b.h));
        return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
      })()
    : null;
  return {
    cards,
    arrows,
    outlines,
    growth,
    focus: first ? { x: first.x + first.w / 2, y: first.y + Math.min(first.h, 400) / 2 } : null,
    bounds,
  };
}
