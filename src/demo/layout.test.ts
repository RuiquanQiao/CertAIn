import { describe, expect, it } from 'vitest';
import { chainLayout } from './layout';

describe('chainLayout (website demo grid)', () => {
  it('lays a plain chain out in one row, left to right', () => {
    expect(chainLayout(4, [[0, 1], [1, 2], [2, 3]])).toEqual([
      { col: 0, row: 0 },
      { col: 1, row: 0 },
      { col: 2, row: 0 },
      { col: 3, row: 0 },
    ]);
  });

  it('puts two tasks feeding the same step side by side, chain on top', () => {
    // The portfolio goal: pick → build → deploy → feedback, and write → deploy.
    const cells = chainLayout(5, [[0, 2], [1, 3], [2, 3], [3, 4]]);
    expect(cells).toEqual([
      { col: 0, row: 0 }, // pick
      { col: 1, row: 1 }, // write: next to deploy, under build
      { col: 1, row: 0 }, // build continues the chain, so it keeps row 0
      { col: 2, row: 0 }, // deploy
      { col: 3, row: 0 }, // feedback
    ]);
  });

  it('stacks unrelated tasks in the first column', () => {
    expect(chainLayout(3, [])).toEqual([
      { col: 0, row: 0 },
      { col: 0, row: 1 },
      { col: 0, row: 2 },
    ]);
  });

  it('handles nothing at all', () => {
    expect(chainLayout(0, [])).toEqual([]);
  });

  it('ignores edges to tasks that do not exist and self-loops', () => {
    expect(chainLayout(2, [[0, 5], [1, 1], [-1, 0]])).toEqual([
      { col: 0, row: 0 },
      { col: 0, row: 1 },
    ]);
  });

  it('terminates on a cycle and keeps every cell within bounds', () => {
    const cells = chainLayout(3, [[0, 1], [1, 2], [2, 0]]);
    expect(cells).toHaveLength(3);
    for (const c of cells) {
      expect(c.col).toBeGreaterThanOrEqual(0);
      expect(c.col).toBeLessThanOrEqual(3);
    }
  });

  it('never puts two tasks in the same cell (many tasks)', () => {
    const n = 200;
    const edges: [number, number][] = [];
    for (let i = 0; i + 1 < n; i += 2) edges.push([i, i + 1]);
    const cells = chainLayout(n, edges);
    const keys = new Set(cells.map((c) => `${c.col}:${c.row}`));
    expect(keys.size).toBe(n);
  });
});
