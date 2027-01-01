import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '@/types/domain';
import type { AIProvider } from '@/lib/ai/provider';

const db = vi.hoisted(() => ({ tasks: new Map<string, Task>(), kv: new Map<string, unknown>(), estimates: [] as unknown[] }));
vi.mock('@/db', () => ({
  store: {
    getTask: async (i: string) => db.tasks.get(i),
    updateTask: async (i: string, patch: Partial<Task>) => {
      const t = { ...db.tasks.get(i)!, ...patch };
      if (t.auto && !('auto' in patch) && 'deadline' in patch) t.auto = { ...t.auto, deadline: undefined };
      db.tasks.set(i, t);
      return t;
    },
    movePlanned: async (moves: Array<{ taskId: string; from?: number; to: number }>) => {
      const moved = moves.filter((m) => { const t = db.tasks.get(m.taskId); return t && t.deadline === m.from && (t.deadline === undefined || t.auto?.deadline); });
      for (const m of moved) { const t = db.tasks.get(m.taskId)!; db.tasks.set(m.taskId, { ...t, deadline: m.to, auto: { ...t.auto, deadline: true } }); }
      return new Set(moved.map((m) => m.taskId));
    },
    getKV: async (k: string) => db.kv.get(k),
    setKV: async (k: string, v: unknown) => void db.kv.set(k, v),
    recordEstimate: async (e: unknown) => void db.estimates.push(e),
    listAllDelays: async () => [],
  },
}));
const { careNote, careState, dateContainers, fillMissing, loadCare, replan, undoPlan, saveChange } = await import('./care');
const { applyChangeSetWithUndo, undoChangeSet } = await import('./agent/changeset');
const { NO_CHANGE } = await import('./habits');
const { DEFAULT_APP_PREFS } = await import('@/types/prefs');
const { buildTaskTreeIndex } = await import('./taskTree');

const now = new Date(2026, 11, 29, 14).getTime();
const due = (n: number) => new Date(2026, 11, 29 + n, 23, 59).getTime();
const put = (id: string, extra: Partial<Task> = {}) => db.tasks.set(id, { id, title: id, status: 'todo', createdAt: 0, updatedAt: 0, ...extra });
const input = () => {
  const tasks = [...db.tasks.values()];
  return { tasks, index: buildTaskTreeIndex(tasks, []), blocks: [], prefs: DEFAULT_APP_PREFS, memory: '', now };
};
const provider = (reply: (text: string) => unknown) =>
  ({ isAvailable: () => true, describe: () => 'fake', chat: async (o: { messages: { content: string }[] }) => ({ content: JSON.stringify(reply(o.messages.at(-1)!.content)), toolCalls: [] }) }) as unknown as AIProvider;

beforeEach(async () => {
  db.tasks.clear();
  db.kv.clear();
  db.estimates.length = 0;
  await loadCare();
});

describe('what the app looks after by itself', () => {
  it('a task with steps ends with the last of them, keeps up with them, and a date taken away stays away', async () => {
    put('goal');
    put('a', { deadline: due(3) });
    const go = () => {
      const tasks = [...db.tasks.values()];
      return dateContainers({ ...input(), tasks, index: buildTaskTreeIndex(tasks, tasks.filter((t) => t.id !== 'goal').map((t) => ({ id: t.id, type: 'contains' as const, fromTaskId: 'goal', toTaskId: t.id, createdAt: 0 }))) });
    };
    expect(await go()).toBe(1);
    expect(db.tasks.get('goal')).toMatchObject({ deadline: due(3), auto: { deadline: true } });
    expect(await go()).toBe(0);
    put('b', { deadline: due(8) });
    await go();
    expect(db.tasks.get('goal')!.deadline).toBe(due(8));
    db.tasks.set('goal', { ...db.tasks.get('goal')!, deadline: undefined, auto: { parts: true } });
    expect(await go()).toBe(0);
  });
  it('moves planned dates once, keeps fixed ones, and puts them back as fixed', async () => {
    put('a', { deadline: due(-1), estimateMinutes: 60, auto: { deadline: true } });
    put('exam', { deadline: due(-1), estimateMinutes: 60 });
    expect(await replan(input())).toBe(1);
    expect(db.tasks.get('a')!.deadline).toBe(due(0));
    expect(db.tasks.get('exam')!.deadline).toBe(due(-1));
    expect(await replan(input())).toBe(0);
    await undoPlan();
    expect(db.tasks.get('a')).toMatchObject({ deadline: due(-1), auto: { deadline: undefined } });
    expect(await replan(input())).toBe(0);
    expect(careState().plan).toBeUndefined();
  });

  it('closed halfway through, the notice is already there', async () => {
    put('a', { deadline: due(-1), estimateMinutes: 60, auto: { deadline: true } });
    const tasks = db.tasks;
    db.tasks = new Proxy(tasks, { get: (m, k) => (k === 'set' ? () => { throw new Error('closed'); } : typeof m[k as 'get'] === 'function' ? (m[k as 'get'] as Function).bind(m) : m[k as 'get']) });
    await expect(replan(input())).rejects.toThrow('closed');
    db.tasks = tasks;
    expect(db.kv.get('certain.replan.v1')).toMatchObject({ moves: [{ taskId: 'a' }] });
  });

  it('what the user writes while the AI is thinking stands', async () => {
    put('写报告');
    put('改名前');
    const p = provider(() => {
      put('写报告', { estimateMinutes: 25, deadline: due(4) });
      put('改名前', { title: '改名后' });
      return { tasks: ['写报告', '改名前'].map((id) => ({ id, estimateMinutes: 90, doneWhen: 'x', soon: true, someday: false })) };
    });
    expect(await fillMissing(input(), p)).toBe(1);
    expect(db.tasks.get('写报告')).toMatchObject({ estimateMinutes: 25, deadline: due(4), doneWhen: 'x' });
    expect(db.tasks.get('改名前')!.auto).toBeUndefined();
    expect(db.estimates).toEqual([]);
  });

  it('a task the answer leaves out is not asked about for ever', async () => {
    put('a');
    expect(await fillMissing(input(), provider(() => ({ tasks: [] })))).toBe(1);
    expect(await fillMissing(input(), provider(() => { throw new Error('asked again'); }))).toBe(0);
    expect(db.tasks.get('a')!.deadline).toBeUndefined();
  });

  it('a change the assistant proposed starts when accepted, and undo takes it away', async () => {
    const r = await applyChangeSetWithUndo([{ kind: 'startChange', habit: 'tooMany', action: '只留两件', days: 7 }]);
    expect(careState().change.current).toMatchObject({ habit: 'tooMany', days: 7 });
    await undoChangeSet(r.undo);
    expect(careState().change.current).toBeUndefined();
    await saveChange({ ...NO_CHANGE, current: { habit: 'delay', action: 'x', startedAt: now, days: 7 } });
    await applyChangeSetWithUndo([{ kind: 'endChange', outcome: 'keep' }]);
    expect(careState().change).toMatchObject({ current: undefined, past: [{ habit: 'delay', outcome: 'keep' }] });
  });

  it('tells the assistant which fixed date does not fit', async () => {
    put('论文', { deadline: due(0), estimateMinutes: 3000 });
    expect(await careNote(input())).toMatch(/固定期限排不下[\s\S]*「论文」/);
  });
});
