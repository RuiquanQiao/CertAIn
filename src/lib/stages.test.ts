import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task, TaskRelation, TimeBlock } from '@/types/domain';
import { buildTaskTreeIndex } from '@/lib/taskTree';

const db = vi.hoisted(() => ({ kv: new Map<string, unknown>(), tasks: [] as Record<string, unknown>[], rels: [] as Record<string, unknown>[], n: 0, failAt: 0 }));
vi.mock('@/db', () => ({
  store: {
    getKV: async (k: string) => db.kv.get(k),
    setKV: async (k: string, v: unknown) => void db.kv.set(k, structuredClone(v)),
    listTasks: async () => db.tasks.map((t) => ({ ...t })),
    listRelations: async () => [...db.rels],
    createTask: async (x: object) => { const t = { id: `n${++db.n}`, createdAt: 1, updatedAt: 1, ...x }; db.tasks.push(t); return t; },
    createRelation: async (x: object) => { if (db.failAt && db.rels.length + 1 === db.failAt) throw new Error('closed'); db.rels.push({ id: `r${++db.n}`, createdAt: 1, ...x }); },
    updateTask: async (id: string, p: object) => Object.assign(db.tasks.find((t) => t.id === id)!, p),
  },
}));
const { foldProjects, hasProjects, stagedGoals, stagedNote } = await import('./stages');
const task = (id: string, o: object = {}) => ({ id, title: id, status: 'todo', createdAt: 0, updatedAt: 0, ...o }) as Task;
const rel = (a: string, b: string): TaskRelation => ({ id: a + b, type: 'contains', fromTaskId: a, toTaskId: b, createdAt: 0 });
const block = (taskId: string, h: number) => ({ id: taskId, taskId, startedAt: 0, endedAt: h * 3_600_000 }) as TimeBlock;
const DAY = Date.UTC(2030, 4, 6);

describe('a goal worked on in stages', () => {
  it('counts the time of stages that are over, and names those still open', () => {
    const tasks = [task('moss', { doneWhen: '月活跃用户过万' }), task('一', { status: 'done' }), task('步'), task('二', { estimateMinutes: 1800 }), task('别')];
    const index = buildTaskTreeIndex(tasks, [rel('moss', '一'), rel('一', '步'), rel('moss', '二')]);
    const [p, ...rest] = stagedGoals(tasks, index, [block('步', 2), block('二', 1), block('别', 5)], 0);
    expect(rest).toEqual([]);
    expect(p!.spentMin).toBe(180);
    expect(p!.open.map((t) => t.id)).toEqual(['二']);
    expect(stagedNote([p!])).toContain('最终要「月活跃用户过万」；已投入 3 小时；在办的阶段：「二」');
  });
});

describe('a library that still has projects', () => {
  beforeEach(() => {
    Object.assign(db, { n: 0, failAt: 0, rels: [rel('g', 'step'), rel('h', 'far')] });
    db.kv.clear();
    db.kv.set('certain.projects.v1', { Moss: { aim: '月活跃用户过万', by: DAY }, Fern: { aim: '出版' } });
    db.tasks = [
      task('g', { project: 'Moss', type: 'work', graphX: 400, graphY: 90, estimateMinutes: 1800 }), task('step', { project: 'Moss' }), task('k', { project: 'Moss', type: 'work', status: 'done' }),
      task('h', { project: 'Moss', type: 'work' }), task('far', { project: 'Ivy' }), task('loose'),
    ] as unknown as Record<string, unknown>[];
  });
  const goal = (title: string) => db.tasks.find((t) => t.title === title)!;
  const under = (id: unknown) => db.rels.filter((r) => r.fromTaskId === id).map((r) => r.toTaskId);
  const check = () => {
    const moss = goal('Moss');
    expect(moss).toMatchObject({ doneWhen: '月活跃用户过万', type: 'work', status: 'todo' });
    expect(new Date(moss.deadline as number).getDate()).toBe(6);
    expect(under(moss.id)).toEqual(['g', 'k', 'h']);
    // What stood inside a goal stays there, whatever was written on it.
    expect(under('g')).toEqual(['step']);
    expect(under('h')).toEqual(['far']);
    expect(goal('g').graphX).toBeUndefined();
    expect(goal('Fern')).toMatchObject({ doneWhen: '出版' });
    expect(db.tasks.filter((t) => t.title === 'Moss')).toHaveLength(1);
    expect(hasProjects(db.tasks as unknown as Task[])).toBe(false);
  };
  it('gets a goal for each, with its goals as stages, and a record of what there was', async () => {
    expect(await foldProjects()).toBe(true);
    check();
    expect(db.kv.get('certain.projects.folded.v1')).toMatchObject({ named: { g: 'Moss', far: 'Ivy' }, goals: { Moss: goal('Moss').id }, aims: { Fern: { aim: '出版' } } });
    expect(await foldProjects()).toBe(false);
  });
  it('broken off half way, it goes on where it stopped', async () => {
    db.failAt = 4;
    await expect(foldProjects()).rejects.toThrow();
    db.failAt = 0;
    await foldProjects();
    check();
  });
});
