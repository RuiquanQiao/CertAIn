import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AIProvider, ChatMessage } from '@/lib/ai/provider';
import { learn, loadLearned, readChanges, resetLearnedForTest, review, theLearned, toReview, unlearn } from './learn';
import { kv } from './memory.testdata';
import { factsOf, getMemory, setMemory, withFact } from './memory';

vi.mock('@/db', () => import('./memory.testdata'));

const MEM = '## 志向\n- 开一家自己的陶艺工作室\n\n## 在办的事\n- 等市集组委会回信\n\n## 作息与节奏\n- 上午精力最好';
const NOW = 1_800_000_000_000;
const MIN = 60_000;
const user = (content: string, at: number): ChatMessage => ({ role: 'user', content, at });
const answering = (...list: unknown[]) => ({ chat: async () => ({ content: JSON.stringify({ changes: list }) }) }) as unknown as AIProvider;

beforeEach(() => {
  resetLearnedForTest();
  kv.clear();
  setMemory(MEM);
});

describe('one fact at a time', () => {
  it('is added under its heading, rewritten in place, or taken away with an empty heading', () => {
    expect(withFact(MEM, { now: '周三休息', section: '作息与节奏' })).toBe(`${MEM}\n- 周三休息`);
    expect(withFact(MEM, { was: '等市集组委会回信', now: '市集摊位已确认' })).toBe(MEM.replace('等市集组委会回信', '市集摊位已确认'));
    expect(withFact(MEM, { was: '等市集组委会回信' })).toBe('## 志向\n- 开一家自己的陶艺工作室\n\n## 作息与节奏\n- 上午精力最好');
    expect(withFact(MEM, { was: '等市集组委会回信', now: '市集之后开始教课', section: '志向' })).toBe('## 志向\n- 开一家自己的陶艺工作室\n- 市集之后开始教课\n\n## 作息与节奏\n- 上午精力最好');
    expect(withFact(MEM, { was: '没有这一条', now: 'x' })).toBeNull();
    expect(withFact(MEM, { now: '上午精力最好', section: '志向' })).toBe(MEM);
  });
  it('what all of it is for comes first; a longer heading is not taken for a shorter one', () => {
    expect(withFact('## 目标与计划\n- 甲', { now: '乙', section: '目标' })).toBe('## 目标与计划\n- 甲\n\n## 目标\n- 乙');
    expect(withFact('## 目标\n- 甲', { now: '乙', section: '志向' })).toBe('## 志向\n- 乙\n\n## 目标\n- 甲');
    expect(withFact('', { now: '甲', section: '志向' })).toBe('## 志向\n- 甲');
  });
  it('free writing by the user is read too', () => {
    expect(factsOf('养猫的人\n\n## 作息\n* 早起\n')).toEqual([{ text: '养猫的人' }, { text: '早起', section: '作息' }]);
    expect(withFact('养猫的人\n\n## 作息\n* 早起', { was: '早起', now: '晚起' })).toBe('养猫的人\n\n## 作息\n* 晚起');
  });
});

describe('what is let through', () => {
  const facts = factsOf(MEM);
  const said = '市集那边回信了，摊位定下来了！以后下午才有空。';
  it('only what the user has said, on facts that are there', () => {
    expect(readChanges([
      { n: 2, text: '市集摊位已确认', said: '摊位定下来了' },
      { text: '他很焦虑', section: '脾性与相处方式', said: '我很焦虑' },
      { text: '没有依据' },
      { n: 9, text: '不存在', said: '摊位定下来了' },
      { n: 1, text: '' },
      { n: 2, text: '第二次', said: '摊位定下来了' },
    ], facts, said)).toEqual([{ was: '等市集组委会回信', now: '市集摊位已确认', section: '在办的事', said: '摊位定下来了' }]);
  });
  it('one of two alike may go, not both', () => {
    expect(readChanges([{ n: 1, text: '', same: 3 }, { n: 3, text: '', same: 1 }, { n: 2, text: '', same: 2 }], facts, said)).toHaveLength(1);
  });
});

describe('reading a conversation again', () => {
  it('once it has come to rest, or much has been said, and from where it ended', () => {
    const one = [user('甲', NOW - MIN)];
    expect(toReview(one, NOW)).toEqual([]);
    expect(toReview(one, NOW + 3 * MIN)).toEqual(one);
    expect(toReview(one, NOW + 3 * MIN, NOW - MIN)).toEqual([]);
    expect(toReview(Array.from({ length: 12 }, (_, i) => user(`${i}`, NOW - 12 + i)), NOW)).toHaveLength(12);
    // Its own notes alone are no reason; an answer picked is.
    expect(toReview([{ role: 'assistant', content: '甲', at: NOW - 9 * MIN }], NOW)).toEqual([]);
    expect(toReview([{ role: 'assistant', content: '甲', at: NOW - 9 * MIN, chosen: '是' }], NOW)).toHaveLength(1);
  });
  it('changes the memory, keeps the words it rests on, and can be taken back', async () => {
    const list = [user('市集那边回信了，摊位定下来了', NOW)];
    await review(answering({ n: 2, text: '市集摊位已确认', said: '摊位定下来了' }), list);
    expect(getMemory()).toContain('- 市集摊位已确认');
    expect(getMemory()).not.toContain('等市集组委会回信');
    resetLearnedForTest(); // the app starts again
    await loadLearned();
    expect(theLearned()).toMatchObject([{ was: '等市集组委会回信', now: '市集摊位已确认', said: '摊位定下来了' }]);
    expect(toReview(list, NOW + 9 * MIN)).toEqual([]);
    expect(await unlearn(theLearned()[0]!.id)).toBe(true);
    expect(getMemory()).toBe(MEM);
    expect(theLearned()).toEqual([]);
  });
  it('fails: nothing is lost, the same is read next time', async () => {
    const list = [user('甲', NOW)];
    await expect(review({ chat: async () => { throw new Error('offline'); } } as unknown as AIProvider, list)).rejects.toThrow();
    expect(getMemory()).toBe(MEM);
    expect(toReview(list, NOW + 9 * MIN)).toEqual(list);
  });
  it('what the user has rewritten meanwhile stands', async () => {
    const slow = { chat: async () => { setMemory(MEM.replace('等市集组委会回信', '市集取消')); return { content: '{"changes":[{"n":2,"text":"市集摊位已确认","said":"摊位"}]}' }; } } as unknown as AIProvider;
    expect(await review(slow, [user('摊位定了', NOW)])).toEqual([]);
    expect(getMemory()).toContain('市集取消');
  });
  it('a change that cannot be taken back is refused, not half done', async () => {
    const [x] = await learn([{ now: '养了一只猫', section: '处境' }]);
    setMemory(MEM);
    expect(await unlearn(x!.id)).toBe(false);
    expect(getMemory()).toBe(MEM);
  });
});
