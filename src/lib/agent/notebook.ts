import { useSyncExternalStore } from 'react';
import { store } from '@/db';
import { localDateString } from '@/lib/calendarDays';

/**
 * The assistant's own notebook (docs/ai-agent.md 2.15): what it has promised to
 * do, what it is waiting for, what it means to come back to.
 *
 * Kept apart from the user's tasks on purpose. A task is something the user has
 * to do, and only enters the library with their consent; an entry here is the
 * assistant's own business, so it writes and crosses out as it likes. The two
 * meet at `taskId`: an entry about a task is shown with that task, and an entry
 * can be turned into one.
 */
export interface NotebookEntry {
  id: string;
  text: string;
  createdAt: number;
  /** When it wants to be reminded; without one it is only kept in mind. */
  due?: number;
  /** Comes back this many days after being dealt with. */
  everyDays?: number;
  taskId?: string;
  doneAt?: number;
  /** How it ended. */
  result?: string;
  /** Waking up for it did not work: not again before this. */
  retryAt?: number;
}

const KEY = 'certain.notebook.v1';
const DAY = 86_400_000;
/** Those dealt with that are kept to look back on. */
const KEEP_DONE = 300;

let entries: NotebookEntry[] = [];
let ready = false;
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));

export const theNotes = () => entries;
export const useNotebook = () => useSyncExternalStore(subscribe, theNotes);

const text = (v: unknown, n: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '');
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
function read(raw: unknown): NotebookEntry[] {
  return (Array.isArray(raw) ? (raw as Partial<NotebookEntry>[]) : []).flatMap((x) => {
    const words = text(x?.text, 500);
    if (!words || typeof x.id !== 'string') return [];
    const e: NotebookEntry = {
      id: x.id, text: words, createdAt: num(x.createdAt) ?? 0, due: num(x.due), everyDays: num(x.everyDays),
      taskId: typeof x.taskId === 'string' ? x.taskId : undefined, doneAt: num(x.doneAt), result: text(x.result, 300) || undefined, retryAt: num(x.retryAt),
    };
    return [Object.fromEntries(Object.entries(e).filter(([, v]) => v !== undefined)) as unknown as NotebookEntry];
  });
}

let loading: Promise<void> | null = null;
export function loadNotebook(): Promise<void> {
  loading ??= store.getKV(KEY).then((raw) => {
    entries = read(raw);
    ready = true;
    for (const l of listeners) l();
  });
  // Not read: nothing may be written over it.
  loading.catch(() => (loading = null));
  return loading;
}
async function save(next: NotebookEntry[]): Promise<void> {
  if (!ready) throw new Error('the notebook has not been read');
  const done = next.filter((e) => e.doneAt).sort((a, b) => b.doneAt! - a.doneAt!);
  const old = new Set(done.slice(KEEP_DONE).map((e) => e.id));
  entries = next.filter((e) => !old.has(e.id));
  for (const l of listeners) l();
  await store.setKV(KEY, entries);
}

export type NotePatch = { [K in 'text' | 'due' | 'everyDays' | 'taskId' | 'retryAt']?: NotebookEntry[K] | null };
const applied = (e: NotebookEntry, p: NotePatch): NotebookEntry => {
  const out = { ...e } as Record<string, unknown>;
  for (const [k, v] of Object.entries(p)) {
    if (v === undefined) continue;
    if (v === null || v === '') delete out[k];
    else out[k] = k === 'text' ? text(v, 500) : v;
  }
  return (out.text ? out : { ...out, text: e.text }) as unknown as NotebookEntry;
};

/** Written down again in the same words, it stays one entry. */
export async function addNote(p: NotePatch & { text: string }, now = Date.now()): Promise<NotebookEntry | null> {
  await loadNotebook();
  const words = text(p.text, 500);
  if (!words) return null;
  const had = entries.find((e) => !e.doneAt && e.text === words);
  const e = applied(had ?? { id: crypto.randomUUID().slice(0, 8), text: words, createdAt: now }, p);
  await save(had ? entries.map((x) => (x === had ? e : x)) : [...entries, e]);
  return e;
}
export async function editNote(id: string, p: NotePatch): Promise<NotebookEntry | null> {
  await loadNotebook();
  const was = entries.find((e) => e.id === id);
  if (!was) return null;
  // Another day for it is a fresh start.
  const e = applied(was, p.due === undefined ? p : { retryAt: null, ...p });
  await save(entries.map((x) => (x.id === id ? e : x)));
  return e;
}
/** Dealt with. One that repeats is written down again for its next day. */
export async function closeNote(id: string, result?: string, now = Date.now()): Promise<NotebookEntry | null> {
  await loadNotebook();
  const was = entries.find((e) => e.id === id && !e.doneAt);
  if (!was) return null;
  const { retryAt: _r, everyDays, ...rest } = was;
  const done: NotebookEntry = { ...rest, doneAt: now, ...(text(result, 300) ? { result: text(result, 300) } : {}) };
  let next: NotebookEntry[] = [];
  if (everyDays && was.due) {
    let due = was.due;
    while (due <= now) due += everyDays * DAY;
    next = [{ ...rest, id: crypto.randomUUID().slice(0, 8), createdAt: now, due, everyDays }];
  }
  await save([...entries.map((x) => (x.id === id ? done : x)), ...next]);
  return done;
}
export async function reopenNote(id: string): Promise<void> {
  await loadNotebook();
  await save(entries.map((x) => {
    if (x.id !== id) return x;
    const { doneAt: _d, result: _r, due: _due, ...rest } = x;
    return rest;
  }));
}
export async function dropNote(id: string): Promise<void> {
  await loadNotebook();
  await save(entries.filter((x) => x.id !== id));
}

/** What has come due. */
export const dueNotes = (now: number): NotebookEntry[] =>
  entries.filter((e) => !e.doneAt && e.due !== undefined && e.due <= now && !(e.retryAt && e.retryAt > now)).sort((a, b) => a.due! - b.due!);

/** Entries about a task that is finished or gone are over, unless they are to
 *  come back to it later. Those without a date only: a date was meant. */
export async function closeFinished(over: (taskId: string) => boolean, now = Date.now()): Promise<void> {
  await loadNotebook();
  const gone = entries.filter((e) => !e.doneAt && e.taskId && e.due === undefined && over(e.taskId));
  if (gone.length) await save(entries.map((e) => (gone.includes(e) ? { ...e, doneAt: now } : e)));
}

const hhmm = (ms: number) => {
  const d = new Date(ms);
  return `${localDateString(ms)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
export const noteLine = (e: NotebookEntry, titleOf: (id: string) => string | undefined): string =>
  `[${e.id}] ${e.text}${e.due ? `；提醒 ${hhmm(e.due)}` : ''}${e.everyDays ? `，每 ${e.everyDays} 天一次` : ''}${e.taskId && titleOf(e.taskId) ? `；关于任务「${titleOf(e.taskId)}」id=${e.taskId}` : ''}`;

const SHOWN = 40;
/** For the assistant, each turn: what it has in hand, and what it has settled lately. */
export function notebookNote(all: NotebookEntry[], now: number, titleOf: (id: string) => string | undefined): string {
  const inHand = all.filter((e) => !e.doneAt).sort((a, b) => (a.due ?? Infinity) - (b.due ?? Infinity) || b.createdAt - a.createdAt);
  const done = all.filter((e) => e.doneAt && now - e.doneAt < 7 * DAY).sort((a, b) => b.doneAt! - a.doneAt!).slice(0, 8);
  return [
    '=== 你的记事本（notebook 工具） ===',
    ...(inHand.length ? inHand.slice(0, SHOWN).map((e) => `- ${noteLine(e, titleOf)}`) : ['（目前没有未了的记事）']),
    ...(inHand.length > SHOWN ? [`……另有 ${inHand.length - SHOWN} 条`] : []),
    ...(done.length ? ['近七天已了结：', ...done.map((e) => `- ${localDateString(e.doneAt!)} ${e.text}${e.result ? `：${e.result}` : ''}`)] : []),
  ].join('\n');
}

/** Only for tests. */
export const resetNotebookForTest = () => {
  entries = [];
  ready = false;
  loading = null;
};
