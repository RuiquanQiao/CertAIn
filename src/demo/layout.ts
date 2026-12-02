/**
 * Where the demo's sub-tasks sit inside their goal, laid out the way a person
 * would (docs/ai-agent.md X6): each "must finish before" chain runs left to
 * right in one row, and tasks that can run side by side stack in one column.
 *
 * - Column = the longest chain of predecessors before the task.
 * - A task with no predecessor moves right next to its earliest successor, so
 *   two tasks feeding the same next step stand side by side.
 * - Within a column, tasks that continue a chain come first, so the chain stays
 *   one straight row; the rest follow in their original order.
 *
 * Pure and deterministic: same input, same grid.
 */
export interface Cell {
  col: number;
  row: number;
}

/** `edges` are [from, to] indices into 0..n-1, meaning "from must finish before to". */
export function chainLayout(n: number, edges: readonly (readonly [number, number])[]): Cell[] {
  const inRange = edges.filter(([a, b]) => a >= 0 && a < n && b >= 0 && b < n && a !== b);
  const hasPred = (s: number) => inRange.some(([, b]) => b === s);

  // Longest-path depth. n passes settle any DAG; a cycle just stops growing at n.
  const depth = new Array<number>(n).fill(0);
  for (let pass = 0; pass < n; pass++) {
    for (const [a, b] of inRange) depth[b] = Math.min(n, Math.max(depth[b] ?? 0, (depth[a] ?? 0) + 1));
  }
  for (let s = 0; s < n; s++) {
    if (hasPred(s)) continue;
    const next = inRange.filter(([a]) => a === s).map(([, b]) => (depth[b] ?? 0) - 1);
    if (next.length) depth[s] = Math.max(depth[s] ?? 0, Math.min(...next));
  }

  const order = [...Array(n).keys()].sort((a, b) => Number(!hasPred(a)) - Number(!hasPred(b)) || a - b);
  const rowsUsed = new Map<number, number>();
  const cells: Cell[] = new Array<Cell>(n);
  for (const s of order) {
    const col = depth[s] ?? 0;
    const row = rowsUsed.get(col) ?? 0;
    rowsUsed.set(col, row + 1);
    cells[s] = { col, row };
  }
  return cells;
}
