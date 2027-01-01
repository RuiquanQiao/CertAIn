import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AIProvider } from '@/lib/ai/provider';
import type { Task } from '@/types/domain';

const kv = vi.hoisted(() => new Map<string, unknown>());
const db = vi.hoisted(() => ({ tasks: [] as any[] }));
vi.mock('@/db', () => ({ store: {
  getTask: async (id: string) => db.tasks.find((t) => t.id === id),
  updateTask: async (id: string, patch: object) => void Object.assign(db.tasks.find((t) => t.id === id), patch),
  getKV: async (k: string) => kv.get(k), setKV: async (k: string, v: unknown) => void kv.set(k, v) } }));
const { arrange, attend, callOff, drawUp, MOST, placesToGo, readEngagements, resetAgendaForTest, theAgenda } = await import('./agenda');

const DAY = 86_400_000;
const now = 1000 * DAY;
const task = (id: string) => ({ id, title: id, status: 'todo', createdAt: 1, updatedAt: 1 }) as unknown as Task;
const source = (name: string, url: string) => ({ id: name, name, url }) as never;
const got = (url: string, at: number) => ({ url, title: url, from: 'x', foundAt: at }) as never;

describe('engagements', () => {
  beforeEach(() => (kv.clear(), resetAgendaForTest()));
  it('only somewhere that was offered, and something of one\'s own to look at', () => {
    const may = { urls: new Map([['https://a.example/', 'A']]), tasks: new Set(['t']) };
    const x = (o: object) => ({ title: 'x', question: 'y', minutes: 15, ...o });
    const out = readEngagements([
      x({ kind: 'visit', url: 'https://a.example/', task: 't' }), x({ kind: 'visit', url: 'https://a.example/' }), x({ kind: 'visit', url: 'https://made.up/', task: 't' }), x({ kind: 'inspect', task: 't' }),
      x({ kind: 'decide' }), x({ kind: 'party' }), x({ kind: 'report', url: 'https://a.example/', question: '' }),
    ], may);
    expect(out.map((e) => e.kind)).toEqual(['visit', 'inspect']);
    expect(readEngagements(Array.from({ length: 9 }, () => x({ kind: 'inspect', task: 't' })), may)).toHaveLength(MOST);
  });
  it('the places: what came in this week, and the home of each source; never one\'s own network', () => {
    const m = placesToGo({ now, sources: [source('S', 'https://s.example/feed.xml'), source('home', 'http://192.168.1.2/')], received: [got('https://a.example/1', now - DAY), got('https://a.example/old', now - 9 * DAY)] });
    expect([...m.keys()]).toEqual(['https://a.example/1', 'https://s.example/']);
  });
  it('drawn up once a day, the whole of it replaced by the next', async () => {
    let asked = 0;
    const provider = { chat: async () => (asked++, { content: JSON.stringify({ items: [{ kind: 'inspect', title: `第 ${asked} 次`, question: '?', minutes: 10, task: 't' }] }) }) } as unknown as AIProvider;
    const o = { provider, day: now, tasks: [task('t')], picks: [task('t')], sources: [], received: [], memory: '', rules: [], language: 'zh' as const, now };
    expect(await drawUp(o)).toBe(true);
    await attend(theAgenda().items[0]!.id, true, now);
    expect(theAgenda().items[0]!.doneAt).toBe(now);
    await callOff(theAgenda().items[0]!.id);
    // Called off is called off: it is not filled up again.
    expect(await drawUp(o)).toBe(false);
    expect(asked).toBe(1);
    expect(await drawUp({ ...o, day: now + DAY })).toBe(true);
    expect(theAgenda().items.map((x) => x.title)).toEqual(['第 2 次']);
  });
  it('each is a step of something on today\'s list: nothing there, nothing arranged', async () => {
    let asked = 0;
    const x = { kind: 'visit', question: '?', minutes: 15, url: 'https://s.example/' };
    const provider = { chat: async () => (asked++, { content: JSON.stringify({ items: [{ ...x, title: '甲', task: 't' }, { ...x, title: '乙', task: 'later' }, { ...x, title: '丙', stage: { title: '新任务', doneWhen: '…' } }] }) }) } as unknown as AIProvider;
    const o = { provider, day: now, tasks: [task('t'), task('later')], picks: [] as Task[], sources: [source('S', 'https://s.example/')], received: [], memory: '', rules: [], language: 'zh' as const, now };
    expect(await drawUp(o)).toBe(false);
    expect(asked).toBe(0);
    expect(await drawUp({ ...o, picks: [task('t')] })).toBe(true);
    expect(theAgenda().items.map((e) => [e.title, e.task])).toEqual([['甲', 't']]);
  });
  it('a day whose engagements belonged to no task is drawn up again', async () => {
    kv.set('certain.agenda.v1', { day: now, items: [{ id: 'o', kind: 'visit', title: '旧', question: '?', minutes: 10 }] });
    const provider = { chat: async () => ({ content: JSON.stringify({ items: [{ kind: 'inspect', title: '新', question: '?', minutes: 10, task: 't' }] }) }) } as unknown as AIProvider;
    expect(await drawUp({ provider, day: now, tasks: [task('t')], picks: [task('t')], sources: [], received: [], memory: '', rules: [], language: 'zh', now })).toBe(true);
    expect(theAgenda().items.map((x) => x.title)).toEqual(['新']);
  });
  it('one asked for brings its task onto today\'s list; for no task there is none', async () => {
    db.tasks = [task('t')];
    const x = { kind: 'decide', title: '定下封面', question: '用哪一张？', minutes: 10 };
    expect(await arrange(now, { ...x, task: 't' })).toMatchObject({ task: 't' });
    expect(db.tasks[0].plannedFor).toMatchObject([{ day: now }]);
    expect(await arrange(now, x)).toBeUndefined();
    expect(theAgenda().items).toHaveLength(1);
  });
});
