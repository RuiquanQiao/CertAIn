import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AIProvider } from '@/lib/ai/provider';

// The library's key-value table: exactly what reaches the folder and its git history.
const rows = vi.hoisted(() => new Map<string, unknown>());
const secrets = vi.hoisted(() => new Map<string, string>());
// This computer's own storage.
const here = vi.hoisted(() => {
  const m = new Map<string, string>();
  const localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  Object.assign(globalThis, { localStorage, window: { localStorage } });
  return m;
});
// Windows Hello, stood in for: the same challenge gives the same answer, a new key pair another.
const hello = vi.hoisted(() => ({ pair: 0, answer: 'yes' as 'yes' | 'cancelled' | 'broken', asked: 0 }));
vi.mock('@tauri-apps/api/core', () => ({
  isTauri: () => true,
  invoke: async (cmd: string, a: { challenge: number[]; create: boolean }) => {
    if (cmd === 'presence_kind') return 'hello';
    hello.asked++;
    if (hello.answer !== 'yes') throw hello.answer;
    if (a.create) hello.pair++;
    if (!hello.pair) throw 'missing';
    return [...a.challenge, hello.pair];
  },
}));
vi.mock('@/db', () => ({
  store: {
    getKV: async (k: string) => structuredClone(rows.get(k)),
    setKV: async (k: string, v: unknown) => void (v === undefined ? rows.delete(k) : rows.set(k, structuredClone(v))),
    listKV: async (p: string) => [...rows].filter(([k]) => k.startsWith(p)).map(([key, value]) => ({ key, value })),
  },
}));
vi.mock('@/lib/ai/secrets', () => ({
  getSecret: async (k: string) => secrets.get(k) ?? '',
  setSecret: async (k: string, v: string) => void secrets.set(k, v),
  deleteSecret: async (k: string) => void secrets.delete(k),
}));
// Turning a password into a key is slow on purpose, and slower on a busy computer.
vi.setConfig({ testTimeout: 30_000 });
const onDisk = () => JSON.stringify([...rows]);
/** The app started again: nothing in memory. */
const start = async () => {
  vi.resetModules();
  const m = await import('./diary');
  await m.startDiary();
  return m;
};
const SECRET = '今天又没有登录 Vercel';
const PW = 'correct horse';
const chronicleOf = (title: string, ids: string[]) => ({ at: 1, model: 'm', timeline: [], insights: [{ title, seen: '', step: '', entries: [] }], read: Object.fromEntries(ids.map((id) => [id, 1])) });
beforeEach(() => {
  rows.clear();
  secrets.clear();
  here.clear();
  Object.assign(hello, { pair: 0, answer: 'yes', asked: 0 });
});

describe('the diary', () => {
  it('asks for nothing until something is to be sealed', async () => {
    const a = await start();
    expect(a.diaryState()).toMatchObject({ phase: 'open', hasLock: false, all: false });
    await a.addEntry('写着玩');
    const b = await start();
    expect(b.diaryState().entries.map((e) => e.text)).toEqual(['写着玩']);
    await expect(b.sealEntry(b.diaryState().entries[0]!.id, true)).rejects.toThrow();
  });

  it('the whole diary: nothing readable, open with the password and with no other', async () => {
    const a = await start();
    await a.addEntry(SECRET);
    a.keepDraft(`${SECRET}，草稿`, false);
    await a.flushDraft();
    await a.saveChronicle(chronicleOf(SECRET, []));
    expect(onDisk()).toContain('Vercel');
    await a.setPassword(PW);
    await a.sealAll(true);
    expect(onDisk()).not.toMatch(/Vercel|登录|草稿/);

    const b = await start();
    expect(b.diaryState()).toMatchObject({ phase: 'locked', entries: [], closed: [] });
    await expect(b.addEntry('x')).rejects.toThrow();
    expect(await b.unlock('wrong horse')).toBe(false);
    expect(b.diaryState().phase).toBe('locked');
    expect(await b.unlock(PW)).toBe(true);
    expect(b.diaryState().entries[0]!.text).toBe(SECRET);
    expect((await b.readDraft()).text).toContain('草稿');
    await b.lockDiary();
    expect(b.diaryState()).toMatchObject({ phase: 'locked', entries: [], chronicle: null });

    // And back: readable again without a password.
    await b.unlock(PW);
    await b.sealAll(false);
    const c = await start();
    expect(c.diaryState()).toMatchObject({ phase: 'open', all: false, closed: [] });
    expect(c.diaryState().entries[0]!.text).toBe(SECRET);
  });

  it('one entry by itself: the rest stays open, and what was made of it is sealed with it', async () => {
    const a = await start();
    await a.addEntry('平常的一天', false, 1000);
    await a.addEntry(SECRET, false, 2000);
    const [secret, plain] = a.diaryState().entries;
    await a.saveChronicle(chronicleOf('讲到 Vercel', [secret!.id, plain!.id]));
    await a.setPassword(PW);
    await a.sealEntry(secret!.id, true);
    expect(onDisk()).not.toContain('Vercel');
    expect(onDisk()).toContain('平常的一天');

    const b = await start();
    expect(b.diaryState()).toMatchObject({ phase: 'open', unlocked: false, closed: [{ id: secret!.id, at: 2000 }], chronicle: null, chronicleClosed: true });
    expect(b.diaryState().entries.map((e) => e.text)).toEqual(['平常的一天']);
    await b.addEntry('锁着也能写');
    await expect(b.addEntry('要加密', true)).rejects.toThrow();
    await b.unlock(PW);
    expect(b.diaryState().entries).toHaveLength(3);
    expect(b.diaryState().chronicleClosed).toBe(false);
    await b.editEntry(secret!.id, `${SECRET}！`);
    expect(onDisk()).not.toContain('Vercel');
    // The whole diary on and off again leaves it as it was.
    await b.sealAll(true);
    expect(onDisk()).not.toContain('平常的一天');
    await b.sealAll(false);
    expect(onDisk()).toContain('平常的一天');
    expect(onDisk()).not.toContain('Vercel');
    await b.sealEntry(secret!.id, false);
    expect(onDisk()).toContain('Vercel');
  });

  it('a draft to be sealed never reaches the disk readable, and is not lost behind the lock', async () => {
    const a = await start();
    await a.setPassword(PW);
    a.keepDraft(SECRET, true);
    await a.lockDiary();
    expect(onDisk()).not.toContain('Vercel');
    expect(await a.readDraft()).toEqual({ text: '', locked: false });
    a.keepDraft('别的', false);
    await a.flushDraft();
    await a.unlock(PW);
    expect(await a.readDraft()).toEqual({ text: SECRET, locked: true });
  });

  it('a new password replaces the old one, and the entries with it', async () => {
    const a = await start();
    await a.setPassword('first password');
    await a.sealAll(true);
    await a.addEntry(SECRET);
    await a.setPassword('second password');
    const b = await start();
    expect(await b.unlock('first password')).toBe(false);
    expect(await b.unlock('second password')).toBe(true);
    expect(b.diaryState().entries).toHaveLength(1);
  });

  it('Windows Hello opens it; called off or broken, the password still does', async () => {
    const a = await start();
    await a.addEntry(SECRET);
    await a.setPassword(PW);
    await a.sealAll(true);
    hello.answer = 'cancelled';
    await expect(a.setMethod('system', '')).rejects.toThrow('cancelled');
    expect(a.diaryState().method).toBe('password');
    hello.answer = 'yes';
    await a.setMethod('system', '');
    expect(secrets.size).toBe(0);
    expect(onDisk()).not.toContain('challenge'); // this computer's, not the library's

    const b = await start();
    expect(b.diaryState()).toMatchObject({ phase: 'locked', method: 'system', presence: 'hello' });
    expect(hello.asked).toBe(2); // starting asked nothing
    hello.answer = 'cancelled';
    await expect(b.unlockBySystem('')).rejects.toMatchObject({ code: 'cancelled' });
    hello.answer = 'yes';
    await b.unlockBySystem('');
    expect(b.diaryState().entries[0]!.text).toBe(SECRET);
    // A new password does not break it.
    await b.setPassword('another password');
    const c = await start();
    await c.unlockBySystem('');
    expect(c.diaryState().phase).toBe('open');
    // Hello was set up afresh in Windows: refused, and the password works.
    hello.pair++;
    const d = await start();
    await expect(d.unlockBySystem('')).rejects.toMatchObject({ code: 'failed' });
    expect(await d.unlock('another password')).toBe(true);
  });

  it('opens without asking where that was chosen, but never with another diary\'s key', async () => {
    const a = await start();
    await a.setPassword(PW);
    await a.sealAll(true);
    await a.addEntry(SECRET);
    await a.setMethod('auto', '');
    expect((await start()).diaryState()).toMatchObject({ phase: 'open', method: 'auto', unlocked: true });
    for (const k of secrets.keys()) secrets.set(k, btoa('x'.repeat(32)));
    expect((await start()).diaryState()).toMatchObject({ phase: 'locked', method: 'password' });
  });

  it('an altered or swapped row is reported, and costs no other entry', async () => {
    const a = await start();
    await a.setPassword(PW);
    await a.sealAll(true);
    for (const s of ['一', '二', '三']) await a.addEntry(s);
    const keys = [...rows.keys()].filter((k) => k.startsWith('diary:e:'));
    const [x, y] = [rows.get(keys[0]!), rows.get(keys[1]!)];
    rows.set(keys[0]!, y);
    rows.set(keys[1]!, x);
    const b = await start();
    await b.unlock(PW);
    expect(b.diaryState()).toMatchObject({ phase: 'open', unreadable: 2 });
    expect(b.diaryState().entries.map((e) => e.text)).toEqual(['三']);
    expect([...rows.keys()].filter((k) => k.startsWith('diary:e:'))).toHaveLength(3);
  });

  it('reads what the first version of the diary wrote', async () => {
    rows.set('diary:lock', { open: true });
    rows.set('diary:e:1', { p: { id: '1', at: 1, text: '旧的' } });
    expect((await start()).diaryState()).toMatchObject({ phase: 'open', hasLock: false });
    rows.clear();
    const a = await start();
    await a.setPassword(PW);
    await a.sealAll(true);
    const { all: _, check: __, ...old } = rows.get('diary:lock') as Record<string, unknown>;
    rows.set('diary:lock', old);
    const b = await start();
    expect(b.diaryState()).toMatchObject({ phase: 'locked', all: true });
    expect(await b.unlock(PW)).toBe(true);
  });

  it('an edit keeps the time it was first said', async () => {
    const a = await start();
    await a.addEntry('原话', false, 1000);
    const { id } = a.diaryState().entries[0]!;
    await a.editEntry(id, '原话');
    expect(a.diaryState().entries[0]!.editedAt).toBeUndefined();
    await a.editEntry(id, '改过');
    expect(a.diaryState().entries[0]).toMatchObject({ id, at: 1000, text: '改过', editedAt: expect.any(Number) });
  });
});

describe('the chronicle', () => {
  const entries = [1, 2, 3].map((n) => ({ id: `e${n}`, at: n * 1000, text: `第 ${n} 条` }));
  const answer = (o: unknown) => ({ describe: () => 'm', isAvailable: () => true, chat: vi.fn(async () => ({ content: `好的：\n${JSON.stringify(o)}\n`, toolCalls: [] })) }) as unknown as AIProvider & { chat: ReturnType<typeof vi.fn> };

  it('points back to entries, sorts by when it happened, and drops what has no ground', async () => {
    const { makeChronicle, unread } = await import('./chronicle');
    const ai = answer({
      timeline: [
        { when: '时间不明', title: '搬家', what: '', entries: [1] },
        { when: '2016 年', start: '2016', sure: false, basis: '初中', title: '初中', what: '', entries: [1, 1, 99] },
        { when: '2020 年', start: '2020-09', sure: true, title: '大学', what: '', entries: [3] },
        { when: '2021 年', start: '2021', sure: true, title: '编造的', what: '', entries: [42] },
      ],
      insights: [
        { title: '停在登录', seen: '两次', step: '登录 Vercel', entries: [1, 2] },
        { title: '只出现一次', seen: '一次', step: '做点什么', entries: [3] },
      ],
    });
    const c = await makeChronicle(ai, [...entries].reverse(), '完成 2 件', 9000);
    expect(c.timeline.map((h) => h.title)).toEqual(['大学', '初中', '搬家']);
    expect(c.timeline[1]!.entries).toEqual(['e1']);
    expect(c.insights.map((i) => [i.title, i.entries])).toEqual([['停在登录', ['e1', 'e2']]]);
    const sent = ai.chat.mock.calls[0]![0].messages[1].content as string;
    expect(sent).toMatch(/完成 2 件[\s\S]*#1 [\s\S]*第 1 条[\s\S]*#3 [\s\S]*第 3 条/);
    // Changed, new and removed entries all make it out of date.
    expect(unread(entries, c)).toBe(0);
    expect(unread([{ ...entries[0]!, editedAt: 5000 }, entries[1]!], c)).toBe(2);
  });

  it('one entry is enough when it is the only thing said', async () => {
    const { makeChronicle } = await import('./chronicle');
    const c = await makeChronicle(answer({ timeline: [], insights: [{ title: '你说不想活了', seen: '…', step: '打给信任的人', entries: [2] }] }), entries, '');
    expect(c.insights).toHaveLength(1);
  });

  it('refuses an answer it cannot read, so the last one stands', async () => {
    const { makeChronicle } = await import('./chronicle');
    await expect(makeChronicle(answer({ text: '抱歉' }), entries, '')).rejects.toThrow();
  });

  it('sends the newest entries when not all fit', async () => {
    const { chosen } = await import('./chronicle');
    expect(chosen(entries, 70).map((e) => e.id)).toEqual(['e2', 'e3']);
  });
});
