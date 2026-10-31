import { describe, expect, it } from 'vitest';
import type { Task, TaskRelation } from '@/types/domain';
import { buildTaskTreeIndex } from '@/lib/taskTree';
import { ancestorsToOpen, orderRoots, orderSiblings } from './checklist';

const task = (id: string, createdAt: number, status: Task['status'] = 'todo'): Task => ({
  id,
  title: id,
  status,
  createdAt,
  updatedAt: createdAt,
});
const rel = (from: string, to: string, type: TaskRelation['type']): TaskRelation => ({
  id: `${from}-${to}`,
  fromTaskId: from,
  toTaskId: to,
  type,
  createdAt: 0,
});

describe('checklist order', () => {
  it('reads siblings in the order they are to be done', () => {
    const tasks = [task('p', 1), task('c', 2), task('a', 3), task('b', 4)];
    const relations = [
      rel('p', 'c', 'contains'),
      rel('p', 'a', 'contains'),
      rel('p', 'b', 'contains'),
      rel('a', 'b', 'precedes'),
      rel('b', 'c', 'precedes'),
    ];
    const index = buildTaskTreeIndex(tasks, relations);
    expect(orderSiblings(index.childrenOf.get('p')!, index)).toEqual(['a', 'b', 'c']);
  });

  it('puts unfinished goals first, newest first', () => {
    const tasks = [task('old', 1), task('new', 9), task('done', 10, 'done')];
    const index = buildTaskTreeIndex(tasks, []);
    expect(orderRoots(index, new Map(tasks.map((t) => [t.id, t])))).toEqual(['new', 'old', 'done']);
  });

  it('opens every ancestor of a task it has to show', () => {
    const tasks = [task('g', 1), task('m', 2), task('leaf', 3)];
    const index = buildTaskTreeIndex(tasks, [rel('g', 'm', 'contains'), rel('m', 'leaf', 'contains')]);
    expect([...ancestorsToOpen(['leaf'], index)].sort()).toEqual(['g', 'm']);
  });
});
