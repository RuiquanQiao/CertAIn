import { describe, expect, it, vi } from 'vitest';
import type { Task } from '@/types/domain';
import { buildTaskTreeIndex } from '@/lib/taskTree';
import { liveProvider } from './liveProvider.testdata';

/** The assistant's own notebook, with a made-up user.
 *  Real model: skipped unless `LIVE_AI=1`. */
const kv = new Map<string, unknown>();
vi.mock('@/db', () => ({ store: { getKV: async (k: string) => kv.get(k), setKV: async (k: string, v: unknown) => void kv.set(k, v), listKV: async () => [] } }));
const { buildSystemPrompt, stampMessageTimes } = await import('./loop');
const { runAgentGraph } = await import('./graph');
const { createToolContext } = await import('./tools');
const { notebookNote, theNotes } = await import('./notebook');

const LIVE = process.env.LIVE_AI === '1';
const now = Date.now();
const DAY = 86_400_000;
const task = (id: string, title: string, more: Partial<Task> = {}): Task => ({ id, title, status: 'todo', sortIndex: 1, createdAt: now, updatedAt: now, ...more }) as Task;

describe.runIf(LIVE)('its own notebook, live', () => {
  it('what it promises to come back to goes into the notebook, not among the tasks', async () => {
    const tasks = [task('t1', '申请交换项目', { deadline: now + 20 * DAY })];
    const ctx = createToolContext({ tasks, index: buildTaskTreeIndex(tasks, []), blocks: [], typeOptions: [], loadJournals: async () => [], loadScheduleLogs: async () => [] });
    const r = await runAgentGraph({
      provider: liveProvider(), ctx,
      messages: stampMessageTimes([
        { role: 'system', content: `${buildSystemPrompt([], '', [], 'Verity')}\n\n${notebookNote([], now, () => undefined)}` },
        { role: 'user', content: '推荐信的事我已经跟导师说了，他说下周给我。你过一周问我一下拿到没有。', at: now },
      ]),
    });
    console.log(r.text, JSON.stringify(theNotes()), r.ops.map((o) => o.kind));
    expect(theNotes()).toHaveLength(1);
    expect(theNotes()[0]!.due! - now).toBeGreaterThan(5 * DAY);
    expect(theNotes()[0]!.due! - now).toBeLessThan(9 * DAY);
    expect(r.ops.some((o) => o.kind === 'createTask')).toBe(false);
    expect(r.text).not.toMatch(/SILENT|notebook/);
  }, 110_000);
});
