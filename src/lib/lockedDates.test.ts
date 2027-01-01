import { afterEach, describe, expect, it } from 'vitest';
import type { Task } from '@/types/domain';
import { buildTaskTreeIndex } from '@/lib/taskTree';
import { planCascade } from '@/lib/cascade';
import { planBroken, planDates } from '@/lib/replan';
import { createToolContext, executeTool } from '@/lib/agent/tools';
import { saidByUser, setLockingTypes } from './lockedDates';

const DAY = 86_400_000;
const T0 = new Date(2026, 5, 1, 23, 59).getTime();
const task = (id: string, o: Partial<Task> = {}): Task => ({ id, title: id, status: 'todo', createdAt: 0, updatedAt: 0, ...o });
const TYPES = [{ id: 'mission', label: 'Mission', color: '#000' }, { id: 'forge', label: 'Forge', color: '#000' }];
afterEach(() => setLockingTypes(TYPES));

const run = async (name: string, args: Record<string, unknown>, tasks: Task[], said: string[] = []) => {
  const ctx = createToolContext({ tasks, index: buildTaskTreeIndex(tasks, []), typeOptions: TYPES, said, now: () => T0 });
  return { answer: await executeTool({ id: '1', name, arguments: args }, ctx), ops: ctx.ops };
};
const essay = task('essay', { type: 'mission', deadline: T0 + 3 * DAY });

describe('a Mission deadline', () => {
  it('is not moved by the assistant on its own', async () => {
    for (const [name, args] of [
      ['update_task', { taskId: 'essay', deadlineIso: '2026-06-20' }],
      ['update_task', { taskId: 'essay', deadlineIso: 'clear' }],
      ['update_task', { taskId: 'essay', deadlineIso: '2026-06-20', userSaid: '把论文挪到二十号' }], // never said
      ['update_task', { taskId: 'essay', type: 'Forge' }], // the way around
      ['plan_cascade', { taskId: 'essay', delayDays: 5 }],
    ] as const) {
      const r = await run(name, args, [essay], ['论文来不及了怎么办']);
      expect(r.ops, `${name} ${JSON.stringify(args)}`).toEqual([]);
      expect(r.answer).toContain('不能调整');
    }
  });
  it('is moved when the user says so, in the words quoted', async () => {
    const said = ['老师同意了，把论文的截止改到 6 月 20 号。'];
    const r = await run('update_task', { taskId: 'essay', deadlineIso: '2026-06-20', userSaid: '把论文的截止改到6月20号' }, [essay], said);
    expect(r.ops).toHaveLength(1);
    expect((await run('plan_cascade', { taskId: 'essay', delayDays: 5, userSaid: '把论文的截止改到 6 月 20 号' }, [essay], said)).ops).toHaveLength(1);
  });
  it('can be set the first time, and everything else about it changed', async () => {
    expect((await run('update_task', { taskId: 'a', deadlineIso: '2026-06-20' }, [task('a', { type: 'mission' })])).ops).toHaveLength(1);
    expect((await run('update_task', { taskId: 'essay', estimateMinutes: 90 }, [essay])).ops).toHaveLength(1);
  });
  it('stays when a chain is pushed, and is reported', () => {
    const tasks = [task('a', { deadline: T0 }), essay, task('after', { deadline: T0 + 4 * DAY })];
    const rel = (from: string, to: string) => ({ id: `${from}-${to}`, fromTaskId: from, toTaskId: to, type: 'precedes' as const, createdAt: 0 });
    const index = buildTaskTreeIndex(tasks, [rel('a', 'essay'), rel('essay', 'after')]);
    const held: string[] = [];
    const out = planCascade({ tasks, index, changes: [{ taskId: 'a', newDeadline: T0 + 10 * DAY }], dailyHours: 7, onLocked: (id) => held.push(id) });
    expect(out.map((s) => s.taskId)).toEqual(['a']);
    expect(new Set(held)).toEqual(new Set(['essay']));
  });
  it('is not laid out again even when marked as planned', () => {
    const t = task('m', { type: 'mission', deadline: T0 - 5 * DAY, auto: { deadline: true }, estimateMinutes: 60 });
    expect(planBroken([t], T0, 5)).toBe(false);
    expect(planDates({ tasks: [t], index: buildTaskTreeIndex([t], []), now: T0, startHour: 5, perDayMin: 120, unsizedMin: 60 }).moves).toEqual([]);
  });
  it('is the choice of the user, for any type', async () => {
    setLockingTypes([{ ...TYPES[0]!, fixedDeadline: false }, { ...TYPES[1]!, fixedDeadline: true }]);
    expect((await run('update_task', { taskId: 'essay', deadlineIso: '2026-06-20' }, [essay])).ops).toHaveLength(1);
    expect((await run('update_task', { taskId: 'f', deadlineIso: '2026-06-20' }, [task('f', { type: 'forge', deadline: T0 })])).ops).toEqual([]);
  });
});

it('a quote has to be real and long enough to mean something', () => {
  expect(saidByUser('好的', ['好的'])).toBe(false);
  expect(saidByUser('改到，周五！', ['请 改到周五'])).toBe(true);
  expect(saidByUser(undefined, ['请改到周五'])).toBe(false);
});
