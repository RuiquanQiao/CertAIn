import { G, linePoints, type Box } from './graphLayout';

/**
 * The arrangement of the tasks inside one box, by code (docs/views/graph.md P6).
 *
 * A layered drawing (Sugiyama): a task stands in a column to the right of
 * everything it waits for; the order within the columns is the one with the
 * fewest crossings; the heights are those that leave the lines as level as the
 * gaps between the boxes permit (least squares, solved column by column with
 * pool-adjacent-violators). Every gap is one of three fixed sizes, and tasks in
 * one column are equally wide.
 *
 * `groupOf` splits the columns further: in a goal with stages a group is a week,
 * and a stage is never further left than the week it belongs to.
 */
export interface TidyNode {
  id: string;
  w: number;
  h: number;
  /** Its width is the app's to choose: made equal within its column. */
  fit?: boolean;
}
export interface Tidied {
  pos: Map<string, { x: number; y: number }>;
  /** Widths of the `fit` nodes. */
  width: Map<string, number>;
}
export interface TidyPlan {
  /** Width each group needs. */
  groupW: Map<number, number>;
  /** The group each node ended up in. */
  group: Map<string, number>;
  /** Places, once it is known where each group begins. */
  place: (groupX: (group: number) => number) => Tidied;
}

/** Between one step and the next, where a line has to be seen. */
const STEP = G.SIBLING_GAP_X;
/** Between tasks of one series. */
const NEAR = G.CHILD_GAP;
/** Between things that have nothing to do with each other: further apart, so
 *  that what belongs together is seen to. */
const APART = G.NODE_GAP;
/** What a box of loose tasks is meant to look like: wider than high, as the
 *  window is. Any value from 1.4 to 1.8 gives much the same. */
const SHAPE = 1.618;
/** What a line keeps from a box it passes. */
const CLEAR = NEAR;

interface Cell { id: string; layer: number; w: number; h: number; through?: true }

export function planTidy(nodes: TidyNode[], edgeList: Array<[string, string]>, groupOf?: (id: string) => number, heldY?: (id: string) => number | undefined): TidyPlan {
  const byId = new Map(nodes.map((n) => [n.id, n] as const));
  const succ = new Map<string, string[]>(nodes.map((n) => [n.id, []]));
  const pred = new Map<string, string[]>(nodes.map((n) => [n.id, []]));
  const edges: Array<[string, string]> = [];
  for (const [a, b] of withoutCycles(nodes.map((n) => n.id), edgeList)) {
    succ.get(a)!.push(b);
    pred.get(b)!.push(a);
    edges.push([a, b]);
  }

  // ── Columns ─────────────────────────────────────────────────────────────
  const order = topological(nodes.map((n) => n.id), succ, pred);
  const group = new Map<string, number>();
  const step = new Map<string, number>();
  for (const id of order) {
    const g = Math.max(groupOf?.(id) ?? 0, ...pred.get(id)!.map((p) => group.get(p)!));
    group.set(id, g);
    step.set(id, Math.max(0, ...pred.get(id)!.filter((p) => group.get(p) === g).map((p) => step.get(p)! + 1)));
  }
  // What waits for nothing stands right before what waits for it, not at the far left.
  for (const id of [...order].reverse()) {
    const here = (x: string) => group.get(x) === group.get(id);
    const after = succ.get(id)!.filter(here);
    const before = pred.get(id)!.filter(here);
    if (!after.length || after.length <= before.length) continue;
    step.set(id, Math.max(step.get(id)!, Math.min(...after.map((s) => step.get(s)!)) - 1));
  }

  // Loose tasks in a box without weeks fill a grid of their own below the rest.
  const loose = groupOf ? [] : nodes.filter((n) => !succ.get(n.id)!.length && !pred.get(n.id)!.length);
  const isLoose = new Set(loose.map((n) => n.id));
  const linked = nodes.filter((n) => !isLoose.has(n.id));

  const key = (id: string) => group.get(id)! * 1000 + step.get(id)!;
  const keys = [...new Set(linked.map((n) => key(n.id)))].sort((a, b) => a - b);
  const layerOf = (id: string) => keys.indexOf(key(id));
  const width = new Map<string, number>();
  const layerW = keys.map((k) => columnWidth(linked.filter((n) => key(n.id) === k), width));
  const groupW = new Map<number, number>();
  const layerX = keys.map((k, i) => {
    const g = Math.floor(k / 1000);
    const x = groupW.has(g) ? groupW.get(g)! + STEP : 0;
    groupW.set(g, x + layerW[i]!);
    return x;
  });

  const place = (groupX: (g: number) => number): Tidied => {
    const pos = new Map<string, { x: number; y: number }>();
    const xOf = (layer: number) => groupX(Math.floor(keys[layer]! / 1000)) + layerX[layer]!;
    const bottom = keys.map(() => 0);
    const put = (id: string, y: number, dx = 0) => pos.set(id, { x: xOf(layerOf(id)) + dx, y: Math.round(y) });
    if (heldY) {
      // Heights set by hand are kept; only what would overlap gives way, downwards.
      const at = (id: string) => heldY(id) ?? 1e9;
      for (const n of [...linked].sort((a, b) => at(a.id) - at(b.id))) {
        const l = layerOf(n.id);
        const y = Math.max(heldY(n.id) ?? 0, bottom[l]!);
        put(n.id, y);
        bottom[l] = y + n.h + NEAR;
      }
      return { pos, width };
    }
    for (const ids of components(linked.map((n) => n.id), succ, pred)) {
      const mine = new Set(ids);
      const ys = heights(ids.map((id) => ({ id, layer: layerOf(id), w: width.get(id) ?? byId.get(id)!.w, h: byId.get(id)!.h })), edges.filter(([a]) => mine.has(a)), xOf, layerW);
      const layers = ids.map(layerOf);
      const [lo, hi] = [Math.min(...layers), Math.max(...layers)];
      const top = Math.max(...bottom.slice(lo, hi + 1));
      for (const id of ids) put(id, top + ys.get(id)!.y, ys.get(id)!.dx);
      const end = Math.max(...ids.map((id) => pos.get(id)!.y + byId.get(id)!.h)) + APART;
      for (let l = lo; l <= hi; l++) bottom[l] = end;
    }
    if (loose.length) {
      const top = Math.max(0, ...bottom);
      const cols = gridColumns(loose, linked.length ? Math.max(...keys.map((_, l) => xOf(l) + layerW[l]!)) : undefined);
      let x = 0;
      const colX: number[] = [];
      for (let c = 0; c < cols; c++) {
        colX.push(x);
        x += columnWidth(loose.filter((_, i) => i % cols === c), width) + NEAR;
      }
      const end = colX.map(() => top);
      loose.forEach((n, i) => {
        const c = i % cols;
        pos.set(n.id, { x: Math.round(colX[c]!), y: Math.round(end[c]!) });
        end[c] = end[c]! + n.h + NEAR;
      });
    }
    return { pos, width };
  };
  return { groupW, group, place };
}

/** Everything in one box, with nothing held. */
export const tidy = (nodes: TidyNode[], edges: Array<[string, string]>): Tidied => planTidy(nodes, edges).place(() => 0);

/** Equal widths for what may be made equal; the width of the whole column. */
function columnWidth(col: TidyNode[], width: Map<string, number>): number {
  const fits = col.filter((n) => n.fit);
  const w = Math.max(0, ...fits.map((n) => n.w));
  for (const n of fits) width.set(n.id, w);
  return Math.max(w, 0, ...col.map((n) => n.w));
}

/** As many columns as bring the grid closest to `SHAPE`, or to `within` if the
 *  tasks above it have set a width. */
function gridColumns(nodes: TidyNode[], within?: number): number {
  let best = 1;
  let off = Infinity;
  for (let c = 1; c <= nodes.length; c++) {
    const ws = Array.from({ length: c }, (_, k) => Math.max(...nodes.filter((_, i) => i % c === k).map((n) => n.w)));
    const hs = Array.from({ length: c }, (_, k) => nodes.filter((_, i) => i % c === k).reduce((s, n) => s + n.h + NEAR, -NEAR));
    const w = ws.reduce((s, x) => s + x + NEAR, -NEAR);
    if (within !== undefined) {
      if (w <= within) best = c;
      continue;
    }
    const d = Math.abs(Math.log(w / Math.max(...hs) / SHAPE));
    if (d < off - 1e-9) [best, off] = [c, d];
  }
  return best;
}

function withoutCycles(ids: string[], list: Array<[string, string]>): Array<[string, string]> {
  const known = new Set(ids);
  const out = new Map<string, Set<string>>(ids.map((id) => [id, new Set()]));
  const reaches = (from: string, to: string): boolean => {
    const seen = new Set<string>();
    const stack = [from];
    while (stack.length) {
      const cur = stack.pop()!;
      if (cur === to) return true;
      if (seen.has(cur)) continue;
      seen.add(cur);
      stack.push(...out.get(cur)!);
    }
    return false;
  };
  const kept: Array<[string, string]> = [];
  for (const [a, b] of list) {
    if (a === b || !known.has(a) || !known.has(b) || out.get(a)!.has(b) || reaches(b, a)) continue;
    out.get(a)!.add(b);
    kept.push([a, b]);
  }
  return kept;
}

function topological(ids: string[], succ: Map<string, string[]>, pred: Map<string, string[]>): string[] {
  const left = new Map(ids.map((id) => [id, pred.get(id)!.length] as const));
  const queue = ids.filter((id) => !left.get(id));
  for (let i = 0; i < queue.length; i++)
    for (const s of succ.get(queue[i]!)!) {
      left.set(s, left.get(s)! - 1);
      if (!left.get(s)) queue.push(s);
    }
  return queue;
}

function components(ids: string[], succ: Map<string, string[]>, pred: Map<string, string[]>): string[][] {
  const seen = new Set<string>();
  const out: string[][] = [];
  for (const start of ids) {
    if (seen.has(start)) continue;
    const mine = new Set([start]);
    for (const id of mine) for (const n of [...succ.get(id)!, ...pred.get(id)!]) mine.add(n);
    for (const id of mine) seen.add(id);
    out.push(ids.filter((id) => mine.has(id)));
  }
  return out;
}

/** The heights within one connected series, from 0 down, and how far into its
 *  column a box is moved so that its own lines miss its neighbours. */
function heights(nodes: Cell[], edges: Array<[string, string]>, xOf: (layer: number) => number, layerW: number[]): Map<string, { y: number; dx: number }> {
  const cells = new Map<string, Cell>(nodes.map((n) => [n.id, n]));
  const lo = Math.min(...nodes.map((n) => n.layer));
  const rows: Cell[][] = Array.from({ length: Math.max(...nodes.map((n) => n.layer)) - lo + 1 }, () => []);
  for (const n of nodes) rows[n.layer - lo]!.push(n);
  // A line over several columns takes up room in those it passes.
  const near = new Map<string, string[]>(nodes.map((n) => [n.id, []]));
  const join = (a: string, b: string) => { near.get(a)!.push(b); near.get(b)!.push(a); };
  for (const [a, b] of edges) {
    let from = a;
    for (let l = cells.get(a)!.layer + 1; l < cells.get(b)!.layer; l++) {
      const c: Cell = { id: `${a}>${b}@${l}`, layer: l, w: 0, h: 0, through: true };
      cells.set(c.id, c);
      near.set(c.id, []);
      rows[l - lo]!.push(c);
      join(from, c.id);
      from = c.id;
    }
    join(from, b);
  }

  // ── Order within the columns: fewest crossings ───────────────────────────
  const crossings = (left: Cell[], right: Cell[]): number => {
    const at = new Map(right.map((c, i) => [c.id, i] as const));
    const ends = left.map((c) => near.get(c.id)!.flatMap((n) => at.get(n) ?? []));
    let n = 0;
    for (let i = 0; i < ends.length; i++) for (let j = i + 1; j < ends.length; j++) for (const p of ends[i]!) for (const q of ends[j]!) if (p > q) n++;
    return n;
  };
  const around = (i: number) => (i > 0 ? crossings(rows[i - 1]!, rows[i]!) : 0) + (i + 1 < rows.length ? crossings(rows[i]!, rows[i + 1]!) : 0);
  const total = () => rows.reduce((s, _, i) => s + (i ? crossings(rows[i - 1]!, rows[i]!) : 0), 0);
  let best = rows.map((r) => [...r]);
  let fewest = total();
  for (let sweep = 0; sweep < 12 && fewest > 0; sweep++) {
    const down = sweep % 2 === 0;
    for (let k = 1; k < rows.length; k++) {
      const i = down ? k : rows.length - 1 - k;
      const at = new Map(rows[down ? i - 1 : i + 1]!.map((c, n) => [c.id, n] as const));
      const mean = new Map(rows[i]!.map((c, n) => {
        const xs = near.get(c.id)!.flatMap((x) => at.get(x) ?? []);
        return [c.id, xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : n] as const;
      }));
      rows[i]!.sort((a, b) => mean.get(a.id)! - mean.get(b.id)!);
    }
    for (let again = true, round = 0; again && round < 8; round++) {
      again = false;
      rows.forEach((r, i) => {
        for (let k = 0; k + 1 < r.length; k++) {
          const was = around(i);
          [r[k], r[k + 1]] = [r[k + 1]!, r[k]!];
          if (around(i) < was) again = true;
          else [r[k], r[k + 1]] = [r[k + 1]!, r[k]!];
        }
      });
    }
    const now = total();
    if (now < fewest) [fewest, best] = [now, rows.map((r) => [...r])];
  }
  best.forEach((r, i) => { rows[i] = r; });

  // ── Heights: lines as level as the gaps allow ────────────────────────────
  const gap = (a: Cell, b: Cell) => (a.h + b.h) / 2 + NEAR;
  const level = (): Map<string, number> => {
    const mid = new Map<string, number>();
    for (const r of rows) {
      let y = 0;
      r.forEach((c, i) => { y += i ? gap(r[i - 1]!, c) : 0; mid.set(c.id, y); });
    }
    for (let round = 0; round < 60; round++) {
      let most = 0;
      const turn = round % 2 ? [...rows].reverse() : rows;
      for (const r of turn) {
        const offset: number[] = [];
        r.forEach((c, i) => offset.push(i ? offset[i - 1]! + gap(r[i - 1]!, c) : 0));
        const want = r.map((c, i) => {
          const ns = near.get(c.id)!;
          return (ns.length ? ns.reduce((s, n) => s + mid.get(n)!, 0) / ns.length : mid.get(c.id)!) - offset[i]!;
        });
        const got = isotonic(want, r.map((c) => near.get(c.id)!.length || 0.01));
        r.forEach((c, i) => {
          const y = got[i]! + offset[i]!;
          most = Math.max(most, Math.abs(y - mid.get(c.id)!));
          mid.set(c.id, y);
        });
      }
      if (most < 0.1) break;
    }
    return mid;
  };

  // ── A line that still touches a box it only passes: the box makes way ────
  // Downwards; or, where a narrow box stands in the column of a wide one, its
  // line may be made to begin at the far side of the column. What works is kept.
  interface Way { y: Map<string, number>; right: Set<string>; touched: number }
  const made = (mid: Map<string, number>, right: Set<string>): Way => {
    const y = new Map(nodes.map((n) => [n.id, Math.round(mid.get(n.id)! - n.h / 2)] as const));
    const box = (id: string): Box => { const n = cells.get(id)!; return { x: xOf(n.layer) + (right.has(id) ? layerW[n.layer]! - n.w : 0), y: y.get(id)!, w: n.w, h: n.h }; };
    /** Where the line from `a` to `b` is, over the width of `n`; nothing when it keeps clear. */
    const touches = (a: string, b: string, n: Box, clear: number) => {
      const under = linePoints(box(a), box(b)).filter((p) => p.x > n.x - clear && p.x < n.x + n.w + clear);
      if (!under.length) return undefined;
      const low = Math.max(...under.map((p) => p.y));
      return low < n.y - clear / 2 || Math.min(...under.map((p) => p.y)) > n.y + n.h + clear / 2 ? undefined : low;
    };
    const passed = (each: (a: string, b: string, real: Cell[], i: number, clear: number) => void) => {
      for (const [a, b] of edges) {
        const [la, lb] = [cells.get(a)!.layer, cells.get(b)!.layer];
        for (let l = la; l <= lb; l++) {
          const real = rows[l - lo]!.filter((c) => !c.through);
          for (let i = 0; i < real.length; i++) if (real[i]!.id !== a && real[i]!.id !== b) each(a, b, real, i, l === la || l === lb ? 0 : CLEAR);
        }
      }
    };
    for (let round = 0; round < 40; round++) {
      let moved = false;
      passed((a, b, real, i, clear) => {
        const n = box(real[i]!.id);
        const low = touches(a, b, n, clear);
        // A box above one of the two ends cannot get out of the way downwards.
        if (low === undefined || (clear === 0 && [a, b].some((e) => cells.get(e)!.layer === real[i]!.layer && y.get(e)! > n.y))) return;
        let dy = low + CLEAR - n.y;
        for (let k = i; k < real.length && dy > 0; k++) {
          const was = y.get(real[k]!.id)!;
          y.set(real[k]!.id, Math.round(was + dy));
          const next = real[k + 1];
          dy = next ? was + dy + real[k]!.h + NEAR - y.get(next.id)! : 0;
        }
        moved = true;
      });
      if (!moved) break;
    }
    let touched = 0;
    passed((a, b, real, i) => { if (touches(a, b, box(real[i]!.id), 0) !== undefined) touched++; });
    return { y, right, touched };
  };
  const bestOf = (): Way => {
    const mid = level();
    let way = made(mid, new Set());
    for (const n of nodes) {
      if (!way.touched) break;
      if (n.w >= layerW[n.layer]! || !edges.some(([a]) => a === n.id)) continue;
      const other = made(mid, new Set([...way.right, n.id]));
      if (other.touched < way.touched) way = other;
    }
    return way;
  };
  let way = bestOf();
  // Still touching: another order of neighbours, if it costs no crossing.
  for (const r of rows) {
    for (let k = 0; k + 1 < r.length && way.touched; k++) {
      [r[k], r[k + 1]] = [r[k + 1]!, r[k]!];
      const other = total() <= fewest ? bestOf() : way;
      if (other.touched < way.touched) way = other;
      else [r[k], r[k + 1]] = [r[k + 1]!, r[k]!];
    }
  }
  const { y, right } = way;
  const top = Math.min(...y.values());
  return new Map([...y].map(([id, v]) => [id, { y: v - top, dx: right.has(id) ? layerW[cells.get(id)!.layer]! - cells.get(id)!.w : 0 }] as const));
}

/** The closest non-decreasing sequence, by least squares (pool adjacent violators). */
export function isotonic(want: number[], weight: number[]): number[] {
  const blocks: { sum: number; weight: number; n: number }[] = [];
  want.forEach((v, i) => {
    blocks.push({ sum: v * weight[i]!, weight: weight[i]!, n: 1 });
    while (blocks.length > 1) {
      const b = blocks[blocks.length - 1]!;
      const a = blocks[blocks.length - 2]!;
      if (a.sum / a.weight <= b.sum / b.weight) break;
      blocks.splice(-2, 2, { sum: a.sum + b.sum, weight: a.weight + b.weight, n: a.n + b.n });
    }
  });
  return blocks.flatMap((b) => Array<number>(b.n).fill(b.sum / b.weight));
}
