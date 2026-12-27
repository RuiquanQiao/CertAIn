import { nanoid } from 'nanoid';
import { store } from '@/db';
import { loadLibrary } from '@/db/dexie-store';
import { TABLE_NAMES, LibraryError, decodeLibrary, packLibrary, unpackLibrary, type LibraryDump } from './format';
import { freeFolder, hasFolders, libraryParent, readFolder } from './native';
import { LIBRARY_PREF_KEYS, flushPrefs, mirrorKey } from './prefs';
import { activeLibrary, patchLibrary, readRegistry, writeRegistry, type LibraryEntry } from './registry';
import { currentFiles, hashFiles, libraryName, saveNow } from './sync';

export class TimerRunningError extends Error {}

/** Open another library. Everything pending is saved first, then the page
 *  reloads so no view can keep showing the previous one. */
export async function switchLibrary(id: string): Promise<void> {
  if ((await store.listTimeBlocks()).some((b) => b.endedAt === undefined)) throw new TimerRunningError();
  await flushPrefs();
  await saveNow();
  writeRegistry({ ...readRegistry(), active: id });
  window.location.reload();
}

async function add(entry: Omit<LibraryEntry, 'id' | 'db'>, data: LibraryDump): Promise<void> {
  if ((await store.listTimeBlocks()).some((b) => b.endedAt === undefined)) throw new TimerRunningError();
  const id = nanoid(10);
  const db = `certain-${id}`;
  await loadLibrary(db, data);
  const r = readRegistry();
  writeRegistry({ ...r, list: [...r.list, { ...entry, id, db }] });
  await switchLibrary(id);
}

export async function createLibrary(opts: { name: string; dir?: string; keepTypes: boolean }): Promise<void> {
  const data = Object.fromEntries(TABLE_NAMES.map((t) => [t, []])) as unknown as LibraryDump;
  if (opts.keepTypes) {
    await flushPrefs();
    for (const k of LIBRARY_PREF_KEYS.slice(0, 2)) {
      const value = await store.getKV(mirrorKey(k));
      if (value) data.kv.push({ key: mirrorKey(k), value });
    }
  }
  await add({ name: opts.name, dir: opts.dir, dirty: true }, data);
}

/** Open a folder that already holds a library. */
export async function openLibraryFolder(dir: string): Promise<void> {
  const same = (a: string) => a.replace(/[\\/]+$/, '').toLowerCase() === dir.replace(/[\\/]+$/, '').toLowerCase();
  const known = readRegistry().list.find((l) => l.dir && same(l.dir));
  if (known) return known.id === activeLibrary().id ? undefined : switchLibrary(known.id);
  const files = await readFolder(dir);
  if (!files) throw new LibraryError('notLibrary', dir);
  const { manifest, dump } = decodeLibrary(files, { strictCounts: false });
  await add({ name: manifest.name, dir, savedHash: await hashFiles(files) }, dump);
}

/** An imported file always becomes a library of its own: nothing existing is
 *  merged into or replaced. */
export async function importLibraryFile(text: string): Promise<void> {
  const { manifest, dump } = decodeLibrary(unpackLibrary(text));
  const dir = hasFolders() ? await freeFolder(await libraryParent(activeLibrary().dir), libraryName(manifest.name)) : undefined;
  await add({ name: manifest.name, dir, dirty: true }, dump);
}

export async function renameLibrary(name: string): Promise<void> {
  patchLibrary(activeLibrary().id, { name, dirty: true });
  await saveNow();
}

export async function exportLibraryFile(): Promise<string> {
  await flushPrefs();
  const text = packLibrary(await currentFiles());
  decodeLibrary(unpackLibrary(text)); // never hand out a file that cannot be read back
  return text;
}
