import { describe, expect, it } from 'vitest';
import type { ChatMessage } from '@/lib/ai/provider';
import { describeOp, shownOpIndices, topLevelCreated, type ChangeOp } from './changeset';
import { cachedChat, cacheSummary, closeOverDependents, findPending, publishPending, toggleSkip } from './pendingProposal';

const ops: ChangeOp[] = [
  { kind: 'createTask', tempId: 'lg', title: '学 LangGraph', parentRef: 'goal' },
  { kind: 'createTask', tempId: 'docs', title: '读文档', parentRef: 'lg' },
  { kind: 'createTask', tempId: 'demo', title: '写 demo', parentRef: 'lg' },
  { kind: 'linkPrecedes', fromRef: 'docs', toRef: 'demo' },
  { kind: 'updateTask', taskId: 'cv', estimateMinutes: 90 },
  { kind: 'createTask', tempId: 'lc', title: '刷题', parentRef: 'goal' },
];

describe('closeOverDependents', () => {
  it('skipping a parent drops its whole subtree and every link into it', () => {
    expect([...closeOverDependents(ops, new Set([0]))].sort()).toEqual([0, 1, 2, 3]);
  });

  it('skipping a leaf drops only the links that touch it', () => {
    expect([...closeOverDependents(ops, new Set([2]))].sort()).toEqual([2, 3]);
  });

  it('leaves unrelated ops alone', () => {
    expect([...closeOverDependents(ops, new Set([4]))]).toEqual([4]);
  });
});

describe('findPending', () => {
  const msg = (at: number, opsStatus?: 'accepted' | 'rejected' | null): ChatMessage => ({
    role: 'assistant',
    content: '',
    at,
    ops,
    opsStatus,
  });

  it('is the newest undecided proposal', () => {
    expect(findPending([msg(1, null), msg(2, null)])?.at).toBe(2);
  });

  it('is nothing once the newest proposal was decided — older ones are history', () => {
    expect(findPending([msg(1, null), msg(2, 'rejected')])).toBeNull();
  });
});

describe('toggleSkip', () => {
  it('re-ticking a subtask that was only off because of its parent ticks the parent back', () => {
    const skipParent = toggleSkip(ops, new Set(), 0);
    expect([...skipParent]).toEqual([0]);
    expect(closeOverDependents(ops, skipParent).has(1)).toBe(true);
    const back = toggleSkip(ops, skipParent, 1);
    expect(back.has(0)).toBe(false);
    expect(closeOverDependents(ops, back).has(1)).toBe(false);
  });

  it('a plain click on an independent op just flips it', () => {
    expect([...toggleSkip(ops, new Set(), 4)]).toEqual([4]);
    expect([...toggleSkip(ops, new Set([4]), 4)]).toEqual([]);
  });
});

describe('ops from an older build', () => {
  // Transcripts saved before the isGoal migration still carry `createGoal` /
  // `updateGoal` ops. Rendering the chat must not throw on them (it once
  // blanked the whole agent view).
  const legacy = [
    { kind: 'createGoal', tempId: 'g', title: '旧目标' },
    { kind: 'createTask', tempId: 't', title: '新任务', parentRef: 'g' },
  ] as unknown as ChangeOp[];

  it('closeOverDependents skips over them', () => {
    expect([...closeOverDependents(legacy, new Set())]).toEqual([]);
  });

  it('describeOp gives them a plain line', () => {
    expect(describeOp(legacy[0]!, (r) => r).text).toContain('createGoal');
  });
});

describe('cachedChat', () => {
  // The agent view is remounted on every visit and starts from this copy, so
  // it must always hold what the chat last saved.
  it('holds the transcript and summary the chat last saved', () => {
    const msgs: ChatMessage[] = [{ role: 'user', content: '你好', at: 1 }];
    publishPending(msgs);
    cacheSummary('之前聊过 X', 4);
    expect(cachedChat()).toEqual({ messages: msgs, summary: { summary: '之前聊过 X', count: 4 } });
  });
});

describe('what a proposal counts and hands over', () => {
  const ops = [
    { kind: 'createTask', tempId: 'g', title: '目标' },
    { kind: 'createTask', tempId: 'a', title: 'A', parentRef: 'g' },
    { kind: 'createTask', tempId: 'b', title: 'B', parentRef: 'g' },
    { kind: 'linkPrecedes', fromRef: 'a', toRef: 'b' },
    { kind: 'updateTask', taskId: 'g', goalFeasibility: { verdict: 'ok' } },
    { kind: 'createTask', tempId: 'x', title: 'X', parentRef: 'existing' },
    { kind: 'remember', text: '在读 ANU' },
  ] as ChangeOp[];

  it('counts tasks and lines, not the links and verdicts folded into the tree', () => {
    expect(shownOpIndices(ops)).toEqual([0, 1, 2, 5, 6]);
  });

  it('hands over the top of what was created: new goals and tasks put into existing ones', () => {
    const idMap = new Map([
      ['g', 'G'],
      ['a', 'A'],
      ['b', 'B'],
      ['x', 'X'],
    ]);
    expect(topLevelCreated(ops, idMap)).toEqual(['G', 'X']);
  });
});
