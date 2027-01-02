import { describe, expect, it } from 'vitest';
import type { Task, TaskRelation } from '@/types/domain';
import { buildScale } from '../../e2e/perf/scale';
import { boxesOverlap, computeLayout, crossedBoxes, resolveOverlaps } from './graphLayout';
import { settleGraphPositions } from './graphSettle';
import { buildTaskTreeIndex } from './taskTree';

/** No line runs through a task it has nothing to do with (docs/views/graph.md P1). */
const NOW = Date.UTC(2026, 0, 2); // laid out by hand: before the app arranged anything
const T = (id: string, graphX: number, graphY: number, more: Partial<Task> = {}) => ({ id, title: id, status: 'todo', createdAt: NOW, updatedAt: NOW, graphX, graphY, ...more }) as Task;
const R = (from: string, to: string, type: 'contains' | 'precedes' = 'precedes'): TaskRelation => ({ id: `${from}-${to}`, fromTaskId: from, toTaskId: to, type, createdAt: NOW });
type State = { tasks: Task[]; rels: TaskRelation[] };
const crossed = ({ tasks, rels }: State) => {
  const index = buildTaskTreeIndex(tasks, rels);
  // What the app arranges is looked at as well, though nothing there is moved for it.
  return crossedBoxes(computeLayout(tasks, index), { ...index, staged: undefined, autoInside: undefined });
};
const overlapping = ({ tasks, rels }: State) => {
  const index = buildTaskTreeIndex(tasks, rels);
  const { byId } = computeLayout(tasks, index);
  return [index.rootIds, ...index.childrenOf.values()].flatMap((g) => g.flatMap((a, i) => g.slice(i + 1).filter((b) => boxesOverlap(byId.get(a)!, byId.get(b)!)).map((b) => `${a}/${b}`)));
};
/** As the app does it: until there is nothing left to write. */
function settle(s: State, most = 12): State & { rounds: number } {
  let { tasks, rels } = s;
  for (let n = 0; n < most; n++) {
    const { writes, railWrites } = settleGraphPositions(tasks, buildTaskTreeIndex(tasks, rels), rels, []);
    if (!writes.size && !railWrites.size) return { tasks, rels, rounds: n };
    tasks = tasks.map((t) => ({ ...t, ...writes.get(t.id) }));
    rels = rels.map((r) => ({ ...r, ...railWrites.get(r.id) }));
  }
  return { tasks, rels, rounds: most };
}
const at = (s: State, id: string) => { const t = s.tasks.find((x) => x.id === id)!; return [t.graphX, t.graphY]; };

describe('lines between tasks', () => {
  const row = (): State => ({
    tasks: [T('P', 0, 0), T('a', 0, 0), T('b', 300, 0), T('c', 600, 0)],
    rels: [R('P', 'a', 'contains'), R('P', 'b', 'contains'), R('P', 'c', 'contains'), R('a', 'c')],
  });
  it('a box in the way goes down; the two joined stay where they are', () => {
    const was = row();
    expect(crossed(was)).toEqual([{ from: 'a', to: 'c', id: 'b' }]);
    const now = settle(was);
    expect(crossed(now)).toEqual([]);
    expect(overlapping(now)).toEqual([]);
    expect([at(now, 'a'), at(now, 'c')]).toEqual([at(was, 'a'), at(was, 'c')]);
    expect(at(now, 'b')[0]).toBe(300);
    expect(at(now, 'b')[1]).toBeGreaterThan(0);
  });
  it('the same for a box joined to both ends, whose own lines bend for it', () => {
    const was = row();
    was.rels.push(R('a', 'b'), R('b', 'c'));
    const now = settle(was);
    expect(crossed(now)).toEqual([]);
    expect(overlapping(now)).toEqual([]);
    expect(now.rounds).toBeLessThan(6);
  });
  it('a line from inside one goal to inside another goes round what stands between them', () => {
    const s: State = {
      tasks: [T('P', 0, 0), T('a', 0, 0), T('Q', 1200, 0), T('c', 0, 0), T('M', 500, 0), T('z', 1200, 300)],
      rels: [R('P', 'a', 'contains'), R('Q', 'c', 'contains'), R('a', 'c'), R('M', 'z'), R('P', 'z')],
    };
    const now = settle(s);
    expect(crossed(now)).toEqual([]);
    expect(overlapping(now)).toEqual([]);
  });
  it('the box being held stays under the hand', () => {
    const { tasks, rels } = row();
    const { positions } = resolveOverlaps(tasks, buildTaskTreeIndex(tasks, rels), 'b', undefined, undefined, { relations: rels, deform: 'anchor-subtree' });
    expect(positions.has('b')).toBe(false);
  });
  it('whatever the arrangement: it comes to rest, nothing overlaps, and hardly any line is left running through a task', () => {
    let seed = 7;
    const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 8) % n;
    let [before, after] = [0, 0];
    for (let g = 0; g < 60; g++) {
      const n = 4 + rnd(7);
      const ids = Array.from({ length: n }, (_, i) => `t${i}`);
      const s: State = { tasks: [T('P', 0, 0), ...ids.map((id, i) => T(id, (i % 5) * 280, rnd(3) * 90))], rels: ids.map((id) => R('P', id, 'contains')) };
      for (let k = 0; k < n; k++) {
        const [a, b] = [rnd(n), rnd(n)];
        if (a % 5 < b % 5 && !s.rels.some((r) => r.id === `t${a}-t${b}`)) s.rels.push(R(`t${a}`, `t${b}`));
      }
      const now = settle(s, 14);
      before += crossed(s).length;
      after += crossed(now).length;
      expect(now.rounds, `graph ${g} comes to rest`).toBeLessThan(14);
      expect(overlapping(now), `graph ${g}`).toEqual([]);
    }
    expect(before).toBeGreaterThan(40);
    expect(after).toBeLessThanOrEqual(before * 0.05);
  });
  it('a library of a thousand tasks comes to rest as well, with nine in ten of the crossings gone', () => {
    const d = buildScale(NOW);
    const s: State = { tasks: d.tasks as unknown as Task[], rels: d.relations as unknown as TaskRelation[] };
    const now = settle(s, 14);
    expect(now.rounds).toBeLessThan(14);
    expect(crossed(now).length).toBeLessThan(crossed(s).length / 10);
  }, 20_000);
});
