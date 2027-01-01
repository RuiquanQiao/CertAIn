import { describe, expect, it } from 'vitest';
import type { Task, TaskRelation } from '@/types/domain';
import { G, type Box } from '@/lib/graphLayout';
import type { ChangeOp } from './changeset';
import { DEFAULT_STYLE, placeProposal } from './placement';
import { layoutProposal } from './proposalLayout';

const T0 = 1_700_000_000_000;
const tasks: Task[] = [
  { id: 'goal', title: 'goal', status: 'todo', createdAt: T0, updatedAt: T0, graphX: 100, graphY: 50 },
  { id: 'cv', title: 'cv', status: 'todo', createdAt: T0, updatedAt: T0, graphX: 0, graphY: 0 },
];
const relations: TaskRelation[] = [{ id: 'r', fromTaskId: 'goal', toTaskId: 'cv', type: 'contains', createdAt: T0 }];
const measure = (ts: Task[]) => new Map(ts.map((t) => [t.id, G.LEAF_H] as const));
const cvBox: Box = { x: 100 + G.PAD, y: 50 + G.TITLE_H + G.PAD, w: G.LEAF_W, h: G.LEAF_H };
const boxOf = (id: string) => (id === 'cv' ? cvBox : undefined);

const place = (ops: ChangeOp[]) => placeProposal(ops, tasks, relations, measure, () => G.LEAF_W, undefined, DEFAULT_STYLE);

describe('layoutProposal', () => {
  it('draws every new task where placement put it, containers under their children', () => {
    const ops: ChangeOp[] = [
      { kind: 'createTask', tempId: 'lg', title: '学 LangGraph', parentRef: 'goal' },
      { kind: 'createTask', tempId: 'docs', title: '读文档', parentRef: 'lg' },
      { kind: 'createTask', tempId: 'demo', title: '写 demo', parentRef: 'lg' },
      { kind: 'linkPrecedes', fromRef: 'docs', toRef: 'demo' },
    ];
    const p = place(ops);
    const { cards, arrows, growth, focus } = layoutProposal(ops, p, boxOf);
    expect(cards.map((c) => c.tempId)).toEqual(['lg', 'docs', 'demo']);
    expect(cards[0]!.isContainer).toBe(true);
    expect(cards[1]).toMatchObject(p.boxes.get('docs')!);
    // Arrow on the fixed ports: right middle of the first → left middle of the next.
    const docs = p.boxes.get('docs')!;
    const demo = p.boxes.get('demo')!;
    expect(arrows[0]!.from).toEqual({ x: docs.x + docs.w, y: docs.y + docs.h / 2 });
    expect(arrows[0]!.to).toEqual({ x: demo.x, y: demo.y + demo.h / 2 });
    expect(growth.map((g) => g.taskId)).toEqual(['goal']);
    expect(focus).not.toBeNull();
  });

  it('draws arrows from existing tasks into new ones', () => {
    const ops: ChangeOp[] = [
      { kind: 'createTask', tempId: 'a', title: 'A', parentRef: 'goal' },
      { kind: 'linkPrecedes', fromRef: 'cv', toRef: 'a' },
    ];
    const { arrows } = layoutProposal(ops, place(ops), boxOf);
    expect(arrows).toHaveLength(1);
    expect(arrows[0]!.from).toEqual({ x: cvBox.x + cvBox.w, y: cvBox.y + cvBox.h / 2 });
  });

  it('outlines existing tasks that the proposal changes, never moving them', () => {
    const ops: ChangeOp[] = [{ kind: 'updateTask', taskId: 'cv', estimateMinutes: 90 }];
    const { outlines, cards } = layoutProposal(ops, place(ops), boxOf);
    expect(cards).toHaveLength(0);
    expect(outlines[0]!.box).toBe(cvBox);
  });

  it('has nothing to focus when nothing in the proposal is drawable', () => {
    const ops: ChangeOp[] = [{ kind: 'remember', text: '在读硕士' }];
    expect(layoutProposal(ops, place(ops), boxOf).focus).toBeNull();
  });
});
