import type { RelationSide, Task, TaskRelation } from '@/types/domain';
import type { TaskTreeIndex } from './taskTree';

/** Shared visual constants for the relationship-graph canvas. */
export const G = {
  LEAF_W: 200,
  LEAF_H: 56,
  /** Smallest width a node can be resized to. */
  MIN_W: 120,
  /** Line-height of a leaf title (Tailwind leading-5 = 20px). */
  LEAF_LINE_H: 20,
  /** Px available to the title text inside a leaf: LEAF_W − LEAF_CHROME_W. */
  LEAF_TITLE_W: 116,
  /**
   * Non-text chrome around a leaf title (LEAF_W − LEAF_TITLE_W): the box's
   * `px-3` on both sides, the start/stop button, the push/pop button and the
   * gaps between them. Measured against the real DOM at 200px wide.
   *
   * This is a **seed, not a guarantee**. The leaf's height is derived from
   * `countWrappedLines(title, w − LEAF_CHROME_W)`, and a value that runs low
   * builds a box SHORTER than the text it holds — which is how titles came to
   * spill out of their boxes on 2026-08-22, when the push/pop button and the
   * spent/estimate figures were dropped into this row and the constant was left
   * at 66. Since then every leaf ALSO reports itsreal rendered height through a
   * ResizeObserver and the layout takes `max(derived, measured)`, so the
   * invariant "text never leaves its box" no longer depends on this number
   * being right (docs/views/graph.md, P1 推论). Keeping it accurate only
   * saves a frame of correction and avoids reserving height nobody uses.
   *
   * Still: if you change the leaf's title row, re-measure and update this.
   */
  LEAF_CHROME_W: 84,
  /** How wide a task the assistant makes may be, so that its title stays on one
   *  line; a longer title wraps at this width. */
  FIT_MAX_W: 420,
  /** Inner padding of a container box. */
  PAD: 14,
  /**
   * Height a container reserves BELOW its children for its footer line (the
   * spent / estimate figures at the bottom-right).
   *
   * Without it the only space down there is `PAD − border` = 12px, which a
   * 10px line fills edge to edge — the figures then sit jammed against the
   * frame with nowhere to breathe, and any inset at all rides them up over the
   * bottom row of children. Reserving the strip is what lets the footer keep
   * the same 8px inset a leaf's footer has, so the two look alike.
   */
  FOOTER_H: 16,
  /** Container title-bar height. */
  TITLE_H: 32,
  /** Vertical gap used when auto-seeding stacked children. */
  CHILD_GAP: 14,
  /** Horizontal gap when appending a sibling to the right — wide enough to
   *  give a precedence arrow visible length. */
  SIBLING_GAP_X: 56,
  /** Minimum gap kept between sibling boxes when pushing them apart. */
  NODE_GAP: 24,
  /** Spacing used when auto-seeding roots into a grid. */
  ROOT_GAP_X: 90,
  ROOT_GAP_Y: 130,
  GRID_COLS: 4,
} as const;

/**
 * ══════════════════════════════════════════════════════════════════════════
 *  钢筋铁律 · THE REBAR LAW (highest priority — docs/views/graph.md P0)
 * ══════════════════════════════════════════════════════════════════════════
 * A `precedes` line's geometry — its stored vector `railDx/railDy` AND the two
 * ports it resolves to — is USER-OWNED TRUTH and RIGID. It may change in
 * EXACTLY the cases below and NOWHERE else.
 *
 * This rule OUTRANKS every other layout rule. When it collides with another
 * rule, the OTHER rule yields — by translating a whole rigid body — never the
 * line:
 *   · week anchoring (P3)  → moves the WHOLE precedence group so the anchor
 *                            lands on its week line; the group is rigid, so the
 *                            line is untouched. The week COLUMN widens to fit
 *                            the chain (it adapts to the task, never walls it in).
 *   · non-overlap (P1)     → separates only NON-directly-linked boxes; a pair
 *                            joined by a direct line is never pulled apart.
 *   · spacing / growth (P5)→ resolved by rigid translation, not by bending.
 *
 * How the law is ENFORCED in code (mechanical, not aspirational):
 *   1. `enforceRebarVectors` re-establishes every stored vector each pass and
 *      can ONLY translate rigid bodies — it has no operation that stretches a
 *      line.
 *   2. Ports are CONSTANT — always predecessor.right → successor.left (THE
 *      PRECEDENCE PORT LAW, `precedenceAnchors`). No port is ever resolved from
 *      live geometry, so nothing can flip and teleport a follower under resize
 *      (that flip — centre-based axis, or `fullyRight` overriding a stored
 *      `to:bottom` — was the whole "chain leaps left / only Chapter 9 retreats"
 *      family of bugs).
 *   3. `auditRebarVectors` re-checks every captured line each pass on those same
 *      fixed ports and NAMES any drift that is not one of these cases — so a
 *      regression is reported, never silently rendered.
 */
export type RebarSoftCase =
  /** ① The user DRAGS the task (move / drop / reparent). Edges incident to the
   *  dragged subtree are cut during the drag and rebased on commit. */
  | 'user-drag'
  /** ② The user CREATES or DELETES the line (vector captured on connect; gone
   *  on delete). */
  | 'user-edit-line'
  /** ③ A box SHOVED ASIDE to keep two non-parent-child boxes from overlapping
   *  (P0 way ③) rebases ITS OWN incident lines to the cleared spot — otherwise
   *  the next enforce would drag it back onto its neighbour forever. Only boxes
   *  with NO direct line between them are ever shoved. */
  | 'shoved-aside'
  /** ④ The app ARRANGES a box its user has not touched, or sets a stage into its
   *  week (P6): there no vector is stored or held at all; the lines follow from
   *  where the boxes are. */
  | 'arranged';
/** The COMPLETE set of cases in which a rebar line may change. Any code that
 *  moves a box or draws a line must either keep every rigid line's vector
 *  exactly, or be one of these. Enforced by `auditRebarVectors`; any other path is
 *  a bug. */
export const REBAR_SOFT_CASES: readonly RebarSoftCase[] = [
  'user-drag',
  'user-edit-line',
  'shoved-aside',
  'arranged',
] as const;

export interface LaidOutNode {
  task: Task;
  /** Absolute canvas coordinates of the box top-left. */
  x: number;
  y: number;
  w: number;
  h: number;
  isContainer: boolean;
  depth: number;
}

export interface GraphLayout {
  nodes: LaidOutNode[];
  byId: Map<string, LaidOutNode>;
  bounds: { minX: number; minY: number; width: number; height: number };
}


/** Absolute content origin (where children are placed from) of a container box. */
export function contentOrigin(
  node: { x: number; y: number },
  titleH: number = G.TITLE_H,
): { x: number; y: number } {
  return { x: node.x + G.PAD, y: node.y + titleH + G.PAD };
}

/** id → task per task array (arrays are replaced, never mutated, app-wide). */
const byTaskCache = new WeakMap<readonly Task[], Map<string, Task>>();

/**
 * Compute absolute positions + sizes for every task from their stored
 * (relative) graph coordinates. Containers are auto-sized to wrap their
 * children — so dragging a child resizes its ancestor boxes for free.
 */
export function computeLayout(
  tasks: Task[],
  index: TaskTreeIndex,
  heights?: Map<string, number>,
  titleHeights?: Map<string, number>,
  /** Working positions that override each task's stored `graphX/graphY`. The
   *  iterative passes below move boxes in a scratch map and re-lay out after
   *  every round; passing that map here replaces copying all ~1000 tasks per
   *  round (`{ ...t, graphX, graphY }`), which was a third of a resize frame. */
  posOverride?: Map<string, { x: number; y: number }>,
): GraphLayout {
  // The iterative passes re-lay out the SAME task array several times per
  // call; its id → task map is built once per array, not once per layout.
  let byTask = byTaskCache.get(tasks);
  if (!byTask) {
    byTask = new Map(tasks.map((t) => [t.id, t] as const));
    byTaskCache.set(tasks, byTask);
  }
  const sizeCache = new Map<string, { w: number; h: number }>();
  const titleH = (id: string) => titleHeights?.get(id) ?? G.TITLE_H;
  const gx = posOverride
    ? (t?: Task) => (t ? (posOverride.get(t.id)?.x ?? t.graphX ?? 0) : 0)
    : (t?: Task) => t?.graphX ?? 0;
  const gy = posOverride
    ? (t?: Task) => (t ? (posOverride.get(t.id)?.y ?? t.graphY ?? 0) : 0)
    : (t?: Task) => t?.graphY ?? 0;

  const sizeOf = (id: string): { w: number; h: number } => {
    const cached = sizeCache.get(id);
    if (cached) return cached;
    const t = byTask.get(id);
    const kids = index.childrenOf.get(id) ?? [];
    let s: { w: number; h: number };
    if (kids.length === 0) {
      // Leaf: width is the user size (or default). Height is the user size
      // (graphH) but never below the wrapped-title content height, so titles
      // never clip and you can still drag a leaf taller if you want. graphH
      // only ever gets WRITTEN by an actual vertical drag now (see
      // commitResize) — a width-only resize no longer freezes it, which was
      // the real cause of "two 2-line titles, different heights".
      const w = Math.max(G.MIN_W, t?.graphW ?? G.LEAF_W);
      const contentH = heights?.get(id) ?? G.LEAF_H;
      s = { w, h: Math.max(t?.graphH ?? 0, contentH) };
    } else {
      // Container: grows to wrap its children; a user size only acts as a
      // minimum (so it can be enlarged but never shrunk past its content).
      let maxR = 0;
      let maxB = 0;
      for (const k of kids) {
        const ks = sizeOf(k);
        const kt = byTask.get(k);
        maxR = Math.max(maxR, Math.max(0, gx(kt)) + ks.w);
        maxB = Math.max(maxB, Math.max(0, gy(kt)) + ks.h);
      }
      const contentW = Math.max(G.LEAF_W, G.PAD + maxR + G.PAD);
      // …+ FOOTER_H: the strip under the children that the footer line lives in.
      const contentH = Math.max(G.LEAF_H, titleH(id) + G.PAD + maxB + G.PAD + G.FOOTER_H);
      s = { w: Math.max(t?.graphW ?? 0, contentW), h: Math.max(t?.graphH ?? 0, contentH) };
    }
    sizeCache.set(id, s);
    return s;
  };

  const out: LaidOutNode[] = [];
  const place = (id: string, x: number, y: number, depth: number) => {
    const t = byTask.get(id);
    if (!t) return;
    const kids = index.childrenOf.get(id) ?? [];
    const s = sizeOf(id);
    out.push({ task: t, x, y, w: s.w, h: s.h, isContainer: kids.length > 0, depth });
    const ox = x + G.PAD;
    const oy = y + titleH(id) + G.PAD;
    for (const k of kids) {
      const kt = byTask.get(k);
      place(k, ox + Math.max(0, gx(kt)), oy + Math.max(0, gy(kt)), depth + 1);
    }
  };

  for (const rootId of index.rootIds) {
    const t = byTask.get(rootId);
    place(rootId, gx(t), gy(t), 0);
  }

  const byId = new Map(out.map((n) => [n.task.id, n] as const));
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const n of out) {
    minX = Math.min(minX, n.x);
    minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x + n.w);
    maxY = Math.max(maxY, n.y + n.h);
  }
  const bounds = Number.isFinite(minX)
    ? { minX, minY, width: maxX - minX, height: maxY - minY }
    : { minX: 0, minY: 0, width: 0, height: 0 };

  return { nodes: out, byId, bounds };
}

/**
 * Assign positions to tasks that don't have any yet (e.g. created from the
 * table, the new-task bar, or the detail panel — any path outside the graph
 * view). Roots scan the grid for a slot that doesn't collide with already-
 * positioned roots' *real* boxes (so a container grown by its children won't
 * have a new sibling dropped on top of it). Orphan children fall back to
 * resolveChildSlot against real sibling sizes. Returns only the tasks that
 * need a position written.
 */
export function autoSeedPositions(
  tasks: Task[],
  index: TaskTreeIndex,
  heights?: Map<string, number>,
  titleHeights?: Map<string, number>,
): Map<string, { graphX: number; graphY: number }> {
  const byTask = new Map(tasks.map((t) => [t.id, t] as const));
  const seeds = new Map<string, { graphX: number; graphY: number }>();
  // A node counts as positioned if it has a STORED coord OR was seeded
  // earlier in THIS pass — a fresh chain must see its just-seeded siblings,
  // or the precedence-aware branch below never fires for it.
  const has = (id: string) => byTask.get(id)?.graphX !== undefined || seeds.has(id);
  const leafH = (id: string) => heights?.get(id) ?? G.LEAF_H;

  // Lay out the current graph so we know real container sizes — not just LEAF_W/H.
  const layout = computeLayout(tasks, index, heights, titleHeights);

  // ── Roots ──────────────────────────────────────────────────────────────
  // Seed in TOPOLOGICAL order (predecessors first), lifted to roots: a fresh
  // chain then seeds 甲→乙→丙 left-to-right, each member landing beside the
  // sibling seeded just before it. rootIds order is newest-first — for a
  // fresh chain that is topologically BACKWARDS, and it once seeded 丙|乙|甲
  // reversed; the at-rest capture then enshrined the backwards lines as "the
  // rebar" (2026-07-10 bug).
  const rootSuccs = new Map<string, Set<string>>();
  const rootInDeg = new Map<string, number>(index.rootIds.map((r) => [r, 0]));
  for (const [succId, predIds] of index.predecessorsOf) {
    const sr = rootOf(succId, index);
    for (const p of predIds) {
      const pr = rootOf(p, index);
      if (pr === sr || !rootInDeg.has(pr) || !rootInDeg.has(sr)) continue;
      let succs = rootSuccs.get(pr);
      if (!succs) rootSuccs.set(pr, (succs = new Set()));
      if (succs.has(sr)) continue; // several task-level edges lift to one root edge
      succs.add(sr);
      rootInDeg.set(sr, (rootInDeg.get(sr) ?? 0) + 1);
    }
  }
  const topoQueue = index.rootIds.filter((r) => rootInDeg.get(r) === 0);
  const topoRoots: string[] = [];
  const topoSeen = new Set<string>();
  while (topoQueue.length > 0) {
    const cur = topoQueue.shift()!;
    if (topoSeen.has(cur)) continue;
    topoSeen.add(cur);
    topoRoots.push(cur);
    for (const s of rootSuccs.get(cur) ?? []) {
      const d = (rootInDeg.get(s) ?? 0) - 1;
      rootInDeg.set(s, d);
      if (d === 0) topoQueue.push(s);
    }
  }
  for (const r of index.rootIds) if (!topoSeen.has(r)) topoRoots.push(r); // cycle-safe
  const rootsMissing = topoRoots.filter((id) => !has(id));
  const taken: Box[] = index.rootIds
    .filter(has)
    .map((id) => layout.byId.get(id))
    .filter((n): n is NonNullable<typeof n> => !!n)
    .map((n) => ({ x: n.x, y: n.y, w: n.w, h: n.h }));

  for (const id of rootsMissing) {
    const size = { w: G.LEAF_W, h: leafH(id) };
    let slot: { x: number; y: number } | null = null;

    // Precedence-aware seed (makes P3's "predecessor carried left" actually
    // manifest for a fresh node): a new root linked as a PREDECESSOR lands just
    // LEFT of its already-positioned successor; linked as a SUCCESSOR, just
    // RIGHT of its predecessor — so a new `precedes` edge reads left→right
    // instead of the node dropping into an arbitrary grid slot above its
    // counterpart. Only ever positions nodes that have NO coord yet, so it
    // never overrides a stored placement (P0). Overlaps with other groups are
    // sorted afterward by separateGroups; the node and its counterpart share a
    // group so they won't be split.
    const counterpartBox = (tid: string): Box | null => {
      const r = rootOf(tid, index);
      if (r === id || !has(r)) return null; // self / unpositioned → skip
      const n = layout.byId.get(r);
      if (!n) return null;
      // Roots seeded earlier in this pass aren't in `layout` (it reads stored
      // coords) — take their position from the seed, size from the layout.
      const seeded = seeds.get(r);
      return seeded
        ? { x: seeded.graphX, y: seeded.graphY, w: n.w, h: n.h }
        : { x: n.x, y: n.y, w: n.w, h: n.h };
    };
    const succ = (index.successorsOf.get(id) ?? [])
      .map(counterpartBox)
      .filter((b): b is Box => !!b);
    const pred = (index.predecessorsOf.get(id) ?? [])
      .map(counterpartBox)
      .filter((b): b is Box => !!b);
    if (succ.length > 0) {
      const s = succ.reduce((a, b) => (b.x < a.x ? b : a)); // leftmost successor
      slot = { x: s.x - PRECEDES_GAP - size.w, y: s.y };
    } else if (pred.length > 0) {
      const p = pred.reduce((a, b) => (b.x + b.w > a.x + a.w ? b : a)); // rightmost pred
      slot = { x: p.x + p.w + PRECEDES_GAP, y: p.y };
    }

    outer: for (let row = 0; !slot && row < 200; row++) {
      for (let col = 0; col < G.GRID_COLS; col++) {
        const cand: Box = {
          x: col * (G.LEAF_W + G.ROOT_GAP_X),
          y: row * G.ROOT_GAP_Y,
          w: size.w,
          h: size.h,
        };
        if (!taken.some((b) => boxesOverlap(cand, b))) {
          slot = { x: cand.x, y: cand.y };
          break outer;
        }
      }
    }
    if (!slot) {
      // Fallback: stack below everything that's already taken.
      const maxBottom = taken.reduce((m, b) => Math.max(m, b.y + b.h), 0);
      slot = { x: 0, y: maxBottom + G.NODE_GAP };
    }
    seeds.set(id, { graphX: slot.x, graphY: slot.y });
    taken.push({ x: slot.x, y: slot.y, w: size.w, h: size.h });
  }

  // ── Orphan children ────────────────────────────────────────────────────
  for (const [parentId, kids] of index.childrenOf) {
    const missing = kids.filter((k) => !has(k));
    if (missing.length === 0) continue;
    const parentNode = layout.byId.get(parentId);
    const origin = parentNode
      ? contentOrigin(parentNode, titleHeights?.get(parentId))
      : { x: 0, y: 0 };
    const sibs: Box[] = kids
      .filter(has)
      .map((k) => layout.byId.get(k))
      .filter((n): n is NonNullable<typeof n> => !!n)
      .map((n) => ({ x: n.x - origin.x, y: n.y - origin.y, w: n.w, h: n.h }));
    for (const k of missing) {
      const size = { w: G.LEAF_W, h: leafH(k) };
      // Stack new orphan children *below* existing siblings (rather than
      // resolveChildSlot's right-first probe), so creating tasks rapid-fire
      // grows the parent downward — matches the time-axis "vertical first"
      // philosophy applied to roots.
      const maxBottom = sibs.reduce((m, s) => Math.max(m, s.y + s.h), 0);
      const slot = {
        x: 0,
        y: sibs.length === 0 ? 0 : maxBottom + G.CHILD_GAP,
      };
      seeds.set(k, { graphX: slot.x, graphY: slot.y });
      sibs.push({ x: slot.x, y: slot.y, ...size });
    }
  }

  return seeds;
}

/** Topmost (deepest) node whose box contains the world point, ignoring `exclude`. */
export function hitTest(
  nodes: LaidOutNode[],
  wx: number,
  wy: number,
  exclude: Set<string>,
): LaidOutNode | null {
  let best: LaidOutNode | null = null;
  for (const n of nodes) {
    if (exclude.has(n.task.id)) continue;
    if (wx >= n.x && wx <= n.x + n.w && wy >= n.y && wy <= n.y + n.h) {
      if (!best || n.depth > best.depth) best = n;
    }
  }
  return best;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Axis-aligned overlap test. */
export function boxesOverlap(a: Box, b: Box): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

/**
 * Pick a position (in a container's content-local coords) for a newly added
 * child of size `size`, preferring `desired` but never overlapping existing
 * `siblings`. Falls back to appending to the right, then stacking below.
 */
export function resolveChildSlot(
  desired: { x: number; y: number },
  size: { w: number; h: number },
  siblings: Box[],
): { x: number; y: number } {
  const x0 = Math.max(0, desired.x);
  const y0 = Math.max(0, desired.y);
  const want: Box = { x: x0, y: y0, w: size.w, h: size.h };
  if (!siblings.some((s) => boxesOverlap(want, s))) return { x: x0, y: y0 };

  // Append to the right of the rightmost sibling.
  const maxRight = siblings.reduce((m, s) => Math.max(m, s.x + s.w), 0);
  const rightSlot: Box = { x: maxRight + G.SIBLING_GAP_X, y: 0, w: size.w, h: size.h };
  if (!siblings.some((s) => boxesOverlap(rightSlot, s))) return { x: rightSlot.x, y: rightSlot.y };

  // Stack below everything.
  const maxBottom = siblings.reduce((m, s) => Math.max(m, s.y + s.h), 0);
  return { x: 0, y: maxBottom + G.CHILD_GAP };
}

/** Cubic sigmoid bezier between two points, curving along the dominant axis
 *  (|dx| ≥ |dy| → horizontal tangents, else vertical). Only the live
 *  connect-in-progress drag line uses this; established precedence lines route
 *  through `routePrecedence`. */
export function bezierPath(sx: number, sy: number, tx: number, ty: number): string {
  const dx = tx - sx;
  const dy = ty - sy;
  if (Math.abs(dx) >= Math.abs(dy)) {
    const c = Math.max(40, Math.abs(dx) / 2);
    const dir = dx >= 0 ? 1 : -1;
    return `M ${sx} ${sy} C ${sx + dir * c} ${sy}, ${tx - dir * c} ${ty}, ${tx} ${ty}`;
  }
  const c = Math.max(40, Math.abs(dy) / 2);
  const dir = dy >= 0 ? 1 : -1;
  return `M ${sx} ${sy} C ${sx} ${sy + dir * c}, ${tx} ${ty - dir * c}, ${tx} ${ty}`;
}

/** Default horizontal push distance — half a leaf-width — so the right-shoved
 *  mover lands a meaningful distance past the fixed box, not glued to it. */
export const OVERLAP_PUSH_X = G.LEAF_W / 2;
/** Default vertical push distance — one leaf-height — so the down-shoved
 *  mover ends up a full block-of-breathing-room below the fixed box. */
export const OVERLAP_PUSH_Y = G.LEAF_H;
/** Minimum clearance kept between a predecessor's trailing edge and its
 *  successor's leading edge along the precedence direction. Matches
 *  SIBLING_GAP_X so a `precedes` arrow always keeps a visible length: when a
 *  predecessor grows (e.g. gains a subtask, or is resized) its successors are
 *  shoved forward to preserve this gap instead of the arrow shrinking and
 *  bowing to compensate. */
export const PRECEDES_GAP = G.SIBLING_GAP_X;

/**
 * After a drop (or any layout mutation), settle the canvas in two passes per
 * iteration:
 *
 *  0. **Rebar enforcement** (`enforceRebarVectors`, once, when `rebar` is
 *     passed) — every stored line vector must hold under the current box
 *     sizes: a grown/shrunk box moves its edge-midpoint ports, and the boxes
 *     on the other end of its lines follow the ports (rigid translation)
 *     instead of the lines stretching. Only edges incident to the user-held
 *     subtree (`deform: 'anchor-subtree'`) are exempt — deforming those by
 *     dragging is the user's P0 right, rebased on commit.
 *  1. **Precedence spacing** — keep every `precedes` successor at least
 *     `PRECEDES_GAP` past its predecessor along the dominant axis (right if
 *     the successor sits to the right, down if below, etc.). In rebar mode
 *     this acts ONLY on the CUT edges (the ones the user is deforming right
 *     now): all other spacing is vector-locked by Pass 0, and the pushed
 *     successor carries its whole rigid FRAGMENT. Without `rebar` (legacy),
 *     it acts on the edited task's own group, successor-only, as before.
 *  2. **Overlap separation** — pull apart any boxes that still overlap so
 *     nothing overlaps at rest. **A displaced ROOT carries its whole
 *     precedence fragment** (rigid translation): every un-cut precedence
 *     line lives inside one fragment, so moving the fragment as a unit
 *     changes no line, while moving a single member would bend its rebar.
 *     Two roots of the SAME fragment are never separated here (that could
 *     only be done by reshaping a vector-locked line — user's job); two
 *     fragments of the same group joined only by a CUT edge may separate
 *     (that edge is the user's live deformation). P0: the avoidance
 *     algorithm may change a line's shape in exactly two sanctioned cases:
 *     (a) the dragged task's own lines (the user's drag, P0 way ①), and
 *     (b) a box SHOVED ASIDE to honour "non-parent-child boxes don't overlap"
 *     (P0 way ③, 2026-07-12) — de-overlapping a box is allowed to bend the
 *     lines attached to THAT box, else enforcement would just pull it back onto
 *     its neighbour forever. Both are reported as `railRebases` / handled by the
 *     caller's rebase; every OTHER line stays rigid.
 *
 * Both passes honour the same anchor chain: anchored nodes stay put — at the
 * root level the anchor pins its ENTIRE group (moving the group would move
 * the very box the user is holding).
 * Everything else that collides (or crowds a predecessor) gets pushed away.
 *
 * **Push direction is unified**: on the X axis the mover always goes RIGHT
 * past the fixed box; on the Y axis it always goes DOWN past the fixed box.
 * Cascading collisions keep pushing in the same direction. The user-stated
 * rule is "left/right collisions push right, up/down collisions push down,
 * chain reactions follow the same direction".
 *
 * **Which axis, and who is the fixed box?** Both are read from box *edges*,
 * never centres — centres lie once a box grows tall (a box whose top is still
 * higher can have its centre sink below a shorter neighbour's, flipping the
 * push from "down" to "behind"). The pair separates along the axis of *least
 * penetration* (ties → vertical, i.e. push down), so pure height growth is
 * always a downward push and only genuinely side-by-side boxes split sideways.
 * When one box is anchored it is the fixed reference; when neither is, the box
 * on the trailing edge gives way (the lower one for a vertical split, the
 * righter one for a horizontal split). That is what lets a box which merely
 * *grew* (its top/left unchanged) cascade its lower neighbours straight down
 * instead of being shoved behind one that just happened to be created — and
 * iterated — first (rootIds is newest-first and roots stack by activity, so
 * iteration order never tracked vertical order). Width-driven spacing in a
 * precedence chain is Pass 1's job, not this pass's.
 *
 * Used by the MANUAL paths only (drag / drop / resize / detach) — the user is
 * driving, so children may move and either axis may push. The AUTOMATIC layout
 * (mount seed + exit settle) uses `separateGroups` instead, which only ever
 * translates whole precedence groups vertically. Pass a string anchor for the
 * dropped/created node (its chain of ancestors stays put).
 */
export interface OverlapResolution {
  /** Positions that must change so nothing overlaps at rest. */
  positions: Map<string, { graphX: number; graphY: number }>;
  /** Vectors of lines attached to a box the SEPARATION shoved aside — de-
   *  overlapping is a sanctioned line deformation (docs/views/graph.md P0
   *  way ③), so these are rebased to the final geometry and the caller must
   *  persist them (`store.updateRelation`); otherwise the next enforce pass
   *  would drag the box back onto its neighbour. Empty without `rebar` or when
   *  the separation moved nothing. */
  railRebases: Map<string, { railDx: number; railDy: number }>;
  /** The layout of the FINAL positions, when the last round already computed
   *  it (no box moved in it) — the live resize renders this instead of laying
   *  the whole graph out again. Undefined when the iteration cap ended it. */
  finalLayout?: GraphLayout;
}

export function resolveOverlaps(
  tasks: Task[],
  index: TaskTreeIndex,
  anchor: string | Set<string>,
  heights?: Map<string, number>,
  titleHeights?: Map<string, number>,
  rebar?: {
    relations: TaskRelation[];
    /** 'anchor-subtree' (drag/drop/detach): edges incident to the anchor's
     *  subtree are the user's live deformation — cut, not enforced.
     *  'none' (resize / add-child / title growth): a size change deforms no
     *  line; EVERY edge is enforced and neighbours follow the ports. */
    deform: 'anchor-subtree' | 'none';
  },
  gapX: number = OVERLAP_PUSH_X,
  gapY: number = OVERLAP_PUSH_Y,
  maxIter = 60,
): OverlapResolution {
  const pos = new Map<string, { x: number; y: number }>();
  for (const t of tasks) pos.set(t.id, { x: t.graphX ?? 0, y: t.graphY ?? 0 });

  const chain = new Set<string>();
  if (typeof anchor === 'string') {
    chain.add(anchor);
    for (let cur = index.parentOf.get(anchor); cur !== undefined; cur = index.parentOf.get(cur)) {
      chain.add(cur);
    }
  } else {
    for (const id of anchor) chain.add(id);
  }

  // The user-held subtree — edges incident to it are the P0-sanctioned live
  // deformation (only in 'anchor-subtree' mode; a resize deforms nothing).
  let freeSet: Set<string> | undefined;
  if (rebar?.deform === 'anchor-subtree') {
    freeSet = new Set<string>();
    const stack = typeof anchor === 'string' ? [anchor] : [...anchor];
    while (stack.length > 0) {
      const cur = stack.pop()!;
      if (freeSet.has(cur)) continue;
      freeSet.add(cur);
      for (const k of index.childrenOf.get(cur) ?? []) stack.push(k);
    }
  }

  // Root-level rigid bodies (connected components; members of one share the
  // same array instance, so identity compares as "same body"). With `rebar`,
  // cut edges split a group into FRAGMENTS; otherwise bodies = whole groups.
  const comp = rebar ? precedenceFragments(index, freeSet) : precedenceGroups(index);
  /** The user-edited task's own group — legacy Pass 1's scope (no `rebar`). */
  const anchorGroup =
    typeof anchor === 'string' ? (comp.get(rootOf(anchor, index)) ?? null) : null;
  /** A root is pinned when its rigid body contains an anchored task:
   *  translating the body would move the very box the user is holding.
   *  Children pin by chain membership alone (they move within their own
   *  container). */
  const isPinned = (id: string, isRoot: boolean): boolean =>
    isRoot ? (comp.get(id) ?? [id]).some((m) => chain.has(m)) : chain.has(id);

  const groups: string[][] = [index.rootIds, ...[...index.childrenOf].flatMap(([box, kids]) => (arranged(box, index) ? [] : [kids]))];

  // ── Pass 0: rebar enforcement (once) ─────────────────────────────────────
  // A size change moved some ports; translate the other end of every stored
  // vector so no line stretches (docs/views/graph.md P0). The operated
  // node is the propagation pin — its rigid body (at each level) stays under
  // the cursor; intra-container followers translate within their container.
  // (`pos` still equals the stored coords here, so `tasks` is the snapshot.)
  if (rebar) {
    const enforced = enforceRebarVectors(tasks, index, rebar.relations, heights, titleHeights, {
      freeSet,
      pinnedNode: typeof anchor === 'string' ? anchor : undefined,
    });
    for (const [rid, p] of enforced.positions) pos.set(rid, { x: p.graphX, y: p.graphY });
  }
  // Positions right after enforcement (Pass 0): a box that ends elsewhere was
  // SHOVED by the separation passes below — its lines are then rebased (P0 way
  // ③), while a box the enforcement placed keeps its lines rigid.
  const afterEnforce = new Map([...pos].map(([id, p]) => [id, { x: p.x, y: p.y }] as const));

  // Pass 3's own bookkeeping. `freed`: a pinned root it has lowered (pinned in
  // X, by its week) gives way downwards from then on. What cannot be got clear
  // is put back as it was and left: trying again must come to the same.
  const held3 = typeof anchor === 'string' ? chain : new Set<string>();
  const freed = new Set<string>();
  const lowered = new Map<string, number>();
  const leave = new Set<string>();
  const keys = new Map<string, string>();
  let before3: Map<string, { x: number; y: number }> | undefined;
  const isChained = (id: string) => chain.has(id) && !freed.has(id);

  let settledLayout: GraphLayout | undefined;
  for (let iter = 0, last = maxIter; iter < last; iter++) {
    const layout = computeLayout(tasks, index, heights, titleHeights, pos);
    let moved = false;

    // ── Pass 1: precedence spacing ──────────────────────────────────────
    // For every predecessor→successor edge, keep the successor a minimum gap
    // past the predecessor along whichever axis they're laid out on. The
    // predecessor never moves here (it's the reference); the successor slides
    // away to restore the gap. Anchored successors are left alone.
    //
    // Acts ONLY on CROSS-ROOT edges — an edge between two children of the same
    // container is part of that container's internal layout (a rigid body), and
    // nudging one child to "space" it would reshape the container.
    //
    // Rebar mode: ONLY the CUT edges (incident to the user-dragged subtree)
    // are deformable, so only those get gap-kept — and the pushed successor
    // carries its whole rigid fragment (pushing it alone would bend the
    // vector-locked lines behind it). All other spacing is the stored
    // vectors' business (Pass 0), including gaps smaller than PRECEDES_GAP
    // that the user deliberately placed.
    for (const [predId, succs] of index.successorsOf) {
      const P = layout.byId.get(predId);
      if (!P) continue;
      const predRoot = rootOf(predId, index);
      if (rebar === undefined) {
        // Legacy scope: only the edited task's own chain — spacing in
        // unrelated chains is the user's arrangement (P0).
        if (anchorGroup !== null && comp.get(predRoot) !== anchorGroup) continue;
      }
      const pcx = P.x + P.w / 2;
      const pcy = P.y + P.h / 2;
      for (const sId of succs) {
        if (rebar !== undefined) {
          // Rebar mode: skip every edge that is NOT the user's live deformation.
          if (!freeSet || (!freeSet.has(predId) && !freeSet.has(sId))) continue;
        }
        if (chain.has(sId)) continue; // anchored — leave it
        const succRoot = rootOf(sId, index);
        if (succRoot === predRoot) continue; // intra-container — not ours
        const S = layout.byId.get(sId);
        if (!S) continue;
        // Dominant axis + direction from box centres, so the push direction
        // tracks however the user arranged the pair.
        const sepX = S.x + S.w / 2 - pcx;
        const sepY = S.y + S.h / 2 - pcy;
        let dx = 0;
        let dy = 0;
        if (Math.abs(sepX) >= Math.abs(sepY)) {
          if (sepX >= 0) {
            const need = P.x + P.w + PRECEDES_GAP - S.x; // push right
            if (need > 0) dx = need;
          } else {
            const need = P.x - PRECEDES_GAP - (S.x + S.w); // push left
            if (need < 0) dx = need;
          }
        } else if (sepY >= 0) {
          const need = P.y + P.h + PRECEDES_GAP - S.y; // push down
          if (need > 0) dy = need;
        } else {
          const need = P.y - PRECEDES_GAP - (S.y + S.h); // push up
          if (need < 0) dy = need;
        }
        if (dx === 0 && dy === 0) continue;
        if (rebar !== undefined) {
          // Push the successor's whole rigid fragment (roots only).
          const frag = comp.get(succRoot) ?? [succRoot];
          if (frag.includes(predRoot)) continue; // still linked around the cut — over-constrained
          if (isPinned(succRoot, true)) continue; // fragment holds the user's box
          for (const mid of frag) {
            const p = pos.get(mid);
            if (!p) continue;
            pos.set(mid, { x: p.x + dx, y: p.y + dy });
            moved = true;
          }
          continue;
        }
        const p = pos.get(sId)!;
        let nx = p.x + dx;
        let ny = p.y + dy;
        if (index.parentOf.has(sId)) {
          // Child coords are parent-local; never go negative.
          nx = Math.max(0, nx);
          ny = Math.max(0, ny);
        }
        if (nx !== p.x || ny !== p.y) {
          pos.set(sId, { x: nx, y: ny });
          moved = true;
        }
      }
    }
    if (moved) continue; // re-layout before the overlap pass sees the shifts

    // ── Pass 2: overlap separation ──────────────────────────────────────
    for (const group of groups) {
      for (let i = 0; i < group.length; i++) {
        for (let j = i + 1; j < group.length; j++) {
          const ai = group[i]!;
          const bi = group[j]!;
          const A = layout.byId.get(ai);
          const B = layout.byId.get(bi);
          if (!A || !B || !boxesOverlap(A, B)) continue;

          // A DIRECT precedence line makes the pair RIGID: the line owns their
          // relative position and only the user may bend it (①drag ②create/
          // delete — never "the separator shoved a directly-drawn line"). So the
          // separator NEVER pulls a directly-linked pair apart. If the rigid
          // FOLLOW (Pass 0) still left them overlapping (an over-constrained
          // cycle), that's for the audit to name / the user to fix — not for
          // Pass 2 to "fix" by bending their own steel. Only pairs with NO direct
          // line (fan-out siblings/roots, unrelated boxes) are way-③ separable.
          // Root lines and child lines are treated identically here.
          if (
            (index.successorsOf.get(ai)?.includes(bi) ?? false) ||
            (index.successorsOf.get(bi)?.includes(ai) ?? false)
          ) {
            continue;
          }

          const aRoot = !index.parentOf.has(ai);
          const bRoot = !index.parentOf.has(bi);
          // ALL lines are equal (P0): a line joining two ROOTS gets no more
          // protection than one joining two children. So there is NO "same-group
          // roots are never separated" skip — a root that overlaps another is
          // shoved apart just like a sibling, and its own line rebases (way ③).
          // What differs is only HOW the shoved box moves: a child, or a root
          // that shares its group with the fixed box, moves ALONE (its lines
          // rebase); a root in a DIFFERENT group carries its whole rigid group
          // (a pure translation bends no line). `held` (immovable = holds the
          // operated node) matches that: per-node when the box moves alone,
          // group-wide only when it would translate its whole group.
          const sameBody = aRoot && bRoot && comp.get(ai) === comp.get(bi);
          const movesAlone = (isRoot: boolean) => !isRoot || sameBody;
          const held = (id: string, isRoot: boolean): boolean =>
            movesAlone(isRoot) ? isChained(id) : (comp.get(id) ?? [id]).some(isChained);
          const aIn = held(ai, aRoot);
          const bIn = held(bi, bRoot);
          if (aIn && bIn) continue; // both hold the operated node — leave it

          // Separate along the axis of *least penetration*, decided from box
          // EDGES — never centres. Centres lie once a box grows tall: a box
          // whose top is still higher can have its *centre* sink below a
          // shorter neighbour's centre, which used to flip the push from
          // "down" to "behind" (the grown box got shoved past its own lower
          // neighbour). With edges, a box that merely grew taller (its top is
          // unchanged) always wins as the fixed reference and the lower box
          // cascades straight down — width growth is left to Pass 1.
          const penX = Math.min(A.x + A.w, B.x + B.w) - Math.max(A.x, B.x);
          const penY = Math.min(A.y + A.h, B.y + B.h) - Math.max(A.y, B.y);
          // Tie / shallower vertical overlap → push DOWN. Horizontal is only
          // taken when the boxes are genuinely side-by-side (a much shallower
          // horizontal overlap); pure height growth always lands as vertical.
          const vertical = penY <= penX || freed.has(ai) || freed.has(bi);

          // Mover = an anchored box never moves; otherwise the box on the
          // trailing edge gives way (lower one for a vertical split, righter
          // one for a horizontal split), by EDGE position.
          let moverId: string;
          let fixed: LaidOutNode;
          if (aIn || bIn) {
            moverId = aIn ? bi : ai;
            fixed = aIn ? A : B;
          } else if (vertical) {
            if (A.y <= B.y) {
              moverId = bi;
              fixed = A;
            } else {
              moverId = ai;
              fixed = B;
            }
          } else if (A.x <= B.x) {
            moverId = bi;
            fixed = A;
          } else {
            moverId = ai;
            fixed = B;
          }
          const m = layout.byId.get(moverId)!;
          // Push just clear of the fixed box along the chosen axis, always in
          // the positive direction (right on X, down on Y) so cascades flow
          // consistently toward the bottom-right. Clamp to ≥0 so an anchored
          // box that happens to sit on the mover's far side never tugs it
          // back across the fixed box.
          let dx = 0;
          let dy = 0;
          if (vertical) {
            dy = Math.max(0, fixed.y + fixed.h + gapY - m.y);
          } else {
            dx = Math.max(0, fixed.x + fixed.w + gapX - m.x);
          }
          const isChild = index.parentOf.has(moverId);
          // Move the shoved box ALONE (its lines rebase, way ③) — unless it's a
          // root in a DIFFERENT group from the fixed box, which carries its whole
          // rigid group (a translation bends no line).
          const moverSet = movesAlone(!isChild) ? [moverId] : (comp.get(moverId) ?? [moverId]);
          for (const mid of moverSet) {
            const p = pos.get(mid);
            if (!p) continue;
            let nx = p.x + dx;
            let ny = p.y + dy;
            if (isChild) {
              // Child coords are parent-local; never go negative or they'd
              // poke out the top/left of their container.
              nx = Math.max(0, nx);
              ny = Math.max(0, ny);
            }
            if (nx !== p.x || ny !== p.y) {
              pos.set(mid, { x: nx, y: ny });
              moved = true;
            }
          }
        }
      }
    }
    if (moved) continue;

    // ── Pass 3: no line through a task it has nothing to do with ──────────
    // Nothing overlaps any more. A box a line runs through goes down until the
    // line is clear of it; its own lines are re-read below (P0 way ③).
    const crossed = crossedBoxes(layout, index);
    if (before3 === undefined) {
      before3 = new Map(pos);
      // Tried from this very arrangement before, and in vain: not again.
      for (const x of crossed) {
        const key = beside(x.id, layout, index, x);
        keys.set(x.id, key);
        if (inVain.has(key)) leave.add(x.id);
      }
    }
    const down = new Map<string, number>();
    for (const { from, to, id } of crossed) {
      if (leave.has(id) || held3.has(id)) continue;
      const isRoot = !index.parentOf.has(id);
      const body = isRoot && comp.get(id) !== comp.get(rootOf(from, index)) ? (comp.get(id) ?? [id]) : [id];
      if (body.some((m) => held3.has(m))) continue;
      const dy = clearBelow(layout.byId.get(from)!, layout.byId.get(to)!, layout.byId.get(id)!) - layout.byId.get(id)!.y;
      if (dy > 0) for (const m of body) down.set(m, Math.max(down.get(m) ?? 0, dy));
    }
    const stuck = new Set<string>();
    for (const [id, dy] of down) {
      const n = (lowered.get(id) ?? 0) + 1;
      lowered.set(id, n);
      if (n > LOWER_MOST) {
        leave.add(id);
        const key = keys.get(id);
        if (key !== undefined) {
          if (inVain.size > 500) inVain.clear();
          inVain.add(key);
        }
        stuck.add(index.parentOf.get(id) ?? '');
      }
      const p = pos.get(id)!;
      pos.set(id, { x: p.x, y: p.y + dy });
      if (!index.parentOf.has(id)) freed.add(id);
      moved = true;
    }
    // Everything beside it goes back with it: some of that was pushed by it.
    for (const within of stuck)
      for (const id of within ? (index.childrenOf.get(within) ?? []) : index.rootIds) {
        pos.set(id, { ...before3.get(id)! });
        lowered.delete(id);
        freed.delete(id);
      }
    if (moved) last = Math.max(last, Math.min(iter + maxIter, LAST_ROUND));
    if (!moved) {
      settledLayout = layout; // laid out from exactly the final positions
      break;
    }
  }

  const out = new Map<string, { graphX: number; graphY: number }>();
  for (const t of tasks) {
    const p = pos.get(t.id)!;
    if (p.x !== (t.graphX ?? 0) || p.y !== (t.graphY ?? 0)) {
      out.set(t.id, { graphX: p.x, graphY: p.y });
    }
  }

  // Rebase the lines the SEPARATION bent. A box moved by Pass 1/2 (not by the
  // Pass 0 enforcement) has been legitimately shoved aside to clear an overlap
  // (P0 way ③) — re-read the true port→port vector of every line attached to it
  // from the final geometry so the stored vector matches and enforcement won't
  // pull it back. Whole-fragment/whole-group translations leave their internal
  // lines unchanged (same delta both ends), so only a line crossing to a box
  // that DIDN'T move (a pinned neighbour) actually changes.
  const railRebases = new Map<string, { railDx: number; railDy: number }>();
  if (rebar) {
    const movedBySep = new Set<string>();
    for (const [id, p] of pos) {
      const e = afterEnforce.get(id);
      if (!e || Math.abs(p.x - e.x) >= REBAR_EPS || Math.abs(p.y - e.y) >= REBAR_EPS) {
        movedBySep.add(id);
      }
    }
    if (movedBySep.size > 0) {
      const finalLayout = settledLayout ?? computeLayout(tasks, index, heights, titleHeights, pos);
      // A box takes its contents along, and their lines too. Missing those left
      // the old vector stored: the next pass pulled the box back, this one
      // shoved it off again, for ever (2026-12-30).
      const carried = (id: string): boolean => {
        for (let cur: string | undefined = id, n = 0; cur !== undefined && n < 64; cur = index.parentOf.get(cur), n++) if (movedBySep.has(cur)) return true;
        return false;
      };
      for (const rel of rebar.relations) {
        if (rel.type !== 'precedes') continue;
        if (!carried(rel.fromTaskId) && !carried(rel.toTaskId)) continue;
        const a = finalLayout.byId.get(rel.fromTaskId);
        const b = finalLayout.byId.get(rel.toTaskId);
        if (!a || !b) continue;
        const { s, t } = precedencePorts(a, b);
        const railDx = t.x - s.x;
        const railDy = t.y - s.y;
        if (
          rel.railDx === undefined ||
          rel.railDy === undefined ||
          Math.abs(railDx - rel.railDx) >= REBAR_EPS ||
          Math.abs(railDy - rel.railDy) >= REBAR_EPS
        ) {
          railRebases.set(rel.id, { railDx, railDy });
        }
      }
    }
  }
  return { positions: out, railRebases, finalLayout: settledLayout };
}

export interface AlignGuide {
  /** 'x' → vertical line at world x=pos; 'y' → horizontal line at world y=pos. */
  axis: 'x' | 'y';
  pos: number;
  /** Line extent along the cross axis (y-range for vertical, x-range for horizontal). */
  start: number;
  end: number;
}

/**
 * Figma-style smart alignment. Given the dragged box, the boxes to align
 * against, and a world-space snap threshold, returns the offset that pulls the
 * dragged box onto the nearest matching line (per axis, independently) plus the
 * guide lines to draw at every line it ends up sharing.
 *
 * Each box contributes three reference lines per axis — the two edges and the
 * center — so a guide can form from any left/center/right (or top/middle/
 * bottom) pairing, including edge-to-edge matches between different boxes.
 */
export function computeAlignment(
  dragged: Box,
  others: Box[],
  threshold: number,
): { dx: number; dy: number; guides: AlignGuide[] } {
  // Runs on every pointermove of a node drag against every other box (~1000),
  // so the reference lines are read in place (`line`) instead of building a
  // little array per box per pass — that was ~9k allocations a move.
  const line = (b: Box, axis: 'x' | 'y', i: number): number =>
    axis === 'x' ? b.x + (b.w * i) / 2 : b.y + (b.h * i) / 2;
  const xLines = (b: Box) => [b.x, b.x + b.w / 2, b.x + b.w];
  const yLines = (b: Box) => [b.y, b.y + b.h / 2, b.y + b.h];

  const nearest = (drag: number[], axis: 'x' | 'y'): number => {
    let best = 0;
    let bestAbs = threshold + 1;
    for (const o of others) {
      for (let i = 0; i < 3; i++) {
        const ol = line(o, axis, i);
        for (const dl of drag) {
          const d = ol - dl;
          const a = Math.abs(d);
          if (a <= threshold && a < bestAbs) {
            bestAbs = a;
            best = d;
          }
        }
      }
    }
    return best;
  };

  const dx = nearest(xLines(dragged), 'x');
  const dy = nearest(yLines(dragged), 'y');
  const snapped: Box = { x: dragged.x + dx, y: dragged.y + dy, w: dragged.w, h: dragged.h };

  const EPS = 0.5;
  const guides: AlignGuide[] = [];
  const collect = (
    axis: 'x' | 'y',
    dragLines: number[],
    lo: (b: Box) => number,
    hi: (b: Box) => number,
  ) => {
    const merged = new Map<number, { lo: number; hi: number }>();
    for (const dl of dragLines) {
      for (const o of others) {
        for (let i = 0; i < 3; i++) {
          const ol = line(o, axis, i);
          if (Math.abs(ol - dl) >= EPS) continue;
          const key = Math.round(ol);
          const span = merged.get(key) ?? { lo: lo(snapped), hi: hi(snapped) };
          span.lo = Math.min(span.lo, lo(o));
          span.hi = Math.max(span.hi, hi(o));
          merged.set(key, span);
        }
      }
    }
    for (const [pos, span] of merged) guides.push({ axis, pos, start: span.lo, end: span.hi });
  };

  collect('x', xLines(snapped), (b) => b.y, (b) => b.y + b.h);
  collect('y', yLines(snapped), (b) => b.x, (b) => b.x + b.w);

  return { dx, dy, guides };
}

// ── Precedence arrow routing ────────────────────────────────────────────────
// A precedence arrow should leave/enter a box perpendicular to a chosen edge
// (Obsidian-Canvas style) and, above all, **not slice through unrelated task
// boxes**. The router below picks the source/target edges and draws the cubic;
// when the user dragged from a specific port we honour that exact edge, and we
// always prefer the anchor pair whose curve crosses the fewest obstacles.

const SIDE_OUT: Record<RelationSide, { x: number; y: number }> = {
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
  top: { x: 0, y: -1 },
  bottom: { x: 0, y: 1 },
};

function sideAnchor(b: Box, s: RelationSide): { x: number; y: number } {
  switch (s) {
    case 'left':
      return { x: b.x, y: b.y + b.h / 2 };
    case 'right':
      return { x: b.x + b.w, y: b.y + b.h / 2 };
    case 'top':
      return { x: b.x + b.w / 2, y: b.y };
    case 'bottom':
      return { x: b.x + b.w / 2, y: b.y + b.h };
  }
}

/** Nearest edge of `b` to world point `p` — used to capture the side a user
 *  dropped a connection on. */
export function nearestSide(b: Box, p: { x: number; y: number }): RelationSide {
  const d = {
    left: Math.abs(p.x - b.x),
    right: Math.abs(p.x - (b.x + b.w)),
    top: Math.abs(p.y - b.y),
    bottom: Math.abs(p.y - (b.y + b.h)),
  } as const;
  let best: RelationSide = 'right';
  let bestV = Infinity;
  for (const s of ['left', 'right', 'top', 'bottom'] as const) {
    if (d[s] < bestV) {
      bestV = d[s];
      best = s;
    }
  }
  return best;
}

/** Cap on the perpendicular-tangent length so far-apart boxes get a clean
 *  sigmoid instead of a giant arc that sweeps across the whole canvas. */
const ARROW_CTRL_MAX = 200;

/**
 * Source/target ports + cubic control points for a precedence arrow a→b.
 *
 * ⚖️ THE PRECEDENCE PORT LAW (docs/views/graph.md P1, user-mandated
 * 2026-07-13): a precedence line ALWAYS leaves the predecessor's RIGHT-edge
 * midpoint and enters the successor's LEFT-edge midpoint — no other ports, ever.
 * Stored `fromSide`/`toSide` and the rail vector do NOT choose the side (that
 * whole "which port" machinery is gone — it was the source of the resize
 * teleport where a `to:bottom` port toggled against `fullyRight`). The partner
 * rule — the successor's left edge may never sit left of the predecessor's right
 * edge — is kept POSITIONALLY by the layout (spacing / enforcement), not here.
 */
function precedenceAnchors(a: Box, b: Box) {
  const sSide: RelationSide = 'right';
  const tSide: RelationSide = 'left';
  const s = sideAnchor(a, sSide);
  const t = sideAnchor(b, tSide);
  const dist = Math.hypot(t.x - s.x, t.y - s.y);
  // Horizontal-tangent control length, clamped to half the horizontal gap so the
  // right→left sigmoid never doubles back (stays a function of x). Near-zero gap
  // → a short cane; far apart → capped so no giant arc.
  const c = Math.max(1, Math.min(ARROW_CTRL_MAX, Math.max(36, dist * 0.4), Math.abs(t.x - s.x) / 2));
  const c1 = { x: s.x + SIDE_OUT[sSide].x * c, y: s.y + SIDE_OUT[sSide].y * c };
  const c2 = { x: t.x + SIDE_OUT[tSide].x * c, y: t.y + SIDE_OUT[tSide].y * c };
  return { sSide, tSide, s, c1, c2, t };
}

/**
 * Draw a precedence arrow from box `a` to box `b`: always predecessor.right →
 * successor.left (THE PRECEDENCE PORT LAW), a direct perpendicular cubic. The
 * line is a fixed rebar — NEVER auto-reshaped to dodge obstacles; what is in its
 * way moves instead: whole groups apart (`separateGroups`), and within one group
 * the box it would run through (`resolveOverlaps`, pass 3).
 */
export function routePrecedence(
  a: Box,
  b: Box,
): { d: string; sx: number; sy: number; tx: number; ty: number; bounds: Box } {
  const { s, c1, c2, t } = precedenceAnchors(a, b);
  // A cubic never leaves the hull of its four points — so this box holds the
  // whole drawn line (what the graph's viewport culling tests against).
  const x0 = Math.min(s.x, c1.x, c2.x, t.x);
  const y0 = Math.min(s.y, c1.y, c2.y, t.y);
  return {
    d: `M ${s.x} ${s.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${t.x} ${t.y}`,
    sx: s.x,
    sy: s.y,
    tx: t.x,
    ty: t.y,
    bounds: {
      x: x0,
      y: y0,
      w: Math.max(s.x, c1.x, c2.x, t.x) - x0,
      h: Math.max(s.y, c1.y, c2.y, t.y) - y0,
    },
  };
}

/** How near a line may pass a box before it counts as running through it, and
 *  how far clear of the line the box is put. */
const LINE_NEAR = 4;
const LINE_CLEAR = 12;
/** A box lowered more often than this cannot be got clear of its lines. */
const LOWER_MOST = 20;
const LAST_ROUND = 400;
/** The drawn line, a point at least every ten pixels. */
export function linePoints(a: Box, b: Box): { x: number; y: number }[] {
  const { s, c1, c2, t } = precedenceAnchors(a, b);
  const n = Math.min(400, Math.max(8, Math.ceil((Math.abs(t.x - s.x) + Math.abs(t.y - s.y) + Math.abs(c1.x - s.x) * 2) / 10)));
  return Array.from({ length: n + 1 }, (_, i) => {
    const k = i / n;
    const [w0, w1, w2, w3] = [(1 - k) ** 3, 3 * k * (1 - k) ** 2, 3 * k * k * (1 - k), k ** 3];
    return { x: w0 * s.x + w1 * c1.x + w2 * c2.x + w3 * t.x, y: w0 * s.y + w1 * c1.y + w2 * c2.y + w3 * t.y };
  });
}
/** Every box some precedence line runs through without having to: not one of its
 *  ends, what holds them or what they hold. Only the outermost box is named. */
export function crossedBoxes(layout: GraphLayout, index: TaskTreeIndex): { from: string; to: string; id: string }[] {
  const out: { from: string; to: string; id: string }[] = [];
  for (const [from, succs] of index.successorsOf) {
    const A = layout.byId.get(from);
    if (!A) continue;
    const upA = ancestorsOf(from, index);
    for (const to of succs) {
      const B = layout.byId.get(to);
      if (!B || !precedenceBodies(from, to, index)) continue;
      const { bounds } = routePrecedence(A, B);
      const up = new Set([...upA, ...ancestorsOf(to, index)]);
      let line: { x: number; y: number }[] | undefined;
      for (const level of [index.rootIds, ...[...up].map((id) => index.childrenOf.get(id) ?? [])]) {
        for (const id of level) {
          if (id === from || id === to || up.has(id) || index.staged?.has(id) || arranged(index.parentOf.get(id) ?? '', index)) continue;
          const N = layout.byId.get(id);
          if (!N || N.x > bounds.x + bounds.w + LINE_NEAR || N.x + N.w < bounds.x - LINE_NEAR || N.y > bounds.y + bounds.h + LINE_NEAR || N.y + N.h < bounds.y - LINE_NEAR) continue;
          line ??= linePoints(A, B);
          if (line.some((p) => p.x > N.x - LINE_NEAR && p.x < N.x + N.w + LINE_NEAR && p.y > N.y - LINE_NEAR && p.y < N.y + N.h + LINE_NEAR)) out.push({ from, to, id });
        }
      }
    }
  }
  return out;
}
/** Arrangements in which a box could not be got clear of its lines. A heavy
 *  graph always has a few; without this each opening tries them all again. */
const inVain = new Set<string>();
function beside(id: string, layout: GraphLayout, index: TaskTreeIndex, line: { from: string; to: string }): string {
  const up = index.parentOf.get(id);
  return [id, line.from, line.to, ...(up === undefined ? index.rootIds : (index.childrenOf.get(up) ?? []))]
    .map((x) => { const b = layout.byId.get(x); return b ? `${x},${Math.round(b.x)},${Math.round(b.y)},${Math.round(b.w)},${Math.round(b.h)}` : x; })
    .join(';');
}
/** Where the top of `n` has to be to lie below the line, and below its two ends
 *  where it would otherwise come to lie on them. */
function clearBelow(a: Box, b: Box, n: Box): number {
  const over = (o: { x: number; w: number }) => o.x < n.x + n.w + LINE_NEAR && o.x + o.w > n.x - LINE_NEAR;
  return Math.max(
    ...linePoints(a, b).filter((p) => p.x > n.x - LINE_CLEAR && p.x < n.x + n.w + LINE_CLEAR).map((p) => p.y + LINE_CLEAR),
    ...[a, b].filter(over).map((o) => o.y + o.h + OVERLAP_PUSH_Y),
  );
}

/** The RESOLVED endpoint ports of a precedence arrow a→b — exactly the points
 *  `routePrecedence` draws from/to (side-resolution rules included). The rebar's
 *  stored geometry (`TaskRelation.railDx/railDy`) is the vector t − s. */
export function precedencePorts(
  a: Box,
  b: Box,
): { s: { x: number; y: number }; t: { x: number; y: number } } {
  const { s, t } = precedenceAnchors(a, b);
  return { s, t };
}

/** Ancestor container chain of `id`, innermost first. */
function ancestorsOf(id: string, index: TaskTreeIndex): string[] {
  const out: string[] = [];
  for (let cur = index.parentOf.get(id); cur !== undefined; cur = index.parentOf.get(cur)) {
    out.push(cur);
  }
  return out;
}

/** Root (parent-less ancestor) of a task — the rigid body it belongs to. */
function rootOf(id: string, index: TaskTreeIndex): string {
  const anc = ancestorsOf(id, index);
  return anc.length > 0 ? anc[anc.length - 1]! : id;
}

/** The children of this box are placed by the app, not held by lines. */
const arranged = (box: string, index: TaskTreeIndex): boolean => !!(index.autoInside?.has(box) || index.staged?.has(box));

/**
 * The two rigid bodies a `precedes` edge pins together, and the level it lives
 * at.
 *
 * ⚖️ EVERY precedence line is an equal-status rebar — there is no "cross-root
 * line" vs "intra-container line" distinction in how rigidly they're held. Which
 * two bodies a line pins is a pure MECHANICAL consequence of where its endpoints
 * sit in the containment tree, not a class of line with different treatment. Any
 * code that special-cases "only cross-root edges are rebars" is a bug (the
 * original one: the old enforcement skipped `fromRoot === toRoot`, so a line
 * between two children of the same container was silently not a rebar at all).
 *
 * A rebar keeps the RELATIVE geometry of two bodies fixed; which two bodies
 * depends on where the endpoints sit in the containment tree:
 *
 *  - endpoints under DIFFERENT roots → bodies = the two roots, `level = null`
 *    (the canvas). This is the classic cross-root rebar.
 *  - endpoints under the SAME container `L` (their lowest common ancestor) →
 *    bodies = the two DIRECT children of `L` that contain the endpoints,
 *    `level = L`. e.g. `OOP → Generic`, both children of "Java Syntax", pins
 *    OOP and Generic within that container's local space.
 *
 * Returns null when one endpoint contains the other (degenerate: an in-subtree
 * precedes, which P1 already forbids as noise) — there is no pair of sibling
 * bodies to translate.
 */
function precedenceBodies(
  from: string,
  to: string,
  index: TaskTreeIndex,
): { level: string | null; from: string; to: string } | null {
  const fromChain = [from, ...ancestorsOf(from, index)]; // self → root
  const toChain = [to, ...ancestorsOf(to, index)];
  const toIdx = new Map(toChain.map((id, i) => [id, i] as const));
  let li = -1;
  let lca: string | null = null;
  for (let i = 0; i < fromChain.length; i++) {
    if (toIdx.has(fromChain[i]!)) {
      li = i;
      lca = fromChain[i]!;
      break;
    }
  }
  let bodyFrom: string;
  let bodyTo: string;
  if (lca === null) {
    // Disjoint chains — different roots. Bodies are the roots.
    bodyFrom = fromChain[fromChain.length - 1]!;
    bodyTo = toChain[toChain.length - 1]!;
  } else {
    const tj = toIdx.get(lca)!;
    if (li === 0 || tj === 0) return null; // one endpoint contains the other
    bodyFrom = fromChain[li - 1]!; // child of LCA on the `from` side
    bodyTo = toChain[tj - 1]!;
  }
  if (bodyFrom === bodyTo) return null;
  // Arranged by the app, or standing each in its own week: nothing to hold.
  if (lca === null ? index.staged?.has(bodyFrom) || index.staged?.has(bodyTo) : arranged(lca, index)) return null;
  return { level: lca, from: bodyFrom, to: bodyTo };
}

/**
 * Precedence GROUPS = connected components of cross-root `precedes` edges. A
 * group is the "钢筋" rigid body: the roots it contains move as ONE unit so the
 * arrows between them keep their fixed sigmoid shape (never auto-reshaped).
 * Returns rootId → the full member list of its group (a solo root maps to just
 * itself). Used by the settle to translate a whole group when one member has to
 * get out of another group's way.
 */
export function precedenceGroups(index: TaskTreeIndex): Map<string, string[]> {
  // Undirected adjacency over roots (lift each per-task precedes edge to roots).
  const adj = new Map<string, Set<string>>();
  const touch = (id: string) => {
    let s = adj.get(id);
    if (!s) adj.set(id, (s = new Set()));
    return s;
  };
  for (const rid of index.rootIds) touch(rid);
  for (const [succ, preds] of index.predecessorsOf) {
    const sr = rootOf(succ, index);
    for (const p of preds) {
      const pr = rootOf(p, index);
      if (pr !== sr && !index.staged?.has(pr) && !index.staged?.has(sr)) {
        touch(sr).add(pr);
        touch(pr).add(sr);
      }
    }
  }
  const out = new Map<string, string[]>();
  const seen = new Set<string>();
  for (const rid of index.rootIds) {
    if (seen.has(rid)) continue;
    const members: string[] = [];
    const stack = [rid];
    while (stack.length > 0) {
      const cur = stack.pop()!;
      if (seen.has(cur)) continue;
      seen.add(cur);
      members.push(cur);
      for (const nb of adj.get(cur) ?? []) if (!seen.has(nb)) stack.push(nb);
    }
    for (const m of members) out.set(m, members);
  }
  return out;
}

/**
 * Precedence FRAGMENTS = `precedenceGroups` after CUTTING every edge incident
 * to `cutSet` (the tasks the user is directly moving — those edges are the
 * user's to deform, P0 way ①). Everything still connected through the
 * remaining edges is one rigid body. With an empty cut set this is identical
 * to `precedenceGroups`.
 */
export function precedenceFragments(
  index: TaskTreeIndex,
  cutSet?: Set<string>,
): Map<string, string[]> {
  const adj = new Map<string, Set<string>>();
  const touch = (id: string) => {
    let s = adj.get(id);
    if (!s) adj.set(id, (s = new Set()));
    return s;
  };
  for (const rid of index.rootIds) touch(rid);
  for (const [succ, preds] of index.predecessorsOf) {
    for (const p of preds) {
      if (cutSet && (cutSet.has(succ) || cutSet.has(p))) continue; // user-deformable edge
      const sr = rootOf(succ, index);
      const pr = rootOf(p, index);
      if (pr !== sr && !index.staged?.has(pr) && !index.staged?.has(sr)) {
        touch(sr).add(pr);
        touch(pr).add(sr);
      }
    }
  }
  const out = new Map<string, string[]>();
  const seen = new Set<string>();
  for (const rid of index.rootIds) {
    if (seen.has(rid)) continue;
    const members: string[] = [];
    const stack = [rid];
    while (stack.length > 0) {
      const cur = stack.pop()!;
      if (seen.has(cur)) continue;
      seen.add(cur);
      members.push(cur);
      for (const nb of adj.get(cur) ?? []) if (!seen.has(nb)) stack.push(nb);
    }
    for (const m of members) out.set(m, members);
  }
  return out;
}

export interface RebarEnforcement {
  /** Stored positions that must change so every stored rebar vector holds under
   *  the CURRENT box sizes. Keyed by taskId; the value is `graphX/graphY` in
   *  that task's own frame (absolute for roots, container-local for children).
   *  Children DO appear here now — an intra-container rebar translates a child
   *  within its container (docs/views/graph.md P2, amended). */
  positions: Map<string, { graphX: number; graphY: number }>;
}

/** Positions closer than this are "the same" — avoids write-churn from
 *  floating-point noise in port math. */
const REBAR_EPS = 0.5;

/**
 * 钢筋执法 (rebar enforcement) — makes every stored precedence-line vector
 * (`TaskRelation.railDx/railDy`) hold exactly under the current box sizes, by
 * TRANSLATING the two rigid bodies each line pins (docs/views/graph.md P0: a
 * size change — resize, new child, longer title — moves a box's edge-midpoint
 * ports; the line is a rigid rebar, so the body on the line's other end follows
 * the port instead of the line stretching).
 *
 * Works at EVERY container level, not just the canvas (`precedenceBodies`): a
 * cross-root line pins the two roots; a line between two children of the same
 * container pins those two children WITHIN the container. Edges are grouped by
 * level and enforced deepest-container-first, recomputing layout between levels
 * so an inner follow that regrows a container is seen by the outer one. Children
 * therefore move here (P2, amended) — a pure translation, so the same delta
 * applies to their container-local coords; a child is clamped to ≥0 (its
 * container floor).
 *
 * Per fragment, one body is pinned — the body containing `pinnedNode` (the
 * user-operated box stays under the cursor), otherwise the topologically-
 * earliest member — and every other body's position is re-derived by walking
 * the edges outward: expected far-port = near-port + stored vector; the far
 * body translates by the mismatch. Edges without a stored vector move nothing
 * (they are captured separately by `captureRebarVectors`, ONLY on an at-rest
 * pass — capturing a mid-pipeline transient once burned us with backwards-
 * pointing vectors). Edges incident to `freeSet` (the user-dragged subtree)
 * are skipped entirely — deforming those is the user's P0 right, and the commit
 * rebases their vectors.
 *
 * Cycles (e.g. a diamond A→B→D / A→C→D) are enforced along a spanning tree;
 * a mathematically over-constrained residual on the remaining edges is left
 * standing and gets named by the rebar audit. Idempotent: geometry already
 * satisfying every vector produces zero writes.
 */
export function enforceRebarVectors(
  tasks: Task[],
  index: TaskTreeIndex,
  relations: TaskRelation[],
  heights?: Map<string, number>,
  titleHeights?: Map<string, number>,
  opts?: { freeSet?: Set<string>; pinnedNode?: string },
): RebarEnforcement {
  const positions = new Map<string, { graphX: number; graphY: number }>();
  const freeSet = opts?.freeSet;
  const pinnedNode = opts?.pinnedNode;

  interface Edge {
    rel: TaskRelation;
    /** LCA container of the endpoints, or null for the canvas (cross-root). */
    level: string | null;
    /** The two rigid bodies (children of `level`, or the two roots). */
    from: string;
    to: string;
  }
  const edges: Edge[] = [];
  for (const rel of relations) {
    if (rel.type !== 'precedes') continue;
    if (freeSet && (freeSet.has(rel.fromTaskId) || freeSet.has(rel.toTaskId))) continue;
    const bp = precedenceBodies(rel.fromTaskId, rel.toTaskId, index);
    if (!bp) continue;
    edges.push({ rel, level: bp.level, from: bp.from, to: bp.to });
  }
  if (edges.length === 0) return { positions };

  // Working coords, mutated level by level: an inner-container follow that
  // regrows a container must be visible to the (shallower) level enforced next,
  // so its port sits at the grown edge. `graphX/graphY` is absolute for roots,
  // container-local for children — but a rebar is a pure TRANSLATION, so the
  // same delta applies either way.
  const coord = new Map(tasks.map((t) => [t.id, { x: t.graphX ?? 0, y: t.graphY ?? 0 }] as const));

  // Group edges by level; enforce DEEPEST containers first so their regrowth
  // propagates outward, the canvas (roots) last.
  const byLevel = new Map<string | null, Edge[]>();
  for (const e of edges) {
    const list = byLevel.get(e.level);
    if (list) list.push(e);
    else byLevel.set(e.level, [e]);
  }
  const depthOf = (lvl: string | null) => (lvl === null ? -1 : ancestorsOf(lvl, index).length);
  const levels = [...byLevel.keys()].sort((a, b) => depthOf(b) - depthOf(a));

  const isAncestorOf = (a: string, descendant: string): boolean => {
    for (let cur = index.parentOf.get(descendant); cur !== undefined; cur = index.parentOf.get(cur)) {
      if (cur === a) return true;
    }
    return false;
  };

  // The layout is a pure function of `coord`, so it's only recomputed after a
  // level actually moved something. Recomputing it for EVERY level made a pass
  // cost (levels × whole-graph layout) even when nothing moves — which is
  // almost every pass (opening the graph: ~200 ms at ~1000 tasks, measured).
  let cached: ReturnType<typeof computeLayout> | null = null;
  for (const lvl of levels) {
    const levelEdges = byLevel.get(lvl)!;
    const layout = (cached ??= computeLayout(tasks, index, heights, titleHeights, coord));

    // Adjacency over this level's BODIES (siblings under `lvl`, or roots).
    const adj = new Map<string, Edge[]>();
    for (const e of levelEdges) {
      if (!layout.byId.has(e.rel.fromTaskId) || !layout.byId.has(e.rel.toTaskId)) continue;
      for (const b of [e.from, e.to]) {
        const list = adj.get(b);
        if (list) list.push(e);
        else adj.set(b, [e]);
      }
    }
    if (adj.size === 0) continue;

    // Accumulated translation per body (this level); ports are read through it
    // so a body already corrected feeds corrected geometry to edges further out.
    // The port geometry is that of the actual ENDPOINT (a descendant of the
    // body), translated by the body's shift — moving a body moves its subtree.
    const shift = new Map<string, { dx: number; dy: number }>();
    const boxOf = (taskId: string, body: string): Box => {
      const b = layout.byId.get(taskId)!;
      const s = shift.get(body);
      return { x: b.x + (s?.dx ?? 0), y: b.y + (s?.dy ?? 0), w: b.w, h: b.h };
    };

    const compSeen = new Set<string>();
    for (const startBody of adj.keys()) {
      if (compSeen.has(startBody)) continue;
      const members: string[] = [];
      {
        const stack = [startBody];
        while (stack.length > 0) {
          const cur = stack.pop()!;
          if (compSeen.has(cur)) continue;
          compSeen.add(cur);
          members.push(cur);
          for (const e of adj.get(cur) ?? []) {
            const other = e.from === cur ? e.to : e.from;
            if (!compSeen.has(other)) stack.push(other);
          }
        }
      }
      // Pin: the body holding the user-operated node (stays under the cursor);
      // else the topologically-earliest member (Kahn over the fragment's
      // directed edges) so "front task grows → downstream follows" is default.
      let pin: string;
      const pinnedMember =
        pinnedNode !== undefined
          ? members.find((m) => m === pinnedNode || isAncestorOf(m, pinnedNode))
          : undefined;
      if (pinnedMember !== undefined) {
        pin = pinnedMember;
      } else {
        const memberSet = new Set(members);
        const inDeg = new Map<string, number>();
        for (const m of members) inDeg.set(m, 0);
        for (const m of members) {
          for (const e of adj.get(m) ?? []) {
            if (e.to === m && memberSet.has(e.from)) inDeg.set(m, (inDeg.get(m) ?? 0) + 1);
          }
        }
        pin = members.find((m) => inDeg.get(m) === 0) ?? members[0]!;
      }

      // Two rounds: port-side resolution reads current geometry, so a big
      // correction can flip a resolved side; round 2 re-runs on the corrected
      // boxes (a clean pass moves nothing).
      for (let round = 0; round < 2; round++) {
        const visited = new Set<string>([pin]);
        const queue = [pin];
        while (queue.length > 0) {
          const cur = queue.shift()!;
          for (const e of adj.get(cur) ?? []) {
            const other = e.from === cur ? e.to : e.from;
            const a = boxOf(e.rel.fromTaskId, e.from);
            const b = boxOf(e.rel.toTaskId, e.to);
            // Ports are ALWAYS predecessor.right → successor.left (THE PRECEDENCE
            // PORT LAW) — no side resolution, so nothing can flip under resize.
            const { s, t } = precedencePorts(a, b);
            if (e.rel.railDx === undefined || e.rel.railDy === undefined) {
              // No stored vector yet — nothing to enforce (captured at-rest by
              // `captureRebarVectors`); still traverse so edges beyond enforce.
              if (!visited.has(other)) {
                visited.add(other);
                queue.push(other);
              }
              continue;
            }
            if (visited.has(other)) continue; // non-tree (cycle) edge — see doc block
            // POSITIONAL HALF of the precedence law: railDx (= succ.left −
            // pred.right) must be ≥ 0 — the successor's left edge never sits left
            // of the predecessor's right edge. A stored negative dx (reversed /
            // overlapping, e.g. captured from a corrupted layout) is floored to a
            // clean forward gap here so enforce places the successor to the RIGHT;
            // the caller re-captures the healed geometry so the stored vector
            // matches. railDy is untouched.
            const railDx = e.rel.railDx < 0 ? PRECEDES_GAP : e.rel.railDx;
            let dx: number;
            let dy: number;
            if (other === e.to) {
              // Successor side follows: expected target port = s + rail.
              dx = s.x + railDx - t.x;
              dy = s.y + e.rel.railDy - t.y;
            } else {
              // Walking backwards: predecessor side follows, s = t − rail.
              dx = t.x - railDx - s.x;
              dy = t.y - e.rel.railDy - s.y;
            }
            if (dx !== 0 || dy !== 0) {
              const prev = shift.get(other);
              shift.set(other, { dx: (prev?.dx ?? 0) + dx, dy: (prev?.dy ?? 0) + dy });
            }
            visited.add(other);
            queue.push(other);
          }
        }
      }
    }

    // Fold this level's shifts into the working coords before the next level.
    for (const [body, s] of shift) {
      if (Math.abs(s.dx) < REBAR_EPS && Math.abs(s.dy) < REBAR_EPS) continue;
      const c = coord.get(body);
      if (!c) continue;
      let nx = c.x + s.dx;
      let ny = c.y + s.dy;
      // A child's stored coord is clamped to ≥0 by computeLayout; clamp here too
      // so stored == rendered and the rebar audit sees the true geometry. Roots
      // have no floor. A follow that would push a child left/above its container
      // origin can't stay perfectly rigid — the rare shrink-past-origin case;
      // grow (→ right/down) never hits it.
      if (index.parentOf.has(body)) {
        nx = Math.max(0, nx);
        ny = Math.max(0, ny);
      }
      if (nx === c.x && ny === c.y) continue;
      coord.set(body, { x: nx, y: ny });
      cached = null; // geometry changed — the next level re-lays out
    }
  }

  for (const t of tasks) {
    const c = coord.get(t.id)!;
    if (Math.abs(c.x - (t.graphX ?? 0)) >= REBAR_EPS || Math.abs(c.y - (t.graphY ?? 0)) >= REBAR_EPS) {
      positions.set(t.id, { graphX: c.x, graphY: c.y });
    }
  }
  return { positions };
}

/**
 * 首次捕获 (first capture) — for every cross-root `precedes` line WITHOUT a
 * stored vector, compute the current port→port vector so it can be persisted
 * as the rebar's truth.
 *
 * MUST only be called on an AT-REST geometry (a pass that produced zero
 * position writes): the layout the user actually sees and the axis/separation
 * passes agree with. Capturing a mid-pipeline transient (fresh grid seeds,
 * racing settles) once stored backwards-pointing garbage vectors that the
 * enforcement then faithfully preserved forever.
 */
export function captureRebarVectors(
  tasks: Task[],
  index: TaskTreeIndex,
  relations: TaskRelation[],
  heights?: Map<string, number>,
  titleHeights?: Map<string, number>,
): Map<string, { railDx: number; railDy: number }> {
  const captures = new Map<string, { railDx: number; railDy: number }>();
  let layout: GraphLayout | null = null; // lazy — most passes have nothing to capture
  for (const rel of relations) {
    if (rel.type !== 'precedes') continue;
    // Fill a MISSING vector, or HEAL an illegal one: a stored railDx < 0 means
    // the successor sits left of the predecessor (reversed / overlapping — a
    // corrupted or over-constrained capture). Enforce already floors it to a
    // forward gap at render; re-capturing here (from the now-healed at-rest
    // geometry) writes that clean vector back so the stored data matches and the
    // audit goes quiet. An already-legal vector (railDx ≥ 0) is left untouched —
    // never re-captured from a transient pass. Ports are constant (right→left,
    // THE PRECEDENCE PORT LAW), so the vector is the only thing to store.
    const legal = rel.railDx !== undefined && rel.railDy !== undefined && rel.railDx >= 0;
    if (legal) continue;
    // Capture at every level (cross-root AND intra-container); only degenerate
    // in-subtree edges (one endpoint contains the other) have no body pair.
    const bodies = precedenceBodies(rel.fromTaskId, rel.toTaskId, index);
    if (!bodies) continue;
    layout ??= computeLayout(tasks, index, heights, titleHeights);
    const a = layout.byId.get(rel.fromTaskId);
    const b = layout.byId.get(rel.toTaskId);
    if (!a || !b) continue;
    const { s, t } = precedencePorts(a, b);
    // POSITIONAL HALF of the precedence law: the successor's left edge may never
    // sit left of the predecessor's right edge, i.e. railDx (= succ.left −
    // pred.right) ≥ 0. If the captured geometry is reversed/overlapping
    // (railDx < 0 — e.g. `__graphResetRails` snapped it from a corrupted layout),
    // store a clean forward gap instead; the next enforce then places the
    // successor properly to the right (no reversed arrow, no overlap).
    const rawDx = t.x - s.x;
    captures.set(rel.id, {
      railDx: rawDx < 0 ? PRECEDES_GAP : rawDx,
      railDy: t.y - s.y,
    });
  }
  return captures;
}

/** Axis-aligned rectangle. */
interface Rect {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/**
 * 包络长方形分离 (envelope-rectangle separation) — the automatic layout settle.
 *
 * Each precedence GROUP (`precedenceGroups`) is one rigid body ("钢筋"): its
 * members' relative positions are fixed, so the arrows between them never
 * change shape. Its **envelope rectangle** is the bounding box over all member
 * root boxes (a solo root's envelope is just its own box).
 *
 * The whole point: **two disjoint envelopes can't have crossing lines** — every
 * arrow lives inside its group's envelope, so pulling envelopes apart removes
 * all inter-group crossings AND all "arrow slicing through a box" cases at once.
 * No arrow-corridor sampling, no line reshaping — ever.
 *
 * Rules honoured:
 *  - Move a whole group as a unit (rebar); never move a child / reshape a box.
 *  - Separate along Y (vertical) only. X (the week column) is left alone, so
 *    the week-pin holds. There is no ceiling and no floor — a group may sit
 *    above the initial top line; nothing clamps it down.
 *  - **Enforce a minimum vertical gap (`gap`), not merely non-overlap** —
 *    X-overlapping envelopes closer than `gap` are pushed to exactly `gap`
 *    apart. Guards against spacing eroded by late title/wrap measurements.
 *    (Horizontal spacing is not enforced: X is pinned to the week columns.)
 *  - **Who yields is decided from envelope EDGES (P5), not iteration order**:
 *    the envelope whose top edge is LOWER gives way and is pushed DOWN below
 *    the other. So a container that just grew taller (its top unchanged, the
 *    intruder is below) stays put and its lower neighbour cascades down —
 *    the grown box is never itself yanked away while the user watches.
 *    (An earlier version moved the later-iterated group in whichever vertical
 *    direction was shorter; that could throw the freshly-grown container
 *    UPWARD past its neighbour — the exact "变高的框被自己挤走" failure P5
 *    forbids.) Equal tops fall back to iteration order (newer stays).
 *  - Push on-demand: only overlapping envelopes move, only far enough to clear
 *    plus `gap`. Default spacing is never inflated globally.
 */
export function separateGroups(
  tasks: Task[],
  index: TaskTreeIndex,
  heights?: Map<string, number>,
  titleHeights?: Map<string, number>,
  gap: number = G.NODE_GAP,
  maxIter = 80,
): Map<string, { graphX: number; graphY: number }> {
  const comp = precedenceGroups(index);
  // Unique groups, in a stable order (rootIds is newest-first).
  const groupList: string[][] = [];
  const placed = new Set<string>();
  for (const rid of index.rootIds) {
    if (placed.has(rid)) continue;
    const members = comp.get(rid) ?? [rid];
    for (const m of members) placed.add(m);
    groupList.push(members);
  }

  const pos = new Map<string, { x: number; y: number }>();
  for (const t of tasks) pos.set(t.id, { x: t.graphX ?? 0, y: t.graphY ?? 0 });

  const envelopeOf = (layout: GraphLayout, members: string[]): Rect | null => {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const m of members) {
      const n = layout.byId.get(m);
      if (!n) continue;
      minX = Math.min(minX, n.x);
      minY = Math.min(minY, n.y);
      maxX = Math.max(maxX, n.x + n.w);
      maxY = Math.max(maxY, n.y + n.h);
    }
    if (!Number.isFinite(minX)) return null;
    // A goal with stages has its row to itself, from the first week to the last.
    return members.some((m) => index.staged?.has(m)) ? { minX: -Infinity, minY, maxX: Infinity, maxY } : { minX, minY, maxX, maxY };
  };

  for (let iter = 0; iter < maxIter; iter++) {
    const layout = computeLayout(tasks, index, heights, titleHeights, pos);
    const envs = groupList.map((m) => envelopeOf(layout, m));
    let moved = false;
    for (let i = 0; i < groupList.length; i++) {
      const A = envs[i];
      if (!A) continue;
      for (let j = i + 1; j < groupList.length; j++) {
        const B = envs[j];
        if (!B) continue;
        // Trigger = X ranges overlap AND vertical clearance below `gap`.
        // Not just "no overlap": envelopes must keep a MINIMUM vertical gap.
        // Without this, positions seeded before title/wrap measurements land
        // (enter-anchor runs while the canvas is hidden, title bars still at
        // the 32px default) keep their too-tight spacing after boxes grow to
        // their measured size — the gap silently erodes to near zero or into
        // a real overlap the pure no-overlap test can't win back.
        if (A.maxX <= B.minX || B.maxX <= A.minX) continue;
        if (A.maxY + gap <= B.minY || B.maxY + gap <= A.minY) continue;
        // P5: the envelope with the LOWER top edge yields, pushed DOWN below
        // the other (+gap). A grown container's top is unchanged, so it stays
        // fixed and its lower neighbour cascades down — never the reverse.
        // Equal tops → the later-iterated group (j) yields.
        const jYields = B.minY >= A.minY;
        const fixedEnv = jYields ? A : B;
        const moverIdx = jYields ? j : i;
        const moverEnv = jYields ? B : A;
        const dy = fixedEnv.maxY + gap - moverEnv.minY; // > 0: shove mover below
        if (dy <= 0) continue;
        for (const m of groupList[moverIdx]!) {
          const q = pos.get(m);
          if (!q) continue;
          pos.set(m, { x: q.x, y: q.y + dy });
        }
        envs[moverIdx] = {
          minX: moverEnv.minX,
          minY: moverEnv.minY + dy,
          maxX: moverEnv.maxX,
          maxY: moverEnv.maxY + dy,
        };
        moved = true;
      }
    }
    if (!moved) break;
  }

  const out = new Map<string, { graphX: number; graphY: number }>();
  for (const t of tasks) {
    const p = pos.get(t.id)!;
    if (p.x !== (t.graphX ?? 0) || p.y !== (t.graphY ?? 0)) {
      out.set(t.id, { graphX: p.x, graphY: p.y });
    }
  }
  return out;
}

/** Can `start` reach `target` by following `precedes` successors? */
export function precedesReaches(start: string, target: string, index: TaskTreeIndex): boolean {
  const stack = [start];
  const seen = new Set<string>();
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (cur === target) return true;
    if (seen.has(cur)) continue;
    seen.add(cur);
    for (const s of index.successorsOf.get(cur) ?? []) stack.push(s);
  }
  return false;
}
