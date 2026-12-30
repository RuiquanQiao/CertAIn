import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task, TimeBlock } from '@/types/domain';
import type { ToolRun } from '@/lib/ai/provider';

const kv = new Map<string, unknown>();
const tasks = new Map<string, Task>();
const estimates: Array<Record<string, unknown>> = [];
let answer = '';
let asked = '';
let searches = 1;
const answers: string[] = [];
/** What the web answers with; anything else is not there. */
const pages = new Map<string, string>();
const web = async (u: string) => (pages.has(u) ? new Response(pages.get(u)) : new Response('', { status: 404 }));
vi.mock('@/db', () => ({
  store: {
    getKV: async (k: string) => structuredClone(kv.get(k)),
    setKV: async (k: string, v: unknown) => void (v === undefined ? kv.delete(k) : kv.set(k, structuredClone(v))),
    listKV: async (p: string) => [...kv].filter(([k]) => k.startsWith(p)).map(([key, value]) => ({ key, value: structuredClone(value) })),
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
  chat: async (o: { messages: Array<{ content: string }> }) => ((asked = o.messages.map((m) => m.content).join('\n')), { content: answers.shift() ?? answer, toolCalls: [] }),
  run: async (o: ToolRun) => {
    asked = o.messages.map((m) => m.content).join('\n');
    for (let i = 0; i < searches; i++) o.onOwnTool?.('WebSearch', { query: 'x' });
    return { text: answer };
  },
};
vi.mock('@/lib/ai', () => ({ currentAi: () => provider, aiProvider: provider }));

const { choose, newCount, theMessages, post, resetChatsForTest, setChatEnvironment, withdraw, watchChat } = await import('@/lib/agent/chats');
const { loadStanding, resetStandingForTest, watchLate, watchNotebook, watchOverruns, watchSources, watchWorld, worldDue, worldNote } = await import('./standing');
const { buildTaskTreeIndex } = await import('@/lib/taskTree');
const { DEFAULT_APP_PREFS } = await import('@/types/prefs');
const { translate } = await import('@/lib/i18n');
const { buildEstimationProfile } = await import('@/lib/estimateStats');
const { addNote, resetNotebookForTest, theNotes } = await import('@/lib/agent/notebook');
const { resetSourcesForTest, theSources, inbox } = await import('@/lib/agent/sources');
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
const notes = () => theMessages();
/** The conversation is on screen. */
const look = () => {
  const had = (globalThis as { document?: unknown }).document;
  vi.stubGlobal('document', { visibilityState: 'visible', addEventListener: () => {}, removeEventListener: () => {} });
  watchChat()();
  vi.stubGlobal('document', had);
};

beforeAll(() => import('@/lib/agent/graph').then(() => {}), 60_000);
beforeEach(async () => {
  kv.clear();
  tasks.clear();
  estimates.length = 0;
  answer = '';
  resetChatsForTest();
  resetStandingForTest();
  resetNotebookForTest();
  resetSourcesForTest();
  pages.clear();
  answers.length = 0;
  const i = input();
  setChatEnvironment({ ...i, onChange: () => {} });
  await loadStanding();
});

describe('what the assistant says of its own accord', () => {
  it('counts until it is read, says each thing once', async () => {
    await post({ key: 'a', content: '一' });
    await post({ key: 'a', content: '一' });
    await post({ key: 'b', content: '二' });
    expect(notes().map((m) => m.content)).toEqual(['一', '二']);
    expect(newCount()).toBe(2);
    await post({ key: 'a', content: '一，改过' }); // the same matter: replaced, not added
    expect(notes().map((m) => m.content)).toEqual(['二', '一，改过']);
    expect(newCount()).toBe(2);
    look();
    expect(newCount()).toBe(0);
  });
  it('takes a question back when it settles itself', async () => {
    await post({ key: 'a', content: '一', choices: [{ label: '好' }] });
    await withdraw((k) => k === 'a');
    expect(notes()).toEqual([]);
    expect(newCount()).toBe(0);
    await post({ key: 'b', content: '二', choices: [{ label: '好' }] });
    look(); // seen: it does not vanish, it is marked
    await withdraw((k) => k === 'b');
    expect(notes()).toMatchObject([{ content: '二', settled: true }]);
    expect(notes()[0]!.choices).toBeUndefined();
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
    expect(newCount()).toBe(1);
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
    const en = worldNote({ ...o, t: (k, v) => translate(k, 'en', v) }, [o.tasks[0]!], [{ id: o.tasks[0]!.id, items: [item] }], []);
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

describe('sources', () => {
  beforeAll(() => void vi.stubGlobal('window', { fetch: web }));
  afterAll(() => void vi.stubGlobal('window', undefined));
  const FEED = 'https://blog.example.org/feed';
  const feed = (...items: Array<[string, number]>) =>
    `<rss><channel><title>示例博客</title>${items.map(([x, at]) => `<item><title>${x}</title><link>https://blog.example.org/${encodeURIComponent(x)}</link><guid>${x}</guid><pubDate>${new Date(at).toUTCString()}</pubDate></item>`).join('')}</channel></rss>`;
  const goals = () => {
    task('开发记账应用', { deadline: NOW + 30 * DAY });
    task('第一版');
    return input([], [['开发记账应用', '第一版']]);
  };
  const proposed = JSON.stringify({ goals: [{ id: '开发记账应用', items: [], sources: [{ url: 'https://blog.example.org/', name: '示例博客', why: '同类应用的发布说明' }, { url: 'http://192.168.1.1/', name: '路由器' }, { url: 'https://gone.example.org/', name: '不存在' }] }] });

  it('follows what the search proposes, then passes on only what was judged worth it', async () => {
    const o = goals();
    pages.set('https://blog.example.org/', '<html><head><link rel="alternate" type="application/rss+xml" href="/feed"></head><body></body></html>');
    pages.set(FEED, feed(['旧文章', NOW - DAY]));
    answer = proposed;
    await watchWorld(o, provider as never);
    expect(theSources()).toMatchObject([{ name: '示例博客', feed: FEED, goals: ['开发记账应用'], by: 'assistant' }]);
    expect(notes()[0]!.content).toContain('已开始关注：[示例博客](');

    // Nothing new: the model is not asked at all.
    const spy = vi.spyOn(provider, 'chat');
    await watchSources({ ...o, now: NOW + 4 * 3_600_000 }, provider as never);
    expect(spy).not.toHaveBeenCalled();

    pages.set(FEED, feed(['旧文章', NOW - DAY], ['发布自动记账', NOW + 5 * 3_600_000], ['团队合影', NOW + 5 * 3_600_000]));
    const n = notes().length;
    answers.push('{"open":[1]}', JSON.stringify({ tell: [{ n: 1, goal: '开发记账应用', what: '同类应用免费提供自动记账', effect: '首个版本的卖点不再成立', suggest: null, url: 'https://evil.example/' }] }));
    await watchSources({ ...o, now: NOW + 8 * 3_600_000 }, provider as never);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(notes()).toHaveLength(n + 1);
    expect(notes().at(-1)!.content).toContain('同类应用免费提供自动记账');
    expect(notes().at(-1)!.content).toContain('https://blog.example.org/');
    expect(notes().at(-1)!.content).not.toContain('evil');
    expect(inbox()).toEqual([]);
    expect(theSources()[0]).toMatchObject({ came: 2, told: 1 });
    spy.mockRestore();
  });

  it('keeps what came when it cannot be judged, and asks nothing when switched off', async () => {
    const o = goals();
    pages.set('https://blog.example.org/', '<link rel="alternate" type="application/rss+xml" href="/feed">');
    pages.set(FEED, feed(['旧文章', NOW - DAY]));
    answer = proposed;
    await watchWorld(o, provider as never);
    pages.set(FEED, feed(['旧文章', NOW - DAY], ['新文章', NOW]));
    const later = { ...o, now: NOW + 4 * 3_600_000 };
    await watchSources({ ...later, prefs: { ...later.prefs, worldWatch: 0 } }, provider as never);
    expect(inbox()).toEqual([]);
    await watchSources(later, null);
    expect(inbox()).toHaveLength(1);
    answer = '不是 JSON';
    await expect(watchSources(later, provider as never)).rejects.toThrow();
    expect(inbox()).toHaveLength(1);
  });
});

describe('its own notebook', () => {
  const run = vi.spyOn(provider, 'run');
  it('wakes when something is due, once, and closes what was dealt with', async () => {
    await addNote({ text: '问论文进展', due: NOW - MIN }, NOW - DAY);
    await addNote({ text: '以后再说', due: NOW + DAY }, NOW - DAY);
    answer = '论文写到哪一节了？';
    run.mockClear();
    await watchNotebook(input(), provider as never);
    await watchNotebook(input(), provider as never);
    expect(run).toHaveBeenCalledTimes(1);
    expect(asked).toContain('问论文进展');
    expect(notes().map((m) => m.content)).toEqual(['论文写到哪一节了？']);
    expect(theNotes().map((e) => !!e.doneAt)).toEqual([true, false]);
  });
  it('tries again an hour after a failure, not every minute', async () => {
    await addNote({ text: '问论文进展', due: NOW - MIN }, NOW - DAY);
    run.mockClear();
    run.mockRejectedValueOnce(new Error('offline'));
    await watchNotebook(input(), provider as never);
    await watchNotebook(input(), provider as never);
    expect(run).toHaveBeenCalledTimes(1);
    expect(notes()).toEqual([]);
    answer = '论文写到哪一节了？';
    await watchNotebook(input([], [], NOW + 61 * MIN), provider as never);
    expect(notes()).toHaveLength(1);
  });
  it('reminds without a service too, and lets go of notes on finished tasks', async () => {
    task('报名', { status: 'done' });
    await addNote({ text: '等回复', taskId: '报名' }, NOW - DAY);
    await addNote({ text: '续费域名', due: NOW - MIN }, NOW - DAY);
    await watchNotebook(input(), null);
    expect(notes()[0]!.content).toBe('以下记事已到提醒时间：\n\n- 续费域名');
    expect(theNotes().every((e) => e.doneAt)).toBe(true);
  });
});
