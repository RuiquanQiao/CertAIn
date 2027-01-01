import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AIProvider } from '@/lib/ai/provider';
import type { Task } from '@/types/domain';

const kv = vi.hoisted(() => new Map<string, unknown>());
const db = vi.hoisted(() => ({ tasks: [] as any[], links: [] as any[] }));
vi.mock('@/db', () => ({ store: {
  listTasks: async () => db.tasks,
  createTask: async (t: object) => (db.tasks.push({ id: `n${db.tasks.length}`, ...t }), db.tasks.at(-1)),
  createRelation: async (r: object) => void db.links.push(r),
  getKV: async (k: string) => kv.get(k), setKV: async (k: string, v: unknown) => void kv.set(k, v) } }));
const { attend, callOff, drawUp, MOST, placesToGo, readEngagements, resetAgendaForTest, taskOf, theAgenda } = await import('./agenda');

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
      x({ kind: 'visit', url: 'https://a.example/' }), x({ kind: 'visit', url: 'https://made.up/' }), x({ kind: 'inspect', task: 't' }),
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
    const o = { provider, day: now, tasks: [task('t')], picks: [], sources: [], received: [], memory: '', rules: [], language: 'zh' as const, now };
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
  it('each is a step of a task: one that is there, or one made for the whole stretch', async () => {
    db.tasks = [task('goal'), task('t')];
    db.links = [];
    const stage = { title: '认识八位研究员', doneWhen: '能说出代表工作', minutes: 240, under: 'goal' };
    const x = { kind: 'visit', question: '?', minutes: 15, url: 'https://s.example/' };
    const provider = { chat: async () => ({ content: JSON.stringify({ items: [{ ...x, title: '甲', stage }, { ...x, title: '乙', stage }, { ...x, title: '丙', task: 't' }] }) }) } as unknown as AIProvider;
    const o = { provider, day: now, tasks: db.tasks as Task[], picks: [], sources: [source('S', 'https://s.example/')], received: [], memory: '', rules: [], language: 'zh' as const, now };
    await drawUp(o);
    expect(db.tasks).toHaveLength(2); // waits for the user
    const [a, b] = theAgenda().items;
    expect(await Promise.all([taskOf(a!.id), taskOf(b!.id)])).toEqual(['n2', 'n2']);
    expect(db.tasks[2]).toMatchObject({ title: stage.title, doneWhen: stage.doneWhen, estimateMinutes: 240 });
    expect(db.links).toEqual([{ fromTaskId: 'goal', toTaskId: 'n2', type: 'contains' }]);
    expect(theAgenda().items.map((e) => e.task)).toEqual(['n2', 'n2', 't']);
    // The next day's goes on with the same one; where the user lets it, at once.
    await drawUp({ ...o, day: now + DAY, auto: true });
    expect(db.tasks).toHaveLength(3);
    expect(theAgenda().items.map((e) => e.task)).toEqual(['n2', 'n2', 't']);
  });
});
