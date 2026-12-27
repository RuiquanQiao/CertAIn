import { describe, expect, it } from 'vitest';
import type { Task, TaskRelation } from '@/types/domain';
import { buildTaskTreeIndex, rollupMax, rollupSum } from './taskTree';
import { archiveTargets, scopeTasks } from './taskScope';

const task = (id: string, archived = false, estimateMinutes?: number): Task => ({
  id, title: id, status: 'doing', createdAt: 1, updatedAt: 1, estimateMinutes,
  ...(archived ? { archivedAt: 5 } : {}),
});
const rel = (from: string, to: string, type: TaskRelation['type'] = 'contains'): TaskRelation => ({
  id: `${from}-${to}`, fromTaskId: from, toTaskId: to, type, createdAt: 1,
});
const setup = (tasks: Task[], relations: TaskRelation[]) => {
  const index = buildTaskTreeIndex(tasks, relations);
  return { index, scope: (s: 'current' | 'archive' | 'all') => scopeTasks(tasks, relations, index, s) };
};
const ids = (ts: Task[]) => ts.map((t) => t.id).sort();

describe('scopeTasks', () => {
  // goal ─ done* ─ deep* ; goal ─ next ; old* ─ revived
  const tasks = [task('goal', false, 10), task('done', true, 20), task('deep', true, 40), task('next', false, 5), task('old', true), task('revived')];
  const relations = [rel('goal', 'done'), rel('done', 'deep'), rel('goal', 'next'), rel('old', 'revived'), rel('done', 'next', 'precedes')];
  const { scope } = setup(tasks, relations);

  it('shows members plus the ancestors that place them', () => {
    expect(ids(scope('current').tree.tasks)).toEqual(['goal', 'next', 'old', 'revived']);
    expect(ids(scope('archive').tree.tasks)).toEqual(['deep', 'done', 'goal', 'old']);
    expect(ids(scope('all').tree.tasks)).toHaveLength(6);
  });
  it('gives card views only the members themselves', () => {
    expect(ids(scope('current').flat.tasks)).toEqual(['goal', 'next', 'revived']);
  });
  it('never leaves a relation pointing at a hidden task', () => {
    const { tasks: shown, relations: rels } = scope('current').tree;
    const set = new Set(shown.map((t) => t.id));
    expect(rels.every((r) => set.has(r.fromTaskId) && set.has(r.toTaskId))).toBe(true);
  });
  it('keeps totals whole in every scope and view kind', () => {
    const own = new Map([['goal', 1], ['done', 2], ['deep', 4], ['next', 8]]);
    for (const s of ['current', 'archive', 'all'] as const)
      for (const kind of ['tree', 'flat'] as const) {
        const { tasks: shown, index } = scope(s)[kind];
        expect(rollupSum('goal', own, index)).toBe(15);
        expect(rollupMax('goal', own, index)).toBe(8);
        const est = new Map(index.hiddenEstimates);
        for (const t of shown) if (t.estimateMinutes !== undefined) est.set(t.id, t.estimateMinutes);
        expect(rollupSum('goal', est, index)).toBe(75);
      }
  });
  it('returns the same objects when nothing is hidden', () => {
    const plain = [task('a')];
    const s = setup(plain, []).scope('current');
    expect(s.tree.tasks).toBe(plain);
  });
  it('is empty, not broken, once everything is archived', () => {
    const s = setup([task('a', true), task('b', true)], [rel('a', 'b')]).scope('current');
    expect(s.tree.tasks).toEqual([]);
    expect(s.tree.index.rootIds).toEqual([]);
  });
});

describe('archiveTargets', () => {
  it('takes the whole subtree, skipping what is already there', () => {
    const tasks = [task('a'), task('b', true), task('c'), task('x')];
    const { index } = setup(tasks, [rel('a', 'b'), rel('b', 'c')]);
    const byId = new Map(tasks.map((t) => [t.id, t] as const));
    expect(archiveTargets('a', byId, index, true).sort()).toEqual(['a', 'c']);
    expect(archiveTargets('a', byId, index, false)).toEqual(['b']);
  });
});
