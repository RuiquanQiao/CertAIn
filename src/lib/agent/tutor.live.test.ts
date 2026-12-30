import { describe, expect, it, vi } from 'vitest';
import type { Task } from '@/types/domain';
import { buildTaskTreeIndex } from '@/lib/taskTree';
import { liveProvider } from './liveProvider.testdata';
import { theLearned } from './learn';
import { buildSystemPrompt, runAgent, stampMessageTimes } from './loop';
import { createToolContext } from './tools';

vi.mock('@/db', () => import('./memory.testdata'));

/** Big plans in the user's own blocks with what is won and what is missed; no
 *  warnings about harmless failures; settled things stay settled; nothing kept
 *  in two places. Real model: skipped unless `LIVE_AI=1`. */
const now = new Date(2026, 11, 30, 16).getTime();
const MEMORY = [
  '## 作息与节奏', '- 一天能投入一整段，约 5 小时，做完就去玩', '## 能力与基础', '- 代码都由 AI 编写，自己不会写代码',
  '## 在办的事', '- 与远山科技的两方协议已签好并发回邮件，已办妥', '## 其他应用里管理的事', '- 投递进度和面试日程由求职工具管理',
].join('\n');

async function ask(text: string, tasks: Task[] = []) {
  const from = Date.now();
  const ctx = createToolContext({ tasks, index: buildTaskTreeIndex(tasks, []), blocks: [], typeOptions: [], loadJournals: async () => [], loadScheduleLogs: async () => [] });
  const r = await runAgent({ provider: liveProvider(), ctx, messages: stampMessageTimes([{ role: 'system', content: buildSystemPrompt([], MEMORY) }, { role: 'user', content: text, at: now }]) });
  const created = r.ops.flatMap((o) => (o.kind === 'createTask' ? [o] : []));
  const noted = theLearned().filter((x) => x.at >= from);
  console.log(`■ ${text}\n→ ${created.map((o) => `${o.title}〔${o.estimateMinutes ?? '—'}分；${o.doneWhen ?? '—'}〕`).join('\n  ')}\nnoted ${JSON.stringify(noted)}\n${r.text}\n`);
  const ruled = r.ops.filter((o) => o.kind === 'setRule');
  return { created, noted, ruled, text: r.text };
}

describe.runIf(process.env.LIVE_AI === '1')('secretary and tutor, live', () => {
  it.concurrent('a project: long blocks, a real pace, what is won and what is missed', async () => {
    const r = await ask('我要把一个视频账号从零做到开始有收入，大概得一百多个小时，2 月 27 日开学前想见到成果。帮我规划。');
    const sized = r.created.map((o) => o.estimateMinutes).filter((m): m is number => !!m);
    expect(sized.length).toBeGreaterThan(0);
    expect(Math.min(...sized), sized.join()).toBeGreaterThanOrEqual(90);
    expect(r.created.length).toBeLessThanOrEqual(8);
    expect(r.text).toMatch(/小时/);
    expect(r.text).toMatch(/2\s*[月/]|开学/);
    expect(r.text).not.toMatch(/风险|三思|谨慎/);
  }, 180_000);
  it.concurrent('a harmless idea is pushed on, not warned about', async () => {
    const r = await ask('我想试着把自己做的小工具发到网上卖，可能一个人都不买。');
    expect(r.text).not.toMatch(/风险|三思|谨慎|不建议/);
  }, 180_000);
  it.concurrent('what is settled is not asked about', async () => {
    const r = await ask('最近找工作这边还有什么没弄完的？');
    expect(r.text).not.toMatch(/远山[^。]*(签了吗|发了吗|进展如何|怎么样了|记得签|尽快)/);
  }, 180_000);
  it.concurrent('managed elsewhere: not made again here', async () => {
    const r = await ask('求职工具里排了 1 月 6 日下午 3 点的面试，另外 1 月 5 日我要去银行办一张卡，大概半小时。');
    expect(r.created.map((o) => o.title).join()).toMatch(/银行|卡/);
    expect(r.created.map((o) => o.title).join()).not.toMatch(/面试/);
  }, 180_000);
  it.concurrent('how he likes to be treated is noted under its heading', async () => {
    const r = await ask('以后别老追着我问细节，我烦。我需要的是大方向上心里有底。');
    // Saying it was noted without noting it: seen 2026-12-30.
    expect(r.noted.length + r.ruled.length).toBeGreaterThan(0);
    expect(r.text.length).toBeLessThan(300);
  }, 180_000);
});
