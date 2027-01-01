import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task, TimeBlock } from '@/types/domain';
import { buildTaskTreeIndex } from '@/lib/taskTree';

const kv = vi.hoisted(() => new Map<string, unknown>());
vi.mock('@/db', () => ({ store: { getKV: async (k: string) => kv.get(k), setKV: async (k: string, v: unknown) => void kv.set(k, v) } }));
const { loadProjects, projectNames, projectOf, projectStates, projectsNote, resetProjectsForTest, setProjectAim, tidyProject } = await import('./projects');
const task = (id: string, o: Partial<Task> = {}) => ({ id, title: id, status: 'todo', createdAt: 0, updatedAt: 0, ...o }) as Task;

describe('projects', () => {
  beforeEach(() => (kv.clear(), resetProjectsForTest()));
  it('a project has an end in view, its stages are tasks, and time counts for it after a stage is over', async () => {
    await setProjectAim('moss', { aim: ' 月活跃用户 过万 ' });
    const tasks = [task('一', { project: 'moss', status: 'done' }), task('二', { project: 'moss' }), task('步', {}), task('别')];
    const index = buildTaskTreeIndex(tasks, [{ id: 'r', type: 'contains', fromTaskId: '一', toTaskId: '步', createdAt: 0 }]);
    const block = (taskId: string, h: number) => ({ id: taskId, taskId, startedAt: 0, endedAt: h * 3_600_000 }) as TimeBlock;
    const [p, ...rest] = projectStates(tasks, index, [block('步', 2), block('二', 1), block('别', 5)], 0);
    expect(rest).toEqual([]);
    expect(p).toMatchObject({ name: 'moss', aim: { aim: '月活跃用户 过万' }, spentMin: 180 });
    expect(p!.open.map((t) => t.id)).toEqual(['二']);
    expect(projectsNote([p!])).toContain('已投入 3 小时；在办的阶段：「二」');
  });
  it('an aim is kept, and taken away when emptied', async () => {
    await setProjectAim('a', { aim: 'x' });
    await setProjectAim('b', { aim: 'y', by: 5 });
    resetProjectsForTest();
    await loadProjects();
    await setProjectAim('a', { aim: '' });
    expect(kv.get('certain.projects.v1')).toEqual({ b: { aim: 'y', by: 5 } });
  });
  it('a project covers what a task holds, across goals, and ends with a nearer one', () => {
    const tasks = [task('month'), task('site', { project: 'Moss' }), task('page'), task('art', { project: 'Fern', updatedAt: 9 }), task('x')];
    const rel = (a: string, b: string) => ({ id: a + b, type: 'contains' as const, fromTaskId: a, toTaskId: b, createdAt: 0 });
    const index = buildTaskTreeIndex(tasks, [rel('month', 'site'), rel('site', 'page'), rel('site', 'art')]);
    const byId = new Map(tasks.map((t) => [t.id, t]));
    expect(['month', 'page', 'art', 'x'].map((id) => projectOf(id, byId, index))).toEqual([undefined, 'Moss', 'Fern', undefined]);
    expect(projectNames(tasks)).toEqual(['Fern', 'Moss']);
    expect(tidyProject('  moss ', ['Moss'])).toBe('Moss');
  });
});
