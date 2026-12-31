import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task, TimeBlock } from '@/types/domain';
import type { Corrected } from './standing';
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

const { loadChats, newCount, theMessages, post, resetChatsForTest, setChatEnvironment, withdraw, watchChat } = await import('@/lib/agent/chats');
const { answerDate, answerOverrun, loadStanding, undoCorrected, resetStandingForTest, watchBlueprint, watchDates, watchLate, watchNotebook, watchOverruns, watchSources, watchWorld, worldDue, worldNote } = await import('./standing');
const { buildTaskTreeIndex } = await import('@/lib/taskTree');
const { DEFAULT_APP_PREFS } = await import('@/types/prefs');
const { translate } = await import('@/lib/i18n');
const { buildEstimationProfile } = await import('@/lib/estimateStats');
const { addNote, resetNotebookForTest, theNotes } = await import('@/lib/agent/notebook');
const { askSources, choseSources, follow, loadSources, lookedAtNews, markStories, storyKey, publish, resetSourcesForTest, retire, unread, seeLess, theEditions, theReceived, theSources, unjudged } = await import('@/lib/agent/sources');
const { moreChoices } = await import('./overrun');
const { localDateString } = await import('./calendarDays');
const { planDayOf } = await import('./today');
const { SHELF } = await import('@/lib/agent/shelf');
const { resetSelfForTest, takeUp, theSelf } = await import('@/lib/agent/self');
const { resetLedgerForTest, theLedger } = await import('./ledger');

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
  resetSelfForTest();
  resetLedgerForTest();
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
    look(); // seen or not, what no longer holds is not left standing
    await withdraw((k) => k === 'b');
    expect(notes()).toEqual([]);
  });
});

describe('work that runs over', () => {
  const st = () => kv.get('certain.standing.v1') as { asked: Record<string, number>; quiet: Record<string, number>; corrected: Corrected[] };
  it('gets a new estimate with the reason, keeps the first one for judging by, and can be taken back; nothing is said', async () => {
    task('写报告', { estimateMinutes: 60, description: '已完成三节中的两节' });
    answer = '{"tasks":[{"id":"写报告","moreMin":40,"why":"三节中还有一节"}]}';
    expect(await watchOverruns(input([worked('写报告', 90)]), provider as never)).toBe(true);
    expect(tasks.get('写报告')).toMatchObject({ estimateMinutes: 135, estimateWas: 60 });
    expect(estimates[0]).toMatchObject({ estimateMinutes: 135, source: 'ai', rationale: '三节中还有一节' });
    expect(st().corrected).toMatchObject([{ taskId: '写报告', from: 60, to: 135, why: '三节中还有一节' }]);
    // Once is enough.
    expect(await watchOverruns(input([worked('写报告', 95)]), provider as never)).toBe(false);
    // Finished: judged by what was thought beforehand.
    const done = { ...tasks.get('写报告')!, status: 'done' as const, completedAt: NOW };
    expect(buildEstimationProfile({ allTasks: [done], index: buildTaskTreeIndex([done], []), ownElapsedByTaskId: new Map([['写报告', 120 * MIN]]) }).samples[0]!.estimateMin).toBe(60);
    await undoCorrected(st().corrected[0]!);
    expect(tasks.get('写报告')!.estimateMinutes).toBe(60);
    // Taken back stays taken back.
    expect(await watchOverruns(input([worked('写报告', 95)]), provider as never)).toBe(false);
    expect(notes()).toEqual([]);
  });
  it('keeps a question where the records do not tell, asked once, and takes the answer', async () => {
    task('调试', { estimateMinutes: 60 });
    answer = '{"tasks":[{"id":"调试","moreMin":null}]}';
    const over = input([worked('调试', 80, true)]); // still running
    const spy = vi.spyOn(provider, 'chat');
    await watchOverruns(over, provider as never);
    await watchOverruns(over, provider as never);
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
    expect(st().asked).toEqual({ 调试: 60 });
    expect(moreChoices(60)).toEqual([15, 30, 60]);
    await answerOverrun(tasks.get('调试')!, 80, 30);
    expect(tasks.get('调试')).toMatchObject({ estimateMinutes: 120, estimateWas: 60 });
    await answerOverrun(tasks.get('调试')!, 80, null);
    expect(tasks.get('调试')!.status).toBe('done');
    expect(notes()).toEqual([]);
  });
  it('what earlier versions asked or announced in the conversation is gone, and what was said stays', async () => {
    const say = (content: string, at: number, more = {}) => ({ role: 'assistant', content, at, ...more });
    kv.set('certain.talkState.v1', { summary: '摘要', summarized: 3, seenAt: 9 });
    kv.set('certain.talk.v1:1970-01', [
      say('超出预估', 1, { key: 'over:调试', choices: [{ label: '已完成' }] }), { role: 'user', content: '你好', at: 2 }, say('外界动态', 3, { key: 'world:1', settled: true }),
      say('你好', 4), say('已改', 5, { key: 'over:写作', chosen: '约 1 小时' }), say('期限冲突', 6, { key: 'late', settled: true }), say('期限冲突', 7, { key: 'late' }),
    ]);
    await loadChats();
    expect(theMessages().map((m) => m.at)).toEqual([2, 4, 5, 7]);
    expect(kv.get('certain.talk.v1:1970-01')).toHaveLength(4);
    expect(kv.get('certain.talkState.v1')).toMatchObject({ summary: '摘要', summarized: 1 });
  });
  it('leaves a few minutes over, finished work and unestimated work alone', async () => {
    task('a', { estimateMinutes: 60 });
    task('b', { estimateMinutes: 10, status: 'done' });
    task('c');
    await watchOverruns(input([worked('a', 64), worked('b', 90), worked('c', 90)]), null);
    expect(st()?.asked ?? {}).toEqual({});
  });
});

it('reports a fixed date that no longer fits once, without moving it', async () => {
  const due = new Date(2026, 5, 11, 23, 59).getTime();
  task('期末项目', { type: 'mission', estimateMinutes: 1200, deadline: due });
  await watchLate(input());
  await watchLate(input());
  expect(notes()).toHaveLength(1);
  expect(notes()[0]!.content).toMatch(/^### 固定期限前的时间不足\n/);
  expect(notes()[0]!.content).toContain('「期末项目」，2026-06-11 截止');
  expect((kv.get('certain.standing.v1') as { short: Record<string, number> }).short['期末项目']).toBeGreaterThan(0);
  expect(tasks.get('期末项目')!.deadline).toBe(due);
  tasks.delete('期末项目');
  await watchLate(input());
  expect(notes()).toEqual([]);
});

describe('dates that will not hold', () => {
  const st = () => kv.get('certain.standing.v1') as { corrected: Corrected[]; dates: Record<string, { whose: string }> };
  it('moves the user’s own aim at once, keeps what others set, asks where it is not clear', async () => {
    const past = NOW - 3 * DAY;
    task('读完一本书', { estimateMinutes: 60, deadline: past });
    task('提交申请表', { estimateMinutes: 60, deadline: past });
    task('发给对方', { estimateMinutes: 60, deadline: past });
    task('期末考试', { type: 'mission', estimateMinutes: 60, deadline: past });
    task('来得及', { estimateMinutes: 60, deadline: NOW + 20 * DAY });
    answer = '{"tasks":[{"id":"读完一本书","whose":"own"},{"id":"提交申请表","whose":"outside"}]}';
    const spy = vi.spyOn(provider, 'chat');
    expect(await watchDates(input(), provider as never)).toBe(true);
    expect(asked).not.toMatch(/期末考试|来得及/);
    expect(tasks.get('读完一本书')!.deadline).toBeGreaterThan(NOW - DAY);
    expect(tasks.get('读完一本书')!.auto?.deadline).toBe(true);
    expect(tasks.get('提交申请表')!.deadline).toBe(past);
    expect(tasks.get('期末考试')!.deadline).toBe(past);
    expect(st().dates['发给对方']!.whose).toBe('unsure');
    expect(await watchDates(input(), provider as never)).toBe(false);
    expect(spy).toHaveBeenCalledTimes(1);
    // Answered on the page: seen to without asking the model.
    await answerDate(tasks.get('发给对方')!, 'own');
    expect(await watchDates(input(), provider as never)).toBe(true);
    expect(tasks.get('发给对方')!.deadline).toBeGreaterThan(NOW - DAY);
    // Put back stays put back. Nothing of this is said.
    await undoCorrected(st().corrected.find((c) => c.taskId === '读完一本书')!);
    expect(tasks.get('读完一本书')!.deadline).toBe(past);
    expect(await watchDates(input(), provider as never)).toBe(false);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(notes()).toEqual([]);
    spy.mockRestore();
  });
  it('without a service nothing is moved', async () => {
    task('读完一本书', { estimateMinutes: 60, deadline: NOW - 3 * DAY });
    expect(await watchDates(input(), null)).toBe(false);
  });
});

describe('the blueprint', () => {
  it('a plan that moves is on record and never announced', async () => {
    const at = (min: number) => watchBlueprint(input([], [], NOW + min * MIN));
    const due = new Date(2026, 5, 13, 23, 59).getTime();
    task('写论文', { estimateMinutes: 300, deadline: due });
    await at(0);
    task('写论文', { estimateMinutes: 1500, deadline: due });
    for (const min of [1, 12, 60]) await at(min);
    expect(theLedger()!.today!.effects.length).toBeGreaterThan(0);
    await at(10 * 24 * 60);
    expect(theLedger()!.past.length).toBeGreaterThan(0);
    expect(notes()).toEqual([]);
  });
});

describe('news from outside', () => {
  const item = { what: '新版规则生效', date: '2026-06-01', url: 'https://example.org/a_(b)', source: 'Example', effect: '报名提前' };
  const goals = () => {
    task('办理签证', { description: '私人笔记不外传', deadline: NOW + 30 * DAY });
    task('准备材料');
    return input([], [['办理签证', '准备材料']]);
  };
  it('keeps what has a page and a date for the page, says only what cannot wait, and gives the model no notes', async () => {
    const o = goals();
    const say = (items: unknown[]) => (answer = `好的\n${JSON.stringify({ goals: [{ id: '办理签证', items }] })}`);
    say([item, { ...item, url: 'https://example.org/2', date: '最近' }, { ...item, url: 'javascript:alert(1)' }]);
    await watchWorld(o, provider as never);
    expect(asked).toContain('办理签证');
    expect(asked).not.toContain('私人笔记');
    expect(theReceived()).toMatchObject([{ url: item.url, from: 'Example', verdict: { what: item.what, effect: '报名提前', goal: '办理签证' } }]);
    expect(notes()).toEqual([]);
    // Not due again until a week has gone by; then the same page is not told twice.
    expect(worldDue(o)).toEqual([]);
    const later = { ...o, now: NOW + 7 * DAY };
    expect(worldDue(later)).toHaveLength(1);
    say([item, { ...item, url: 'https://example.org/b_(c)', now: true }]);
    await watchWorld(later, provider as never);
    expect(theReceived()).toHaveLength(2);
    expect(notes()).toHaveLength(1);
    expect(notes()[0]!.content).toBe('### 外界动态\n\n**新版规则生效**（2026-06-01，[Example](https://example.org/b_%28c%29)）  \n报名提前');
    expect(notes()[0]!.choices).toBeUndefined();
    expect(worldNote((k, v) => translate(k, 'en', v), [item])).toContain(' (2026-06-01, [Example]');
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
    expect(notes()).toEqual([]);
    await choseSources(NOW, 1); // chosen before: not again

    // Nothing new: nothing is judged, and the assistant only does its own work.
    const spy = vi.spyOn(provider, 'chat');
    const idle = ['{"aims":[],"look":[]}', '{"weight":"quiet","overview":"无事","stories":[]}'];
    answers.push(...idle);
    await watchSources({ ...o, now: NOW - 20 * 3_600_000 }, provider as never);
    expect(spy).toHaveBeenCalledTimes(2);
    spy.mockClear();

    pages.set(FEED, feed(['旧文章', NOW - DAY], ['发布自动记账', NOW + 5 * 3_600_000], ['团队合影', NOW + 5 * 3_600_000]));
    const n = notes().length;
    pages.set(`https://blog.example.org/${encodeURIComponent('发布自动记账')}`, '<p>三家应用同日开放自动记账。</p>');
    const thought = JSON.stringify({ aims: ['找到第一批真实用户'], look: ['记账应用怎样获得第一批用户'] });
    const brief = (headline: string) => JSON.stringify({
      weight: 'big', headline, overview: '同类应用开始免费提供自动记账。', did: '读了一篇', next: '查各家的条件',
      stories: [
        { size: 'lead', title: '自动记账已成为免费功能', text: '三家应用同日开放。\n\n## 均不限次数', refs: [1, 9], id: '开发记账应用', url: 'https://evil.example/' },
        { size: 'story', title: '没有依据', text: 'x', refs: [42] },
      ],
    });
    answer = '笔记：没有别的发现';
    // Judged, the one that cannot wait read and passed on, then the brief of the day.
    answers.push('{"read":[1],"know":[],"now":[1]}', JSON.stringify({ tell: [{ n: 1, what: '同类应用免费提供自动记账', effect: '首个版本的卖点不再成立', url: 'https://evil.example/' }] }), thought, brief('自动记账免费了'));
    await watchSources({ ...o, now: NOW + 8 * 3_600_000 }, provider as never);
    expect(spy).toHaveBeenCalledTimes(4);
    expect(theEditions()).toHaveLength(2);
    expect(theEditions()[0]).toMatchObject({
      weight: 'big', headline: '自动记账免费了', overview: '同类应用开始免费提供自动记账。', total: 2,
      stories: [{ size: 'lead', title: '自动记账已成为免费功能', text: '三家应用同日开放。\n\n均不限次数', task: '开发记账应用', refs: [{ from: '示例博客' }] }],
    });
    // On its own record, which it reads the next time.
    expect(theSelf().aims).toEqual(['找到第一批真实用户']);
    expect(theSelf().log[0]).toMatchObject({ did: '读了一篇', next: '查各家的条件', looked: ['记账应用怎样获得第一批用户'] });
    expect(JSON.stringify(theEditions())).not.toContain('evil');
    // One a day: the same evening nothing is written again, unless asked for.
    await watchSources({ ...o, now: NOW + 8.5 * 3_600_000 }, provider as never);
    expect(spy).toHaveBeenCalledTimes(4);
    await seeLess('行业');
    answers.push(thought, brief('重新整理'));
    await watchSources({ ...o, now: NOW + 8.6 * 3_600_000 }, provider as never, provider as never, true);
    expect(asked).toContain('「行业」');
    expect(theEditions()).toHaveLength(2);
    expect(theEditions()[0]!.headline).toBe('重新整理');
    expect(asked).toContain('查各家的条件');
    expect(theSelf().log).toHaveLength(2);
    expect(notes()).toHaveLength(n + 1);
    expect(notes().at(-1)!.content).toContain('同类应用免费提供自动记账');
    expect(notes().at(-1)!.content).toContain('https://blog.example.org/');
    expect(notes().at(-1)!.content).not.toContain('evil');
    expect(unjudged(NOW)).toEqual([]);
    expect(theReceived().map((r) => r.tier)).toEqual(['read', 'skip']);
    expect(theSources()[0]).toMatchObject({ came: 2, told: 1 });
    spy.mockRestore();
  });

  it('keeps what came when it cannot be judged, and asks nothing when switched off', async () => {
    const o = goals();
    await loadSources();
    await choseSources(NOW, 1);
    pages.set('https://blog.example.org/', '<link rel="alternate" type="application/rss+xml" href="/feed">');
    pages.set(FEED, feed(['旧文章', NOW - DAY]));
    answer = proposed;
    await watchWorld(o, provider as never);
    pages.set(FEED, feed(['旧文章', NOW - DAY], ['新文章', NOW]));
    const later = { ...o, now: NOW + 4 * 3_600_000 };
    await watchSources({ ...later, prefs: { ...later.prefs, worldWatch: 0 } }, provider as never);
    expect(unjudged(NOW)).toEqual([]);
    await watchSources(later, null);
    expect(unjudged(NOW)).toHaveLength(1);
    answer = '不是 JSON';
    await expect(watchSources(later, provider as never)).rejects.toThrow();
    expect(unjudged(NOW)).toHaveLength(1);
    // Judged but the brief failed: only the brief is tried again.
    answers.push('{"read":[1],"know":[]}', '不是 JSON');
    await expect(watchSources(later, provider as never)).rejects.toThrow();
    expect(unjudged(NOW)).toEqual([]);
    expect(theEditions()).toEqual([]);
    answers.push('{"aims":[],"look":[]}', '{"weight":"quiet","overview":"无","stories":[]}');
    await watchSources(later, provider as never);
    expect(theEditions()).toHaveLength(1);
  });

  it('takes up what went unread in one brief, lets go of what has passed, and says so to itself', async () => {
    const o = goals();
    await loadSources();
    await choseSources(NOW, 1);
    const story = (n: number, title: string) => ({ size: 'story' as const, title, text: `${title}的全文`, refs: [{ url: `https://example.org/${n}`, from: '示例博客' }] });
    const day = (n: number) => planDayOf(NOW, 0) - n * DAY;
    const edition = (n: number, ...stories: ReturnType<typeof story>[]) => publish({ day: day(n), at: NOW - n * DAY, weight: 'usual', headline: `第 ${n} 天前`, overview: '有新消息', stories, total: 1 });
    await edition(9, story(1, '看过的一篇'));
    await lookedAtNews(NOW - 9 * DAY + 1);
    await markStories(day(9), new Set([storyKey(story(1, '看过的一篇'))]), 'openedAt', NOW - 9 * DAY + 1);
    await edition(8, story(2, '蜂群框架一夜走红'));
    // One waits, never a row of them.
    await edition(7, story(3, '记账接口月底关闭'));
    expect(theEditions().filter((e) => !e.folded).map((e) => e.headline)).toEqual(['第 7 天前', '第 9 天前']);
    expect(unread(day(0)).map((e) => e.headline)).toEqual(['第 7 天前']);
    answer = '接口月底关闭仍然成立。';
    answers.push('{"aims":[],"look":[]}', JSON.stringify({
      weight: 'usual', headline: '接口月底关闭', overview: '须更换接口。', did: '重新核对旧消息', stories: [{ size: 'story', title: '记账接口月底关闭', text: '已确认。', refs: [1] }],
      passed: [{ topic: '蜂群框架', why: '两周后已无更新', back: '成为同类应用共用的基础' }, { topic: '' }],
    }));
    await watchSources(o, provider as never);
    expect(asked).toContain('记账接口月底关闭的全文');
    expect(asked).toMatch(/第 7 天前（他没有看过）/);
    expect(asked).not.toMatch(/第 9 天前（他没有看过）/);
    expect(asked).toContain('细看了「看过的一篇」');
    expect(theEditions()[0]!.stories).toMatchObject([{ title: '记账接口月底关闭', refs: [{ url: 'https://example.org/3' }] }]);
    expect(theEditions().filter((e) => !e.folded)).toHaveLength(2);
    expect(theSelf().passed).toMatchObject([{ topic: '蜂群框架', back: '成为同类应用共用的基础' }]);
    // Known from then on, until the user wants it back.
    answers.push('{"aims":[],"look":[]}', '{"weight":"quiet","overview":"无事","stories":[]}');
    await watchSources({ ...o, now: NOW + DAY }, provider as never);
    expect(asked).toContain('成为同类应用共用的基础');
    await takeUp('蜂群框架');
    expect(theSelf().passed).toEqual([]);
  });

  it('only what is still there after a month is told of; until then it is watched, and not told', async () => {
    const o = goals();
    await loadSources();
    await choseSources(NOW, 1);
    const run = async (at: number, written: object) => {
      answer = '笔记';
      answers.push('{"aims":[],"look":[]}', JSON.stringify({ weight: 'quiet', overview: '无事', stories: [], ...written }));
      await watchSources({ ...o, now: at }, provider as never);
    };
    await run(NOW, { trial: [{ topic: 'SwarmKit', what: '一夜走红的框架' }, { topic: '旧框架', what: '另一个' }] });
    expect(theSelf().trials.map((x) => [x.topic, x.since, x.stoodAt])).toEqual([['SwarmKit', NOW, undefined], ['旧框架', NOW, undefined]]);
    // The model may not declare it settled ahead of time.
    await run(NOW + 20 * DAY, { stands: [{ topic: 'SwarmKit', what: '人人在用' }] });
    expect(theSelf().trials[0]).toMatchObject({ what: '一夜走红的框架', checkedAt: NOW + 20 * DAY });
    expect(theSelf().trials[0]!.stoodAt).toBeUndefined();
    await run(NOW + 40 * DAY, { stands: [{ topic: 'swarmkit', what: '同类应用的共用基础' }], passed: [{ topic: '旧框架', why: '已停更' }] });
    expect(theSelf().trials).toMatchObject([{ topic: 'SwarmKit', what: '同类应用的共用基础', stoodAt: NOW + 40 * DAY }]);
    expect(theSelf().passed).toMatchObject([{ topic: '旧框架' }]);
  });

  it('drops sources of its own that never bring anything, not those of the user', async () => {
    await loadSources();
    pages.set(FEED, feed(...Array.from({ length: 3 }, (_, i): [string, number] => [`文章 ${i}`, NOW])));
    pages.set('https://other.example.org/feed', feed(['另一篇', NOW]));
    await follow({ url: FEED, by: 'assistant', goal: '开发记账应用' }, NOW);
    await follow({ url: 'https://other.example.org/feed', by: 'user', goal: '开发记账应用' }, NOW);
    expect(await retire(NOW + 40 * DAY, () => true)).toEqual([]);
    expect(await retire(NOW + 10 * DAY, () => false)).toEqual([]);
    expect(await retire(NOW + 40 * DAY, () => false)).toHaveLength(1);
    expect(theSources()).toMatchObject([{ by: 'user' }]);
  });

  it('chooses sources by itself: from the shelf and beyond, only those that answer; again later if none fitted', async () => {
    const o = { ...goals(), memory: '做 AI 应用的开发者' };
    const spy = vi.spyOn(provider, 'chat');
    const idle = ['{"aims":[],"look":[]}', '{"weight":"quiet","overview":"无事","stories":[]}'];
    answers.push('{"pick":[],"more":[]}', ...idle);
    await watchSources(o, provider as never);
    expect(asked).toContain('做 AI 应用的开发者');
    expect(theSources()).toEqual([]);
    await watchSources({ ...o, now: NOW + 3_600_000 }, provider as never);
    expect(spy).toHaveBeenCalledTimes(3);
    pages.set(SHELF[0]!.url, feed(['发布', NOW + 2 * DAY], ['旧发布', NOW - 30 * DAY]));
    pages.set('https://blog.example.org/', '<link rel="alternate" type="application/rss+xml" href="/feed">');
    pages.set(FEED, feed(['旧文章', NOW]));
    answers.push('{"pick":[1,2,999],"more":[{"name":"示例博客","url":"https://blog.example.org/","why":"同类应用"},{"url":"https://made-up.example.org/"}]}', '{"read":[],"know":[]}', '{"aims":[],"look":[]}', '{"weight":"quiet","overview":"今日无事","stories":[]}');
    await watchSources({ ...o, now: NOW + 4 * DAY }, provider as never);
    expect(theSources().map((s) => [s.name, s.url]).sort()).toEqual([[SHELF[0]!.name, SHELF[0]!.home], ['示例博客', 'https://blog.example.org/']].sort());
    // The last days are taken in at once, what is older is not, and all of it is judged.
    expect(theReceived().map((r) => r.title).sort()).toEqual(['发布', '旧文章'].sort());
    expect(unjudged(NOW)).toEqual([]);
    // Nothing worth a line: a brief that says so.
    expect(theEditions()[0]).toMatchObject({ weight: 'quiet', overview: '今日无事', stories: [], total: 2 });
    // From then on the sources are asked, and the assistant does its own work.
    answers.push('{"aims":[],"look":[]}', '{"weight":"quiet","overview":"仍无事","stories":[]}');
    await watchSources({ ...o, now: NOW + 9 * DAY }, provider as never);
    expect(spy).toHaveBeenCalledTimes(9);
    spy.mockRestore();
  });

  const article = (at: number) => `<html><head><meta property="article:published_time" content="${new Date(at).toISOString()}"></head></html>`;
  const list = (items: Array<[string, string]>, dir = 'news') => `<title>示例公司</title>${items.map(([slug, x]) => `<a href="/${dir}/${slug}"><h3>${x}</h3></a>`).join('')}`;
  it('a page without a feed: new articles count, a new design of the site does not', async () => {
    const at = 'https://firm.example.org/news';
    const old = Array.from({ length: 8 }, (_, i): [string, string] => [`p${i}`, `第 ${i} 篇旧文章的完整标题`]);
    pages.set(at, list(old));
    await follow({ url: at, by: 'user' }, NOW);
    const ask = (h: number) => askSources(NOW + h * 3_600_000, theSources());
    pages.set(at, list([['new', '发布全新的产品版本'], ...old]));
    pages.set('https://firm.example.org/news/new', article(NOW));
    expect(await ask(4)).toBe(1);
    expect(theReceived()).toMatchObject([{ title: '发布全新的产品版本', from: '示例公司' }]);
    // The same headlines at new addresses.
    pages.set(at, list([['new', '发布全新的产品版本'], ...old], 'blog'));
    expect(await ask(8)).toBe(0);
    // Everything looks new; only what says it is recent is.
    const other = Array.from({ length: 9 }, (_, i): [string, string] => [`r${i}`, `改版后显示的第 ${i} 个栏目标题`]);
    pages.set(at, list(other));
    pages.set('https://firm.example.org/news/r3', article(NOW + 10 * 3_600_000));
    pages.set('https://firm.example.org/news/r4', article(NOW - 400 * DAY));
    expect(await ask(12)).toBe(1);
    expect(theReceived().at(-1)!.title).toBe('改版后显示的第 3 个栏目标题');
    expect(theSources()[0]!.rebuiltAt).toBe(NOW + 12 * 3_600_000);
    // An old article that merely turns up again is not news.
    pages.set(at, list([['x', '重新推荐的一篇旧文章'], ...other]));
    pages.set('https://firm.example.org/news/x', article(NOW - 90 * DAY));
    expect(await ask(16)).toBe(0);
  });
  it('a change log on one page: new days count, though every address stays the same', async () => {
    const at = 'https://firm.example.org/changelog';
    const log = (...d: string[]) => `<title>更新日志</title>${d.map((x) => `<h2 id="${x}">${x}</h2><p>改进了接口 ${x}</p>`).join('')}`;
    pages.set(at, log('2026-05-20', '2026-05-10', '2026-05-01'));
    const f = await follow({ url: at, by: 'user' }, NOW);
    expect(f).toMatchObject({ source: { log: true } });
    const day = localDateString(NOW);
    pages.set(at, log(day, '2026-05-20', '2026-05-10', '2026-05-01'));
    expect(await askSources(NOW + 4 * 3_600_000, theSources())).toBe(1);
    expect(theReceived()).toMatchObject([{ title: `${day}: 改进了接口 ${day}`, url: `${at}#${day}` }]);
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
