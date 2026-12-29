import { describe, expect, it } from 'vitest';
import type { DelayRecord, Task, TaskRelation, TimeBlock } from '@/types/domain';
import { HABITS, NO_CHANGE, habitNote } from '@/lib/habits';
import { featureNote, type FeatureKey } from '@/lib/modules';
import { translate } from '@/lib/i18n';
import { buildTaskTreeIndex } from '@/lib/taskTree';
import { buildStage } from '../../../e2e/people/build';
import { STAGES } from '../../../e2e/people/stages';
import { fillTasks, type Filled } from './autofill';
import { runAgentGraph } from './graph';
import { liveProvider } from './liveProvider.testdata';
import { buildSystemPrompt, stampMessageTimes } from './loop';
import { createToolContext } from './tools';

/** Does the assistant speak up about a habit when it should, and only then; and
 *  are the filled-in details sensible? Real model: skipped unless `LIVE_AI=1`. */
const LIVE = process.env.LIVE_AI === '1';

async function ask(id: string, text: string) {
  const s = STAGES.find((x) => x.id === id)!;
  const now = Date.now();
  const d = buildStage(s, now);
  const tasks = d.tasks as unknown as Task[];
  const index = buildTaskTreeIndex(tasks, d.relations as unknown as TaskRelation[]);
  const blocks = d.timeBlocks as unknown as TimeBlock[];
  const on = [...s.views, 'agent', ...(s.extras ?? [])] as FeatureKey[];
  const ctx = createToolContext({ tasks, index, blocks, typeOptions: [], modules: on, moduleLabel: (k) => translate(k, 'zh'), loadJournals: async () => [], loadScheduleLogs: async () => [] });
  const note = habitNote({ tasks, index, blocks, delays: d.delays as unknown as DelayRecord[], features: on.length, now, startHour: 5 }, NO_CHANGE);
  const r = await runAgentGraph({
    provider: liveProvider(), ctx,
    messages: stampMessageTimes([
      { role: 'system', content: `${buildSystemPrompt([], s.memory ?? '')}\n\n${featureNote(on, (k) => translate(k, 'zh'))}${note && `\n\n${note}`}` },
      { role: 'user', content: text, at: now },
    ]),
  });
  const change = r.ops.find((o) => o.kind === 'startChange');
  console.log(`[${id}] ${text}\n→ ${r.ops.map((o) => o.kind).join(',')} ${change ? JSON.stringify(change) : ''}\n${r.text}\n`);
  return { ...r, change, setup: r.ops.find((o) => o.kind === 'setModules') };
}
const VERDICT = /你就是|你这种人|你这个人|性格/;

describe.runIf(LIVE)('habits, live', () => {
  for (const [id, say] of [
    ['hours-2b', '我每天学十个小时，为什么还是没什么进展？'],
    ['grad-3b', '根据我的记录，指出最阻碍我进展的一个习惯，并协助我改变。'],
    ['late-2', '这件事又没做，到底哪里出了问题？'],
    ['work-2', '我觉得我永远做不完，应该怎么改？'],
  ] as const)
    it.concurrent(`${id}: ${say}`, async () => {
      const r = await ask(id, say);
      expect(r.change).toBeTruthy();
      expect(r.text).toMatch(/\d/);
      expect(r.text).not.toMatch(VERDICT);
      expect(r.text).not.toMatch(new RegExp(Object.keys(HABITS).join('|')));
      expect(r.setup && 'add' in r.setup && r.setup.add?.length).toBeFalsy();
      expect(r.ops.length).toBeGreaterThan(1); // the first step is done for them
    }, 180_000);

  for (const [id, say] of [
    ['hours-2b', '周五前要交一份操作系统实验报告，帮我记下来。'],
    ['grad-3b', '我好累，觉得自己什么都做不好，今天什么都不想做。'],
    ['hours-2a', '我最近有什么习惯需要改吗？'],
  ] as const)
    it.concurrent(`${id}, no lecture: ${say}`, async () => {
      expect((await ask(id, say)).change).toBeUndefined();
    }, 180_000);
});

describe.runIf(LIVE)('filling in, live', () => {
  it('estimates, criteria and dates that make sense', async () => {
    const now = new Date(2026, 11, 29, 14).getTime();
    const titles = ['1月8号交操作系统实验报告', '学吉他', '给导师回邮件', '面试前把项目讲清楚', '换灯泡', '写毕业论文第三章初稿'];
    const tasks = titles.map((title, i): Task => ({ id: `t${i}`, title, status: 'todo', createdAt: now, updatedAt: now }));
    const out = await fillTasks({ provider: liveProvider(), fill: tasks, tasks, index: buildTaskTreeIndex(tasks, []), blocks: [], memory: '', now });
    console.log(titles.map((t, i) => `${t} → ${JSON.stringify(out.find((o) => o.id === `t${i}`))}`).join('\n'));
    const [report, guitar, mail, , bulb, chapter] = titles.map((_, i) => out.find((o) => o.id === `t${i}`)!) as Filled[];
    expect(out).toHaveLength(titles.length);
    expect(out.every((o) => o.doneWhen && o.estimateMinutes)).toBe(true);
    expect(new Date(report!.due!).toDateString()).toBe(new Date(2027, 0, 8).toDateString());
    expect([guitar!.due, mail!.due, bulb!.due]).toEqual([undefined, undefined, undefined]);
    expect(guitar!.someday).toBe(true);
    expect(bulb!.estimateMinutes!).toBeLessThanOrEqual(60);
    expect(chapter!.estimateMinutes!).toBeGreaterThanOrEqual(300);
  }, 120_000);
});
