import { expect, it } from 'vitest';
import type { Task } from '@/types/domain';
import { buildTaskTreeIndex } from './taskTree';
import { projectNames, projectOf, tidyProject } from './projects';

const task = (id: string, o: Partial<Task> = {}): Task => ({ id, title: id, status: 'todo', createdAt: 0, updatedAt: 0, ...o });
it('a project covers what a task holds, across goals, and ends with a nearer one', () => {
  const tasks = [task('month'), task('site', { project: 'Moss' }), task('page'), task('art', { project: 'Fern', updatedAt: 9 }), task('x')];
  const rel = (a: string, b: string) => ({ id: a + b, type: 'contains' as const, fromTaskId: a, toTaskId: b, createdAt: 0 });
  const index = buildTaskTreeIndex(tasks, [rel('month', 'site'), rel('site', 'page'), rel('site', 'art')]);
  const byId = new Map(tasks.map((t) => [t.id, t]));
  expect(['month', 'page', 'art', 'x'].map((id) => projectOf(id, byId, index))).toEqual([undefined, 'Moss', 'Fern', undefined]);
  expect(projectNames(tasks)).toEqual(['Fern', 'Moss']);
  expect(tidyProject('  moss ', ['Moss'])).toBe('Moss');
});
