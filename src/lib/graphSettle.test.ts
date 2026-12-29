import { describe, expect, it } from 'vitest';
import type { Task, TaskRelation } from '@/types/domain';
import { boxesOverlap, captureRebarVectors, computeLayout, enforceRebarVectors, resolveOverlaps, separateGroups } from './graphLayout';
import { rootsToPin } from './graphSettle';
import { buildTaskTreeIndex } from './taskTree';

const NOW = new Date(2026, 11, 30, 14).getTime();
const task = (id: string, x: number, y: number): Task => ({ id, title: id, status: 'todo', createdAt: NOW, updatedAt: NOW, graphX: x, graphY: y });
const rel = (from: string, to: string, type: 'contains' | 'precedes', o: Partial<TaskRelation> = {}): TaskRelation => ({ id: `${from}-${to}`, fromTaskId: from, toTaskId: to, type, createdAt: NOW, ...o });

/** The live passes of the graph, until one of them moves nothing. */
function rest(tasks: Task[], rels: TaskRelation[], heights: Map<string, number>, pins?: 'all') {
  let passes = 0;
  const put = (diff: Map<string, { graphX: number; graphY: number }>) => { if (diff.size) tasks = tasks.map((t) => ({ ...t, ...diff.get(t.id) })); return diff.size; };
  for (; passes < 12; passes++) {
    const ix = buildTaskTreeIndex(tasks, rels);
    let moved = put(enforceRebarVectors(tasks, ix, rels, heights).positions);
    moved += put(separateGroups(tasks, ix, heights));
    const pinned = pins ? new Set(ix.rootIds) : rootsToPin(tasks, ix, [], heights);
    const fix = resolveOverlaps(tasks, ix, pinned, heights, undefined, { relations: rels, deform: 'none' });
    moved += put(fix.positions);
    rels = rels.map((r) => ({ ...r, ...fix.railRebases.get(r.id) }));
    if (!moved) break;
  }
  const { byId } = computeLayout(tasks, buildTaskTreeIndex(tasks, rels), heights);
  return { passes, apart: !boxesOverlap(byId.get('A')!, byId.get('B')!) };
}

describe('two goals joined by a line between their children', () => {
  const rels = [rel('A', 'a1', 'contains'), rel('A', 'a2', 'contains'), rel('A', 'a3', 'contains'), rel('B', 'b1', 'contains'), rel('a2', 'b1', 'precedes')];
  const tasks = [task('A', 0, 0), task('a1', 0, 0), task('a2', 0, 180), task('a3', 256, 0), task('B', 290, -20), task('b1', 0, 0)];
  const heights = new Map([['a1', 136], ['a2', 56], ['b1', 136]]);
  // The line as it was stored while they were already on top of each other.
  Object.assign(rels[4]!, captureRebarVectors(tasks, buildTaskTreeIndex(tasks, rels), rels, heights).get('a2-b1'));

  it('are pulled apart when one has grown into the other, and stay apart', () => {
    expect(rest(tasks, rels, heights, 'all').apart).toBe(false); // what it used to do
    const now = rest(tasks, rels, heights);
    expect(now.apart).toBe(true);
    expect(now.passes).toBeLessThan(6);
  });
  it('are left alone when they do not touch', () => {
    const far = tasks.map((t) => (t.id === 'B' ? { ...t, graphY: 900 } : t));
    const ix = buildTaskTreeIndex(far, rels);
    expect(rootsToPin(far, ix, [], heights)).toEqual(new Set(ix.rootIds));
  });
});
