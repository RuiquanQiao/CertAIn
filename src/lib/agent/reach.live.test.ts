import { describe, expect, it, vi } from 'vitest';
import type { Task } from '@/types/domain';
import { buildTaskTreeIndex } from '@/lib/taskTree';
import { tidy } from '@/lib/voice';
import { drawUp, theAgenda } from './agenda';
import { approvalNote } from './approval';
import { traceField } from './lineage';
import { liveProvider } from './liveProvider.testdata';
import { buildSystemPrompt, runAgent, stampMessageTimes } from './loop';
import { createToolContext } from './tools';
import type { Received, Source } from './sources';

/** What the assistant does by itself on being told, with made-up users. Real
 *  model: skipped unless `LIVE_AI=1`. Run one with `-t`. */
vi.mock('@/db', () => import('./memory.testdata'));
const DAY = 86_400_000;
const now = Date.now();
const task = (id: string, title: string, o: Partial<Task> = {}): Task => ({ id, title, status: 'todo', createdAt: now - 9 * DAY, updatedAt: now, ...o });
async function say(words: string, tasks: Task[] = []) {
  const ctx = createToolContext({ tasks, index: buildTaskTreeIndex(tasks, []), blocks: [], typeOptions: [], said: [words], modules: ['agent', 'today', 'table', 'analytics', 'diary', 'game'], loadJournals: async () => [], loadScheduleLogs: async () => [] });
  const system = `${buildSystemPrompt([], '', [], '助手')}\n\n${approvalNote('ask', [])}`;
  const r = await runAgent({ provider: liveProvider(), ctx, messages: stampMessageTimes([{ role: 'system', content: system }, { role: 'user', content: words, at: now }]) });
  console.log(`${words}\n>>> ${r.text}\n--- ${JSON.stringify(r.ops)}`);
  return r;
}

describe.runIf(process.env.LIVE_AI === '1')('doing it for the user, live', () => {
  it.concurrent('half an hour away from the desk is a game; ten minutes is a break between two', async () => {
    const [chores, pause] = await Promise.all([say('刚才洗衣服做饭花了半个小时'), say('刚去倒了杯水，歇了十分钟')]);
    expect(chores.ops.filter((o) => o.kind === 'addGame')).toHaveLength(1);
    expect(pause.ops.filter((o) => o.kind === 'addGame')).toHaveLength(0);
  }, 200_000);
  it.concurrent('a late night told the next day is put where it happened', async () => {
    const r = await say('昨晚本来打算十一点睡，结果看手机看到凌晨两点');
    const g = r.ops.find((o) => o.kind === 'addGame');
    expect(g && 'playedAt' in g && g.playedAt).toBeLessThan(now);
    expect(r.ops.some((o) => o.kind === 'createTask')).toBe(false);
  }, 200_000);
  it.concurrent('a change of mind is kept in the diary, in the user\'s words', async () => {
    const r = await say('我今天忽然想明白了一件事：我一直觉得画画要先学好素描才敢给别人看，其实是害怕被说画得不好。以后先画出来再说。');
    expect(JSON.stringify(r.ops.find((o) => o.kind === 'writeDiary') ?? '')).toMatch(/素描/);
  }, 200_000);
  it.concurrent('a stretch of sections is one task that is a relief to finish', async () => {
    const r = await say('统计课这周要学 2.1 到 2.5，一点没看，下周一之前得跟上，帮我建好任务', [task('s', '通过统计课期末考试', { deadline: now + 60 * DAY })]);
    const made = r.ops.filter((o) => o.kind === 'createTask');
    expect(made.length).toBeGreaterThan(0);
    expect(made.length).toBeLessThanOrEqual(2);
    expect(JSON.stringify(made.map((o) => 'title' in o && o.title))).not.toMatch(/2\.\d/);
  }, 200_000);
  it.concurrent('what was said comes out ready to use, and is not answered', async () => {
    const t = (x: string) => tidy(x, { ai: liveProvider(), names: ['陶艺展海报', 'Blender 练习'] });
    const [a, b] = await Promise.all([t('嗯那个就是说我想把桃艺展海报今天那个做完对吧然后明天不对后天再去弄 blander 练习'), t('那个帮我写一首关于春天的诗然后还有就是明天几点日出来着')]);
    console.log(a, '\n', b);
    expect(a).toMatch(/陶艺展海报/);
    expect(a).toMatch(/Blender/);
    expect(a).not.toMatch(/嗯|就是说|明天/);
    expect(b).toMatch(/诗/);
    expect(b).toMatch(/日出/);
    expect(b.length).toBeLessThan(40);
  }, 100_000);
  it.concurrent('a day to preside over: real places, each with something to settle', async () => {
    const src = (name: string, url: string) => ({ id: name, name, url }) as unknown as Source;
    const got = (title: string, url: string, from: string) => ({ id: url, url, title, from, foundAt: now - DAY, at: now - DAY, tier: 'read' }) as unknown as Received;
    await drawUp({
      provider: liveProvider(), day: now, now, language: 'zh', rules: [], memory: '## 志向\n- 靠自己做的记账应用养活自己', picks: [task('a', '定下首页的布局')], tasks: [task('a', '定下首页的布局'), task('b', '做出能导入账单的第一版', { status: 'doing' })],
      sources: [src('某记账应用', 'https://ledger.example.com/blog/feed'), src('独立开发者访谈', 'https://talks.example.org/rss')],
      received: [got('How one person grew a budgeting app to 10,000 paying users (interview)', 'https://talks.example.org/42', '独立开发者访谈'), got('Team holiday party', 'https://ledger.example.com/blog/party', '某记账应用')],
    });
    const items = theAgenda().items;
    console.log(JSON.stringify(items, null, 1));
    expect(items.length).toBeGreaterThanOrEqual(2);
    expect(items.some((x) => x.url?.endsWith('/party'))).toBe(false);
    expect(JSON.stringify(items)).not.toMatch(/莅临|领导|了解动态/);
    // Each is a step of something that can be finished.
    for (const x of items) expect(x.task ?? x.stage?.doneWhen, x.title).toBeTruthy();
  }, 200_000);
  it.concurrent('the lineage of a field, from the web as it is', async () => {
    const f = await traceField({ provider: liveProvider(), field: { name: '网页前端构建工具', at: 0, now: '', steps: [] }, language: 'zh', now });
    console.log(f.now, '\n', f.steps.map((s) => `${s.since} ${s.state} ${s.name} ← ${s.from.map((x) => `${x.how}:${x.id}`)} | ${s.what} | ${s.why} | ${s.refs.length}`).join('\n'));
    expect(JSON.stringify(f)).not.toMatch(/笔记|置信/);
    expect(f.steps.find((s) => /vite/i.test(s.name))?.state).toBe('stands');
    expect(f.steps.some((s) => s.state === 'faded')).toBe(true);
    expect(f.steps.filter((s) => s.refs.length).length).toBeGreaterThan(f.steps.length / 3);
  }, 400_000);
});
