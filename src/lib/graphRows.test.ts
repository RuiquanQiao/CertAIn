import { describe, expect, it } from 'vitest';
import type { Task, TaskRelation, TimeBlock } from '@/types/domain';
import { computeLayout, G } from './graphLayout';
import { settleGraphPositions } from './graphSettle';
import { buildTaskTreeIndex, goalIds, goalOf, isGoalTask } from './taskTree';

/** A goal worked on in stages is a row; its stages stand in time (docs/views/graph.md P3.1, P6). */
const DAY = 86_400_000;
const NOW = Date.now();
const week = (n: number) => NOW - n * 7 * DAY;
const T = (id: string, more: Partial<Task> = {}) => ({ id, title: id, status: 'todo', createdAt: NOW, updatedAt: NOW, ...more }) as Task;
const R = (from: string, to: string, type: 'contains' | 'precedes' = 'contains'): TaskRelation => ({ id: `${from}-${to}-${type}`, fromTaskId: from, toTaskId: to, type, createdAt: NOW });
const B = (taskId: string, at: number): TimeBlock => ({ id: `${taskId}-${at}`, taskId, startedAt: at, endedAt: at + 3_600_000, source: 'auto', createdAt: at }) as TimeBlock;
function rest(tasks: Task[], rels: TaskRelation[], blocks: TimeBlock[], live = false) {
  for (let n = 0; n < 12; n++) {
    const index = buildTaskTreeIndex(tasks, rels);
    const { writes, railWrites } = settleGraphPositions(tasks, index, rels, blocks, undefined, undefined, { live });
    if (!writes.size && !railWrites.size) return { tasks, rels, rounds: n, index, box: computeLayout(tasks, index).byId };
    tasks = tasks.map((t) => ({ ...t, ...writes.get(t.id) }));
    rels = rels.map((r) => ({ ...r, ...railWrites.get(r.id) }));
  }
  throw new Error('does not come to rest');
}
const tasks = [T('book', { createdAt: week(4) }), T('one', { createdAt: week(4) }), T('two', { createdAt: week(4) }), T('three'), T('a', { createdAt: week(4) }), T('b'), T('c'), T('other', { createdAt: week(2) })];
const rels = [R('book', 'one'), R('book', 'two'), R('book', 'three'), R('one', 'a'), R('two', 'b'), R('two', 'c'), R('one', 'two', 'precedes'), R('two', 'three', 'precedes'), R('b', 'c', 'precedes')];

describe('a goal with stages', () => {
  const s = rest(tasks, rels, [B('a', week(3)), B('b', week(0) - 3_600_000), B('other', week(1))]);
  it('each of its stages is a goal, it is not', () => {
    expect([...s.index.staged!]).toEqual(['book']);
    expect(goalOf('b', s.index)).toBe('two');
    expect(goalOf('book', s.index)).toBe('book');
    expect(goalIds(s.index)).toEqual(['other', 'one', 'two', 'three']);
    expect(isGoalTask(tasks[0]!, s.index)).toBe(false);
    expect(isGoalTask(tasks[3]!, s.index)).toBe(true);
  });
  it('a stage done weeks ago stays in its week while a later one is worked on', () => {
    const [one, two, other] = ['one', 'two', 'other'].map((id) => s.box.get(id)!);
    expect(one!.x).toBeLessThan(other!.x);
    expect(other!.x).toBeLessThan(two!.x);
  });
  it('has its height to itself', () => {
    const book = s.box.get('book')!;
    const other = s.box.get('other')!;
    expect(other.y >= book.y + book.h || book.y >= other.y + other.h).toBe(true);
  });
  it('the one worked on last is on top', () => {
    expect(s.box.get('book')!.y).toBe(0);
    const later = rest(s.tasks, s.rels, [B('a', week(3)), B('b', week(0) - 3_600_000), B('other', week(0) - 60_000)]);
    expect(later.box.get('other')!.y).toBeLessThan(later.box.get('book')!.y);
  });
  it('timing something else meanwhile moves nothing that stands on the canvas', () => {
    const live = rest(s.tasks, s.rels, [B('a', week(3)), B('b', week(0) - 3_600_000), B('other', week(1))], true);
    expect(live.rounds).toBe(0);
  });
});

describe('inside a box', () => {
  const kids = (more: (id: string) => Partial<Task>) => [T('p'), ...['a', 'b', 'c'].map((id) => T(id, { createdAt: NOW, ...more(id) }))];
  const in3 = [R('p', 'a'), R('p', 'b'), R('p', 'c'), R('a', 'b', 'precedes'), R('b', 'c', 'precedes')];
  const ragged = { a: [0, 0], b: [300, 220], c: [700, 560] } as Record<string, number[]>;
  const put = (id: string) => ({ graphX: ragged[id]![0]!, graphY: ragged[id]![1]! });
  it('the app puts in order what nobody has placed by hand', () => {
    const { box } = rest(kids(put), in3, []);
    expect(new Set(['a', 'b', 'c'].map((id) => box.get(id)!.y)).size).toBe(1);
    expect(box.get('b')!.x - box.get('a')!.x - box.get('a')!.w).toBe(G.SIBLING_GAP_X);
  });
  it('what its user has placed stays, and so does what was laid out before the app did so', () => {
    const moved = kids(put);
    moved[0] = { ...moved[0]!, graphHand: { inside: true } };
    const old = kids((id) => ({ ...put(id), createdAt: Date.UTC(2026, 5, 1) }));
    for (const t of [moved, old]) {
      const { box } = rest(t, in3, []);
      expect(box.get('c')!.y - box.get('a')!.y).toBe(560);
    }
  });
});
