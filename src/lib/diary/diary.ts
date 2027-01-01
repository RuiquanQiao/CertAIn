import { useSyncExternalStore } from 'react';
import { nanoid } from 'nanoid';
import { store } from '@/db';
import { importKey, isKeyOf, makeLock, openLock, seal, unseal, type Lock, type Sealed } from './crypto';
import { keepKey, keyByPresence, keyWithoutAsking, methodHere, presenceKind, type Method, type PresenceKind } from './presence';
import type { Chronicle } from './chronicle';

/**
 * The diary (docs/ai-agent.md 7). Rows of the library's key-value table, one
 * per entry, so no table was added and a git history shows which entries changed:
 *
 *   diary:lock            the password's lock, and whether it covers the whole diary
 *   diary:e:<id>          an entry
 *   diary:chronicle       what the AI made of them; can always be made again
 *   diary:draft[:sealed]  what is being written
 *
 * Nothing is sealed until the user asks: one entry, or the whole diary. What is
 * sealed is unreadable in the library folder, its git history and any export.
 */
export interface DiaryEntry {
  id: string;
  /** When it was said, which is not when it happened. */
  at: number;
  text: string;
  editedAt?: number;
  /** Sealed by itself, whether or not the whole diary is. */
  locked?: true;
}
/** `at` stays readable beside an entry sealed by itself, so that it keeps its
 *  place in the list; not when the whole diary is sealed. */
type Row = { c: Sealed; at?: number } | { p: unknown };
type DiaryLock = Lock & { all?: boolean };
export interface DiaryState {
  phase: 'loading' | 'locked' | 'open';
  /** A password was set. */
  hasLock: boolean;
  /** The whole diary is sealed. */
  all: boolean;
  /** Sealed things can be read and written. */
  unlocked: boolean;
  method: Method;
  presence: PresenceKind | null;
  /** Newest first. */
  entries: DiaryEntry[];
  /** Sealed entries that stay closed for now. */
  closed: { id: string; at?: number }[];
  /** Rows that would not open: damaged, or changed from outside. */
  unreadable: number;
  chronicle: Chronicle | null;
  chronicleClosed: boolean;
}
const LOCK = 'diary:lock';
const ENTRY = 'diary:e:';
const CHRONICLE = 'diary:chronicle';
const DRAFT = 'diary:draft';
const DRAFT_SEALED = 'diary:draft:sealed';

let state: DiaryState = {
  phase: 'loading', hasLock: false, all: false, unlocked: false, method: 'password', presence: null,
  entries: [], closed: [], unreadable: 0, chronicle: null, chronicleClosed: false,
};
let raw: Uint8Array<ArrayBuffer> | null = null;
let key: CryptoKey | null = null;
const listeners = new Set<() => void>();
const set = (patch: Partial<DiaryState>) => {
  state = { ...state, ...patch };
  for (const l of listeners) l();
};
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => void listeners.delete(cb);
};
export const diaryState = () => state;
export const useDiary = (): DiaryState => useSyncExternalStore(subscribe, () => state);

const byTime = <T extends { at?: number }>(a: T, b: T) => (b.at ?? 0) - (a.at ?? 0);
async function wrap(row: string, value: unknown, sealed: boolean, at?: number): Promise<Row> {
  if (!sealed) return { p: value };
  if (!key) throw new Error('the diary is locked');
  return { c: await seal(key, value, row), ...(at === undefined ? {} : { at }) };
}
const read = async <T>(row: string, v: Row): Promise<T> => ('p' in v ? (v.p as T) : unseal<T>(key!, v.c, row));

/** What the chronicle tells of a sealed entry is sealed with it. */
const sealsChronicle = (c: Chronicle) => state.all || state.closed.length > 0 && state.closed.some((e) => e.id in c.read) || state.entries.some((e) => e.locked && e.id in c.read);

async function load(): Promise<void> {
  const entries: DiaryEntry[] = [];
  const closed: DiaryState['closed'] = [];
  let unreadable = 0;
  for (const r of await store.listKV(ENTRY)) {
    const v = r.value as Row;
    if ('c' in v && !key) closed.push({ id: r.key.slice(ENTRY.length), ...(v.at === undefined ? {} : { at: v.at }) });
    else await read<DiaryEntry>(r.key, v).then((e) => entries.push(e), () => unreadable++);
  }
  const c = await store.getKV<Row>(CHRONICLE);
  const chronicleClosed = !!c && 'c' in c && !key;
  const chronicle = c && !chronicleClosed ? await read<Chronicle>(CHRONICLE, c).catch(() => null) : null;
  set({ phase: 'open', unlocked: key !== null, entries: entries.sort(byTime), closed: closed.sort(byTime), unreadable, chronicle, chronicleClosed });
}

const readLock = async (): Promise<DiaryLock | null> => {
  const lock = await store.getKV<DiaryLock | { open: true }>(LOCK);
  return lock && !('open' in lock) ? lock : null;
};
let started: Promise<void> | undefined;
/** Once per start. */
export const startDiary = (): Promise<void> =>
  (started ??= (async () => {
    set({ presence: await presenceKind() });
    const lock = await readLock();
    if (!lock) return load();
    // Locks made before a single entry could be sealed cover everything.
    set({ hasLock: true, all: lock.all !== false, method: await methodHere() });
    if (state.method === 'auto') {
      const kept = await keyWithoutAsking();
      if (kept && (await isKeyOf(lock, kept))) return openWith(kept);
      set({ method: 'password' });
    }
    if (state.all) set({ phase: 'locked' });
    else await load();
  })());
async function openWith(k: Uint8Array<ArrayBuffer>): Promise<void> {
  raw = k;
  key = await importKey(k);
  await load();
}

/** `false`: not the password. */
export async function unlock(password: string): Promise<boolean> {
  const lock = await readLock();
  const got = lock && (await openLock(lock, password));
  if (!got) return false;
  await openWith(got);
  return true;
}
/** Throws a PresenceError when the user called it off, or it does not work here any more. */
export async function unlockBySystem(reason: string): Promise<void> {
  const got = await keyByPresence(reason);
  const lock = await readLock();
  if (!lock || !(await isKeyOf(lock, got))) throw new Error('another diary');
  await openWith(got);
}
export async function lockDiary(): Promise<void> {
  await flushDraft();
  raw = null;
  key = null;
  set({ unlocked: false, entries: [], closed: [], chronicle: null, chronicleClosed: false, unreadable: 0 });
  if (state.all) set({ phase: 'locked' });
  else await load();
}

/** Set the first password, or another one. Seals nothing by itself. */
export async function setPassword(password: string): Promise<void> {
  if (state.hasLock && !raw) throw new Error('the diary is locked');
  const made = await makeLock(password, raw ?? undefined);
  await store.setKV<DiaryLock>(LOCK, { ...made.lock, all: state.all });
  raw = made.raw;
  key = await importKey(raw);
  set({ hasLock: true, unlocked: true });
}
export const passwordFits = async (password: string): Promise<boolean> => {
  const lock = await readLock();
  return !!lock && (await openLock(lock, password)) !== null;
};
export async function setMethod(method: Method, reason: string): Promise<void> {
  if (!raw) throw new Error('the diary is locked');
  await keepKey(method, raw, reason);
  set({ method });
}

/** Seal the whole diary, or only what is sealed by itself. An interruption
 *  leaves rows of both kinds, and both are read. */
export async function sealAll(on: boolean): Promise<void> {
  const lock = await readLock();
  if (!lock || !key) throw new Error('the diary is locked');
  await flushDraft();
  if (on) await store.setKV<DiaryLock>(LOCK, { ...lock, all: true });
  set({ all: on });
  for (const e of state.entries) await write(e);
  if (state.chronicle) await writeChronicle(state.chronicle);
  const draft = await store.getKV<Row>(DRAFT);
  if (draft) await store.setKV(DRAFT, await wrap(DRAFT, await read(DRAFT, draft), on));
  if (!on) await store.setKV<DiaryLock>(LOCK, { ...lock, all: false });
}
export async function sealEntry(id: string, on: boolean): Promise<void> {
  const e = state.entries.find((x) => x.id === id);
  if (!e || !key) throw new Error('the diary is locked');
  const { locked: _, ...rest } = e;
  await put(on ? { ...rest, locked: true } : rest);
  if (state.chronicle) await writeChronicle(state.chronicle);
}

const write = async (e: DiaryEntry) => {
  const sealed = state.all || !!e.locked;
  await store.setKV(ENTRY + e.id, await wrap(ENTRY + e.id, e, sealed, state.all ? undefined : e.at));
};
const put = async (e: DiaryEntry) => {
  await write(e);
  set({ entries: [e, ...state.entries.filter((x) => x.id !== e.id)].sort(byTime) });
};
const writeChronicle = async (c: Chronicle) => store.setKV(CHRONICLE, await wrap(CHRONICLE, c, sealsChronicle(c)));
export const diaryOpen = () => state.phase === 'open' && !(state.all && !key);
const mustBeOpen = () => {
  if (!diaryOpen()) throw new Error('the diary is locked');
};
export async function addEntry(text: string, locked = false, at = Date.now()): Promise<string | undefined> {
  mustBeOpen();
  if (!text.trim()) return undefined;
  const id = nanoid();
  await put({ id, at, text: text.trim(), ...(locked ? { locked: true as const } : {}) });
  return id;
}
export async function editEntry(id: string, text: string): Promise<void> {
  mustBeOpen();
  const e = state.entries.find((x) => x.id === id);
  if (e && text.trim() && text.trim() !== e.text) await put({ ...e, text: text.trim(), editedAt: Date.now() });
}
export async function removeEntry(id: string): Promise<void> {
  await store.setKV(ENTRY + id, undefined);
  set({ entries: state.entries.filter((e) => e.id !== id) });
}
export async function saveChronicle(chronicle: Chronicle): Promise<void> {
  mustBeOpen();
  await writeChronicle(chronicle);
  set({ chronicle });
}

/** What is being written, kept half a second after the last key. One that is
 *  to be sealed never touches the disk readable. */
let waiting: { text: string; locked: boolean } | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
export function keepDraft(text: string, locked: boolean): void {
  waiting = { text, locked };
  clearTimeout(timer);
  timer = setTimeout(() => void flushDraft(), 500);
}
export async function flushDraft(): Promise<void> {
  clearTimeout(timer);
  const d = waiting;
  waiting = null;
  if (!d || state.phase !== 'open' || ((d.locked || state.all) && !key)) return;
  const row = d.locked && !state.all ? DRAFT_SEALED : DRAFT;
  await store.setKV(row, d.text ? await wrap(row, d.text, d.locked || state.all) : undefined);
  // A sealed draft from before stays where it is while it cannot be read.
  if (row === DRAFT_SEALED || key) await store.setKV(row === DRAFT ? DRAFT_SEALED : DRAFT, undefined);
}
export async function readDraft(): Promise<{ text: string; locked: boolean }> {
  const sealed = await store.getKV<Row>(DRAFT_SEALED);
  if (sealed && key) {
    const text = await read<string>(DRAFT_SEALED, sealed).catch(() => '');
    if (text) return { text, locked: true };
  }
  const plain = await store.getKV<Row>(DRAFT);
  const text = plain && ('p' in plain || key) ? await read<string>(DRAFT, plain).catch(() => '') : '';
  return { text, locked: false };
}
