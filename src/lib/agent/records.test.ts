import { beforeEach, describe, expect, it, vi } from 'vitest';
import { applyChangeSetWithUndo, describeOp, undoChangeSet, type ChangeOp } from './changeset';
import { decisions, divide, leftOut, trusted, approvalNote } from './approval';
import { copiesContents } from './contentsPage';
import { createToolContext, executeTool } from './tools';
import { buildTaskTreeIndex } from '@/lib/taskTree';
import { diaryState, startDiary } from '@/lib/diary/diary';
import type { ChatMessage } from '@/lib/ai/provider';
import { toLearnFrom } from './craft';

/** Just enough of a database: tables of rows, kept in this process. */
const db = vi.hoisted(() => {
  const all = { tasks: [] as any[], games: [] as any[], results: [] as any[], kda: [] as any[], blocks: [] as any[], logs: [] as any[], relations: [] as any[] };
  const kv = new Map<string, unknown>();
  let n = 0;
  const table = (name: keyof typeof all) => ({
    list: async () => all[name].map((x) => ({ ...x })),
    add: async (x: object) => (all[name].push({ id: `id${++n}`, createdAt: 0, updatedAt: 0, ...x }), { ...all[name].at(-1) }),
    edit: async (id: string, patch: object) => Object.assign(all[name].find((x) => x.id === id) ?? {}, patch),
    drop: async (id: string) => void (all[name] = all[name].filter((x) => x.id !== id)),
  });
  const put = (name: 'results' | 'kda') => async (x: { sessionId: string } & Record<string, unknown>) => void (all[name] = [...all[name].filter((y) => y.sessionId !== x.sessionId), x]);
  const [tasks, games, blocks, logs, relations] = [table('tasks'), table('games'), table('blocks'), table('logs'), table('relations')];
  const store = {
    getKV: async (k: string) => structuredClone(kv.get(k)),
    setKV: async (k: string, v: unknown) => void (v === undefined ? kv.delete(k) : kv.set(k, structuredClone(v))),
    listKV: async (p: string) => [...kv].filter(([k]) => k.startsWith(p)).map(([key, value]) => ({ key, value })),
    listTasks: tasks.list, createTask: tasks.add, updateTask: tasks.edit, deleteTask: tasks.drop,
    getTask: async (id: string) => all.tasks.find((x) => x.id === id),
    listManualGames: games.list, createManualGame: games.add, deleteManualGame: games.drop,
    listSessionResults: async () => [...all.results], putSessionResult: put('results'), deleteSessionResult: async (id: string) => void (all.results = all.results.filter((x) => x.sessionId !== id)),
    listSessionKda: async () => [...all.kda], getSessionKda: async (id: string) => all.kda.find((x) => x.sessionId === id), putSessionKda: put('kda'),
    listTimeBlocks: blocks.list, startTimeBlock: (taskId: string) => blocks.add({ taskId, startedAt: Date.now() }), updateTimeBlock: blocks.edit, deleteTimeBlock: blocks.drop,
    listScheduleLogs: logs.list, createScheduleLog: logs.add, updateScheduleLog: logs.edit, deleteScheduleLog: logs.drop,
    listRelations: relations.list, createRelation: relations.add, deleteRelation: relations.drop,
  };
  return { all, kv, store };
});
const { store } = db;
vi.mock('@/db', () => ({ store: db.store }));
vi.mock('@/lib/ai/secrets', () => ({ getSecret: async () => '', setSecret: async () => {}, deleteSecret: async () => {} }));

const call = (name: string, args: Record<string, unknown>, ctx: ReturnType<typeof ctxOf>) => executeTool({ id: '', name, arguments: args }, ctx);
const ctxOf = (modules: string[] = ['game', 'timer', 'diary', 'schedule']) => createToolContext({ tasks: [], index: buildTaskTreeIndex([], []), typeOptions: [], modules: modules as never });
beforeEach(async () => {
  for (const g of await store.listManualGames()) await store.deleteManualGame(g.id);
});

describe('what the user could do by hand', () => {
  it('a chore told of becomes a game, and can be taken back', async () => {
    const ctx = ctxOf();
    const at = Date.now() - 40 * 60_000;
    expect(await call('log_game', { action: 'add', title: '做饭和洗衣', startIso: new Date(at).toISOString() }, ctx)).toContain('已记下');
    const { now, later } = divide(ctx.ops, 'ask');
    expect([now.length, later.length]).toEqual([1, 0]);
    const { undo } = await applyChangeSetWithUndo(now);
    expect((await store.listManualGames()).map((g) => g.title)).toEqual(['做饭和洗衣']);
    expect(await call('log_game', { action: 'add', title: '做饭和洗衣', startIso: new Date(at).toISOString() }, ctxOf())).toContain('已经记过');
    await undoChangeSet(undo);
    expect(await store.listManualGames()).toEqual([]);
  });
  it('says so where the feature is off', async () => {
    const ctx = ctxOf([]);
    expect(await call('log_game', { action: 'add', title: '跑步' }, ctx)).toMatch(/^错误.*没有开启/);
    expect(ctx.ops).toEqual([]);
  });
  it('removing one puts it back with its verdict', async () => {
    const g = await store.createManualGame({ title: '跑步', mode: 'ranked', playedAt: Date.now() });
    await store.putSessionResult({ sessionId: g.id, startedAt: g.playedAt, verdict: 'win' });
    const op: ChangeOp = { kind: 'removeGame', id: g.id, title: g.title };
    expect(divide([op], 'auto').later).toEqual([op]);
    const { undo } = await applyChangeSetWithUndo([op]);
    expect(await store.listManualGames()).toEqual([]);
    await undoChangeSet(undo);
    const back = (await store.listManualGames())[0]!;
    expect((await store.listSessionResults()).find((r) => r.sessionId === back.id)?.verdict).toBe('win');
  });
  it('writes the diary, which it cannot read', async () => {
    await startDiary();
    const ctx = ctxOf();
    await call('write_diary', { text: '原来我怕的不是做不完。' }, ctx);
    const { undo } = await applyChangeSetWithUndo(ctx.ops);
    expect(diaryState().entries.map((e) => e.text)).toContain('原来我怕的不是做不完。');
    await undoChangeSet(undo);
    expect(diaryState().entries).toEqual([]);
  });
  it('enters time worked once, not over what is there', async () => {
    const task = await store.createTask({ title: '改论文', status: 'todo' });
    const mk = async () => createToolContext({ tasks: await store.listTasks(), index: buildTaskTreeIndex(await store.listTasks(), []), typeOptions: [], modules: ['timer'] as never, blocks: await store.listTimeBlocks() });
    const ctx = await mk();
    const [from, to] = [Date.now() - 3 * 3_600_000, Date.now() - 2 * 3_600_000];
    const args = { action: 'add', taskId: task.id, fromIso: new Date(from).toISOString(), toIso: new Date(to).toISOString() };
    await call('log_time', args, ctx);
    const { undo } = await applyChangeSetWithUndo(ctx.ops);
    expect((await store.listTimeBlocks()).map((b) => [b.startedAt, b.endedAt])).toEqual([[from, to]]);
    expect(await call('log_time', args, await mk())).toContain('重叠');
    await undoChangeSet(undo);
    expect(await store.listTimeBlocks()).toEqual([]);
  });
  it('may not change its own permission', async () => {
    expect(await call('change_setting', { key: 'approval', value: 'auto' }, ctxOf())).toMatch(/错误|不符合/);
  });
});

const made = (title: string, tempId = title): ChangeOp => ({ kind: 'createTask', tempId, title });
const msg = (at: number, ops: ChangeOp[], m: Partial<ChatMessage>): ChatMessage => ({ role: 'assistant', content: '', at, ops, ...m });
describe('what goes ahead and what waits', () => {
  it('auto lets work through, never what opens up or cannot be undone', () => {
    const ops: ChangeOp[] = [made('赶上第一周的进度'), { kind: 'linkFolder', path: 'D:/x' }, { kind: 'deleteTask', taskId: 'a' }, { kind: 'setRule', text: '简短' }];
    expect(divide(ops, 'auto').now).toEqual([ops[0]]);
    expect(divide(ops, 'ask').now).toEqual([]);
  });
  it('a record of a task not made yet waits with it', () => {
    const ops: ChangeOp[] = [made('a', 't1'), { kind: 'timer', taskId: 't1' }];
    expect(divide(ops, 'ask').now).toEqual([]);
    expect(divide(ops, 'auto').now).toEqual(ops);
  });
});
describe('what it learns from', () => {
  it('sees what was trimmed, declined, taken back and renamed', () => {
    const ops = [made('读第一章'), made('赶上第一周的进度')];
    const left = leftOut(ops, [ops[1]!], []);
    expect(left).toEqual(['新建任务「读第一章」']);
    const list = decisions([
      msg(1, ops, { opsStatus: 'accepted', left, undo: [{ kind: 'deleteTask', id: 'x' }] }),
      msg(2, [made('b')], { opsStatus: 'rejected' }),
      msg(3, [made('c')], { opsStatus: 'accepted', autoApplied: true }),
      msg(4, [made('d')], { opsStatus: null }),
    ], [{ id: 'x', title: '补上第一周', status: 'todo', createdAt: 0, updatedAt: 0 }]);
    expect(list.map((d) => d.outcome)).toEqual(['rejected', 'part']);
    expect(list[1]!.lines).toEqual(['没有采纳：新建任务「读第一章」', '把标题「赶上第一周的进度」改成了「补上第一周」']);
    expect(approvalNote('ask', list)).toContain('没有同意：新建任务「b」');
    expect(toLearnFrom(list, 2 + 60_000, 0)).toEqual([]);
    expect(toLearnFrom(list, 2 + 11 * 60_000, 0)).toHaveLength(2);
    expect(toLearnFrom(list, 2 + 11 * 60_000, 2)).toEqual([]);
  });
  it('trusts only a run of proposals taken as they stood', () => {
    const whole = Array.from({ length: 8 }, (_, i) => msg(i + 1, [made(`t${i}`)], { opsStatus: 'accepted' }));
    expect(trusted(decisions(whole, []))).toBe(true);
    expect(trusted(decisions([...whole, msg(9, [made('z')], { opsStatus: 'rejected' })], []))).toBe(false);
  });
});
describe('one stretch of work is one task', () => {
  const check = (...titles: string[]) => copiesContents(titles.map((x) => made(x)), [{ role: 'user', content: '这周从 2.1 学到 2.5' }], []);
  it('sends back a stretch cut into its sections', () => expect(check('学完 2.1 线性模型', '学完 2.2 岭回归')).toBe(true));
  it('lets the stretch itself and version numbers through', () => {
    expect(check('赶上第二周的进度（2.1–2.5）')).toBe(false);
    expect(check('发布 v1.2', '写 1.5 小时的讲稿')).toBe(false);
  });
});
it('describes every record', () => {
  const ops: ChangeOp[] = [{ kind: 'timer' }, { kind: 'setting', change: { theme: 'dark' } }, { kind: 'archive', taskId: 'a', on: true }, { kind: 'unlink', fromRef: 'a', toRef: 'b', type: 'precedes' }];
  for (const o of ops) expect(describeOp(o, (x) => x)).toMatchObject({ verb: 'record', text: expect.any(String) });
});
