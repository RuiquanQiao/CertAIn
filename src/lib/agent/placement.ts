import type { Task, TaskRelation } from '@/types/domain';
import { buildTaskTreeIndex, type TaskTreeIndex } from '@/lib/taskTree';
import { G, computeLayout, contentOrigin, type Box, type GraphLayout } from '@/lib/graphLayout';
import type { ChangeOp } from './changeset';

/**
 * Where the assistant's new tasks go on the relation graph (docs/ai-agent.md
 * X6): laid out the way the user lays out their own, computed by code — never
 * by the model.
 *
 * - A chain (`precedes` between new siblings) runs left → right in a row, one
 *   column per step; tasks at the same step stack in that column.
 * - Siblings with no order between them stack top to bottom.
 * - Spacing is the user's own: the median gap of the chains and stacks they
 *   already drew (`learnGraphStyle`), falling back to the graph's defaults on
 *   an empty canvas.
 * - New tasks inside an existing box go below its current children — or, when
 *   one of those children comes first (`precedes` into the new group), right
 *   after it on the same row, if that spot is free.
 * - New top-level tasks go to the right of everything; their X is the time
 *   axis's anyway (P3) once they exist, but what's inside them keeps the
 *   arrangement from here.
 *
 * Sizes come from the same `computeLayout` the graph renders with, run on the
 * canvas plus the proposed tasks, so a container's size here is the size it
 * will have. The ghost preview draws these boxes and `applyChangeSet` writes
 * these coordinates: what you approve is what you get. Nothing that exists is
 * moved — only new tasks get positions (P0).
 */

export interface GraphStyle {
  /** Horizontal gap between a task and the one that follows it. */
  hGap: number;
  /** Vertical gap between stacked siblings. */
  vGap: number;
  /** How far down each step of a chain drops (0 = a flat row). */
  stepDy: number;
}

export const DEFAULT_STYLE: GraphStyle = { hGap: G.SIBLING_GAP_X, vGap: G.CHILD_GAP, stepDy: 0 };

function median(xs: number[]): number | undefined {
  if (xs.length === 0) return undefined;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** The spacing the user already uses, read off their canvas. Only siblings
 *  inside boxes count — roots sit on the time axis, not where the user put
 *  them. */
export function learnGraphStyle(
  tasks: Task[],
  relations: TaskRelation[],
  index: TaskTreeIndex,
  layout: GraphLayout,
): GraphStyle {
  const hs: number[] = [];
  const dys: number[] = [];
  for (const r of relations) {
    if (r.type !== 'precedes' || r.railDx === undefined) continue;
    const pf = index.parentOf.get(r.fromTaskId);
    if (!pf || pf !== index.parentOf.get(r.toTaskId)) continue;
    hs.push(r.railDx);
    if (r.railDy !== undefined) dys.push(r.railDy);
  }
  const vs: number[] = [];
  for (const kids of index.childrenOf.values()) {
    const boxes = kids.map((k) => layout.byId.get(k)).filter((n): n is NonNullable<typeof n> => !!n);
    boxes.sort((a, b) => a.y - b.y);
    for (let i = 0; i < boxes.length; i++) {
      const a = boxes[i]!;
      // The nearest box below `a` that shares some of its width.
      const below = boxes
        .slice(i + 1)
        .find((b) => b.y >= a.y + a.h && b.x < a.x + a.w && a.x < b.x + b.w);
      if (below) vs.push(below.y - (a.y + a.h));
    }
  }
  void tasks;
  const h = median(hs.filter((x) => x >= 0));
  const dy = median(dys);
  const v = median(vs);
  return {
    hGap: h === undefined ? DEFAULT_STYLE.hGap : clamp(Math.round(h), 16, 240),
    vGap: v === undefined ? DEFAULT_STYLE.vGap : clamp(Math.round(v), 6, 120),
    stepDy: dy === undefined || Math.abs(dy) < 12 ? 0 : clamp(Math.round(dy), 0, 240),
  };
}

type Size = { w: number; h: number };
type Pos = { x: number; y: number };

/**
 * Arrange one set of siblings, relative to (0, 0). `edges` are `precedes`
 * pairs between members (already lifted to this level). Connected groups go
 * one under another in the order they first appear; inside a group, columns
 * by step (longest path from its starts).
 */
export function arrangeSiblings(
  ids: string[],
  sizeOf: (id: string) => Size,
  edges: Array<[string, string]>,
  style: GraphStyle,
): Map<string, Pos> {
  const out = new Map<string, Pos>();
  const adj = new Map<string, Set<string>>(ids.map((id) => [id, new Set()]));
  const succ = new Map<string, string[]>(ids.map((id) => [id, []]));
  const indeg = new Map<string, number>(ids.map((id) => [id, 0]));
  for (const [a, b] of edges) {
    if (!adj.has(a) || !adj.has(b) || a === b) continue;
    if (succ.get(a)!.includes(b)) continue;
    adj.get(a)!.add(b);
    adj.get(b)!.add(a);
    succ.get(a)!.push(b);
    indeg.set(b, indeg.get(b)! + 1);
  }
  // Step of each member: longest path from a start (cycle-safe: whatever is
  // left in a cycle takes the next step after what was placed).
  const step = new Map<string, number>();
  const deg = new Map(indeg);
  const queue = ids.filter((id) => deg.get(id) === 0);
  for (const id of queue) step.set(id, 0);
  while (queue.length) {
    const cur = queue.shift()!;
    for (const s of succ.get(cur)!) {
      step.set(s, Math.max(step.get(s) ?? 0, step.get(cur)! + 1));
      deg.set(s, deg.get(s)! - 1);
      if (deg.get(s) === 0) queue.push(s);
    }
  }
  for (const id of ids) if (!step.has(id)) step.set(id, 0);

  const seen = new Set<string>();
  let top = 0;
  for (const start of ids) {
    if (seen.has(start)) continue;
    // The connected group `start` belongs to, in proposal order.
    const group: string[] = [];
    const stack = [start];
    seen.add(start);
    while (stack.length) {
      const cur = stack.pop()!;
      group.push(cur);
      for (const n of adj.get(cur)!) if (!seen.has(n)) {
        seen.add(n);
        stack.push(n);
      }
    }
    group.sort((a, b) => ids.indexOf(a) - ids.indexOf(b));
    const cols = new Map<number, string[]>();
    for (const id of group) {
      const k = step.get(id)!;
      if (!cols.has(k)) cols.set(k, []);
      cols.get(k)!.push(id);
    }
    let x = 0;
    let bottom = top;
    for (const k of [...cols.keys()].sort((a, b) => a - b)) {
      const col = cols.get(k)!;
      let y = top + k * style.stepDy;
      let colW = 0;
      for (const id of col) {
        const s = sizeOf(id);
        out.set(id, { x, y });
        y += s.h + style.vGap;
        colW = Math.max(colW, s.w);
      }
      bottom = Math.max(bottom, y - style.vGap);
      x += colW + style.hGap;
    }
    top = bottom + style.vGap;
  }
  return out;
}

export interface ProposalPlacement {
  /** Coordinates to store on each new task (relative to its parent's content
   *  origin; absolute for a new top-level task). */
  coords: Map<string, Pos>;
  /** Widths of the new tasks whose titles need more than the usual one. */
  widths: Map<string, number>;
  /** Absolute box of each new task, as it will render. */
  boxes: Map<string, Box & { isContainer: boolean }>;
  /** Existing boxes that will grow to hold new children: their future size. */
  grow: Map<string, Box>;
}

/**
 * Lay out every task a proposal creates. `measure` gives leaf heights for a
 * list of tasks (the graph's rule: wrapped title, or what was last measured);
 * `widthOf` the width at which a title need not wrap; `titleHeights` are
 * measured container title bars.
 */
export function placeProposal(
  ops: ChangeOp[],
  tasks: Task[],
  relations: TaskRelation[],
  measure: (tasks: Task[]) => Map<string, number>,
  widthOf: (title: string) => number,
  titleHeights?: Map<string, number>,
  style?: GraphStyle,
): ProposalPlacement {
  const creates = ops.filter((o): o is Extract<ChangeOp, { kind: 'createTask' }> => o.kind === 'createTask');
  const coords = new Map<string, Pos>();
  const boxes = new Map<string, Box & { isContainer: boolean }>();
  const grow = new Map<string, Box>();
  const widths = new Map(creates.flatMap((c) => (widthOf(c.title) > G.LEAF_W ? [[c.tempId, widthOf(c.title)] as const] : [])));
  if (creates.length === 0) return { coords, widths, boxes, grow };

  const byId = new Map(tasks.map((t) => [t.id, t] as const));
  const newIds = new Set(creates.map((c) => c.tempId));
  // Parent of each new task: its parentRef, or a linkContains naming it.
  const parentOf = new Map<string, string>();
  for (const c of creates) if (c.parentRef && (byId.has(c.parentRef) || newIds.has(c.parentRef))) parentOf.set(c.tempId, c.parentRef);
  for (const o of ops) {
    if (o.kind === 'linkContains' && newIds.has(o.childRef) && !parentOf.has(o.childRef)) {
      if (byId.has(o.parentRef) || newIds.has(o.parentRef)) parentOf.set(o.childRef, o.parentRef);
    }
  }

  const index = buildTaskTreeIndex(tasks, relations);
  const heights = measure(tasks);
  const layout = computeLayout(tasks, index, heights, titleHeights);
  const st = style ?? learnGraphStyle(tasks, relations, index, layout);

  // Leaf heights for the new tasks, by the same rule as everyone else's.
  const now = Date.now();
  const fakes: Task[] = creates.map((c) => ({ id: c.tempId, title: c.title, status: 'todo', graphW: widths.get(c.tempId), createdAt: now, updatedAt: now }));
  const newHeights = measure(fakes);

  const kidsOf = new Map<string, string[]>();
  for (const c of creates) {
    const p = parentOf.get(c.tempId) ?? '';
    if (!kidsOf.has(p)) kidsOf.set(p, []);
    kidsOf.get(p)!.push(c.tempId);
  }

  // `precedes` between new tasks, and from existing tasks into them, lifted to
  // the level being arranged: an edge counts for siblings A and B when it runs
  // from inside A to inside B.
  const newParent = (id: string) => parentOf.get(id) ?? index.parentOf.get(id);
  const ancestorIn = (id: string, level: Set<string>): string | undefined => {
    for (let cur: string | undefined = id; cur; cur = newParent(cur)) if (level.has(cur)) return cur;
    return undefined;
  };
  const prec: Array<[string, string]> = [];
  for (const o of ops) if (o.kind === 'linkPrecedes') prec.push([o.fromRef, o.toRef]);
  const liftedEdges = (level: Set<string>) => {
    const out: Array<[string, string]> = [];
    for (const [a, b] of prec) {
      const la = ancestorIn(a, level);
      const lb = ancestorIn(b, level);
      if (la && lb && la !== lb) out.push([la, lb]);
    }
    return out;
  };

  // Sizes of new tasks, bottom-up: a new box is the size of what it holds.
  const sizes = new Map<string, Size>();
  const relOf = new Map<string, Pos>();
  const titleH = G.TITLE_H;
  const sizeNew = (id: string): Size => {
    const got = sizes.get(id);
    if (got) return got;
    const kids = kidsOf.get(id) ?? [];
    let s: Size;
    if (kids.length === 0) {
      s = { w: widths.get(id) ?? G.LEAF_W, h: newHeights.get(id) ?? G.LEAF_H };
    } else {
      const pos = arrangeSiblings(kids, sizeNew, liftedEdges(new Set(kids)), st);
      let maxR = 0;
      let maxB = 0;
      for (const k of kids) {
        const p = pos.get(k)!;
        relOf.set(k, p);
        const ks = sizeNew(k);
        maxR = Math.max(maxR, p.x + ks.w);
        maxB = Math.max(maxB, p.y + ks.h);
      }
      s = {
        w: Math.max(widths.get(id) ?? G.LEAF_W, G.PAD + maxR + G.PAD),
        h: Math.max(G.LEAF_H, titleH + G.PAD + maxB + G.PAD + G.FOOTER_H),
      };
    }
    sizes.set(id, s);
    return s;
  };

  // Absolute boxes for a placed new task and everything new inside it.
  const emit = (id: string, abs: Pos) => {
    const s = sizeNew(id);
    const kids = kidsOf.get(id) ?? [];
    boxes.set(id, { x: abs.x, y: abs.y, w: s.w, h: s.h, isContainer: kids.length > 0 });
    const origin = contentOrigin(abs, titleH);
    for (const k of kids) {
      const r = relOf.get(k)!;
      coords.set(k, r);
      emit(k, { x: origin.x + r.x, y: origin.y + r.y });
    }
  };

  // New tasks under EXISTING boxes.
  for (const [parent, kids] of kidsOf) {
    if (parent === '' || newIds.has(parent)) continue;
    const pNode = layout.byId.get(parent);
    if (!pNode) continue;
    const origin = contentOrigin(pNode, titleHeights?.get(parent));
    const existing = (index.childrenOf.get(parent) ?? [])
      .map((k) => layout.byId.get(k))
      .filter((n): n is NonNullable<typeof n> => !!n)
      .map((n) => ({ id: n.task.id, x: n.x - origin.x, y: n.y - origin.y, w: n.w, h: n.h }));
    const level = new Set(kids);
    const pos = arrangeSiblings(kids, sizeNew, liftedEdges(level), st);
    let gw = 0;
    let gh = 0;
    for (const k of kids) {
      const p = pos.get(k)!;
      const s = sizeNew(k);
      gw = Math.max(gw, p.x + s.w);
      gh = Math.max(gh, p.y + s.h);
    }
    // Where the group starts: right after an existing sibling that comes
    // before it, when that spot is free; otherwise under everything.
    let off: Pos | null = null;
    const existingIds = new Set(existing.map((e) => e.id));
    for (const [a, b] of prec) {
      const from = existingIds.has(a) ? a : undefined;
      const into = ancestorIn(b, level);
      if (!from || !into) continue;
      const e = existing.find((x) => x.id === from)!;
      const p = pos.get(into)!;
      const cand = { x: e.x + e.w + st.hGap - p.x, y: e.y - p.y };
      if (cand.x < 0 || cand.y < 0) continue;
      const box = { x: cand.x, y: cand.y, w: gw, h: gh };
      const hits = existing.some((x) => x.x < box.x + box.w && box.x < x.x + x.w && x.y < box.y + box.h && box.y < x.y + x.h);
      if (!hits) {
        off = cand;
        break;
      }
    }
    if (!off) {
      const bottom = existing.reduce((m, e) => Math.max(m, e.y + e.h), 0);
      off = { x: 0, y: existing.length ? bottom + st.vGap : 0 };
    }
    for (const k of kids) {
      const r = { x: off.x + pos.get(k)!.x, y: off.y + pos.get(k)!.y };
      coords.set(k, r);
      emit(k, { x: origin.x + r.x, y: origin.y + r.y });
    }
    // The box grows to wrap its new children (ancestors grow with it; the
    // preview outlines the one that receives them).
    const right = Math.max(...existing.map((e) => e.x + e.w), off.x + gw);
    const bottom = Math.max(...existing.map((e) => e.y + e.h), off.y + gh);
    grow.set(parent, {
      x: pNode.x,
      y: pNode.y,
      w: Math.max(pNode.w, G.PAD + right + G.PAD),
      h: Math.max(pNode.h, (titleHeights?.get(parent) ?? G.TITLE_H) + G.PAD + bottom + G.PAD + G.FOOTER_H),
    });
  }

  // New top-level tasks: to the right of the canvas, arranged like siblings.
  const tops = kidsOf.get('') ?? [];
  if (tops.length) {
    const pos = arrangeSiblings(tops, sizeNew, liftedEdges(new Set(tops)), st);
    const b = layout.bounds;
    const base = { x: b.width > 0 ? b.minX + b.width + 80 : 0, y: b.width > 0 ? b.minY : 0 };
    for (const k of tops) {
      const r = { x: base.x + pos.get(k)!.x, y: base.y + pos.get(k)!.y };
      coords.set(k, r);
      emit(k, r);
    }
  }
  return { coords, widths, boxes, grow };
}

/** The proposal with each new task's place and width filled in. */
export function withPlacement(ops: ChangeOp[], placement: ProposalPlacement): ChangeOp[] {
  return ops.map((o) => {
    if (o.kind !== 'createTask') return o;
    const c = placement.coords.get(o.tempId);
    const w = placement.widths.get(o.tempId);
    return c ? { ...o, graphX: Math.round(c.x), graphY: Math.round(c.y), ...(w ? { graphW: w } : {}) } : o;
  });
}
