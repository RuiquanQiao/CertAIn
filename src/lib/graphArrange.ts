import type { Task } from '@/types/domain';
import { putByHand, type TaskTreeIndex } from './taskTree';
import { computeLayout, G } from './graphLayout';
import { fittedWidth, graphMeasureFont, titleHeight } from './graphMeasure';
import { tidy, type TidyNode } from './graphTidy';

/** Where a task goes, and how wide it is when that is the app's to say. */
export type Place = Required<Pick<Task, 'graphX' | 'graphY'>> & Pick<Task, 'graphW'>;
export type Places = Map<string, Place>;

export const withPlaces = (tasks: Task[], places: Places): Task[] =>
  places.size ? tasks.map((t) => { const p = places.get(t.id); return p ? { ...t, ...p } : t; }) : tasks;

export interface TidyMeasure { width: (title: string) => number; height: (title: string, w: number) => number }
const byFont = new Map<string, TidyMeasure>();
/** Measuring text is the dear part, and the same titles come again and again. */
export function tidyMeasure(font = graphMeasureFont()): TidyMeasure {
  let m = byFont.get(font);
  if (!m) {
    const known = new Map<string, number>();
    const once = (k: string, f: () => number) => {
      let v = known.get(k);
      if (v === undefined) {
        if (known.size > 5000) known.clear();
        known.set(k, (v = f()));
      }
      return v;
    };
    m = { width: (title) => once(title, () => fittedWidth(title, font)), height: (title, w) => once(`${w}|${title}`, () => titleHeight(title, w, font)) };
    byFont.set(font, m);
  }
  return m;
}

/** Whether the app decides the width of this task: nothing in it, and its user
 *  has not pulled it to a size. */
export const autoSized = (t: Task, index: TaskTreeIndex): boolean =>
  !index.childrenOf.has(t.id) && t.graphH === undefined && !(t.graphHand?.size ?? (t.graphW !== undefined && putByHand(t)));

export function tidyNode(t: Task, size: { w: number; h: number }, index: TaskTreeIndex, measure: TidyMeasure): TidyNode {
  if (!autoSized(t, index)) return { id: t.id, w: size.w, h: size.h };
  const w = measure.width(t.title ?? '');
  // At least as wide as its title needs: what it was laid out with holds.
  return { id: t.id, w, h: (t.graphW ?? G.LEAF_W) >= w ? size.h : measure.height(t.title ?? '', w), fit: true };
}

/** The `precedes` lines between the children of one box, or from inside one of
 *  them to inside another. */
export function linesWithin(kids: string[], index: TaskTreeIndex): Array<[string, string]> {
  const mine = new Set(kids);
  const out: Array<[string, string]> = [];
  const into = (id: string) => {
    for (let cur: string | undefined = id; cur !== undefined; cur = index.parentOf.get(cur)) if (mine.has(cur)) return cur;
    return undefined;
  };
  const stack = [...kids];
  while (stack.length) {
    const id = stack.pop()!;
    stack.push(...(index.childrenOf.get(id) ?? []));
    for (const s of index.successorsOf.get(id) ?? []) {
      const [a, b] = [into(id), into(s)];
      if (a && b && a !== b) out.push([a, b]);
    }
  }
  return out;
}

/** Due first, first; then as they came. */
export const inTurn = (kids: string[], byId: Map<string, Task>): string[] =>
  [...kids].sort((a, b) => (byId.get(a)?.deadline ?? Infinity) - (byId.get(b)?.deadline ?? Infinity) || 0);

/**
 * Arrange the inside of every box that is the app's to arrange, the innermost
 * first, since the size of one is what the next is laid out with. Goals with
 * stages are left out: their children stand in time (`computeTimeAxisLayout`).
 */
export function arrangeInside(tasks: Task[], index: TaskTreeIndex, heights?: Map<string, number>, titleHeights?: Map<string, number>, measure: TidyMeasure = tidyMeasure()): Places {
  const places: Places = new Map();
  const depth = (id: string) => { let n = 0; for (let p = index.parentOf.get(id); p !== undefined; p = index.parentOf.get(p)) n++; return n; };
  const byDepth = new Map<number, string[]>();
  for (const id of index.autoInside ?? []) {
    if (index.staged?.has(id)) continue;
    const d = depth(id);
    byDepth.set(d, [...(byDepth.get(d) ?? []), id]);
  }
  if (!byDepth.size) return places;
  let cur = tasks;
  let hs = heights;
  for (const d of [...byDepth.keys()].sort((a, b) => b - a)) {
    const layout = computeLayout(cur, index, hs, titleHeights);
    const byId = new Map(cur.map((t) => [t.id, t] as const));
    const now: Places = new Map();
    for (const box of byDepth.get(d)!) {
      const kids = inTurn(index.childrenOf.get(box)!, byId).filter((k) => layout.byId.has(k));
      const nodes = kids.map((k) => tidyNode(byId.get(k)!, layout.byId.get(k)!, index, measure));
      const { pos, width } = tidy(nodes, linesWithin(kids, index));
      for (const n of nodes) {
        const t = byId.get(n.id)!;
        const p = pos.get(n.id)!;
        const w = width.get(n.id);
        if (t.graphX === p.x && t.graphY === p.y && (w === undefined || (t.graphW ?? G.LEAF_W) === w)) continue;
        now.set(n.id, { graphX: p.x, graphY: p.y, ...(w === undefined ? {} : { graphW: w }) });
      }
    }
    if (!now.size) continue;
    hs = heightsAfter(cur, now, hs, measure);
    cur = withPlaces(cur, now);
    for (const [id, p] of now) places.set(id, p);
  }
  return places;
}

/** Heights once the widths in `places` hold. */
export function heightsAfter(tasks: Task[], places: Places, heights: Map<string, number> | undefined, measure: TidyMeasure): Map<string, number> | undefined {
  let out = heights;
  for (const t of tasks) {
    const w = places.get(t.id)?.graphW;
    if (w === undefined || w === (t.graphW ?? G.LEAF_W)) continue;
    if (out === heights) out = new Map(heights);
    out!.set(t.id, w > (t.graphW ?? G.LEAF_W) && (heights?.get(t.id) ?? Infinity) <= G.LEAF_H ? heights!.get(t.id)! : measure.height(t.title ?? '', w));
  }
  return out;
}
