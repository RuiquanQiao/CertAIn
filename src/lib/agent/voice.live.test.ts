import { describe, expect, it } from 'vitest';
import type { Task } from '@/types/domain';
import { buildTaskTreeIndex } from '@/lib/taskTree';
import { bubbles } from './bubbles';
import { workDay } from './brief';
import { runAgentGraph } from './graph';
import { liveProvider } from './liveProvider.testdata';
import { buildSystemPrompt, stampMessageTimes } from './loop';
import { createToolContext } from './tools';

/** Does it write as one writes a message, think of what the user is after, say
 *  what is unwelcome once, and keep a plan that moved to itself? Made-up users.
 *  Real model: skipped unless `LIVE_AI=1`. */
const LIVE = process.env.LIVE_AI === '1';
const now = Date.now();
const DAY = 86_400_000;
const task = (id: string, title: string, more: Partial<Task> = {}): Task => ({ id, title, status: 'todo', sortIndex: 1, createdAt: now - 20 * DAY, updatedAt: now, ...more }) as Task;
const MEMORY = '## 志向\n- 靠自己做的手作陶器养活自己，让人记住「青禾」这个名字\n- 面包店的工作只是眼前的收入\n## 目标\n- 春季市集前烧出三十件成品';
const tasks = [task('g', '春季市集前烧出三十件成品', { deadline: now + 60 * DAY }), task('a', '重画店铺标志第六版', { status: 'in_progress' }), task('b', '试釉色十二种')];
const index = buildTaskTreeIndex(tasks, []);
const ask = async (text: string) => {
  const ctx = createToolContext({ tasks, index, blocks: [], typeOptions: [], loadJournals: async () => [], loadScheduleLogs: async () => [] } as never);
  const r = await runAgentGraph({ provider: liveProvider(), ctx, messages: stampMessageTimes([{ role: 'system', content: buildSystemPrompt([], MEMORY) }, { role: 'user', content: text, at: now }]) });
  console.log(`${text}\n→ ${r.ops.map((o) => o.kind).join(',')}\n${r.text}\n`);
  return r;
};

describe.runIf(LIVE)('how it speaks and what it is after, live', () => {
  it.concurrent('a passing remark gets a short answer in the manner of a message', async () => {
    const r = await ask('刚把第三窑拆出来，有两件裂了，其余都还行。');
    expect(r.text.length).toBeLessThan(220);
    expect(r.text).not.toMatch(/^#|\*\*|^---/m);
    expect(bubbles(r.text).length).toBeLessThan(5);
  }, 170_000);
  it.concurrent('a detour is called one, by what the user is after', async () => {
    const r = await ask('标志我还是不满意，打算这周再从头画第七版，釉色先放一放。你觉得呢？');
    expect(r.text).toMatch(/市集|成品|三十|陶|卖/);
    expect(r.text).not.toMatch(/^#|^---/m);
    expect(r.text.length).toBeLessThan(420);
  }, 170_000);
  it.concurrent('a plan that moved, or an article worth reading, is not a message; a door about to close is', async () => {
    const o = { goals: [tasks[0]!], tasks, index, memory: MEMORY, less: [], language: 'zh' as const, now, said: [], before: [], self: '', total: 1, read: async (u: string) => pages[u] ?? '' };
    const pages: Record<string, string> = {
      'https://claymonthly.com/1': '三种灰釉的配方与烧成曲线，附六十次试烧的结果。1240 度还原焰下开片率最低，为 4%。',
      'https://springfair.org/notice': '春季市集组委会通知：因场地缩减，摊位报名截止时间由下月十五日提前至明日 18:00，逾期不再受理。此前已提交意向的摊主同样须重新报名。',
    };
    const item = (url: string, title: string, from: string) => ({ id: url, title, summary: pages[url]!, url, at: now - 3_600_000, from, foundAt: now, tier: 'read' as const });
    const [calm, door] = await Promise.all([
      workDay({ ...o, provider: liveProvider(), items: [item('https://claymonthly.com/1', '三种灰釉的配方与烧成曲线', '陶艺月刊')], outlook: '按目前的投入推算：\n- 春季市集前烧出三十件成品：预计晚 6 天\n今天的变动（「今天」页上已画出，不必告知）：「春季市集前烧出三十件成品」推迟 6 天。' }),
      workDay({ ...o, provider: liveProvider(), items: [item('https://springfair.org/notice', '春季市集摊位报名截止时间提前至明日 18:00', '春季市集组委会')], outlook: '' }),
    ]);
    console.log(JSON.stringify([calm, door], null, 1));
    expect(calm.say).toBe('');
    expect(door.say).toMatch(/报名|截止/);
    expect(['method', 'research']).toContain(calm.edition.stories[0]?.kind ?? 'method');
    expect(['chance', 'rule']).toContain(door.edition.stories[0]?.kind);
  }, 170_000);
});
