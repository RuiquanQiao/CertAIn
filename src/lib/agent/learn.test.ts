import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AIProvider, ChatMessage } from '@/lib/ai/provider';
import { learn, loadLearned, readApart, readChanges, readWays, resetLearnedForTest, tellApart, review, theLearned, toReview, unlearn } from './learn';
import { kv } from './memory.testdata';
import { getRules, setRules } from './rules';
import { addNote, theNotes } from './notebook';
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
      { text: '他很焦虑', section: '脾性', said: '我很焦虑' },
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

describe('who he is and how he wants to be worked with are kept apart', () => {
  beforeEach(() => setRules([{ text: '先给结论' }, { text: '每周排四天', over: 'three', since: NOW }]));
  const said = '以后别绕弯子，把理由放后面。';
  it('a way of working is taken from his own words, and one agreed on after an argument is left alone', () => {
    expect(readWays([
      { n: 1, text: '先给结论，再说理由', about: 'talk', said: '把理由放后面' },
      { n: 2, text: '', said: '别绕弯子' },
      { text: '多用表格', about: 'talk', said: '我喜欢表格' },
      { text: '不绕弯子', about: '不存在', said: '别绕弯子' },
    ], getRules(), said)).toEqual([
      { way: true, was: '先给结论', now: '先给结论，再说理由', about: 'talk', said: '把理由放后面' },
      { way: true, was: undefined, now: '不绕弯子', about: undefined, said: '别绕弯子' },
    ]);
  });
  it('is written to the requirements, not to what is known of him, and can be undone', async () => {
    await learn([{ way: true, was: '先给结论', now: '先给结论，再说理由', about: 'talk', said }], NOW);
    expect(getMemory()).toBe(MEM);
    expect(getRules()[0]).toMatchObject({ text: '先给结论，再说理由', about: 'talk', said, at: NOW });
    expect(await unlearn(theLearned()[0]!.id)).toBe(true);
    expect(getRules().map((x) => x.text)).toEqual(['先给结论', '每周排四天']);
  });
  it('what was mixed up before is told apart once: merged, moved, nothing lost', async () => {
    setMemory(`${MEM}\n\n## 脾性与相处方式\n- 说话直接，先说结论\n- 怕吵，喜欢先听结论`);
    await addNote({ text: '今后都先说结论' });
    await addNote({ text: '问烤箱修好没有' });
    const ai = { chat: async () => ({ content: JSON.stringify({ methods: [{ text: '先给结论，再说理由', about: 'talk', from: ['R1', 'M4', 'M5', 'N1', 'N2', 'X9'] }, { text: '没有出处', from: [] }], rest: [{ m: 'M5', text: '怕吵' }] }) }) } as unknown as AIProvider;
    const order = theNotes().filter((x) => !x.doneAt).map((x) => x.text);
    await tellApart(ai, NOW);
    expect(getRules().map((x) => x.text)).toEqual(['每周排四天', '先给结论，再说理由']);
    expect(getMemory()).toBe(`${MEM}\n\n## 脾性\n- 怕吵`);
    expect(order).toHaveLength(2);
    expect(await tellApart({ chat: async () => { throw new Error('asked twice'); } } as unknown as AIProvider)).toEqual([]);
  });
  it('a requirement the answer forgot stays', () => {
    const r = readApart({ methods: [{ text: '甲乙', from: ['R1'] }] }, { rules: [{ text: '甲' }, { text: '丙' }], facts: [], notes: 0 });
    expect(r.rules.map((x) => x.text)).toEqual(['甲乙', '丙']);
  });
});
