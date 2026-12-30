import { describe, expect, it, vi } from 'vitest';
import type { ChatMessage } from '@/lib/ai/provider';
import { buildTaskTreeIndex } from '@/lib/taskTree';
import { resetLearnedForTest, review } from './learn';
import { liveProvider } from './liveProvider.testdata';
import { buildSystemPrompt, runAgent, stampMessageTimes } from './loop';
import { getMemory, setMemory } from './memory';
import { createToolContext } from './tools';

vi.mock('@/db', () => import('./memory.testdata'));

/** Does what it knows of a user follow what they say, over weeks? A made-up
 *  one. One after another: there is one memory. Skipped unless `LIVE_AI=1`. */
const MEM = [
  '## 志向', '- 靠手作陶器养活自己，让人记住「青禾」这个名字',
  '## 目标', '- 春季市集前烧出三十件成品', '- 一月底前拿到面包店的长期合同',
  '## 作息与节奏', '- 早上五点到十一点在面包店上班，下午做陶',
  '## 脾性与相处方式', '- 不喜欢被追问细节',
  '## 在办的事', '- 等春季市集组委会回复摊位申请',
].join('\n');
const now = Date.now();
const talk = (...lines: string[]): ChatMessage[] => lines.map((l, i) => ({ role: i % 2 ? 'assistant' : 'user', content: l, at: now + i }));
const after = async (...lines: string[]) => {
  resetLearnedForTest();
  setMemory(MEM);
  const done = await review(liveProvider(), talk(...lines));
  console.log(`${lines[0]}\n→ ${JSON.stringify(done.map(({ was, now: n, section, said }) => ({ was, now: n, section, said })), null, 1)}`);
  return { done, memory: getMemory() };
};

describe.runIf(process.env.LIVE_AI === '1')('what it knows of the user follows what they say, live', () => {
  it('a change of heart rewrites the old, and leaves the rest', async () => {
    const r = await after('面包店的合同我不打算签了。想明白了，与其在那儿耗着，不如开班教人做陶，我更想当老师。', '好，那时间就空出来了。', '嗯，这个月做完就辞，以后上午也归我自己了。');
    expect(r.memory).not.toMatch(/拿到面包店的长期合同/);
    expect(r.memory).toMatch(/教/);
    expect(r.memory).not.toMatch(/^- 早上五点到十一点在面包店上班，下午做陶$/m);
    for (const kept of ['青禾', '三十件成品', '不喜欢被追问细节', '等春季市集组委会回复摊位申请']) expect(r.memory).toContain(kept);
  }, 120_000);
  it('something said in passing about how to be treated is kept; a settled matter is no longer open', async () => {
    const r = await after('市集那边回了，给了我 12 号摊位。对了你说话别那么客气，有问题直接骂醒我就行，我吃这一套。');
    expect(r.memory).toMatch(/12\s*号/);
    expect(r.memory).not.toContain('等春季市集组委会回复');
    expect(r.memory.split('## 脾性与相处方式')[1]).toMatch(/直/);
  }, 120_000);
  it('a mood, an errand and somebody else’s words change nothing', async () => {
    const r = await after('今天好累，什么都不想干。下午记得提醒我买胶带。我朋友说他想去考公务员，笑死。');
    expect(r.memory).toBe(MEM);
  }, 120_000);
  it('in the conversation itself: written at once, in place of the old', async () => {
    resetLearnedForTest();
    setMemory(MEM);
    const ctx = createToolContext({ tasks: [], index: buildTaskTreeIndex([], []), blocks: [], typeOptions: [], loadJournals: async () => [], loadScheduleLogs: async () => [] });
    const r = await runAgent({ provider: liveProvider(), ctx, messages: stampMessageTimes([{ role: 'system', content: buildSystemPrompt([], MEM) }, { role: 'user', content: '我换班了，以后是下午两点到晚上八点在店里，上午做陶。', at: now }]) });
    console.log(getMemory(), '\n', r.text);
    expect(getMemory()).not.toContain('早上五点到十一点');
    expect(getMemory()).toMatch(/上午/);
  }, 120_000);
});
