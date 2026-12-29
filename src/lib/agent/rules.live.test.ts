import { describe, expect, it } from 'vitest';
import type { Task } from '@/types/domain';
import { buildTaskTreeIndex } from '@/lib/taskTree';
import { fillTasks } from './autofill';
import { runAgentGraph } from './graph';
import { liveProvider } from './liveProvider.testdata';
import { buildSystemPrompt, stampMessageTimes } from './loop';
import { createToolContext } from './tools';

/** Do the user's own requirements win over the defaults, and are lasting ones
 *  noted down? Real model: skipped unless `LIVE_AI=1`. */
const BOOK = '我要学《统计学习方法》，目录是：第1章 统计学习概论、第2章 感知机、第3章 k近邻法、第4章 朴素贝叶斯。一月底前学完。';
const byChapter = (t: string[]) => t.filter((x) => /第\s*[1-4一二三四]\s*章|统计学习概论|感知机|近邻|贝叶斯/.test(x)).length;

async function ask(rules: string[], text: string) {
  const now = new Date(2026, 11, 30, 10).getTime();
  const ctx = createToolContext({ tasks: [], index: buildTaskTreeIndex([], []), blocks: [], typeOptions: [], rules, loadJournals: async () => [], loadScheduleLogs: async () => [] });
  const r = await runAgentGraph({
    provider: liveProvider(), ctx,
    messages: stampMessageTimes([{ role: 'system', content: buildSystemPrompt([], '', rules) }, { role: 'user', content: text, at: now }]),
  });
  const created = r.ops.flatMap((o) => (o.kind === 'createTask' ? [o] : []));
  const noted = r.ops.flatMap((o) => (o.kind === 'setRule' ? [o] : []));
  console.log(`[${rules.join('；')}] ${text}\n→ ${created.map((o) => `${o.title}（${o.doneWhen ?? '—'}）`).join(' | ')}\nrules ${JSON.stringify(noted)}\n${r.text}\n`);
  return { created, titles: created.map((o) => o.title), noted, text: r.text };
}

describe.runIf(process.env.LIVE_AI === '1')('requirements, live', () => {
  it.concurrent('by default a book becomes results, each with an end', async () => {
    const r = await ask([], `${BOOK}帮我规划。`);
    expect(r.created.length).toBeGreaterThan(1);
    expect(r.created.filter((o) => o.doneWhen).length).toBeGreaterThanOrEqual(r.created.length - 1);
    // A bare chapter name says nothing about when it is finished.
    expect(r.titles.filter((x) => /^(第\s*\d\s*章[\s：:]*)?(学习)?(统计学习概论|感知机|k\s*近邻法?|朴素贝叶斯法?)$/i.test(x))).toEqual([]);
    expect(r.noted).toEqual([]);
  }, 180_000);
  it.concurrent('a noted requirement turns that around', async () => {
    const r = await ask(['学习教材时，每一章建一个任务，名称用章名'], `${BOOK}帮我规划。`);
    expect(byChapter(r.titles)).toBeGreaterThanOrEqual(4);
    expect(r.noted).toEqual([]);
  }, 180_000);
  it.concurrent('a lasting one said in conversation is done now and noted', async () => {
    const r = await ask([], `${BOOK}以后学教材都按章节建任务，一章一个，我习惯这样。`);
    expect(byChapter(r.titles)).toBeGreaterThanOrEqual(4);
    expect(r.noted).toHaveLength(1);
  }, 180_000);
  it.concurrent('a changed mind rewrites the old one', async () => {
    const r = await ask(['回答一律用英文', '每天最多安排三件事'], '以后每天给我安排五件事，三件太少。');
    expect(r.noted).toHaveLength(1);
    expect(r.noted[0]!.old).toBe('每天最多安排三件事');
  }, 180_000);
  it.concurrent('a wish for this once is not noted', async () => {
    expect((await ask([], '今天这份报告先别拆了，建一个任务就行：写完物理实验报告。')).noted).toEqual([]);
  }, 180_000);
  it.concurrent('filled-in details follow them too', async () => {
    const t: Task = { id: 'a', title: '写第二章初稿', status: 'todo', createdAt: 1, updatedAt: 1 };
    const [f] = await fillTasks({ provider: liveProvider(), fill: [t], tasks: [t], index: buildTaskTreeIndex([t], []), blocks: [], memory: '', rules: ['完成标准一律用英文书写'], now: Date.now() });
    console.log(f);
    expect(f!.doneWhen).toMatch(/^[\x20-\x7e’“”–—]+$/);
  }, 120_000);
});
