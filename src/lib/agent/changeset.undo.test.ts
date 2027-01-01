import { toDayKey } from '@/lib/calendarDays';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DelayRecord, EstimateRecord, JournalEntry, Task, TaskRelation } from '@/types/domain';

/**
 * Undo of an accepted proposal (docs/ai-agent.md 6.3): every row it created
 * goes, every field it overwrote comes back — and the calibration history
 * (estimate / delay rows) forgets it too.
 */

const db = vi.hoisted(() => ({
  tasks: new Map<string, Task>(),
  relations: new Map<string, TaskRelation>(),
  estimates: new Map<string, EstimateRecord>(),
  delays: new Map<string, DelayRecord>(),
  journals: new Map<string, JournalEntry>(),
  n: 0,
}));

vi.mock('@/db', () => {
  const id = () => `id${++db.n}`;
  return {
    store: {
      async getTask(i: string) {
        return db.tasks.get(i);
      },
      async listRelations() {
        return [...db.relations.values()];
      },
      async listTasks() {
        return [...db.tasks.values()];
      },
      async createTask(input: Omit<Task, 'id' | 'createdAt' | 'updatedAt'>) {
        const t = { ...input, id: id(), createdAt: 0, updatedAt: 0 } as Task;
        db.tasks.set(t.id, t);
        return t;
      },
      async updateTask(i: string, patch: Partial<Task>) {
        const next = { ...db.tasks.get(i)!, ...patch };
        db.tasks.set(i, next);
        return next;
      },
      async deleteTask(i: string) {
        db.tasks.delete(i);
        for (const [k, r] of db.relations) if (r.fromTaskId === i || r.toTaskId === i) db.relations.delete(k);
        for (const [k, r] of db.estimates) if (r.taskId === i) db.estimates.delete(k);
      },
      async createRelation(input: Omit<TaskRelation, 'id' | 'createdAt'>) {
        const r = { ...input, id: id(), createdAt: 0 };
        db.relations.set(r.id, r);
        return r;
      },
      async deleteRelation(i: string) {
        db.relations.delete(i);
      },
      async recordEstimate(input: Omit<EstimateRecord, 'id' | 'createdAt'>) {
        const r = { ...input, id: id(), createdAt: 0 };
        db.estimates.set(r.id, r);
        return r;
      },
      async deleteEstimate(i: string) {
        db.estimates.delete(i);
      },
      async recordDelay(input: Omit<DelayRecord, 'id' | 'createdAt'>) {
        const r = { ...input, id: id(), createdAt: 0 };
        db.delays.set(r.id, r);
        return r;
      },
      async deleteDelay(i: string) {
        db.delays.delete(i);
      },
      async createJournal(input: Omit<JournalEntry, 'id' | 'createdAt'>) {
        const r = { ...input, id: id(), createdAt: 0 };
        db.journals.set(r.id, r);
        return r;
      },
      async deleteJournal(i: string) {
        db.journals.delete(i);
      },
    },
  };
});

import { applyChangeSetWithUndo, undoChangeSet, type ChangeOp } from './changeset';

beforeEach(() => {
  db.tasks.clear();
  db.relations.clear();
  db.estimates.clear();
  db.delays.clear();
  db.journals.clear();
  db.n = 0;
  db.tasks.set('goal', { id: 'goal', title: '目标', status: 'todo', createdAt: 0, updatedAt: 0, deadline: 1000, estimateMinutes: 60 });
});

describe('undoChangeSet', () => {
  it('takes back new tasks, links, edits, the journal entry and the calibration rows', async () => {
    const ops: ChangeOp[] = [
      { kind: 'createTask', tempId: 'a', title: '新子任务', parentRef: 'goal', estimateMinutes: 30 },
      { kind: 'updateTask', taskId: 'goal', deadline: 5000, estimateMinutes: 90, why: '来不及' },
      { kind: 'addJournal', day: 1, text: '结算' },
    ];
    const { undo } = await applyChangeSetWithUndo(ops);
    expect(db.tasks.size).toBe(2);
    expect(db.tasks.get('goal')).toMatchObject({ deadline: 5000, estimateMinutes: 90 });
    expect(db.delays.size).toBe(1);
    expect([...db.delays.values()][0]!.reason).toBe('来不及');
    expect(db.estimates.size).toBe(2);
    expect(db.journals.size).toBe(1);

    await undoChangeSet(undo);
    expect([...db.tasks.keys()]).toEqual(['goal']);
    expect(db.tasks.get('goal')).toMatchObject({ deadline: 1000, estimateMinutes: 60 });
    expect(db.relations.size).toBe(0);
    expect(db.estimates.size).toBe(0);
    expect(db.delays.size).toBe(0);
    expect(db.journals.size).toBe(0);
  });

  it('puts tasks into a day and takes them back out; a later day replaces the one it was on', async () => {
    for (const x of ['p', 'q']) db.tasks.set(x, { id: x, title: x, status: 'todo', createdAt: 0, updatedAt: 0, plannedFor: [{ day: 5, at: 1 }] });
    const { idMap, undo } = await applyChangeSetWithUndo([
      { kind: 'createTask', tempId: 'n', title: '新任务', doneWhen: '已提交' },
      { kind: 'todayAdd', taskId: 'n', day: 5 },
      { kind: 'todayAdd', taskId: 'goal', day: 5 },
    ]);
    expect(db.tasks.get(idMap.get('n')!)).toMatchObject({ doneWhen: '已提交', plannedFor: [{ day: 5 }] });
    expect(db.tasks.get('goal')!.plannedFor).toMatchObject([{ day: 5 }]);
    db.tasks.get('goal')!.plannedFor = undefined;
    const second = await applyChangeSetWithUndo([{ kind: 'todayRemove', taskId: 'p', day: 5 }, { kind: 'todayAdd', taskId: 'goal', day: 5 }]);
    expect(db.tasks.get('p')!.plannedFor).toBeUndefined();
    expect(db.tasks.get('goal')!.plannedFor).toMatchObject([{ day: 5 }]);
    await undoChangeSet(second.undo);
    expect(db.tasks.get('p')!.plannedFor).toEqual([{ day: 5, at: 1 }]);
    expect(db.tasks.get('goal')!.plannedFor).toBeUndefined();
    await undoChangeSet(undo);
    expect(db.tasks.size).toBe(3);
    const [today, later] = [toDayKey(Date.now()), toDayKey(Date.now()) + 2 * 86_400_000];
    db.tasks.get('q')!.plannedFor = [{ day: 5, at: 1 }, { day: today, at: 1 }];
    await applyChangeSetWithUndo([{ kind: 'todayAdd', taskId: 'q', day: later, later: true }]);
    expect(db.tasks.get('q')!.plannedFor!.map((x) => x.day)).toEqual([5, later]);
  });

  it('restores a field that was empty before to empty', async () => {
    db.tasks.set('x', { id: 'x', title: 'x', status: 'todo', createdAt: 0, updatedAt: 0 });
    const { undo } = await applyChangeSetWithUndo([{ kind: 'updateTask', taskId: 'x', deadline: 7000, status: 'done' }]);
    expect(db.tasks.get('x')!.completedAt).toBeDefined();
    await undoChangeSet(undo);
    expect(db.tasks.get('x')!.deadline).toBeUndefined();
    expect(db.tasks.get('x')!.status).toBe('todo');
    expect(db.tasks.get('x')!.completedAt).toBeUndefined();
  });
});
