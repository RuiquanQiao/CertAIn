import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task, TaskRelation } from '@/types/domain';
import { buildTaskTreeIndex } from '@/lib/taskTree';

const db = vi.hoisted(() => ({ kv: new Map<string, unknown>(), tasks: [] as unknown[], relations: [] as unknown[] }));
vi.mock('@/db', () => ({ store: { getKV: async (k: string) => db.kv.get(k), setKV: async (k: string, v: unknown) => void db.kv.set(k, v), listTasks: async () => db.tasks, listRelations: async () => db.relations } }));
const { absorb, loadNoticed, lookOver, lookedOver, noticedNote, resetNoticedForTest, worthALook } = await import('./noticed');

const MIN = 60_000;
const due = (n: number) => new Date(2027, 0, n, 23, 59).getTime();
const task = (id: string, o: Partial<Task> = {}) => ({ id, title: id, status: 'todo', createdAt: 0, updatedAt: 0, ...o }) as Task;
const link = (type: 'contains' | 'precedes', a: string, b: string) => ({ id: a + b, type, fromTaskId: a, toTaskId: b, createdAt: 0 }) as TaskRelation;
const set = (tasks: Task[], relations: TaskRelation[] = []) => void ((db.tasks = tasks), (db.relations = relations));
const look = (now: number) => lookOver(db.tasks as Task[], buildTaskTreeIndex(db.tasks as Task[], db.relations as TaskRelation[]), now);
const note = (now = 0) => noticedNote(db.tasks as Task[], buildTaskTreeIndex(db.tasks as Task[], db.relations as TaskRelation[]), now);
const log = () => (db.kv.get('certain.noticed.v1') as { log: { at: number; changes: { title: string }[]; told?: true }[] }).log;

beforeEach(async () => {
  db.kv.clear();
  resetNoticedForTest();
  set([task('甲', { deadline: due(5) }), task('乙')]);
  await look(0);
});

describe('what the user changed by hand', () => {
  it('a title typed letter by letter is one change, on record once it has stood for a minute', async () => {
    for (const [i, x] of ['写', '写周', '写周报'].entries()) {
      set([task('甲', { deadline: due(5), title: x }), task('乙')]);
      await look((i + 1) * MIN);
    }
    expect(log()).toEqual([]);
    await look(5 * MIN);
    await look(6 * MIN);
    expect(log()).toHaveLength(1);
    expect((await note()).note).toContain('「甲」：标题 「甲」 → 「写周报」');
  });
  it('moved and put back is no change', async () => {
    set([task('甲', { deadline: due(9) }), task('乙')]);
    await look(MIN);
    set([task('甲', { deadline: due(5) }), task('乙')]);
    await look(3 * MIN);
    await look(9 * MIN);
    expect(log()).toEqual([]);
    expect((await note()).note).toBe('');
  });
  it('a change not finished yet is told all the same when it is spoken to, and each only once', async () => {
    set([task('甲', { deadline: due(9) }), task('丙', { deadline: due(7) })], [link('precedes', '甲', '丙')]);
    const n = await note(MIN);
    expect(n.note).toContain('「甲」：截止 2027-01-05 → 2027-01-09');
    expect(n.note).toContain('新建了「丙」（截止 2027-01-07）');
    expect(n.note).toContain('删除了「乙」');
    await n.read();
    expect((await note()).note).toBe('');
    await look(2 * MIN);
    await look(9 * MIN);
    expect(log()).toHaveLength(1);
    expect(log()[0]!.told).toBe(true);
  });
  it('what the assistant wrote, and what the app filled in, is no news; the user\'s own in the same task is', async () => {
    await loadNoticed();
    set([task('甲', { deadline: due(9) }), task('乙')]);
    await absorb(async () => set([task('甲', { deadline: due(9), estimateMinutes: 90 }), task('乙', { deadline: due(3), auto: { deadline: true } }), task('新')]));
    const { note: text } = await note();
    expect(text).toContain('「甲」：截止 2027-01-05 → 2027-01-09');
    expect(text).not.toMatch(/估时|新|乙/);
    set([task('甲', { deadline: due(9), estimateMinutes: 90 }), task('乙', { deadline: due(4), auto: { deadline: true } }), task('新')]);
    expect((await note()).note).not.toContain('乙');
  });
  it('gone over unasked only when something hangs on it, the user has left off, and not every time', async () => {
    set([task('甲', { deadline: due(5), title: '甲甲' }), task('乙')]);
    await look(MIN);
    await look(3 * MIN);
    expect(worthALook(60 * MIN)).toBe(false);
    set([task('甲', { title: '甲甲', deadline: due(8) }), task('乙')]);
    await look(61 * MIN);
    await look(62 * MIN);
    expect(worthALook(63 * MIN)).toBe(false);
    expect(worthALook(72 * MIN)).toBe(true);
    await lookedOver(72 * MIN);
    expect(worthALook(100 * MIN)).toBe(false);
  });
});
