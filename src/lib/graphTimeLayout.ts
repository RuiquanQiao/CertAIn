import { addWeeks, startOfWeek } from 'date-fns';
import type { Task, TimeBlock } from '@/types/domain';
import { allChildrenOf, putByHand, type TaskTreeIndex } from './taskTree';
import { computeLayout, G } from './graphLayout';
import { inTurn, linesWithin, tidyMeasure, tidyNode, type Places, type TidyMeasure } from './graphArrange';
import { planTidy, type TidyPlan } from './graphTidy';
import { getStoredWeekStartsOn } from './weekStart';

/**
 * Time-axis layout for the relationship graph.
 *
 * The horizontal axis is time, in weekly columns (col 0 = earliest week in
 * scope, rightmost = current week). Each root's activity week = the most recent
 * TimeBlock startedAt across the root + every descendant; never-worked roots
 * fall back to `createdAt`.
 *
 * **Precedence chains are rigid bodies.** A connected component of cross-root
 * `precedes` edges is laid left→right in topological order with fixed gaps and
 * translated as ONE unit — the arrow between two chained roots never stretches
 * to span weeks. The chain is anchored by its *earliest member worked in the
 * chain's most-recent active week*, whose LEFT edge sits on that week's column
 * line:
 *   · predecessor worked this week       → predecessor's left edge on the line
 *   · only the successor worked this week → successor's left edge on the line,
 *     predecessors carried LEFT of it (rigid; right edge before the line)
 * A solo root is a 1-member chain (its own left edge on its activity week).
 *
 * Weeks sit side-by-side (X = week). **Current-week lift:** chains anchored in
 * the CURRENT week that have real worked time are additionally translated
 * vertically to stack from the top of the column (y=0), freshest activity
 * first — so working a task visibly pulls its group to the top on the next
 * settle. This is still a whole-group translation (rebar intact). Chains in
 * past weeks, and never-worked chains, keep the user's stored Y.
 *
 * **A goal with stages is a row** (`index.staged`, P3.1): it has the height it
 * needs from the first week to the last to itself, and each of its children
 * stands in the week it was last worked on — never left of what it waits for.
 * So what was done in earlier weeks stays there, however long the goal runs. The
 * row begins in the week the goal was first worked on, stage there or not: its
 * depth says how much was done in each week (lib/laneHeat.ts).
 * Lines between two such goals bind nothing. Rows and groups worked on this week
 * come first, the freshest on top; the others follow in the order they had.
 *
 * The children of any other root are NOT touched — the nested containment layout
 * is independent of where the parent sits.
 *
 * `colByRoot` = each root's ANCHOR column (the chain's, not just its own
 * activity). The graph view re-pins any root whose anchor is the current week
 * to its computed position, so a whole current-week chain moves as one unit.
 */

/** Floor width for a week column — enough to still fit a date label even if
 *  no root lives in that week. */
export const MIN_WEEK_COL_W = 130;
/** Horizontal gap inserted between adjacent week columns so cross-week
 *  precedence arrows have visible length and dense weeks don't bleed into
 *  their neighbour. */
export const INTER_WEEK_GAP = G.ROOT_GAP_X;
/** Screen-pixel height reserved at the top of the canvas for the week strip. */
export const TIME_AXIS_HEADER_H = 40;
/** Between one goal's row and the next. */
const ROW_GAP = 40;

const MS_PER_WEEK = 7 * 86_400_000;

/** Round a timestamp down to the start of its containing week — honouring
 *  the user's chosen `weekStartsOn` from settings (default Monday). */
export function startOfWeekMs(ts: number): number {
  return startOfWeek(ts, { weekStartsOn: getStoredWeekStartsOn() }).getTime();
}

/** Most recent TimeBlock startedAt across `rootId` + every descendant.
 *  Returns the root's `createdAt` if the subtree has no time blocks. */
function rootActivityMs(
  rootId: string,
  index: TaskTreeIndex,
  blocksByTask: Map<string, TimeBlock[]>,
  createdAt: number,
): number {
  let best = -Infinity;
  const stack: string[] = [rootId];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    const taskBlocks = blocksByTask.get(cur);
    if (taskBlocks) {
      for (const b of taskBlocks) {
        if (b.startedAt > best) best = b.startedAt;
      }
    }
    for (const k of allChildrenOf(cur, index)) stack.push(k);
  }
  return Number.isFinite(best) ? best : createdAt;
}

/** When time was first put into `rootId` or anything under it. */
function firstWorkMs(rootId: string, index: TaskTreeIndex, blocksByTask: Map<string, TimeBlock[]>): number {
  let first = Infinity;
  const stack = [rootId];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    for (const b of blocksByTask.get(cur) ?? []) first = Math.min(first, b.startedAt);
    stack.push(...allChildrenOf(cur, index));
  }
  return first;
}

/** Does `rootId`'s subtree own at least one TimeBlock? */
function subtreeHasBlocks(
  rootId: string,
  index: TaskTreeIndex,
  blocksByTask: Map<string, TimeBlock[]>,
): boolean {
  const stack: string[] = [rootId];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if ((blocksByTask.get(cur)?.length ?? 0) > 0) return true;
    for (const k of allChildrenOf(cur, index)) stack.push(k);
  }
  return false;
}

/** Walk parentOf chain to the top — needed to lift a per-task precedence
 *  edge into a per-root one. */
function findRoot(id: string, index: TaskTreeIndex): string {
  let cur = id;
  for (let i = 0; i < 64; i++) {
    const p = index.parentOf.get(cur);
    if (p === undefined) return cur;
    cur = p;
  }
  return cur; // defensive: deep / cyclic chain
}

export interface TimeAxisWeek {
  /** Monday 00:00 of this week. */
  weekStartMs: number;
  /** Column index (0 = leftmost). Used as a stable identifier. */
  col: number;
  /** Left edge of this week's column in world coordinates. */
  colX: number;
  /** Width of this week's column. Varies with the widest root that lives
   *  inside it; empty weeks fall back to MIN_WEEK_COL_W. */
  colW: number;
}

export interface TimeAxisLayout {
  /** Roots: their absolute (x, y) on the canvas. And the stages of goals worked
   *  on in stages, relative to the goal's content as every child is. */
  positions: Places;
  /** Every visible week, leftmost first. Always non-empty (current week is
   *  always in scope, even if nothing's landed in it). */
  weeks: TimeAxisWeek[];
  /** Column index of the current week — for the today-indicator line. */
  currentWeekCol: number;
  /** Activity timestamp per root, ms precision (for debugging / future use). */
  activityByRoot: Map<string, number>;
  /** Activity-driven column index per root. Lets callers re-pin a root that
   *  is active in the current week to the current-week column line without
   *  recomputing the week math. */
  colByRoot: Map<string, number>;
  /** The ANCHOR root of every chain (the one whose left edge sits on the week
   *  line; a lone root is its own anchor). Its X is week-owned (P3), so overlap
   *  separation must leave it put — the settle pins exactly this set, freeing
   *  non-anchor roots to be shoved apart when they overlap a same-group mate. */
  anchorRoots: Set<string>;
}

export function computeTimeAxisLayout(
  tasks: Task[],
  index: TaskTreeIndex,
  blocks: TimeBlock[],
  heights?: Map<string, number>,
  titleHeights?: Map<string, number>,
  opts: { live?: boolean; measure?: TidyMeasure } = {},
): TimeAxisLayout {
  const byId = new Map(tasks.map((t) => [t.id, t] as const));

  // Bucket blocks by taskId so the per-root subtree walk is cheap.
  const blocksByTask = new Map<string, TimeBlock[]>();
  for (const b of blocks) {
    const arr = blocksByTask.get(b.taskId);
    if (arr) arr.push(b);
    else blocksByTask.set(b.taskId, [b]);
  }

  // Activity timestamp (ms precision) per root + whether it comes from a real
  // TimeBlock (vs. the createdAt fallback). Only genuinely-worked chains get
  // the current-week top lift below.
  const activityByRoot = new Map<string, number>();
  const workedRoots = new Set<string>();
  for (const rid of index.rootIds) {
    const t = byId.get(rid);
    if (!t) continue;
    const ms = rootActivityMs(rid, index, blocksByTask, t.createdAt);
    activityByRoot.set(rid, ms);
    if (subtreeHasBlocks(rid, index, blocksByTask)) workedRoots.add(rid);
  }

  // Week range — only the leftmost (earliest activity) is needed; the right
  // edge is always the current week. Precedence promotion may place nodes
  // past current, but the strip never labels future weeks.
  const currentWeekStartMs = startOfWeekMs(Date.now());
  let firstMs = currentWeekStartMs;
  for (const ms of activityByRoot.values()) {
    const weekMs = startOfWeekMs(ms);
    if (weekMs < firstMs) firstMs = weekMs;
  }
  // Each stage stands for itself: a goal reaches back to its earliest one.
  // And to the week it was first worked on, so that no time lies outside its row.
  const stages = new Map<string, Map<string, number>>();
  const begun = new Map<string, number>();
  for (const rid of index.rootIds) {
    if (!index.staged?.has(rid)) continue;
    const at = new Map((index.childrenOf.get(rid) ?? []).flatMap((id) => {
      const t = byId.get(id);
      return t ? [[id, rootActivityMs(id, index, blocksByTask, t.createdAt)] as const] : [];
    }));
    stages.set(rid, at);
    begun.set(rid, firstWorkMs(rid, index, blocksByTask));
    for (const ms of [...at.values(), begun.get(rid)!]) if (Number.isFinite(ms)) firstMs = Math.min(firstMs, startOfWeekMs(ms));
  }
  const currentWeekCol = Math.round((currentWeekStartMs - firstMs) / MS_PER_WEEK);

  // Activity-driven column per root (before precedence promotion).
  const initialCol = new Map<string, number>();
  for (const [rid, ms] of activityByRoot) {
    initialCol.set(rid, Math.round((startOfWeekMs(ms) - firstMs) / MS_PER_WEEK));
  }

  // ── Precedence promotion ────────────────────────────────────────────────
  // Lift every per-task `precedes` edge to a per-root one. Internal
  // precedence (within the same root subtree) is skipped — the containment
  // layout handles that visually.
  const rootPreds = new Map<string, Set<string>>(); // root → set of roots that must precede it
  for (const [succId, predIds] of index.predecessorsOf) {
    const succRoot = findRoot(succId, index);
    for (const predId of predIds) {
      const predRoot = findRoot(predId, index);
      if (predRoot === succRoot || stages.has(predRoot) || stages.has(succRoot)) continue;
      let preds = rootPreds.get(succRoot);
      if (!preds) {
        preds = new Set();
        rootPreds.set(succRoot, preds);
      }
      preds.add(predRoot);
    }
  }

  // ── Rigid precedence chains ─────────────────────────────────────────────
  // A precedence chain (connected component of cross-root `precedes` edges) is
  // laid out as a RIGID BODY: members sit left→right in topological order with
  // fixed gaps, and the whole chain is translated so its ANCHOR member's left
  // edge lands on a week line. The chain never stretches to span weeks — that
  // was what produced kilometre-long arrows slicing through unrelated tasks.
  //
  // Anchor = the topologically-EARLIEST member worked in the chain's most
  // recent active week; its left edge sits on that week's column line:
  //   · predecessor worked this week        → predecessor's left edge on the line
  //   · only the successor worked this week  → successor's left edge on the line,
  //     its predecessors carried LEFT (rigid; their right edge sits before the line)
  // Everyone else keeps the rigid offset. A solo root is a 1-member chain.
  const rootSuccs = new Map<string, Set<string>>();
  for (const [succ, preds] of rootPreds) {
    for (const p of preds) {
      let s = rootSuccs.get(p);
      if (!s) {
        s = new Set();
        rootSuccs.set(p, s);
      }
      s.add(succ);
    }
  }

  const baseLayout = computeLayout(tasks, index, heights, titleHeights);
  const wOf = (rid: string) => baseLayout.byId.get(rid)?.w ?? G.LEAF_W;
  const hOf = (rid: string) => baseLayout.byId.get(rid)?.h ?? G.LEAF_H;
  // A root's STORED absolute position — the user's manual placement. The group
  // layout is built from these (never recomputed) so the algorithm can only
  // translate a group, never rearrange its insides.
  const gxOf = (rid: string) => byId.get(rid)?.graphX ?? 0;
  const gyOf = (rid: string) => byId.get(rid)?.graphY ?? 0;
  const byActDesc = (a: string, b: string) =>
    (activityByRoot.get(b) ?? 0) - (activityByRoot.get(a) ?? 0);

  // Connected components over the undirected cross-root precedence graph.
  const compOf = new Map<string, number>();
  let nComp = 0;
  for (const rid of index.rootIds) {
    if (compOf.has(rid)) continue;
    const stack = [rid];
    while (stack.length > 0) {
      const cur = stack.pop()!;
      if (compOf.has(cur)) continue;
      compOf.set(cur, nComp);
      for (const p of rootPreds.get(cur) ?? []) if (!compOf.has(p)) stack.push(p);
      for (const s of rootSuccs.get(cur) ?? []) if (!compOf.has(s)) stack.push(s);
    }
    nComp++;
  }
  const compMembers: string[][] = Array.from({ length: nComp }, () => []);
  for (const rid of index.rootIds) compMembers[compOf.get(rid)!]!.push(rid);

  interface Chain {
    members: string[]; // topo order (only used to pick the anchor)
    offsets: number[]; // each member's stored LEFT-edge x relative to the anchor's
    anchorCol: number; // week column the anchor member's left edge sits on
    anchor: string; // the anchor root id (left edge pinned to the week line)
  }
  const chains: Chain[] = [];
  for (const members of compMembers) {
    if (stages.has(members[0]!)) continue;
    const set = new Set(members);
    // Kahn topo sort, ties broken freshest-first.
    const inDeg = new Map<string, number>();
    for (const m of members) {
      let d = 0;
      for (const p of rootPreds.get(m) ?? []) if (set.has(p)) d++;
      inDeg.set(m, d);
    }
    const queue = members.filter((m) => inDeg.get(m) === 0).sort(byActDesc);
    const ordered: string[] = [];
    const seen = new Set<string>();
    while (queue.length > 0) {
      const cur = queue.shift()!;
      if (seen.has(cur)) continue;
      seen.add(cur);
      ordered.push(cur);
      const ready: string[] = [];
      for (const s of rootSuccs.get(cur) ?? []) {
        if (!set.has(s)) continue;
        const nd = (inDeg.get(s) ?? 0) - 1;
        inDeg.set(s, nd);
        if (nd === 0 && !seen.has(s)) ready.push(s);
      }
      for (const s of ready.sort(byActDesc)) queue.push(s);
    }
    for (const m of members) if (!seen.has(m)) ordered.push(m); // cycle-safe

    // Anchor: earliest member in the chain's most-recent active week.
    let anchorCol = 0;
    for (const m of ordered) anchorCol = Math.max(anchorCol, initialCol.get(m) ?? 0);
    let anchorIdx = 0;
    for (let i = 0; i < ordered.length; i++) {
      if ((initialCol.get(ordered[i]!) ?? 0) === anchorCol) {
        anchorIdx = i;
        break;
      }
    }
    // **Internal layout is the USER's — never recomputed (钢筋).** Offsets are
    // each member's stored left edge relative to the anchor's stored left edge,
    // so the group only ever TRANSLATES to bring the anchor onto its week line;
    // relative positions (and thus every arrow's shape) stay exactly as placed.
    const ax = gxOf(ordered[anchorIdx]!);
    chains.push({
      members: ordered,
      offsets: ordered.map((m) => gxOf(m) - ax),
      anchorCol,
      anchor: ordered[anchorIdx]!,
    });
  }

  // ── Column widths + x — each column sized to its WIDEST CHAIN ────────────
  // A week's column must be at least as wide as the widest precedence chain
  // anchored in it (measured rightward from the anchor line to the chain's
  // right edge), so the chain fits INSIDE its week and never bleeds its right
  // edge into the next week's column. Two adjacent week lines are therefore
  // spaced by that widest chain — exactly the "竖线间距 ≥ 最宽任务群" rule.
  const totalCols = currentWeekCol + 1;
  const colW: number[] = new Array(totalCols).fill(MIN_WEEK_COL_W);
  for (const ch of chains) {
    if (ch.anchorCol < 0 || ch.anchorCol >= totalCols) continue;
    let span = 0; // rightward reach from the anchor line to the chain's right edge
    for (let i = 0; i < ch.members.length; i++) {
      span = Math.max(span, ch.offsets[i]! + wOf(ch.members[i]!));
    }
    colW[ch.anchorCol] = Math.max(colW[ch.anchorCol]!, span + INTER_WEEK_GAP);
  }
  const colOfWeek = (ms: number) => Math.max(0, Math.min(currentWeekCol, Math.round((startOfWeekMs(ms) - firstMs) / MS_PER_WEEK)));
  const measure = opts.measure ?? tidyMeasure();
  const rows = new Map<string, TidyPlan>();
  const rowSize = new Map<string, Map<string, number>>();
  for (const [rid, at] of stages) {
    const worked = new Set([...at.keys()].filter((id) => subtreeHasBlocks(id, index, blocksByTask)));
    // In one week: worked on last, first; then those not begun, by due date.
    const kids = inTurn([...at.keys()], byId).sort((a, b) => (worked.has(b) ? at.get(b)! : 0) - (worked.has(a) ? at.get(a)! : 0));
    const nodes = kids.map((id) => tidyNode(byId.get(id)!, baseLayout.byId.get(id)!, index, measure));
    const held = !index.autoInside?.has(rid);
    const plan = planTidy(nodes, linesWithin(kids, index), (id) => colOfWeek(at.get(id)!), held ? (id) => byId.get(id)!.graphY : undefined);
    rows.set(rid, plan);
    rowSize.set(rid, new Map(nodes.map((n) => [n.id, n.h])));
    for (const [col, w] of plan.groupW) colW[col] = Math.max(colW[col]!, w + INTER_WEEK_GAP);
  }
  const colX: number[] = new Array(totalCols).fill(0);
  for (let c = 1; c < totalCols; c++) colX[c] = colX[c - 1]! + colW[c - 1]!;

  // ── Across: stages on their weeks, groups by translation only ────────────
  // A group keeps its exact internal shape (钢筋): its anchor's left edge goes
  // onto the week line and every other member follows at its stored offset.
  interface Row { ids: string[]; top: number; h: number; x0: number; x1: number; act: number; fresh: boolean; held: boolean; alone: boolean }
  const positions: Places = new Map();
  const colByRoot = new Map<string, number>();
  const list: Row[] = [];
  for (const ch of chains) {
    const c = Math.max(0, Math.min(ch.anchorCol, totalCols - 1));
    const stays = opts.live && ch.members.every((m) => byId.get(m)?.graphX !== undefined);
    ch.members.forEach((m, i) => {
      positions.set(m, { graphX: stays ? gxOf(m) : colX[c]! + ch.offsets[i]!, graphY: gyOf(m) });
      colByRoot.set(m, ch.anchorCol);
    });
    const top = Math.min(...ch.members.map(gyOf));
    list.push({
      ids: ch.members,
      top,
      h: Math.max(...ch.members.map((m) => gyOf(m) + hOf(m))) - top,
      x0: Math.min(...ch.members.map((m) => positions.get(m)!.graphX)),
      x1: Math.max(...ch.members.map((m) => positions.get(m)!.graphX + wOf(m))),
      act: Math.max(...ch.members.map((m) => activityByRoot.get(m) ?? 0)),
      fresh: ch.anchorCol === currentWeekCol && ch.members.some((m) => workedRoots.has(m)),
      held: ch.members.some((m) => byId.get(m)!.graphHand?.at ?? putByHand(byId.get(m)!)),
      alone: false,
    });
  }
  for (const [rid, plan] of rows) {
    const since = begun.get(rid)!;
    const first = Math.min(...plan.group.values(), ...(Number.isFinite(since) ? [colOfWeek(since)] : []));
    const from = colX[first]!;
    const { pos, width } = plan.place((col) => colX[col]! - from);
    let h = 0;
    for (const [id, p] of pos) {
      const w = width.get(id);
      positions.set(id, { graphX: p.x, graphY: p.y, ...(w === undefined ? {} : { graphW: w }) });
      h = Math.max(h, p.y + rowSize.get(rid)!.get(id)!);
    }
    positions.set(rid, { graphX: from - G.PAD, graphY: gyOf(rid) });
    const act = activityByRoot.get(rid) ?? 0;
    colByRoot.set(rid, colOfWeek(act));
    list.push({
      ids: [rid],
      top: gyOf(rid),
      h: Math.max(byId.get(rid)?.graphH ?? 0, (titleHeights?.get(rid) ?? G.TITLE_H) + 2 * G.PAD + h + G.FOOTER_H),
      x0: -Infinity,
      x1: Infinity,
      act,
      fresh: workedRoots.has(rid) && colOfWeek(act) === currentWeekCol,
      held: byId.get(rid)!.graphHand?.at ?? putByHand(byId.get(rid)!),
      alone: true,
    });
  }

  // ── Down: what was worked on this week first, the freshest on top ────────
  // Always a whole group or row at a time. The rest keep the order they have;
  // what was put somewhere by hand is not drawn upwards, the others close up.
  if (!opts.live) {
    const placed: Row[] = [];
    const clear = (r: Row) => placed.reduce((y, p) => (p.x0 < r.x1 && r.x0 < p.x1 ? Math.max(y, p.top + p.h + (p.alone || r.alone ? ROW_GAP : G.NODE_GAP)) : y), 0);
    const settle = (r: Row, top: number) => {
      const dy = top - r.top;
      if (dy) for (const id of r.ids) positions.get(id)!.graphY += dy;
      placed.push({ ...r, top });
    };
    for (const r of list.filter((x) => x.fresh).sort((a, b) => b.act - a.act)) {
      // One below the other, not side by side: the order is what it says.
      settle(r, placed.reduce((y, p) => Math.max(y, p.top + p.h + (p.alone || r.alone ? ROW_GAP : G.NODE_GAP)), 0));
    }
    for (const r of list.filter((x) => !x.fresh).sort((a, b) => a.top - b.top || b.act - a.act)) {
      settle(r, r.held ? Math.max(r.top, clear(r)) : clear(r));
    }
  }

  // ── Week strip — past + current only ───────────────────────────────────
  const weeks: TimeAxisWeek[] = [];
  // Calendar weeks, not `+= 7 × 24 h` — across a DST switch the latter drifts
  // off midnight and, at the autumn fall-back, labels each week with the day
  // before its real start (lib/calendarDays.ts).
  for (let c = 0; c <= currentWeekCol; c++) {
    weeks.push({
      weekStartMs: addWeeks(firstMs, c).getTime(),
      col: c,
      colX: colX[c] ?? 0,
      colW: colW[c] ?? MIN_WEEK_COL_W,
    });
  }

  const anchorRoots = new Set([...chains.map((ch) => ch.anchor), ...stages.keys()]);
  return { positions, weeks, currentWeekCol, activityByRoot, colByRoot, anchorRoots };
}
