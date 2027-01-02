import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatMessage } from '@/lib/ai/provider';
import type { Task, TaskRelation } from '@/types/domain';

const kv = new Map<string, unknown>();
vi.mock('@/db', () => ({ store: { getKV: async (k: string) => structuredClone(kv.get(k)), setKV: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)) } }));
const { MEND, gaps, mended, toMend } = await import('./structure');
const { outlook } = await import('@/lib/blueprint');
const { buildTaskTreeIndex } = await import('@/lib/taskTree');

const DAY = 86_400_000;
const NOW = new Date(2026, 5, 10, 9).getTime();
const task = (id: string, h: number, o: Partial<Task> = {}): Task => ({ id, title: id, status: 'todo', createdAt: 0, updatedAt: 0, estimateMinutes: h * 60, ...o });
const rel = (a: string, b: string) => ({ id: a + b, fromTaskId: a, toTaskId: b, type: 'contains', createdAt: 0 }) as TaskRelation;
const look = (tasks: Task[], rels: TaskRelation[] = []) => {
  const index = buildTaskTreeIndex(tasks, rels);
  return gaps(tasks, index, outlook({ tasks, index, blocks: [], now: NOW, startHour: 0, dailyHours: 0, unsizedMin: 60 })).map((f) => `${f.gap}:${f.task.id}`);
};

describe('whether the plan holds together', () => {
  beforeEach(() => kv.clear());
  it('a goal that leads nowhere, one in a single piece, one that is hardly a stretch', () => {
    expect(look([task('g', 0, { estimateMinutes: undefined }), task('a', 2), task('b', 4)], [rel('g', 'a'), rel('g', 'b')])).toEqual(['lone:g', 'thin:g']);
    expect(look([task('big', 40)])).toEqual(['whole:big', 'lone:big']);
    expect(look([task('p', 0, { estimateMinutes: undefined }), task('g', 30), task('a', 4)], [rel('p', 'g'), rel('g', 'a')])).toEqual([]);
  });
  it('leaves alone a small task by itself, and what is over, put off or shelved', () => {
    expect(look([task('small', 3), task('d', 40, { status: 'done' }), task('h', 40, { status: 'onhold' }), task('z', 40, { archivedAt: 1 })])).toEqual([]);
  });
  it('once each, one round a day, never in the middle of a talk or over an open proposal', async () => {
    const [a, b] = [{ task: task('a', 40), gap: 'lone' as const, min: 1 }, { task: task('b', 40), gap: 'lone' as const, min: 1 }];
    const said = (at: number, o = {}) => [{ role: 'assistant', content: '', at, ...o }] as ChatMessage[];
    expect(await toMend([a], [], NOW)).toEqual([]);
    expect(await toMend([a], said(NOW - 60_000), NOW)).toEqual([]);
    expect(await toMend([a], said(NOW - DAY, { ops: [{}] }), NOW)).toEqual([]);
    expect(await toMend([a], said(NOW - DAY), NOW)).toEqual([a]);
    await mended([a], NOW);
    expect(await toMend([a, b], said(NOW - DAY), NOW + DAY / 2)).toEqual([]);
    expect(await toMend([a, b], said(NOW - DAY), NOW + DAY + 1)).toEqual([b]);
  });
  it('asks only for what there is', () => {
    const m = MEND([{ task: task('甲', 40), gap: 'lone', min: 2400 }]);
    expect(m).toContain('甲');
    expect(m).not.toMatch(/拆开|十小时/);
  });
});
