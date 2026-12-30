import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatMessage, ToolRun } from '@/lib/ai/provider';

const kv = new Map<string, unknown>();
let answer: (o: ToolRun) => Promise<{ text: string }>;
const asked: ChatMessage[][] = [];
vi.mock('@/db', () => ({
  store: {
    getKV: async (k: string) => structuredClone(kv.get(k)),
    setKV: async (k: string, v: unknown) => void (v === undefined ? kv.delete(k) : kv.set(k, structuredClone(v))),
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
  activeChat, ask, chatList, deleteChat, draftOf, emptyDraft, forkChat, loadChats, messagesOf, newChat, openChat, queueOf,
  readTranscript, resend, resetChatsForTest, retry, runOf, send, setChatEnvironment, setDraft, stopReply, withReferences,
} = await import('./chats');
const { DEFAULT_APP_PREFS } = await import('@/types/prefs');
const { buildTaskTreeIndex } = await import('@/lib/taskTree');

const text = (x: string) => ({ ...emptyDraft(), text: x });
const said = (id = activeChat().id) => messagesOf(id).map((m) => m.content || m.error || (m.stopped ? '(stopped)' : ''));
const idle = (id = activeChat().id) => vi.waitFor(() => expect(runOf(id)).toBeUndefined());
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
  answer = async (o) => ({ text: `答：${o.messages.at(-1)!.content.split('\n').at(-1)}` });
  setChatEnvironment({
    tasks: [], index: buildTaskTreeIndex([], []), blocks: [], typeOptions: [], memory: '',
    prefs: { ...DEFAULT_APP_PREFS, onboarded: true }, t: (k) => k, onChange: () => {},
  });
});

describe('conversations', () => {
  it('keeps the conversation from when there was only one, and names it by its first words', async () => {
    kv.set('certain.agentChat.v1', [{ role: 'user', content: '帮我复习\n第二行', at: 5 }, { role: 'assistant', content: '好', at: 6 }]);
    await loadChats();
    expect(said()).toEqual(['帮我复习\n第二行', '好']);
    expect(activeChat().lead).toBe('帮我复习');
  });

  it('writes nothing before the stored conversation has been read', async () => {
    kv.set('certain.agentChat.v1', [{ role: 'user', content: '旧', at: 5 }]);
    send(activeChat().id, text('新'));
    expect(kv.get('certain.agentChat.v1')).toHaveLength(1);
    await ask('新');
    await idle();
    expect(said()).toEqual(['旧', '新', expect.stringContaining('新')]);
  });

  it('goes on writing a reply while another conversation is open, and marks it unread', async () => {
    await loadChats();
    const go = held();
    const a = activeChat().id;
    send(a, text('一'));
    await vi.waitFor(() => expect(go).toHaveLength(1));
    const b = newChat();
    send(b, text('二'));
    await vi.waitFor(() => expect(go).toHaveLength(2));
    go[0]!('答一');
    await idle(a);
    expect(said(a)).toEqual(['一', '答一']);
    expect(chatList().find((c) => c.id === a)!.unread).toBe(true);
    expect(runOf(b)).toBeDefined();
    await openChat(a);
    expect(activeChat().unread).toBeUndefined();
    stopReply(b);
    await idle(b);
  });

  it('deleting takes the stored messages too, and always leaves a conversation', async () => {
    await loadChats();
    const id = activeChat().id;
    send(id, text('一'));
    await idle();
    await deleteChat(id);
    expect(chatList()).toHaveLength(2);
    expect(said()).toEqual([]);
    expect(kv.has('certain.agentChat.v1')).toBe(false);
  });

  it('comes back after a restart, drafts included', async () => {
    await loadChats();
    send(activeChat().id, text('一'));
    await idle();
    const b = newChat();
    setDraft(b, { text: '写了一半' });
    await vi.waitFor(() => expect(kv.get('certain.agentDrafts.v1')).toEqual({ [b]: '写了一半' }));
    resetChatsForTest();
    await loadChats();
    expect(chatList()).toHaveLength(3);
    expect(activeChat().id).toBe(b);
    expect(draftOf(b).text).toBe('写了一半');
  });

  it('a branch holds the messages up to there, and no proposal that could be accepted twice', async () => {
    kv.set('certain.agentChat.v1', [
      { role: 'user', content: '一', at: 1 },
      { role: 'assistant', content: '提议', at: 2, ops: [{ kind: 'remember', text: 'x' }], opsStatus: null },
      { role: 'user', content: '二', at: 3 },
    ]);
    await loadChats();
    const from = activeChat().id;
    forkChat(from, 1);
    expect(activeChat().id).not.toBe(from);
    expect(said()).toEqual(['一', '提议']);
    expect(messagesOf(activeChat().id)[1]!.opsStatus).toBe('rejected');
    expect(said(from)).toHaveLength(3);
  });
});

describe('replies', () => {
  it('sends what was queued once the reply is done', async () => {
    await loadChats();
    const go = held();
    const id = activeChat().id;
    send(id, text('一'));
    send(id, text('二'));
    expect(queueOf(id)).toHaveLength(1);
    await vi.waitFor(() => expect(go).toHaveLength(1));
    go[0]!('答一');
    await vi.waitFor(() => expect(go).toHaveLength(2));
    go[1]!('答二');
    await vi.waitFor(() => expect(said()).toEqual(['一', '答一', '二', '答二']));
  });

  it('stopping gives what was queued back to the composer', async () => {
    await loadChats();
    const go = held();
    const id = activeChat().id;
    setDraft(id, { text: '正在写' });
    send(id, text('一'));
    send(id, text('二'));
    await vi.waitFor(() => expect(go).toHaveLength(1));
    stopReply(id);
    await idle();
    expect(said()).toEqual(['一', '(stopped)']);
    expect(draftOf(id).text).toBe('正在写\n\n二');
  });

  it('shows a failure, never sends it to the model, and can try again', async () => {
    await loadChats();
    answer = async () => {
      throw new Error('402');
    };
    const id = activeChat().id;
    send(id, text('一'));
    await idle();
    expect(messagesOf(id)[1]!.error).toBeTruthy();
    answer = async () => ({ text: '好了' });
    retry(id);
    await idle();
    expect(said()).toEqual(['一', '好了']);
    expect(asked.at(-1)!.filter((m) => m.role !== 'system')).toHaveLength(1);
  });

  it('editing a message answers from there', async () => {
    await loadChats();
    const id = activeChat().id;
    for (const x of ['一', '二']) {
      send(id, text(x));
      await idle();
    }
    resend(id, 0, '改');
    await idle();
    expect(said()).toEqual(['改', expect.stringContaining('改')]);
  });

  it('a summary does not bring back what editing removed', async () => {
    kv.set('certain.agentChat.v1', Array.from({ length: 10 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `m${i}`, at: i + 1 })));
    kv.set('certain.agentSummary.v1', { summary: '早先的内容', count: 6 });
    await loadChats();
    resend(activeChat().id, 2, '改');
    await idle();
    expect(asked[0]![0]!.content).not.toContain('早先的内容');
    expect(asked[0]!.filter((m) => m.role !== 'system')).toHaveLength(3);
  });

  it('keeps what was said and done on the way as steps', async () => {
    await loadChats();
    answer = async (o) => {
      o.onStreamReset?.();
      o.onStreamDelta?.('先看一看。');
      await o.callTool({ id: '1', name: 'create_task', arguments: { title: '写周报', why: 'x' } });
      o.onStreamReset?.();
      o.onStreamDelta?.('已提议。');
      return { text: '已提议。', model: 'claude-opus' };
    };
    send(activeChat().id, text('建任务'));
    await idle();
    const m = messagesOf(activeChat().id)[1]!;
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
    send(activeChat().id, { ...text('没有提到'), mentions: [{ id: 't1', title: '周报' }] });
    expect(messagesOf(activeChat().id)[0]!.mentions).toBeUndefined();
    await idle();
  });

  it('reads damaged messages without failing', () => {
    expect(readTranscript([null, 3, { role: 'tool', content: 'x' }, { role: 'user' }, { role: 'assistant', content: 'ok', ops: 'no', replies: 5, tokens: { total: 'x' } }])).toEqual([
      { role: 'assistant', content: 'ok' },
    ]);
  });
});
