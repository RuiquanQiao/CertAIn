import { describe, expect, it } from 'vitest';
import { boxesOverlap, G, linePoints, type Box } from './graphLayout';
import { isotonic, planTidy, tidy, type TidyNode } from './graphTidy';

/** What makes an arrangement good to look at, each as a number (docs/views/graph.md P6). */
const leaf = (id: string, w: number = G.LEAF_W, h: number = G.LEAF_H): TidyNode => ({ id, w, h, fit: true });
type Edges = Array<[string, string]>;
function look(nodes: TidyNode[], edges: Edges) {
  const { pos, width } = tidy(nodes, edges);
  const box = new Map<string, Box>(nodes.map((n) => [n.id, { ...pos.get(n.id)!, w: width.get(n.id) ?? n.w, h: n.h }]));
  const all = [...box.values()];
  return {
    box,
    overlaps: all.flatMap((a, i) => all.slice(i + 1).filter((b) => boxesOverlap(a, b))).length,
    through: edges.reduce((n, [a, b]) => n + [...box].filter(([id, x]) => id !== a && id !== b && linePoints(box.get(a)!, box.get(b)!).some((p) => p.x > x.x && p.x < x.x + x.w && p.y > x.y && p.y < x.y + x.h)).length, 0),
    backwards: edges.filter(([a, b]) => box.get(b)!.x < box.get(a)!.x + box.get(a)!.w + G.SIBLING_GAP_X).length,
    slope: edges.reduce((n, [a, b]) => n + Math.abs(mid(box.get(a)!) - mid(box.get(b)!)), 0),
    size: { w: Math.max(...all.map((b) => b.x + b.w)) - Math.min(...all.map((b) => b.x)), h: Math.max(...all.map((b) => b.y + b.h)) - Math.min(...all.map((b) => b.y)) },
    at0: Math.min(...all.map((b) => b.x)) === 0 && Math.min(...all.map((b) => b.y)) === 0,
  };
}
const mid = (b: Box) => b.y + b.h / 2;

describe('a series', () => {
  it('stands in one row, one gap, its lines level, whatever the heights', () => {
    const r = look([leaf('a'), leaf('b', 200, 96), leaf('c', 320, 76)], [['a', 'b'], ['b', 'c']]);
    expect(r.slope).toBeLessThanOrEqual(1);
    expect(r.box.get('b')!.x - (r.box.get('a')!.x + 200)).toBe(G.SIBLING_GAP_X);
  });
  it('a fork and the join after it stand level with the middle of what is between', () => {
    const r = look(['a', 'b', 'c', 'd', 'e'].map((x) => leaf(x)), [['a', 'b'], ['a', 'c'], ['a', 'd'], ['b', 'e'], ['c', 'e'], ['d', 'e']]);
    expect(Math.abs(mid(r.box.get('a')!) - mid(r.box.get('c')!))).toBeLessThanOrEqual(1);
    expect(Math.abs(mid(r.box.get('e')!) - mid(r.box.get('c')!))).toBeLessThanOrEqual(1);
    expect(r.box.get('c')!.y - r.box.get('b')!.y).toBe(G.LEAF_H + G.CHILD_GAP);
  });
  it('what waits for nothing stands right before what waits for it', () => {
    const r = look(['a', 'b', 'c', 'x'].map((x) => leaf(x)), [['a', 'b'], ['b', 'c'], ['x', 'c']]);
    expect(r.box.get('x')!.x).toBe(r.box.get('b')!.x);
  });
  it('tasks in one column are equally wide', () => {
    const r = look([leaf('a'), leaf('b', 224), leaf('c', 238), leaf('d', 200)], [['a', 'b'], ['a', 'c'], ['a', 'd']]);
    expect(['b', 'c', 'd'].map((x) => r.box.get(x)!.w)).toEqual([238, 238, 238]);
  });
  it('a line over several columns makes room for itself', () => {
    const r = look(['a', 'b', 'c', 'd'].map((x) => leaf(x)), [['a', 'b'], ['b', 'c'], ['c', 'd'], ['a', 'd']]);
    expect(r.through).toBe(0);
  });
});

describe('tasks with nothing between them', () => {
  it('a few stand in one column, many in a grid near the shape of the window', () => {
    expect(look(['a', 'b', 'c'].map((x) => leaf(x)), []).size.w).toBe(G.LEAF_W);
    for (const n of [6, 9, 12, 20]) {
      const { size } = look(Array.from({ length: n }, (_, i) => leaf(`t${i}`)), []);
      expect(size.w / size.h).toBeGreaterThan(0.9);
      expect(size.w / size.h).toBeLessThan(2.7);
    }
  });
  it('read from left to right, line by line', () => {
    const { box } = look(Array.from({ length: 6 }, (_, i) => leaf(`t${i}`)), []);
    expect(box.get('t1')!.y).toBe(box.get('t0')!.y);
    expect(box.get('t2')!.y).toBe(G.LEAF_H + G.CHILD_GAP);
  });
});

describe('whatever the tasks', () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const many = (most: number, boxes: number, wide: number, high: number, chance: number) => {
    const through: string[] = [];
    for (let k = 0; k < 300; k++) {
      const n = 2 + Math.floor(rnd() * (most - 1));
      const nodes = Array.from({ length: n }, (_, i) => (rnd() < 1 - boxes ? leaf(`${i}`, 200 + Math.floor(rnd() * 220), 56 + 20 * Math.floor(rnd() * 3)) : { id: `${i}`, w: 230 + rnd() * wide, h: 150 + rnd() * high }));
      const edges: Edges = [];
      for (let j = 1; j < n; j++) for (let t = 0; t < 2; t++) if (rnd() < chance / (t + 1)) edges.push([`${Math.floor(rnd() * j)}`, `${j}`]);
      const r = look(nodes, edges);
      expect([r.overlaps, r.backwards, r.at0], JSON.stringify({ nodes, edges })).toEqual([0, 0, true]);
      if (r.through) through.push(JSON.stringify({ nodes, edges }));
    }
    return through;
  };
  it('as people have them: nothing overlaps or runs backwards, and hardly ever does a line run through a box', () => {
    expect(many(8, 0.1, 270, 200, 0.5).length).toBeLessThanOrEqual(300 * 0.01);
  });
  it('entangled, with boxes the size of a window among them: still none overlaps, and a line runs through a box in few', () => {
    expect(many(14, 0.25, 700, 500, 0.6).length).toBeLessThanOrEqual(300 * 0.05);
  });
  it('the same tasks always come to the same', () => {
    const nodes = ['a', 'b', 'c', 'd'].map((x) => leaf(x));
    const edges: Edges = [['a', 'c'], ['b', 'c'], ['b', 'd']];
    expect([...tidy(nodes, edges).pos]).toEqual([...tidy(nodes, edges).pos]);
  });
  it('tasks that wait for each other in a circle are still laid out', () => {
    expect(look(['a', 'b'].map((x) => leaf(x)), [['a', 'b'], ['b', 'a']].slice(0, 1) as Edges).overlaps).toBe(0);
    expect(tidy(['a', 'b'].map((x) => leaf(x)), [['a', 'b'], ['b', 'a']]).pos.size).toBe(2);
  });
});

it('a stage is never in an earlier week than its own, nor than what it waits for', () => {
  const plan = planTidy(['a', 'b', 'c'].map((x) => leaf(x)), [['a', 'b']], (id) => ({ a: 3, b: 1, c: 0 })[id]!);
  expect([...plan.group]).toEqual([['a', 3], ['c', 0], ['b', 3]]);
  const { pos } = plan.place((g) => g * 1000);
  expect(pos.get('a')!.x).toBe(3000);
  expect(pos.get('b')!.x).toBe(3000 + G.LEAF_W + G.SIBLING_GAP_X);
  expect(pos.get('c')!).toEqual({ x: 0, y: 0 });
});

it('isotonic: the closest sequence that never falls', () => {
  expect(isotonic([3, 1, 2, 5], [1, 1, 1, 1])).toEqual([2, 2, 2, 5]);
  expect(isotonic([4, 0], [3, 1])).toEqual([3, 3]);
});
