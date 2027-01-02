import { beforeEach, describe, expect, it, vi } from 'vitest';
import { kv } from './memory.testdata';
import { link, loadLinked, resetLinkedForTest, theLinked } from './linked';
import { onWorkEnded, settleWork, startWork, theWork, workSettled, type OpenWork } from './work';
import { divide } from './approval';
import { createToolContext, executeTool, type ToolContext } from './tools';
import { buildTaskTreeIndex } from '@/lib/taskTree';

vi.mock('@/db', () => import('./memory.testdata'));

const told: string[][] = [];
/** Runs that answer when the test says so. */
const runs: { folder: string; sent: string; answer: (o: object) => void; exit: (stderr: string) => void; stopped: number }[] = [];
const open: OpenWork = async (folder, onEvent) => {
  const r = { folder, sent: '', stopped: 0, answer: (o: object) => onEvent({ kind: 'line', text: JSON.stringify(o) }), exit: (stderr: string) => onEvent({ kind: 'exit', code: 1, stderr }) };
  runs.push(r);
  return { send: async (l) => void (r.sent = l), stop: () => void r.stopped++ };
};
const done = (result: string) => ({ type: 'result', subtype: 'success', is_error: false, result });
beforeEach(async () => {
  resetLinkedForTest();
  kv.clear();
  told.length = runs.length = 0;
  onWorkEnded((...a) => void told.push(a.slice(1)));
  await loadLinked();
  await link('D:\\pots', { folder: true });
});

describe('work handed to Claude Code', () => {
  it('is done in the folder, told only what to do, and its end is reported and on record', async () => {
    await startWork('D:\\pots', '用 learn-on-demand 回答：釉为什么会开片？', open);
    await vi.waitFor(() => expect(runs[0]?.sent).toContain('釉为什么会开片'));
    expect(runs[0]!.folder).toBe('D:\\pots');
    expect(theWork()).toHaveLength(1);
    runs[0]!.answer(done('写进了第 3.2 节'));
    await workSettled();
    expect(told).toEqual([['done', 'pots', '用 learn-on-demand 回答：釉为什么会开片？', '写进了第 3.2 节']]);
    expect(theLinked()[0]).toMatchObject({ work: true, jobs: [{ outcome: 'done' }] });
    expect(theWork()).toEqual([]);
    expect(runs[0]!.stopped).toBe(1);
  });

  it('one after another; one can be stopped, also while it waits, and a failure does not hold up the next', async () => {
    for (const x of ['一', '二', '三']) await startWork('D:\\pots', x, open);
    expect(theWork().map((w) => w.waiting)).toEqual([false, true, true]);
    theWork()[1]!.stop();
    await vi.waitFor(() => expect(runs).toHaveLength(1));
    runs[0]!.exit('boom');
    await vi.waitFor(() => expect(runs).toHaveLength(2));
    await vi.waitFor(() => expect(runs[1]!.sent).toContain('三'));
    theWork()[0]!.stop();
    await workSettled();
    expect(told.map((x) => [x[0], x[2]])).toEqual([['failed', '一'], ['stopped', '二'], ['stopped', '三']]);
  });

  it('cut off by closing the app, it is said once', async () => {
    kv.set('certain.linked.v1', [{ id: 'a', path: 'D:\\pots', name: 'pots', folder: true, work: true, jobs: [{ at: 5, ask: '一' }] }]);
    resetLinkedForTest();
    await settleWork();
    await settleWork();
    expect(told).toEqual([['stopped', 'pots', '一', '']]);
  });

  it('only in a folder that was let in', async () => {
    await expect(startWork('D:\\other', '一', open)).rejects.toThrow();
  });
});

describe('the assistant hands it over', () => {
  const call = (ctx: ToolContext, a: object) => executeTool({ id: 'c', name: 'use_skill', arguments: a as Record<string, unknown> }, ctx);
  const ctx = () => createToolContext({ tasks: [], index: buildTaskTreeIndex([], []), typeOptions: [], blocks: [] });
  it('the first time in a folder the user is asked, whatever the mode', async () => {
    const c = ctx();
    expect(await call(c, { name: 'pots', text: '一' })).toContain('须他同意');
    expect(divide(c.ops, 'auto')).toMatchObject({ now: [], later: [{ kind: 'useSkill', first: true }] });
    await startWork('D:\\pots', '零', open);
    const d = ctx();
    await call(d, { name: 'pots', text: '一' });
    expect(divide(d.ops, 'auto')).toMatchObject({ now: [{ kind: 'useSkill' }], later: [] });
    expect(divide(d.ops, 'ask').later).toHaveLength(1);
    theWork()[0]!.stop();
    await workSettled();
  });
  it('not once it has read a file, nor in a folder nobody let it into', async () => {
    const c = ctx();
    expect(await call(c, { name: 'other', text: '一' })).toContain('错误');
    c.opened = true;
    expect(await call(c, { name: 'pots', text: '一' })).toContain('错误');
    expect(c.ops).toEqual([]);
  });
});
