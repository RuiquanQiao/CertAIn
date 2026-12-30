import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AIProvider } from '@/lib/ai/provider';

// The library's key-value table: exactly what reaches the folder and its git history.
const rows = vi.hoisted(() => new Map<string, unknown>());
const secrets = vi.hoisted(() => new Map<string, string>());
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
const onDisk = () => JSON.stringify([...rows]);
/** The app started again: nothing in memory. */
const start = async () => {
  vi.resetModules();
  const m = await import('./diary');
  await m.startDiary();
  return m;
};
const SECRET = '今天又没有登录 Vercel';
beforeEach(() => {
  rows.clear();
  secrets.clear();
});

describe('the diary', () => {
  it('holds nothing readable, opens with the password and with no other', async () => {
    const a = await start();
    expect(a.diaryState().phase).toBe('new');
    await a.setPassword('correct horse', false);
    await a.addEntry(SECRET);
    await a.saveDraft(`${SECRET}，草稿`);
    await a.saveChronicle({ at: 1, model: 'm', timeline: [], insights: [{ title: SECRET, seen: '', step: '', entries: [] }], read: {} });
    expect(onDisk()).not.toMatch(/Vercel|登录|草稿/);
    expect(secrets.size).toBe(0);

    const b = await start();
    expect(b.diaryState()).toMatchObject({ phase: 'locked', entries: [] });
    await expect(b.addEntry('x')).rejects.toThrow();
    expect(await b.unlock('wrong horse', false)).toBe(false);
    expect(b.diaryState().phase).toBe('locked');
    expect(await b.unlock('correct horse', true)).toBe(true);
    expect(b.diaryState().entries[0]!.text).toBe(SECRET);
    expect(await b.readDraft()).toContain('草稿');
    // Remembered here from now on, until it is locked by hand.
    const c = await start();
    expect(c.diaryState()).toMatchObject({ phase: 'open', remembered: true });
    await c.lockDiary();
    expect(c.diaryState()).toMatchObject({ phase: 'locked', entries: [], chronicle: null });
    expect((await start()).diaryState().phase).toBe('locked');
  });

  it('a password set later seals what was there; a changed one replaces the old', async () => {
    const a = await start();
    await a.openWithoutPassword();
    await a.addEntry(SECRET);
    expect(onDisk()).toContain('Vercel');
    await a.setPassword('first password', false);
    expect(onDisk()).not.toContain('Vercel');
    await a.setPassword('second password', false);
    const b = await start();
    expect(await b.unlock('first password', false)).toBe(false);
    expect(await b.unlock('second password', false)).toBe(true);
    expect(b.diaryState().entries).toHaveLength(1);
  });

  it('an altered or swapped row is reported, and costs no other entry', async () => {
    const a = await start();
    await a.setPassword('correct horse', false);
    for (const s of ['一', '二', '三']) await a.addEntry(s);
    const keys = [...rows.keys()].filter((k) => k.startsWith('diary:e:'));
    const [x, y] = [rows.get(keys[0]!), rows.get(keys[1]!)];
    rows.set(keys[0]!, y);
    rows.set(keys[1]!, x);
    const b = await start();
    await b.unlock('correct horse', false);
    expect(b.diaryState()).toMatchObject({ phase: 'open', unreadable: 2 });
    expect(b.diaryState().entries.map((e) => e.text)).toEqual(['三']);
    // Not thrown away either.
    expect([...rows.keys()].filter((k) => k.startsWith('diary:e:'))).toHaveLength(3);
  });

  it('takes each file from the phone once, by the time it was spoken', async () => {
    const files = [{ name: 'b.txt', modified: 2000, text: '后说的' }, { name: 'a.txt', modified: 1000, text: '先说的' }, { name: 'c.txt', modified: 3000, text: '  ' }];
    const a = await start();
    await a.setPassword('correct horse', true);
    expect((await Promise.all([a.receive(files), a.receive(files)])).sort()).toEqual([0, 2]);
    expect(a.diaryState().entries.map((e) => [e.at, e.text, e.from])).toEqual([[2000, '后说的', 'phone'], [1000, '先说的', 'phone']]);
    expect(onDisk()).not.toMatch(/a\.txt|先说的/);
    await a.removeEntry(a.diaryState().entries[0]!.id);
    const b = await start();
    expect(await b.receive(files)).toBe(0);
    await b.lockDiary();
    expect(await b.receive([{ name: 'd.txt', modified: 1, text: '锁着' }])).toBe(0);
  });

  it('an edit keeps the time it was first said', async () => {
    const a = await start();
    await a.openWithoutPassword();
    await a.addEntry('原话', 1000);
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
