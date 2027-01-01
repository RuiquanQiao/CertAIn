import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AIProvider, ChatMessage } from '@/lib/ai/provider';
import { contents, dropTopic, forgetTopics, indexTalk, loadTopics, readingAt, renameTopic, resetTopicsForTest, toIndex, withPoints, type Topic } from './topics';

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

describe('going over the conversation', () => {
  const said = [msg(NOW - 9 * MIN, '想办展览')];
  it('reads on from where it ended, and again when there was no answer', async () => {
    await expect(indexTalk(answering('no'), said, NOW)).rejects.toThrow();
    expect(await indexTalk(answering([{ m: 1, title: '展览', text: '起意' }]), said, NOW)).toBe(true);
    expect(saved()).toMatchObject({ readTo: NOW - 9 * MIN, topics: [{ title: '展览' }] });
    expect(await indexTalk(answering([]), said, NOW)).toBe(false);
  });
  it('what the user named or took out meanwhile stays so', async () => {
    kv.set('certain.topics.v1', { readTo: 0, topics: [{ id: 'a', title: '展览', points: [{ at: 1, text: 'x' }] }, { id: 'b', title: '杂事', points: [{ at: 1, text: 'x' }] }] });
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
