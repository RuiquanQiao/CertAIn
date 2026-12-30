/** One library this app knows about. */
export interface LibraryEntry {
  id: string;
  name: string;
  /** Its working database. */
  db: string;
  /** The folder it is kept in; absent until one is chosen (or in a browser). */
  dir?: string;
  /** Hash of the folder's content as last written or read by us. A different
   *  hash on the next start means someone else changed the folder. */
  savedHash?: string;
  /** Written to the database but not yet to the folder. */
  dirty?: boolean;
  /** Commit it to git every day; absent: decided by the repository (git.ts). */
  git?: boolean;
}
export interface LibraryRegistry {
  active: string;
  list: LibraryEntry[];
}

export const REGISTRY_KEY = 'certain.libraries.v1';
/** The database every install had before there were several. */
const FIRST: LibraryEntry = { id: 'main', name: '', db: 'certain' };

let loadOk = true;
export function readRegistry(): LibraryRegistry {
  loadOk = true;
  try {
    const raw = typeof window === 'undefined' ? null : window.localStorage.getItem(REGISTRY_KEY);
    if (raw) {
      const r = JSON.parse(raw) as LibraryRegistry;
      if (r.list.some((l) => l.id === r.active && typeof l.db === 'string')) return r;
      loadOk = false;
    }
  } catch {
    loadOk = false;
  }
  return { active: FIRST.id, list: [FIRST] };
}

/** Not `persistPersisted`: that mirrors into the open library's own database,
 *  and this list is about all of them. Same interlock though — a list that
 *  failed to load is never written over. */
export function writeRegistry(r: LibraryRegistry): void {
  readRegistry();
  if (!loadOk) return;
  window.localStorage.setItem(REGISTRY_KEY, JSON.stringify(r));
}

export function activeLibrary(): LibraryEntry {
  const r = readRegistry();
  return r.list.find((l) => l.id === r.active)!;
}

export function patchLibrary(id: string, patch: Partial<LibraryEntry>): void {
  const r = readRegistry();
  writeRegistry({ ...r, list: r.list.map((l) => (l.id === id ? { ...l, ...patch } : l)) });
}
