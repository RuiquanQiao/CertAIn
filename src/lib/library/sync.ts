/**
 * Keeping the open library's folder up to date.
 *
 * The database is what the app works on; the folder is the copy the user owns.
 * Every change reaches the folder a moment later. The folder may also be
 * edited from outside (git, another program, an assistant), so before writing
 * we check it is still what we last left there:
 *
 *   folder unchanged              → write
 *   folder changed, app unchanged → load the folder
 *   both changed                  → write nothing, ask which to keep
 *
 * Whichever side gives way is first saved to `backups/` in the folder.
 */
import { useSyncExternalStore } from 'react';
import { dumpLibrary, loadLibrary, onLibraryChange } from '@/db/dexie-store';
import { MANIFEST, decodeLibrary, encodeLibrary, packLibrary, type LibraryFiles } from './format';
import { freeFolder, hasFolders, libraryHome, readFolder, writeFolder } from './native';
import { readoptLibraryPrefs } from './prefs';
import { activeLibrary, patchLibrary } from './registry';
import { translate } from '@/lib/i18n';
import type { Language } from '@/types/prefs';

export type SyncState = 'none' | 'saving' | 'saved' | 'error' | 'conflict';
export interface SyncStatus {
  state: SyncState;
  detail?: string;
}
let status: SyncStatus = { state: 'none' };
const listeners = new Set<() => void>();
const setStatus = (s: SyncStatus) => {
  status = s;
  for (const l of listeners) l();
};
export const syncStatus = (): SyncStatus => status;
export const useSyncStatus = (): SyncStatus =>
  useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    },
    () => status,
  );

export async function hashFiles(files: LibraryFiles): Promise<string> {
  const text = Object.keys(files)
    .filter((k) => k === MANIFEST || k.startsWith('data/'))
    .sort()
    .map((k) => `${k}\n${files[k]}`)
    .join('\u0000');
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export const stamp = (d = new Date()) => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};
const backup = (dir: string, label: string, files: LibraryFiles) =>
  writeFolder(dir, { [`backups/${stamp()}_${label}.certain`]: packLibrary(files) });

function language(): Language {
  try {
    const p = JSON.parse(localStorage.getItem('certain.appPrefs.v1') ?? '{}') as { language?: Language };
    return p.language === 'en' ? 'en' : 'zh';
  } catch {
    return 'zh';
  }
}
export const libraryName = (name: string) => name || translate('library.defaultName', language());
export async function currentFiles(): Promise<LibraryFiles> {
  const { id, name } = activeLibrary();
  return encodeLibrary({ id, name: libraryName(name) }, await dumpLibrary());
}

let changes = 0;
let timer: number | undefined;
let firstPendingAt = 0;
let queue: Promise<void> = Promise.resolve();
/** Saves, checks and loads never overlap. */
const exclusive = (fn: () => Promise<void>) => (queue = queue.then(fn, fn));

async function write(files: LibraryFiles, seen: number): Promise<void> {
  const lib = activeLibrary();
  await writeFolder(lib.dir!, files);
  patchLibrary(lib.id, { savedHash: await hashFiles(files), dirty: changes !== seen });
  setStatus({ state: 'saved' });
}

/** Read the folder and reconcile it with the app, by the table above. */
async function reconcile(): Promise<void> {
  const lib = activeLibrary();
  if (!lib.dir || status.state === 'conflict') return;
  try {
    const onDisk = await readFolder(lib.dir);
    const touched = onDisk !== null && (await hashFiles(onDisk)) !== lib.savedHash;
    if (!touched) {
      if (!lib.dirty && onDisk) return setStatus({ state: 'saved' });
      setStatus({ state: 'saving' });
      const seen = changes;
      return await write(await currentFiles(), seen);
    }
    const mine = await currentFiles();
    if ((await hashFiles(mine)) === (await hashFiles(onDisk))) {
      patchLibrary(lib.id, { savedHash: await hashFiles(onDisk), dirty: false });
      return setStatus({ state: 'saved' });
    }
    if (lib.dirty || lib.savedHash === undefined) return setStatus({ state: 'conflict' });
    await takeFolder(onDisk, mine);
  } catch (e) {
    setStatus({ state: 'error', detail: e instanceof Error ? e.message : String(e) });
  }
}

async function takeFolder(onDisk: LibraryFiles, mine: LibraryFiles): Promise<void> {
  const lib = activeLibrary();
  // Decoded before anything is touched: a folder that cannot be read whole is
  // reported, never half-loaded.
  const { dump, manifest } = decodeLibrary(onDisk, { strictCounts: false });
  await backup(lib.dir!, 'app', mine);
  await loadLibrary(lib.db, dump);
  readoptLibraryPrefs();
  patchLibrary(lib.id, { savedHash: await hashFiles(onDisk), dirty: false, name: manifest.name || lib.name });
  window.location.reload();
}

/** The user's answer to a conflict. */
export const resolveConflict = (keep: 'app' | 'folder') =>
  exclusive(async () => {
    const lib = activeLibrary();
    try {
      const onDisk = await readFolder(lib.dir!);
      const seen = changes;
      const mine = await currentFiles();
      if (keep === 'folder' && onDisk) return await takeFolder(onDisk, mine);
      if (onDisk) await backup(lib.dir!, 'folder', onDisk);
      await write(mine, seen);
    } catch (e) {
      setStatus({ state: 'error', detail: e instanceof Error ? e.message : String(e) });
    }
  });

export const saveNow = () => exclusive(reconcile);

/** Mark unsaved without waiting: if the app closes now, the next start saves. */
function changed() {
  changes++;
  const lib = activeLibrary();
  if (!lib.dirty) patchLibrary(lib.id, { dirty: true });
  if (!lib.dir) return;
  const t = Date.now();
  if (timer === undefined) firstPendingAt = t;
  window.clearTimeout(timer);
  // Quiet for 2 s, or 15 s of continuous typing, whichever comes first.
  timer = window.setTimeout(
    () => {
      timer = undefined;
      void saveNow();
    },
    Math.max(0, Math.min(2000, firstPendingAt + 15_000 - t)),
  );
}

/** Give the open library a folder (or move it to another one). */
export const setFolder = (dir: string) =>
  exclusive(async () => {
    const lib = activeLibrary();
    const seen = changes;
    await writeFolder(dir, await currentFiles());
    patchLibrary(lib.id, { dir });
    await write(await currentFiles(), seen);
  });

/** `unsaved`: the start itself wrote to the library, before this was listening.
 *  Said after the folder was looked at, so it never turns into a conflict. */
export async function startLibrarySync(unsaved = false): Promise<void> {
  onLibraryChange(changed);
  if (!hasFolders()) return;
  try {
    // A development build only uses a folder it is given explicitly.
    if (!activeLibrary().dir && !import.meta.env.DEV) {
      await setFolder(await freeFolder(await libraryHome(), libraryName(activeLibrary().name)));
    } else await saveNow();
    if (unsaved) changed();
  } catch (e) {
    setStatus({ state: 'error', detail: e instanceof Error ? e.message : String(e) });
  }
  window.addEventListener('focus', () => void saveNow());
}
