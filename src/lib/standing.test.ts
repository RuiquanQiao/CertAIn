import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task, TimeBlock } from '@/types/domain';
import type { ToolRun } from '@/lib/ai/provider';

const kv = new Map<string, unknown>();
const tasks = new Map<string, Task>();
const estimates: Array<Record<string, unknown>> = [];
let answer = '';
let asked = '';
let searches = 1;
vi.mock('@/db', () => ({
  store: {
    getKV: async (k: string) => structuredClone(kv.get(k)),
    setKV: async (k: string, v: unknown) => void (v === undefined ? kv.delete(k) : kv.set(k, structuredClone(v))),
    listTasks: async () => [...tasks.values()],
    getTask: async (id: string) => tasks.get(id),
    updateTask: async (id: string, p: Partial<Task>) => (tasks.set(id, { ...tasks.get(id)!, ...p }), tasks.get(id)!),
    recordEstimate: async (e: Record<string, unknown>) => (estimates.push(e), { ...e, id: 'e1' }),
    deleteEstimate: async () => {},
    movePlanned: async (m: Array<{ taskId: string; to: number }>) => {
      for (const x of m) tasks.set(x.taskId, { ...tasks.get(x.taskId)!, deadline: x.to });
      return new Set(m.map((x) => x.taskId));
    },
  },
}));
const provider = {
  isAvailable: () => true, describe: () => 'fake',
  chat: async (o: { messages: Array<{ content: string }> }) => ((asked = o.messages.map((m) => m.content).join('\n')), { content: answer, toolCalls: [] }),
  run: async (o: ToolRun) => {
    asked = o.messages.map((m) => m.content).join('\n');
    for (let i = 0; i < searches; i++) o.onOwnTool?.('WebSearch', { query: 'x' });
    return { text: answer };
  },
};
vi.mock('@/lib/ai', () => ({ currentAi: () => provider, aiProvider: provider }));

const { DESK, choose, deskInfo, messagesOf, openChat, post, resetChatsForTest, setChatEnvironment, withdraw, activeChat, deleteChat, chatList, newChat, readTranscript } = await import('@/lib/agent/chats');
const { loadStanding, resetStandingForTest, watchLate, watchOverruns, watchWorld, worldDue, worldNote } = await import('./standing');
const { buildTaskTreeIndex } = await import('@/lib/taskTree');
const { DEFAULT_APP_PREFS } = await import('@/types/prefs');
const { translate } = await import('@/lib/i18n');
const { buildEstimationProfile } = await import('@/lib/estimateStats');
const { undoChangeSet } = await import('@/lib/agent/changeset');

const NOW = new Date(2026, 5, 10, 15, 0).getTime();
const MIN = 60_000;
const DAY = 86_400_000;
const t = (k: string, v?: Record<string, string | number>) => translate(k, 'zh', v);
const task = (id: string, o: Partial<Task> = {}): Task => {
  const x: Task = { id, title: id, status: 'todo', createdAt: NOW - DAY, updatedAt: 0, ...o };
  tasks.set(id, x);
  return x;
};
const worked = (taskId: string, min: number, running = false): TimeBlock =>
  ({ id: `b-${taskId}`, taskId, startedAt: NOW - min * MIN, ...(running ? {} : { endedAt: NOW }), kind: 'stopwatch' }) as unknown as TimeBlock;
const input = (blocks: TimeBlock[] = [], rels: Array<[string, string]> = [], now = NOW) => {
  const list = [...tasks.values()];
  return {
    tasks: list, blocks, now, memory: '', typeOptions: [], t, prefs: { ...DEFAULT_APP_PREFS, onboarded: true },
    index: buildTaskTreeIndex(list, rels.map(([a, b]) => ({ id: a + b, fromTaskId: a, toTaskId: b, type: 'contains' as const, createdAt: 0 }))),
  };
};
const notes = () => messagesOf(DESK);

beforeAll(() => import('@/lib/agent/graph').then(() => {}), 60_000);
beforeEach(async () => {
  kv.clear();
  tasks.clear();
  estimates.length = 0;
  answer = '';
  resetChatsForTest();
  resetStandingForTest();
  const i = input();
  setChatEnvironment({ ...i, onChange: () => {} });
  await loadStanding();
});

describe('the assistant’s own conversation', () => {
  it('collects notes with a count, says each thing once, and is read when opened', async () => {
    await post({ key: 'a', content: '一' });
    await post({ key: 'a', content: '一' });
    await post({ key: 'b', content: '二' });
    expect(notes().map((m) => m.content)).toEqual(['一', '二']);
    expect(deskInfo().news).toBe(2);
    await post({ key: 'a', content: '一，改过' }); // the same matter: replaced, not added
    expect(notes().map((m) => m.content)).toEqual(['二', '一，改过']);
    expect(deskInfo().news).toBe(2);
    expect(activeChat().id).not.toBe(DESK); // nothing is opened for the user
    await openChat(DESK);
    expect(deskInfo()).not.toHaveProperty('news', 2);
  });
  it('takes a question back when it settles itself', async () => {
    await post({ key: 'a', content: '一', choices: [{ label: '好' }] });
    await withdraw((k) => k === 'a');
    expect(notes()).toEqual([]);
    expect(deskInfo().unread).toBeUndefined();
    await post({ key: 'b', content: '二', choices: [{ label: '好' }] });
    await openChat(DESK); // seen: it does not vanish, it is marked
    await withdraw((k) => k === 'b');
    expect(notes()).toMatchObject([{ content: '二', settled: true }]);
    expect(notes()[0]!.choices).toBeUndefined();
  });
  it('is stored whole, and is emptied rather than deleted', async () => {
    await post({ key: 'a', content: '一', choices: [{ label: '好', act: 'no' }] });
    expect(readTranscript(kv.get(`certain.agentChat.v1:${DESK}`))).toEqual(notes());
    await openChat(DESK);
    newChat();
    expect(activeChat().id).not.toBe(DESK);
    await deleteChat(DESK);
    expect(notes()).toEqual([]);
    expect(chatList().some((c) => c.id === DESK)).toBe(true);
  });
});

describe('work that runs over', () => {
  it('gets a new estimate with the reason, keeps the first one for judging by, and can be taken back', async () => {
    task('写报告', { estimateMinutes: 60, description: '已完成三节中的两节' });
    answer = '{"tasks":[{"id":"写报告","moreMin":40,"why":"三节中还有一节"}]}';
    expect(await watchOverruns(input([worked('写报告', 90)]), provider as never)).toBe(true);
    expect(tasks.get('写报告')).toMatchObject({ estimateMinutes: 135, estimateWas: 60 });
    expect(estimates[0]).toMatchObject({ estimateMinutes: 135, source: 'ai', rationale: '三节中还有一节' });
    expect(notes()[0]!.content).toBe('「写报告」已投入 1 小时 30 分钟，超出预估的 1 小时。预估已改为 **2 小时 15 分钟**，依据：三节中还有一节。');
    // Once is enough.
    expect(await watchOverruns(input([worked('写报告', 95)]), provider as never)).toBe(false);
    // Finished: judged by what was thought beforehand.
    const done = { ...tasks.get('写报告')!, status: 'done' as const, completedAt: NOW };
    expect(buildEstimationProfile({ allTasks: [done], index: buildTaskTreeIndex([done], []), ownElapsedByTaskId: new Map([['写报告', 120 * MIN]]) }).samples[0]!.estimateMin).toBe(60);
    await undoChangeSet(notes()[0]!.undo!);
    expect(tasks.get('写报告')!.estimateMinutes).toBe(60);
  });
  it('asks when the records do not tell, once, and takes the answer', async () => {
    task('调试', { estimateMinutes: 60 });
    answer = '{"tasks":[{"id":"调试","moreMin":null}]}';
    const over = input([worked('调试', 80, true)]); // still running
    await watchOverruns(over, provider as never);
    await watchOverruns(over, provider as never);
    expect(notes()).toHaveLength(1);
    expect(notes()[0]!.choices!.map((c) => c.label)).toEqual(['还需约 15 分钟', '还需约 30 分钟', '还需约 1 小时', '已完成']);
    expect(tasks.get('调试')!.estimateMinutes).toBe(60);
    await choose(notes()[0]!.at!, notes()[0]!.choices![1]!);
    expect(tasks.get('调试')).toMatchObject({ estimateMinutes: 120, estimateWas: 60 });
    expect(notes()[0]).toMatchObject({ chosen: '还需约 30 分钟', opsStatus: 'accepted' });
  });
  it('asks without a service too, and drops the question once the task is finished', async () => {
    task('调试', { estimateMinutes: 60 });
    await watchOverruns(input([worked('调试', 80)]), null);
    expect(deskInfo().news).toBe(1);
    task('调试', { estimateMinutes: 60, status: 'done' });
    await watchOverruns(input([worked('调试', 80)]), null);
    expect(notes()).toEqual([]);
  });
  it('leaves a few minutes over, finished work and unestimated work alone', async () => {
    task('a', { estimateMinutes: 60 });
    task('b', { estimateMinutes: 10, status: 'done' });
    task('c');
    await watchOverruns(input([worked('a', 64), worked('b', 90), worked('c', 90)]), null);
    expect(notes()).toEqual([]);
  });
});

it('reports a fixed date that no longer fits once, without moving it', async () => {
  const due = new Date(2026, 5, 11, 23, 59).getTime();
  task('期末项目', { type: 'mission', estimateMinutes: 1200, deadline: due });
  await watchLate(input());
  await watchLate(input());
  expect(notes()).toHaveLength(1);
  expect(notes()[0]!.content).toContain('「期末项目」，2026-06-11 截止');
  expect(tasks.get('期末项目')!.deadline).toBe(due);
  tasks.delete('期末项目');
  await watchLate(input());
  expect(notes()).toEqual([]);
});

describe('news from outside', () => {
  const item = { what: '新版规则生效', date: '2026-06-01', url: 'https://example.org/a_(b)', source: 'Example', effect: '报名提前', suggest: '本周提交材料' };
  const goals = () => {
    task('办理签证', { description: '私人笔记不外传', deadline: NOW + 30 * DAY });
    task('准备材料');
    return input([], [['办理签证', '准备材料']]);
  };
  it('reports what has a page and a date, and gives the model no notes', async () => {
    const o = goals();
    answer = `好的\n${JSON.stringify({ goals: [{ id: '办理签证', forOthers: false, items: [item, { ...item, url: 'https://example.org/2', date: '最近' }, { ...item, url: 'javascript:alert(1)' }] }] })}`;
    await watchWorld(o, provider as never);
    expect(asked).toContain('办理签证');
    expect(asked).not.toContain('私人笔记');
    expect(notes()).toHaveLength(1);
    expect(notes()[0]!.content).toContain('[Example](https://example.org/a_%28b%29)');
    expect(notes()[0]!.content).toContain('（2026-06-01，[');
    const en = worldNote({ ...o, t: (k, v) => translate(k, 'en', v) }, [o.tasks[0]!], [{ id: o.tasks[0]!.id, items: [item], forOthers: false, onComputer: false }], []);
    expect(en.content).toContain(' (2026-06-01, [Example]');
    expect(notes()[0]!.content.match(/https:/g)).toHaveLength(1);
    expect(notes()[0]!.choices!.map((c) => c.label)).toEqual(['按建议调整「办理签证」']);
    // Not due again until a week has gone by; then the same page is not told twice.
    expect(worldDue(o)).toEqual([]);
    const later = { ...o, now: NOW + 7 * DAY };
    expect(worldDue(later)).toHaveLength(1);
    await watchWorld(later, provider as never);
    expect(notes().at(-1)!.content).toBe('「办理签证」：已查找，未发现需要调整计划的变化。');
  });
  it('looks once at a new goal, and never when switched off', async () => {
    const o = goals();
    answer = '{"goals":[]}';
    await watchWorld(o, provider as never);
    task('新目标', { createdAt: NOW, planStartAt: NOW });
    expect(worldDue(input([], [['办理签证', '准备材料']], NOW + 5 * MIN))).toEqual([]); // still being written
    const later = input([], [['办理签证', '准备材料']], NOW + 60 * MIN);
    expect(worldDue(later).map((g) => g.id)).toEqual(['新目标']);
    expect(worldDue({ ...later, prefs: { ...later.prefs, worldWatch: 0 } })).toEqual([]);
  });
  it('does not report "nothing found" when no search was made', async () => {
    const o = goals();
    answer = '{"goals":[{"id":"办理签证","items":[]}]}';
    searches = 0;
    await expect(watchWorld(o, provider as never)).rejects.toThrow();
    searches = 1;
    expect(notes()).toEqual([]);
    expect(worldDue(o)).toHaveLength(1);
  });
  it('asks about real users of something made for others, once a month', async () => {
    const o = goals();
    answer = '{"goals":[{"id":"办理签证","forOthers":true,"items":[]}]}';
    await watchWorld(o, provider as never);
    expect(notes()[0]!.content).toContain('多少位他人实际使用过');
    await watchWorld({ ...o, now: NOW + 7 * DAY }, provider as never);
    expect(notes()[1]!.content).not.toContain('多少位他人实际使用过');
  });
});
