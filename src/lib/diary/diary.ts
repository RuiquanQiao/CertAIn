import { useSyncExternalStore } from 'react';
import { nanoid } from 'nanoid';
import { store } from '@/db';
import { deleteSecret, getSecret, setSecret } from '@/lib/ai/secrets';
import { activeLibrary } from '@/lib/library/registry';
import type { InboxFile } from '@/lib/library/native';
import { fromB64, importKey, makeLock, openLock, seal, toB64, unseal, type Lock, type Sealed } from './crypto';
import type { Chronicle } from './chronicle';

/**
 * The diary (docs/ai-agent.md 2.13). Rows of the library's key-value table, one per
 * entry, so no table was added and a git history shows which entries changed:
 *
 *   diary:lock        the password's lock; `{ open: true }` when there is none
 *   diary:e:<id>      an entry
 *   diary:chronicle   what the AI made of them; can always be made again
 *   diary:taken       files already received from the phone
 *   diary:draft       what is being written
 *
 * With a password every row but the first is sealed: the library folder, its
 * git history and an exported file hold nothing readable.
 */
export interface DiaryEntry {
  id: string;
  /** When it was said, which is not when it happened. */
  at: number;
  text: string;
  editedAt?: number;
  from?: 'phone';
}
type Row = { c: Sealed } | { p: unknown };
export type DiaryLock = Lock | { open: true };
export interface DiaryState {
  /** `new`: neither a password nor the choice to go without one. */
  phase: 'loading' | 'new' | 'locked' | 'open';
  protected: boolean;
  /** This computer opens it without asking. */
  remembered: boolean;
  /** Newest first. */
  entries: DiaryEntry[];
  /** Rows that would not open: damaged, or changed from outside. */
  unreadable: number;
  chronicle: Chronicle | null;
}
const LOCK = 'diary:lock';
const ENTRY = 'diary:e:';
const CHRONICLE = 'diary:chronicle';
const TAKEN = 'diary:taken';
const DRAFT = 'diary:draft';

const EMPTY: DiaryState = { phase: 'loading', protected: false, remembered: false, entries: [], unreadable: 0, chronicle: null };
let state = EMPTY;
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

/** Where this computer remembers the key: the system's credential store. */
const secretId = () => `diary-${[...new TextEncoder().encode(activeLibrary().id)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 48)}`;

const wrap = async (row: string, value: unknown): Promise<Row> => (key ? { c: await seal(key, value, row) } : { p: value });
async function read<T>(row: string, v: Row): Promise<T> {
  if ('p' in v) return v.p as T;
  if (!key) throw new Error('locked');
  return unseal<T>(key, v.c, row);
}
async function readOr<T>(row: string): Promise<T | undefined> {
  const v = await store.getKV<Row>(row);
  return v && (await read<T>(row, v).catch(() => undefined));
}

async function load(): Promise<void> {
  const rows = await store.listKV(ENTRY);
  const got = await Promise.all(rows.map((r) => read<DiaryEntry>(r.key, r.value as Row).catch(() => null)));
  const entries = got.filter((e): e is DiaryEntry => e !== null).sort((a, b) => b.at - a.at);
  set({ phase: 'open', entries, unreadable: got.length - entries.length, chronicle: (await readOr<Chronicle>(CHRONICLE)) ?? null });
}

let started: Promise<void> | undefined;
/** Once per start; opens by itself when nothing has to be asked. */
export const startDiary = (): Promise<void> =>
  (started ??= (async () => {
    const lock = await store.getKV<DiaryLock>(LOCK);
    if (!lock) return set({ phase: 'new' });
    if ('open' in lock) return load();
    set({ protected: true });
    const kept = await getSecret(secretId()).catch(() => '');
    if (!kept) return set({ phase: 'locked' });
    raw = fromB64(kept);
    key = await importKey(raw);
    set({ remembered: true });
    await load();
  })());

export async function openWithoutPassword(): Promise<void> {
  await store.setKV<DiaryLock>(LOCK, { open: true });
  await load();
}

/** Set the first password, or another one. What was written before is sealed
 *  too; a row that is still plain after an interruption reads all the same. */
export async function setPassword(password: string, remember: boolean): Promise<void> {
  const made = await makeLock(password, raw ?? undefined);
  await store.setKV<DiaryLock>(LOCK, made.lock);
  raw = made.raw;
  key = await importKey(raw);
  for (const r of [...(await store.listKV(ENTRY)), ...(await store.listKV(CHRONICLE)), ...(await store.listKV(TAKEN)), ...(await store.listKV(DRAFT))]) {
    const v = r.value as Row;
    if ('p' in v) await store.setKV(r.key, await wrap(r.key, v.p));
  }
  set({ protected: true });
  await rememberHere(remember);
  await load();
}
export const passwordFits = async (password: string): Promise<boolean> => {
  const lock = await store.getKV<DiaryLock>(LOCK);
  return !!lock && !('open' in lock) && (await openLock(lock, password)) !== null;
};
/** `false`: not the password. */
export async function unlock(password: string, remember: boolean): Promise<boolean> {
  const lock = await store.getKV<DiaryLock>(LOCK);
  if (!lock || 'open' in lock) return false;
  const got = await openLock(lock, password);
  if (!got) return false;
  raw = got;
  key = await importKey(got);
  await rememberHere(remember);
  await load();
  return true;
}
export async function rememberHere(on: boolean): Promise<void> {
  if (on && raw) await setSecret(secretId(), toB64(raw));
  else await deleteSecret(secretId());
  set({ remembered: on });
}
/** Until the password is given again, even on a computer that remembers it. */
export async function lockDiary(): Promise<void> {
  await rememberHere(false);
  raw = null;
  key = null;
  set({ phase: 'locked', entries: [], chronicle: null, unreadable: 0 });
}

const put = async (e: DiaryEntry) => {
  await store.setKV(ENTRY + e.id, await wrap(ENTRY + e.id, e));
  set({ entries: [e, ...state.entries.filter((x) => x.id !== e.id)].sort((a, b) => b.at - a.at) });
};
const mustBeOpen = () => {
  if (state.phase !== 'open' || (state.protected && !key)) throw new Error('the diary is not open');
};
export async function addEntry(text: string, at = Date.now(), from?: 'phone'): Promise<void> {
  mustBeOpen();
  if (text.trim()) await put({ id: nanoid(), at, text: text.trim(), ...(from ? { from } : {}) });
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
  await store.setKV(CHRONICLE, await wrap(CHRONICLE, chronicle));
  set({ chronicle });
}

export const readDraft = async (): Promise<string> => (await readOr<string>(DRAFT)) ?? '';
export async function saveDraft(text: string): Promise<void> {
  if (state.phase === 'open') await store.setKV(DRAFT, text ? await wrap(DRAFT, text) : undefined);
}

const digest = async (s: string) => toB64(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))));
/** Take in what the phone left in the folder; each file once, even after its
 *  entry was deleted. The files themselves are left alone. */
let receiving: Promise<number> = Promise.resolve(0);
export const receive = (files: InboxFile[]): Promise<number> =>
  (receiving = receiving.then(async () => {
    if (state.phase !== 'open') return 0;
    const taken = new Set((await readOr<string[]>(TAKEN)) ?? []);
    let n = 0;
    for (const f of [...files].sort((a, b) => a.modified - b.modified)) {
      const mark = await digest(`${f.name}\n${f.text}`);
      if (!f.text.trim() || taken.has(mark)) continue;
      await addEntry(f.text, f.modified, 'phone');
      taken.add(mark);
      await store.setKV(TAKEN, await wrap(TAKEN, [...taken]));
      n++;
    }
    return n;
  }));
