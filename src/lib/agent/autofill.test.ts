import { describe, expect, it } from 'vitest';
import type { Task } from '@/types/domain';
import { buildTaskTreeIndex } from '@/lib/taskTree';
import { fillPatch, readFilled, toFill } from './autofill';

const now = new Date(2026, 11, 29, 14).getTime();
const task = (id: string, extra: Partial<Task> = {}): Task => ({ id, title: id, status: 'todo', createdAt: 0, updatedAt: 0, ...extra });

describe('filling in what was left out', () => {
  it('looks at each open single task once, and again when it is renamed', () => {
    const seen = { at: 1, estimate: true };
    const tasks = [
      task('new'), task('', { id: 'blank' }), task('done', { status: 'done' }), task('gone', { archivedAt: 1 }),
      task('full', { estimateMinutes: 5, doneWhen: 'x', deadline: now }),
      task('seen', { auto: { ...seen, title: 'seen' } }), task('renamed', { auto: { ...seen, title: 'before' } }),
      task('whole'), task('part'),
    ];
    const index = buildTaskTreeIndex(tasks, [{ id: 'r', fromTaskId: 'whole', toTaskId: 'part', type: 'contains', createdAt: 0 }]);
    expect(toFill(tasks, index).map((t) => t.id).sort()).toEqual(['new', 'part', 'renamed']);
  });
  it('never writes over what the user wrote', () => {
    const f = { id: 'a', estimateMinutes: 90, doneWhen: 'guess', due: now, soon: true, someday: false };
    expect(fillPatch(task('a', { estimateMinutes: 30, doneWhen: 'mine', deadline: 5 }), f, now)).toEqual({ auto: { at: now, title: 'a' } });
    expect(fillPatch(task('a'), f, now)).toEqual({ estimateMinutes: 90, doneWhen: 'guess', deadline: now, auto: { at: now, title: 'a', estimate: true, doneWhen: true } });
    // An earlier guess may be replaced by a better one.
    expect(fillPatch(task('a', { estimateMinutes: 30, auto: { estimate: true } }), f, now).estimateMinutes).toBe(90);
  });
  it('keeps only what makes sense of an answer', () => {
    const text = '```json\n{"tasks":[{"id":"a","estimateMinutes":47,"doneWhen":" 交到\\n系统 ","due":"2027-01-03","soon":true,"someday":false},{"id":"a"},{"id":"other","estimateMinutes":5},{"id":"b","estimateMinutes":-3,"doneWhen":null,"due":"2020-01-01","someday":true}]}\n```';
    expect(readFilled(text, new Set(['a', 'b']), now)).toEqual([
      { id: 'a', estimateMinutes: 45, doneWhen: '交到 系统', due: new Date(2027, 0, 3, 23, 59).getTime(), soon: true, someday: false },
      { id: 'b', soon: false, someday: true },
    ]);
    expect(() => readFilled('抱歉', new Set(['a']), now)).toThrow();
  });
});
