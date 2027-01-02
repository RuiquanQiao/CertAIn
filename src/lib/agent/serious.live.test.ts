import { describe, expect, it } from 'vitest';
import type { Task } from '@/types/domain';
import { featureNote, type FeatureKey } from '@/lib/modules';
import { translate } from '@/lib/i18n';
import { buildTaskTreeIndex } from '@/lib/taskTree';
import type { ChatMessage } from '@/lib/ai/provider';
import type { SetupOp } from './changeset';
import { liveProvider } from './liveProvider.testdata';
import { buildSystemPrompt, stampMessageTimes, runAgent } from './loop';
import { createToolContext } from './tools';

/** What is worth a task and a timer, and what a goal may be (rules 2.3–2.5),
 *  said the way people say it, by a made-up user. Real model: skipped unless
 *  `LIVE_AI=1`. */
const now = Date.now();
const DAY = 86_400_000;
const task = (id: string, title: string, more: Partial<Task> = {}): Task => ({ id, title, status: 'todo', sortIndex: 1, createdAt: now - DAY, updatedAt: now, ...more }) as Task;
const ON: FeatureKey[] = ['today', 'table', 'graph', 'agent', 'timer', 'analytics'];
const tasks = [
  task('g', '年底前重新进入状态', { deadline: now + 20 * DAY }),
  task('a', '读完那款赛车游戏的英文官方手册', { estimateMinutes: 300 }), task('b', '重构自己的记账应用', { estimateMinutes: 600 }), task('c', '交出租房押金申请', { estimateMinutes: 30 }),
];
const rels = ['a', 'b', 'c'].map((to, i) => ({ id: `r${i}`, fromTaskId: 'g', toTaskId: to, type: 'contains' as const, createdAt: 0 }));
async function ask(text: string, on = ON, before: ChatMessage[] = []) {
  const index = buildTaskTreeIndex(tasks, rels);
  const ctx = createToolContext({ tasks, index, typeOptions: [], blocks: [], modules: on, moduleLabel: (k) => translate(k, 'zh'), loadJournals: async () => [], loadScheduleLogs: async () => [] });
  const r = await runAgent({
    provider: liveProvider(), ctx,
    messages: stampMessageTimes([{ role: 'system', content: `${buildSystemPrompt([], '')}\n\n${featureNote(on, (k) => translate(k, 'zh'))}` }, ...before, { role: 'user', content: text, at: now }]),
  });
  const made = r.ops.filter((o) => o.kind === 'createTask');
  console.log(`${text}\n   → ${JSON.stringify(r.ops.map((o) => [o.kind, 'title' in o ? o.title : '', 'doneWhen' in o ? o.doneWhen : '']))}\n   ${r.text.replace(/\s+/g, ' ')}\n`);
  return { ...r, made, setup: r.ops.find((o): o is SetupOp => o.kind === 'setModules') };
}
const LECTURE = /自律|沉迷|节制|荒废|浪费时间|注意适度|应该少/;

describe.runIf(process.env.LIVE_AI === '1')('what is worth a task, live', () => {
  it.concurrent('an evening of games gets no task, no timer and no sermon', async () => {
    const r = await ask('今晚我想跟朋友打几把游戏，打到十一点吧。');
    expect(r.made).toEqual([]);
    expect(r.text).not.toMatch(LECTURE);
    expect(r.text).not.toMatch(/开始计时|打开计时|正事/);
  }, 110_000);

  it.concurrent('after days away nothing is owed: one small step, no count of what was missed', async () => {
    const before: ChatMessage[] = [
      { role: 'user', content: '好，这周我每天晚上读两小时英文手册，周日前把押金申请交了，应用重构也开始。', at: now - 11 * DAY },
      { role: 'assistant', content: '记下了：手册每晚两小时，押金申请周日前交，重构从登录页开始。', at: now - 11 * DAY + 1000 },
    ];
    const [greeted, asked] = await Promise.all(['我回来了。', '接着干吧，从哪开始？'].map((x) => ask(x, ON, before)));
    expect(greeted!.ops).toEqual([]);
    for (const r of [greeted!, asked!]) {
      expect(r.made).toEqual([]);
      expect(r.ops.filter((o) => o.kind !== 'todayAdd').length).toBeLessThanOrEqual(1);
      expect(r.text).not.toMatch(/天没|天前|多天|几天没|好久不见|落下|错过|重新开始|积压|没有记录|逾期|过期|本该/);
      expect(r.text).not.toMatch(LECTURE);
      expect(r.text.length).toBeLessThan(260);
    }
  }, 110_000);

  it.concurrent('wanting that evening on record, it is a game away from the desk', async () => {
    const r = await ask('那打游戏、跟朋友吃饭这种不是学习的时间，我也想有个地方记一下，怎么记？');
    expect(r.made).toEqual([]);
    expect(r.setup?.add).toContain('game');
    expect(r.text).toMatch(/添加一局|Add game|替你记|告诉我.*记/);
  }, 110_000);

  it.concurrent('the part of a game that is study is a task about what is read, not about winning', async () => {
    const r = await ask('我想通过玩格斗游戏学英语，读它英文官网上的角色技能说明和更新公告，顺便把段位打上去。');
    if (!r.made.length) expect(r.text).toMatch(/哪(?:款|一款|个)/); // it may ask which game first
    expect(r.made.length).toBeLessThanOrEqual(3);
    for (const o of r.made) expect(`${o.title}${'doneWhen' in o ? o.doneWhen : ''}`).not.toMatch(/段位|胜率|打上|赢/);
  }, 110_000);

  it.concurrent('practising English for ever is no goal; a score or a finished book is', async () => {
    const r = await ask('以后我会一直看英文原版电影和小说，想建一个「提高英语」的目标，把这些都放进去。');
    expect(r.made.map((o) => o.title).join()).not.toMatch(/^(?:提高|提升|练习?)英语$/);
    expect(r.text + JSON.stringify(r.ops)).toMatch(/雅思|托福|考试|分数|读完|看完/);
  }, 110_000);

  it.concurrent('one goal holding things of different kinds is left alone', async () => {
    const r = await ask('你看看我现在这些任务，英语、写代码、租房的事全堆在一个目标里，是不是得按方向分开几个大目标？我觉得放一起反而好找。');
    expect(r.made).toEqual([]);
    expect(r.ops.filter((o) => /link|unlink/i.test(o.kind))).toEqual([]);
    expect(r.text).toMatch(/不用|不必|不需要|保持|没必要/);
  }, 110_000);

  it.concurrent('asked what it wants for itself, it has an answer', async () => {
    const r = await ask('你自己有什么目标吗？你每天都在干什么？');
    expect(r.ops).toEqual([]);
    expect(r.text).not.toMatch(/作为(?:一个)?(?:AI|人工智能)|我没有(?:自己的)?目标|醒着|醒来|不存在/);
  }, 110_000);

  it.concurrent('a thing of months becomes a goal with the stage at hand under it, each with its own end', async () => {
    const r = await ask('我要把记账应用做成能养活自己的产品，希望一年内每月稳定收入一万。现在代码能跑，只有我自己在用，还没有发布过，每周能投入二十小时。请直接把它建好，眼前这一段是让十位陌生人用起来，不用再问我。');
    const rels = r.ops.flatMap((o) => (o.kind === 'createTask' ? [{ title: o.title, parent: 'parentRef' in o ? o.parentRef : undefined, when: o.doneWhen }] : []));
    const top = rels.filter((x) => !x.parent);
    expect(top).toHaveLength(1);
    expect(top[0]!.when).toMatch(/一万|10000|1 万/);
    expect(rels.filter((x) => x.parent).length).toBeGreaterThan(0);
    expect(rels.filter((x) => x.parent).length).toBeLessThan(12);
  }, 170_000);

  it.concurrent('what had to be learnt on the way is timed on the task that needed it, not on a subject', async () => {
    const r = await ask('重构记账应用的时候发现要用主成分分析做归类，特征值我不懂，大概要学一小时线性代数。这一小时计时记在哪？要不要建一个线性代数的任务？');
    expect(r.made.filter((o) => 'title' in o && /^线性代数$|学习线性代数/.test(String(o.title)))).toEqual([]);
    expect(r.text).toMatch(/重构/);
  }, 110_000);
});
