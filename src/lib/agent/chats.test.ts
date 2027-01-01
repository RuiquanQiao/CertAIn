import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatMessage, ToolRun } from '@/lib/ai/provider';

const kv = new Map<string, unknown>();
let answer: (o: ToolRun) => Promise<{ text: string }>;
const asked: ChatMessage[][] = [];
vi.mock('@/db', () => ({
  store: {
    getKV: async (k: string) => structuredClone(kv.get(k)),
    setKV: async (k: string, v: unknown) => void (v === undefined ? kv.delete(k) : kv.set(k, structuredClone(v))),
    listKV: async (p: string) => [...kv].filter(([k]) => k.startsWith(p)).map(([key, value]) => ({ key, value: structuredClone(value) })),
  },
}));
vi.mock('@/lib/ai', () => ({
  currentAi: () => ({
    isAvailable: () => true,
    describe: () => 'fake',
    chat: async () => ({ message: { role: 'assistant', content: '摘要' } }),
    run: (o: ToolRun) => (asked.push(o.messages), answer(o)),
  }),
}));
const {
  STATE_KEY, ask, clearChat, emptyDraft, findSaid, firstNew, joined, loadChats, newCount, post, readTranscript, resend, resetChatsForTest,
  retry, send, setChatEnvironment, setDraft, stopReply, theDraft, theMessages, theQueue, theRun, wake, withReferences,
} = await import('./chats');
const { resetNotebookForTest } = await import('./notebook');
const { DEFAULT_APP_PREFS } = await import('@/types/prefs');
const { buildTaskTreeIndex } = await import('@/lib/taskTree');

const text = (x: string) => ({ ...emptyDraft(), text: x });
const said = () => theMessages().map((m) => m.content || m.error || (m.stopped ? '(stopped)' : ''));
const idle = () => vi.waitFor(() => expect(theRun()).toBeUndefined());
const month = (at: number) => `certain.talk.v1:${new Date(at).getFullYear()}-${String(new Date(at).getMonth() + 1).padStart(2, '0')}`;
/** An answer the test lets go of when it wants to. */
const held = () => {
  const go: Array<(t: string) => void> = [];
  answer = (o) =>
    new Promise((res, rej) => {
      o.signal?.addEventListener('abort', () => rej(new DOMException('Aborted', 'AbortError')));
      go.push((t) => res({ text: t }));
    });
  return go;
};

// The first reply loads the tool library, which takes seconds on a busy machine.
vi.setConfig({ hookTimeout: 60_000 });
beforeAll(() => import('./graph').then(() => {}));

beforeEach(async () => {
  kv.clear();
  asked.length = 0;
  resetChatsForTest();
  resetNotebookForTest();
  answer = async (o) => ({ text: `答：${o.messages.at(-1)!.content.split('\n').at(-1)}` });
  setChatEnvironment({
    tasks: [], index: buildTaskTreeIndex([], []), blocks: [], typeOptions: [], memory: '',
    prefs: { ...DEFAULT_APP_PREFS, onboarded: true }, t: (k) => k, onChange: () => {},
  });
});

describe('one conversation', () => {
  const q = (content: string, at: number) => ({ role: 'user' as const, content, at });
  const a = (content: string, at: number, more = {}) => ({ role: 'assistant' as const, content, at, ...more });
  const JAN = new Date(2026, 0, 20, 12).getTime();
  const FEB = new Date(2026, 1, 3, 12).getTime();

  it('joins those of before in the order they took place, answers beside their questions', async () => {
    const before = {
      'certain.agentChats.v1': { active: 'b', list: [{ id: 'b' }, { id: 'main' }, { id: 'assistant', news: 1 }] },
      'certain.agentChat.v1': [q('一', JAN), a('答一', JAN + 9), q('三', FEB), a('答三', FEB + 1)],
      'certain.agentChat.v1:b': [q('二', JAN + 5), a('答二', JAN + 6)],
      'certain.agentChat.v1:assistant': [a('旧事', JAN + 7, { key: 'x' }), a('新事', FEB + 5, { key: 'y' })],
      'certain.agentSummary.v1': { summary: '早先', count: 2 },
      'certain.agentDrafts.v1': { b: '写了一半' },
    };
    for (const [k, v] of Object.entries(before)) kv.set(k, v);
    await loadChats();
    expect(said()).toEqual(['一', '答一', '二', '答二', '旧事', '三', '答三', '新事']);
    expect(theDraft().text).toBe('写了一半');
    expect(newCount()).toBe(1);
    expect(kv.get(month(JAN))).toHaveLength(5);
    expect(kv.get(month(FEB))).toHaveLength(3);
    // What was there before stays as it was.
    for (const [k, v] of Object.entries(before)) expect(kv.get(k)).toEqual(v);
    // Read a second time, it comes from the new place, and nothing is doubled.
    resetChatsForTest();
    await loadChats();
    expect(said()).toHaveLength(8);
    expect(newCount()).toBe(1);
  });

  it('keeps messages without a time in front, and proposals with their state', () => {
    expect(joined([[q('一', 5)], [{ role: 'user', content: '零' }, { role: 'assistant', content: '答零' }]]).map((m) => m.content)).toEqual(['零', '答零', '一']);
  });

  it('writes nothing before the stored conversation has been read', async () => {
    kv.set('certain.agentChat.v1', [q('旧', 5)]);
    send(text('新'));
    expect([...kv.keys()]).toEqual(['certain.agentChat.v1']);
    await ask('新');
    await idle();
    expect(said()).toEqual(['旧', '新', expect.stringContaining('新')]);
  });

  it('writes only the month a message is in', async () => {
    kv.set('certain.agentChat.v1', [q('一', JAN), a('答一', JAN + 1)]);
    await loadChats();
    kv.set(month(JAN), 'untouched');
    send(text('二'));
    await idle();
    expect(kv.get(month(JAN))).toBe('untouched');
    expect(kv.get(month(Date.now()))).toHaveLength(2);
  });

  it('comes back after a restart, the draft included', async () => {
    await loadChats();
    send(text('一'));
    await idle();
    setDraft({ text: '写了一半' });
    await vi.waitFor(() => expect(kv.get(STATE_KEY)).toMatchObject({ draft: '写了一半' }));
    resetChatsForTest();
    await loadChats();
    expect(said()).toHaveLength(2);
    expect(theDraft().text).toBe('写了一半');
  });

  it('clearing takes everything, that of before included', async () => {
    kv.set('certain.agentChats.v1', { list: [{ id: 'b' }] });
    kv.set('certain.agentChat.v1:b', [q('一', JAN)]);
    await loadChats();
    await clearChat();
    expect(said()).toEqual([]);
    resetChatsForTest();
    await loadChats();
    expect(said()).toEqual([]);
    expect(kv.get('certain.topics.v1')).toMatchObject({ topics: [] });
    expect([...kv.keys()].filter((k) => k !== STATE_KEY && k !== 'certain.topics.v1')).toEqual([]);
  });

  it('finds what was said, newest first', async () => {
    kv.set('certain.agentChat.v1', [q('统计学考试', JAN), a('先看第三章', JAN + 1), q('统计学的作业', FEB)]);
    await loadChats();
    expect(findSaid('统计学').map((x) => x.m.at)).toEqual([FEB, JAN]);
    expect(findSaid('  ')).toEqual([]);
  });

  it('knows from where on messages are new', async () => {
    kv.set('certain.agentChat.v1', [q('一', JAN)]);
    await loadChats();
    await post({ key: 'a', content: '甲' });
    await post({ key: 'b', content: '乙' });
    expect(newCount()).toBe(2);
    expect(firstNew()).toBeUndefined(); // nobody has looked yet
  });
});

describe('waking up for its own notes', () => {
  it('says what there is to say, without the matter showing', async () => {
    await loadChats();
    answer = async () => ({ text: '报名明天截止。' });
    expect(await wake('（到时提醒）报名', 'own:1')).toBe(true);
    expect(theMessages()).toMatchObject([{ role: 'assistant', content: '报名明天截止。', key: 'own:1' }]);
    expect(asked[0]!.at(-1)!.content).toContain('（到时提醒）报名');
  });
  it('stays silent when there is nothing, and leaves no error behind when it fails', async () => {
    await loadChats();
    answer = async () => ({ text: 'SILENT' });
    expect(await wake('x', 'own:1')).toBe(true);
    answer = async () => {
      throw new Error('402');
    };
    expect(await wake('x', 'own:2')).toBe(false);
    expect(theMessages()).toEqual([]);
  });
  it('has its notebook in front of it in every reply', async () => {
    kv.set('certain.notebook.v1', [{ id: 'n1', text: '周五问进展', createdAt: 1 }]);
    await loadChats();
    send(text('一'));
    await idle();
    // On the last message, never in the part that has to stay the same.
    expect(asked[0]!.at(-1)!.situation).toContain('[n1] 周五问进展');
    expect(asked[0]![0]!.content).not.toContain('周五问进展');
    send(text('二'));
    await idle();
    expect(asked[1]!.filter((m) => m.situation)).toHaveLength(1);
    expect(asked[1]![0]!.content).toBe(asked[0]![0]!.content);
  });
});

describe('replies', () => {
  it('sends what was queued once the reply is done', async () => {
    await loadChats();
    const go = held();
    send(text('一'));
    send(text('二'));
    expect(theQueue()).toHaveLength(1);
    await vi.waitFor(() => expect(go).toHaveLength(1));
    go[0]!('答一');
    await vi.waitFor(() => expect(go).toHaveLength(2));
    go[1]!('答二');
    await vi.waitFor(() => expect(said()).toEqual(['一', '答一', '二', '答二']));
  });

  it('stopping gives what was queued back to the composer', async () => {
    await loadChats();
    const go = held();
    setDraft({ text: '正在写' });
    send(text('一'));
    send(text('二'));
    await vi.waitFor(() => expect(go).toHaveLength(1));
    stopReply();
    await idle();
    expect(said()).toEqual(['一', '(stopped)']);
    expect(theDraft().text).toBe('正在写\n\n二');
  });

  it('shows a failure, never sends it to the model, and can try again', async () => {
    await loadChats();
    answer = async () => {
      throw new Error('402');
    };
    send(text('一'));
    await idle();
    expect(theMessages()[1]!.error).toBeTruthy();
    answer = async () => ({ text: '好了' });
    retry();
    await idle();
    expect(said()).toEqual(['一', '好了']);
    expect(asked.at(-1)!.filter((m) => m.role !== 'system')).toHaveLength(1);
  });

  it('editing a message answers from there', async () => {
    await loadChats();
    for (const x of ['一', '二']) {
      send(text(x));
      await idle();
    }
    resend(0, '改');
    await idle();
    expect(said()).toEqual(['改', expect.stringContaining('改')]);
  });

  it('a summary does not bring back what editing removed', async () => {
    kv.set('certain.agentChat.v1', Array.from({ length: 10 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `m${i}`, at: i + 1 })));
    kv.set('certain.agentSummary.v1', { summary: '早先的内容', count: 6 });
    await loadChats();
    resend(2, '改');
    await idle();
    expect(asked[0]![0]!.content).not.toContain('早先的内容');
    expect(asked[0]!.filter((m) => m.role !== 'system')).toHaveLength(3);
  });

  it('keeps what was said and done on the way as steps', async () => {
    await loadChats();
    answer = async (o) => {
      o.onStreamReset?.();
      o.onStreamDelta?.('先看一看。');
      await o.callTool({ id: '1', name: 'create_task', arguments: { deadlineIso: '2030-01-31', title: '写周报', why: 'x' } });
      o.onStreamReset?.();
      o.onStreamDelta?.('已提议。');
      return { text: '已提议。', model: 'claude-opus' };
    };
    send(text('建任务'));
    await idle();
    const m = theMessages()[1]!;
    expect(m.steps).toEqual([{ say: '先看一看。' }, { tool: 'create_task', about: '写周报' }]);
    expect(m).toMatchObject({ content: '已提议。', model: 'claude-opus', opsStatus: null });
  });
});

describe('what is sent and stored', () => {
  it('quotes and mentioned tasks are written out for the model', () => {
    const m = withReferences({ role: 'user', content: '改成 @周报 这样', quotes: ['第一行\n第二行'], mentions: [{ id: 't1', title: '周报' }] });
    expect(m.content).toBe('> 第一行\n> 第二行\n\n改成 @周报 这样\n\n（提到的任务：「周报」id=t1）');
  });

  it('a mention taken out of the text again is not sent', async () => {
    await loadChats();
    send({ ...text('没有提到'), mentions: [{ id: 't1', title: '周报' }] });
    expect(theMessages()[0]!.mentions).toBeUndefined();
    await idle();
  });

  it('reads damaged messages without failing', () => {
    expect(readTranscript([null, 3, { role: 'tool', content: 'x' }, { role: 'user' }, { role: 'assistant', content: 'ok', ops: 'no', replies: 5, tokens: { total: 'x' } }])).toEqual([
      { role: 'assistant', content: 'ok' },
    ]);
  });
});
