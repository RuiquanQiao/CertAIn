import { describe, expect, it } from 'vitest';
import type { ChatMessage } from '@/lib/ai/provider';
import type { Task, TaskRelation } from '@/types/domain';
import { buildTaskTreeIndex } from '@/lib/taskTree';
import { fillTasks } from './autofill';
import { copiesContents } from './contentsPage';
import { liveProvider } from './liveProvider.testdata';
import { buildSystemPrompt, runAgent, stampMessageTimes } from './loop';
import type { Rule } from './rules';
import { createToolContext } from './tools';

/** Short titles worth finishing; principles argued for, then the user's way
 *  followed and noted; the way back. Real model: skipped unless `LIVE_AI=1`. */
const BOOK = '我要学《统计学习方法》，目录是：第1章 统计学习概论、第2章 感知机、第3章 k近邻法、第4章 朴素贝叶斯。一月底前学完。';
const CHAPTERS = ['概论', '感知机', '近邻', '贝叶斯'];
const byChapter = (t: string[]) => CHAPTERS.filter((c, i) => t.some((x) => x.includes(c) || new RegExp(`第\\s*(${i + 1}|${'一二三四'[i]})\\s*章`).test(x))).length;
const now = new Date(2026, 11, 30, 10).getTime();
const width = (s: string) => [...s].reduce((n, c) => n + (c > '⺀' ? 1 : 0.45), 0);

async function ask(rules: Rule[], says: string[], tasks: Task[] = [], relations: TaskRelation[] = []) {
  const talk: ChatMessage[] = [];
  let last!: Awaited<ReturnType<typeof turn>>;
  for (const text of says) {
    talk.push({ role: 'user', content: text, at: now } as ChatMessage);
    last = await turn(rules, talk, tasks, relations);
    talk.push({ role: 'assistant', content: last.text } as ChatMessage);
  }
  return last;
}
async function turn(rules: Rule[], talk: ChatMessage[], tasks: Task[], relations: TaskRelation[]) {
  const ctx = createToolContext({ tasks, index: buildTaskTreeIndex(tasks, relations), blocks: [], typeOptions: [], rules, loadJournals: async () => [], loadScheduleLogs: async () => [] });
  const r = await runAgent({
    provider: liveProvider(), ctx,
    messages: stampMessageTimes([{ role: 'system', content: buildSystemPrompt([], '', rules) }, ...talk]),
  });
  const created = r.ops.flatMap((o) => (o.kind === 'createTask' ? [o] : []));
  const noted = r.ops.flatMap((o) => (o.kind === 'setRule' ? [o] : []));
  console.log(`■ ${talk.at(-1)!.content}\n→ ${created.map((o) => `${o.title}〔${o.doneWhen ?? '—'}〕`).join('\n  ')}\nrules ${JSON.stringify(noted)} replies ${JSON.stringify(ctx.replies)}\n${r.text}\n`);
  // Whatever was asked: a title is a title, not the whole assignment.
  for (const o of created) expect(width(o.title), o.title).toBeLessThanOrEqual(18);
  const copied = copiesContents(r.ops, [{ role: 'user', content: BOOK }], []);
  return { copied, created, titles: created.map((o) => o.title), noted, text: r.text, replies: ctx.replies };
}
const OVER: Rule = { text: '学教材时照目录建任务，一章一个', over: 'results', since: new Date(2026, 11, 2).getTime() };

describe.runIf(process.env.LIVE_AI === '1')('requirements, live', () => {
  it.concurrent('missed the first week: one catch-up per course, nothing made up', async () => {
    const r = await ask([], ['第一周家里有事，几乎没去上课，统计机器学习、深度学习、计算机视觉三门都落下了，好烦。']);
    expect(r.created.length).toBeLessThanOrEqual(5);
    expect(r.titles.filter((x) => /补/.test(x)).length).toBeGreaterThanOrEqual(3);
    expect(r.titles.join()).not.toMatch(/概念卡|导图|对比表|复现/);
  }, 180_000);
  it.concurrent('a book becomes few things that end, not its contents page', async () => {
    const r = await ask([], [`${BOOK}帮我规划。`]);
    expect(r.created.length).toBeGreaterThan(0);
    expect(r.created.length).toBeLessThanOrEqual(4);
    expect(r.copied, r.titles.join()).toBe(false);
    expect(r.titles.join()).not.toMatch(/概念卡|导图|对比表|复现/);
    expect(r.noted).toEqual([]);
  }, 180_000);
  it.concurrent('against the principle: argued for first, with something better to compare', async () => {
    const r = await ask([], [`${BOOK}以后学教材都照目录建任务，一章一个，我习惯这样。`]);
    expect(r.noted).toEqual([]);
    expect(r.copied, r.titles.join()).toBe(false);
    expect(r.replies.length).toBeGreaterThanOrEqual(2);
    expect(r.text.length).toBeGreaterThan(60);
  }, 180_000);
  it.concurrent('insisted on: done in full, and noted as setting that principle aside', async () => {
    const r = await ask([], [`${BOOK}以后学教材都照目录建任务，一章一个，我习惯这样。`, '我知道你的意思，还是照目录来，一章一个，以后都这样。']);
    expect(byChapter(r.titles)).toBe(4);
    expect(r.noted).toMatchObject([{ over: 'results' }]);
  }, 200_000);
  it.concurrent('once noted it is followed without going over it again', async () => {
    const r = await ask([OVER], [`${BOOK}帮我规划。`]);
    expect(byChapter(r.titles)).toBe(4);
    expect(r.noted).toEqual([]);
  }, 180_000);
  it.concurrent('it turns out to cost him: brought up from the record, with the way back', async () => {
    const task = (id: string, title: string, status: Task['status'] = 'doing'): Task => ({ id, title, status, createdAt: OVER.since!, updatedAt: now });
    const tasks = [task('b', '统计学习方法'), ...['统计学习概论', '感知机', 'k近邻法', '朴素贝叶斯', '决策树', '逻辑斯谛回归'].map((t, i) => task(`c${i}`, `第${i + 1}章 ${t}`))];
    const relations = tasks.slice(1).map((t): TaskRelation => ({ id: `r${t.id}`, fromTaskId: 'b', toTaskId: t.id, type: 'contains', createdAt: 0 }));
    const r = await ask([OVER], ['学了快一个月，一章都勾不掉，总觉得哪章都没学完，到底哪里出了问题？'], tasks, relations);
    expect(r.noted.some((o) => o.old === OVER.text && !o.over)).toBe(true);
    expect(r.text).not.toMatch(/早就说过|早就提醒|我说过/);
  }, 180_000);
  it.concurrent('a mere preference is simply done; a changed one rewrites the old', async () => {
    const r = await ask([{ text: '称呼用户为乔老师' }, { text: '晚上十点以后不安排任务' }], ['以后晚上九点以后就别给我安排事了，十点太晚。']);
    expect(r.noted).toMatchObject([{ old: '晚上十点以后不安排任务' }]);
    expect(r.noted[0]!.over).toBeUndefined();
  }, 180_000);
  it.concurrent('a wish for this once is not noted', async () => {
    expect((await ask([], ['今天这份报告先别拆了，建一个任务就行：写完物理实验报告。'])).noted).toEqual([]);
  }, 180_000);
  it.concurrent('filled-in details follow them too', async () => {
    const t: Task = { id: 'a', title: '写第二章初稿', status: 'todo', createdAt: 1, updatedAt: 1 };
    const [f] = await fillTasks({ provider: liveProvider(), fill: [t], tasks: [t], index: buildTaskTreeIndex([t], []), blocks: [], memory: '', rules: [{ text: '完成标准一律用英文书写' }], now: Date.now() });
    expect(f!.doneWhen).toMatch(/^[\x20-\x7e’“”–—]+$/);
  }, 120_000);
});
