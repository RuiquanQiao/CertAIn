import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AIProvider, ChatMessage } from '@/lib/ai/provider';
import { contents, dropTopic, forgetTopics, indexTalk, loadTopics, readingAt, renameTopic, resetTopicsForTest, toIndex, withMatters, withPoints, type Topic } from './topics';
import { hear, resetHeardForTest, theHeard } from './heard';

const kv = vi.hoisted(() => new Map<string, unknown>());
vi.mock('@/db', () => ({ store: { getKV: async (k: string) => kv.get(k), setKV: async (k: string, v: unknown) => void kv.set(k, v) } }));
const saved = () => kv.get('certain.topics.v1') as { topics: Topic[]; readTo: number };

const NOW = Date.now();
const MIN = 60_000;
const msg = (at: number, content: string, role: 'user' | 'assistant' = 'user') => ({ role, content, at }) as ChatMessage;
const answering = (points: unknown, meanwhile?: () => unknown) => ({ chat: async () => (await meanwhile?.(), { content: JSON.stringify({ points }) }) }) as unknown as AIProvider;
beforeEach(() => {
  kv.clear();
  resetTopicsForTest();
  resetHeardForTest();
});

describe('the contents of the conversation', () => {
  const list = [msg(1, '展览和陶艺课'), msg(2, '好', 'assistant')];
  it('one message that deals with two matters is found under both', () => {
    let n = 0;
    const out = withPoints([], [{ m: 1, title: '展览', text: '定在秋天' }, { m: 1, title: '陶艺课', text: '想开班' }], list, () => `i${n++}`);
    expect(out.map((x) => [x.title, x.points])).toEqual([['展览', [{ at: 1, text: '定在秋天' }]], ['陶艺课', [{ at: 1, text: '想开班' }]]]);
  });
  it('a matter taken up again goes on under its own name, by number or by the same title', () => {
    const was: Topic[] = [{ id: 'a', title: '展览', points: [{ at: 0, text: '起意' }] }];
    const out = withPoints(was, [{ m: 1, topic: 'T1', text: '定在秋天' }, { m: 2, title: '展览', text: '场地已定' }], list);
    expect(out).toHaveLength(1);
    expect(out[0]!.points.map((p) => p.at)).toEqual([0, 1, 2]);
    expect(was[0]!.points).toHaveLength(1);
  });
  it('what points at no message, or at no topic, is left out', () => {
    expect(withPoints([], [{ m: 9, title: 'x', text: 'y' }, { m: 1, topic: 'T4', text: 'y' }, { m: 1, title: 'x' }, null, 'z'], list)).toEqual([]);
    expect(withPoints([], 'nothing', list)).toEqual([]);
  });
  it('only what is still in the conversation, last spoken of last', () => {
    const topics: Topic[] = [
      { id: 'a', title: 'a', points: [{ at: 3, text: '' }, { at: 1, text: '' }] },
      { id: 'b', title: 'b', points: [{ at: 2, text: '' }] },
      { id: 'c', title: 'c', points: [{ at: 99, text: '' }] },
    ];
    const shown = contents(topics, [msg(1, ''), msg(2, ''), msg(3, '')]);
    expect(shown.map((x) => x.id)).toEqual(['b', 'a']);
    expect(shown[1]!.points.map((p) => p.at)).toEqual([1, 3]);
    expect(readingAt(shown, 2.5)).toBe(2);
    expect(readingAt(shown, 0)).toBeUndefined();
  });
  it('waits until the conversation has come to rest, or much was said', () => {
    expect(toIndex([msg(NOW - MIN, 'a')], NOW, 0)).toEqual([]);
    expect(toIndex([msg(NOW - 5 * MIN, 'a')], NOW, 0)).toHaveLength(1);
    expect(toIndex([msg(NOW - 5 * MIN, 'a', 'assistant')], NOW, 0)).toEqual([]);
    expect(toIndex(Array.from({ length: 100 }, (_, i) => msg(NOW - 100 + i, 'a')), NOW, 0)).toHaveLength(40);
    expect(toIndex([msg(NOW - 5 * MIN, 'a')], NOW, NOW - 5 * MIN)).toEqual([]);
  });
});

describe('how matters are understood', () => {
  const list = [msg(1, '场地定在社区中心。另外，兼职不找了，改为招学员。')];
  it('only words that stand in the message are kept as such; two parts of it are two points', () => {
    const out = withPoints([], [{ m: 1, title: '展览', text: '场地已定', said: '场地定在 社区中心' }, { m: 1, title: '展览', text: '没说过', said: '从未说过的话' }, { m: 1, title: '招生', text: '取代兼职', said: '改为招学员' }], list);
    expect(out.map((x) => x.points.map((p) => p.said))).toEqual([['场地定在 社区中心'], ['改为招学员']]);
  });
  it('a new matter whose name stands where its number would is taken in all the same', () => {
    const out = withPoints([], [{ m: 1, topic: '展览', text: '场地已定', said: '场地定在社区中心' }, { m: 1, topic: '展览', text: '改为招生', said: '改为招学员' }, { m: 1, topic: 'T7', text: '无此编号' }], list);
    expect(out.map((x) => [x.title, x.points.length])).toEqual([['展览', 2]]);
    expect(withMatters(out, [{ topic: '展览', gist: '秋天前办成' }], 5)[0]!.gist).toBe('秋天前办成');
  });
  it('read over again, points without their words give way', () => {
    const was: Topic[] = [{ id: 'a', title: '展览', points: [{ at: 1, text: '旧' }, { at: 9, text: '不在此次' }] }];
    expect(withPoints(was, [{ m: 1, topic: 'T1', text: '新', said: '场地定在社区中心' }], list)[0]!.points.map((p) => p.text)).toEqual(['不在此次', '新']);
  });
  it('read over again, the same sentence quoted a little longer does not stand twice', () => {
    const was: Topic[] = [{ id: 'a', title: '展览', points: [{ at: 1, text: '场地', said: '场地定在社区中心' }, { at: 2, text: '不在此次', said: '好' }] }];
    const out = withPoints(was, [{ m: 1, topic: 'T1', text: '场地已定', said: '场地定在 社区中心，改为' }], list)[0]!;
    expect(out.points.map((p) => p.text)).toEqual(['不在此次', '场地已定']);
  });
  it('doubles kept by an earlier version are gone once it is read, and the understanding is written anew', async () => {
    kv.set('certain.topics.v1', { v: 3, readTo: NOW, topics: [{ id: 'a', title: '展览', gist: '旧的理解', points: [
      { at: 1, text: '场地已定', said: '场地定在社区中心' }, { at: 1, text: '场地', said: '好，场地定在社区中心' }, { at: 1, text: '招生', said: '兼职不找了，改为招学员' },
    ] }] });
    await loadTopics();
    let asked = '';
    const ai = { chat: async ({ messages: m }: { messages: ChatMessage[] }) => ((asked = m.map((x) => x.content).join('\n')), { content: JSON.stringify({ points: [], matters: [{ topic: 'T1', gist: '新的理解' }] }) }) } as unknown as AIProvider;
    await indexTalk(ai, [msg(1, '场地定在社区中心')], NOW + 60 * MIN);
    expect(asked).toContain('须重写');
    expect(saved().topics[0]!.points.map((p) => p.text)).toEqual(['场地', '招生']);
    expect(saved().topics[0]).toMatchObject({ gist: '新的理解' });
    expect(saved().topics[0]!.stale).toBeUndefined();
  });
  it('one matter turns into another, never both ways; taken up again it is over no more', () => {
    const t = (id: string, title: string): Topic => ({ id, title, points: [] });
    const out = withMatters([t('a', '兼职'), t('b', '招生')], [{ topic: 'T1', gist: '增加收入', over: true, by: '招生', why: '收入相当' }, { topic: 'T2', over: true, by: 'T1' }], 5);
    expect(out[0]).toMatchObject({ gist: '增加收入', over: { at: 5, by: 'b', why: '收入相当' } });
    expect(out[1]!.over).toEqual({ at: 5 });
    expect(withMatters(out, [{ topic: 'T2', over: false }, { topic: 'T1' }], 6).map((x) => !!x.over)).toEqual([true, false]);
  });
  it('what was heard before is sorted once, also with nothing new said', async () => {
    await hear([{ at: 1, text: '办展', said: '办展', to: { kind: 'said' } }, { at: 1, text: '散事', said: '散事', to: { kind: 'said' } }]);
    const ai = { chat: async () => ({ content: JSON.stringify({ points: [], matters: [{ title: '展览', gist: '让作品被看见' }], heard: theHeard().map((x, i) => ({ h: i + 1, ...(x.text === '办展' ? { title: '展览' } : { topic: null }) })) }) }) } as unknown as AIProvider;
    expect(await indexTalk(ai, [], NOW)).toBe(true);
    const made = saved().topics[0]!;
    expect(made.gist).toBe('让作品被看见');
    expect(Object.fromEntries(theHeard().map((x) => [x.text, x.topic]))).toEqual({ 办展: made.id, 散事: '' });
    expect(await indexTalk(ai, [], NOW)).toBe(false);
  });
});

describe('going over the conversation', () => {
  const said = [msg(NOW - 9 * MIN, '想办展览')];
  it('reads on from where it ended, and again when there was no answer', async () => {
    await expect(indexTalk(answering('no'), said, NOW)).rejects.toThrow();
    expect(await indexTalk(answering([{ m: 1, title: '展览', text: '起意' }]), said, NOW)).toBe(true);
    expect(saved()).toMatchObject({ readTo: NOW - 9 * MIN, topics: [{ title: '展览' }] });
    expect(await indexTalk(answering([]), said, NOW)).toBe(false);
  });
  it('what the user named or took out meanwhile stays so', async () => {
    kv.set('certain.topics.v1', { v: 3, readTo: 0, topics: [{ id: 'a', title: '展览', points: [{ at: 1, text: 'x' }] }, { id: 'b', title: '杂事', points: [{ at: 1, text: 'x' }] }] });
    await loadTopics();
    await indexTalk(answering([{ m: 1, topic: 'T1', text: '起意' }, { m: 1, topic: 'T2', text: '起意' }], async () => {
      await renameTopic('a', '秋季个展');
      await dropTopic('b');
    }), said, NOW);
    expect(saved().topics).toEqual([{ id: 'a', title: '秋季个展', named: true, points: [{ at: 1, text: 'x' }, { at: NOW - 9 * MIN, text: '起意' }] }]);
  });
  it('cleared meanwhile: nothing of it comes back', async () => {
    await indexTalk(answering([{ m: 1, title: '展览', text: '起意' }], forgetTopics), said, NOW);
    expect(saved().topics).toEqual([]);
  });
});
