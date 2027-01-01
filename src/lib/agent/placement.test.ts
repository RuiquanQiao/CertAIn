import { describe, expect, it } from 'vitest';
import type { Task, TaskRelation } from '@/types/domain';
import { G } from '@/lib/graphLayout';
import type { ChangeOp } from './changeset';
import { arrangeSiblings, DEFAULT_STYLE, learnGraphStyle, placeProposal, withPlacement } from './placement';
import { buildTaskTreeIndex } from '@/lib/taskTree';
import { computeLayout } from '@/lib/graphLayout';

const T0 = 1_700_000_000_000;
const task = (id: string, extra: Partial<Task> = {}): Task => ({
  id,
  title: id,
  status: 'todo',
  createdAt: T0,
  updatedAt: T0,
  ...extra,
});
const rel = (id: string, from: string, to: string, type: TaskRelation['type'], extra: Partial<TaskRelation> = {}): TaskRelation => ({
  id,
  fromTaskId: from,
  toTaskId: to,
  type,
  createdAt: T0,
  ...extra,
});
/** Every leaf one line tall. */
const measure = (ts: Task[]) => new Map(ts.map((t) => [t.id, G.LEAF_H] as const));
const wide = (title: string) => Math.max(G.LEAF_W, title.length * 14 + G.LEAF_CHROME_W);
const size = () => ({ w: G.LEAF_W, h: G.LEAF_H });

describe('arrangeSiblings', () => {
  it('lays a chain out left to right in one row', () => {
    const pos = arrangeSiblings(['a', 'b', 'c'], size, [['a', 'b'], ['b', 'c']], DEFAULT_STYLE);
    expect(pos.get('a')).toEqual({ x: 0, y: 0 });
    expect(pos.get('b')).toEqual({ x: G.LEAF_W + DEFAULT_STYLE.hGap, y: 0 });
    expect(pos.get('c')!.x).toBe(2 * (G.LEAF_W + DEFAULT_STYLE.hGap));
    expect(pos.get('c')!.y).toBe(0);
  });

  it('stacks siblings with no order between them', () => {
    const pos = arrangeSiblings(['a', 'b'], size, [], DEFAULT_STYLE);
    expect(pos.get('a')).toEqual({ x: 0, y: 0 });
    expect(pos.get('b')).toEqual({ x: 0, y: G.LEAF_H + DEFAULT_STYLE.vGap });
  });

  it('puts a fork in one column after the shared first step', () => {
    const pos = arrangeSiblings(['a', 'b', 'c'], size, [['a', 'b'], ['a', 'c']], DEFAULT_STYLE);
    expect(pos.get('b')!.x).toBe(pos.get('c')!.x);
    expect(pos.get('c')!.y).toBe(G.LEAF_H + DEFAULT_STYLE.vGap);
  });
});

describe('learnGraphStyle', () => {
  it('reads the gaps the user already drew', () => {
    const tasks = [
      task('p', { graphX: 0, graphY: 0 }),
      task('a', { graphX: 0, graphY: 0 }),
      task('b', { graphX: 300, graphY: 0 }),
      task('c', { graphX: 0, graphY: 90 }),
    ];
    const relations = [
      rel('1', 'p', 'a', 'contains'),
      rel('2', 'p', 'b', 'contains'),
      rel('3', 'p', 'c', 'contains'),
      rel('4', 'a', 'b', 'precedes', { railDx: 100, railDy: 0 }),
    ];
    const index = buildTaskTreeIndex(tasks, relations);
    const style = learnGraphStyle(tasks, relations, index, computeLayout(tasks, index, measure(tasks)));
    expect(style.hGap).toBe(100);
    expect(style.vGap).toBe(90 - G.LEAF_H);
    expect(style.stepDy).toBe(0);
  });
});

describe('placeProposal', () => {
  const tasks = [task('goal', { graphX: 0, graphY: 0 }), task('cv', { graphX: 0, graphY: 0 })];
  const relations = [rel('1', 'goal', 'cv', 'contains')];

  it('puts a planned chain under the existing children, left to right', () => {
    const ops: ChangeOp[] = [
      { kind: 'createTask', tempId: 'lg', title: '学 LangGraph', parentRef: 'goal' },
      { kind: 'createTask', tempId: 'docs', title: '读文档', parentRef: 'lg' },
      { kind: 'createTask', tempId: 'demo', title: '写 demo', parentRef: 'lg' },
      { kind: 'linkPrecedes', fromRef: 'docs', toRef: 'demo' },
    ];
    const p = placeProposal(ops, tasks, relations, measure, wide, undefined, DEFAULT_STYLE);
    // The new box sits below "cv" inside "goal".
    expect(p.coords.get('lg')).toEqual({ x: 0, y: G.LEAF_H + DEFAULT_STYLE.vGap });
    // Inside it, the two steps form a row.
    expect(p.coords.get('docs')).toEqual({ x: 0, y: 0 });
    expect(p.coords.get('demo')).toEqual({ x: G.LEAF_W + DEFAULT_STYLE.hGap, y: 0 });
    // The box is as wide as the row; the goal grows to hold it.
    expect(p.boxes.get('lg')!.w).toBe(G.PAD + 2 * G.LEAF_W + DEFAULT_STYLE.hGap + G.PAD);
    expect(p.boxes.get('lg')!.isContainer).toBe(true);
    expect(p.grow.get('goal')!.h).toBeGreaterThan(p.boxes.get('lg')!.y + p.boxes.get('lg')!.h - 0);
  });

  it('continues a row after the existing task that comes first', () => {
    const ops: ChangeOp[] = [
      { kind: 'createTask', tempId: 'n', title: '投简历', parentRef: 'goal' },
      { kind: 'linkPrecedes', fromRef: 'cv', toRef: 'n' },
    ];
    const p = placeProposal(ops, tasks, relations, measure, wide, undefined, DEFAULT_STYLE);
    expect(p.coords.get('n')).toEqual({ x: G.LEAF_W + DEFAULT_STYLE.hGap, y: 0 });
  });

  it('places new goals to the right of the canvas and writes the coordinates onto the ops', () => {
    const ops: ChangeOp[] = [{ kind: 'createTask', tempId: 'g', title: '发布 CertAIn' }];
    const p = placeProposal(ops, tasks, relations, measure, wide, undefined, DEFAULT_STYLE);
    expect(p.coords.get('g')!.x).toBeGreaterThan(0);
    const stamped = withPlacement(ops, p)[0] as Extract<ChangeOp, { kind: 'createTask' }>;
    expect(stamped.graphX).toBe(Math.round(p.coords.get('g')!.x));
    expect(stamped.graphY).toBe(Math.round(p.coords.get('g')!.y));
  });

  it('makes a task wide enough for its title, and lays the row out by that', () => {
    const title = '把第一周落下的课程和习题都补上';
    const ops: ChangeOp[] = [
      { kind: 'createTask', tempId: 'a', title, parentRef: 'goal' },
      { kind: 'createTask', tempId: 'b', title: '复习', parentRef: 'goal' },
      { kind: 'linkPrecedes', fromRef: 'a', toRef: 'b' },
    ];
    const p = placeProposal(ops, tasks, relations, measure, wide, undefined, DEFAULT_STYLE);
    expect(p.boxes.get('a')!.w).toBe(wide(title));
    expect(p.coords.get('b')!.x).toBe(wide(title) + DEFAULT_STYLE.hGap);
    const [a, b] = withPlacement(ops, p) as Extract<ChangeOp, { kind: 'createTask' }>[];
    expect(a!.graphW).toBe(wide(title));
    expect(b!.graphW).toBeUndefined();
  });

  it('never moves anything that exists', () => {
    const ops: ChangeOp[] = [{ kind: 'createTask', tempId: 'x', title: 'x', parentRef: 'goal' }];
    const p = placeProposal(ops, tasks, relations, measure, wide, undefined, DEFAULT_STYLE);
    expect([...p.coords.keys()]).toEqual(['x']);
  });
});
