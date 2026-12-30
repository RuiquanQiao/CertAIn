import { invoke, isTauri } from '@tauri-apps/api/core';
import type { LibraryFiles } from './format';

/** Folders need the desktop app; in a browser a library lives in the browser. */
export const hasFolders = (): boolean => isTauri();

export interface FolderList {
  path: string;
  /** `''` = the list of drives, `null` = already there. */
  parent: string | null;
  library: boolean;
  empty: boolean;
  folders: Array<{ name: string; path: string; library: boolean }>;
}
export const readFolder = (dir: string) => invoke<LibraryFiles | null>('library_read', { dir });
export const writeFolder = (dir: string, files: LibraryFiles) => invoke<void>('library_write', { dir, files });
export const browseFolder = (path: string) => invoke<FolderList>('library_browse', { path });
/** A text file the phone put in the folder the user chose for the diary. */
export interface InboxFile {
  name: string;
  /** ms since 1970 */
  modified: number;
  text: string;
}
export const readInbox = (dir: string) => invoke<InboxFile[]>('diary_inbox', { dir });
export const libraryHome = () => invoke<string>('library_home');

export const joinPath = (dir: string, name: string) => {
  const sep = dir.includes('\\') ? '\\' : '/';
  return dir.endsWith(sep) ? dir + name : dir + sep + name;
};

/** Where the next library goes: beside the open one, so they stay together. */
export const libraryParent = async (dir: string | undefined): Promise<string> => {
  const cut = dir ? Math.max(dir.lastIndexOf('\\'), dir.lastIndexOf('/')) : -1;
  if (cut <= 0) return libraryHome();
  const parent = dir!.slice(0, cut);
  return /^[A-Za-z]:$/.test(parent) ? `${parent}\\` : parent;
};

/** A library name as a folder name every system accepts. */
export function folderName(name: string): string {
  const s = name
    // eslint-disable-next-line no-control-regex
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
    .replace(/[. ]+$/, '');
  return !s ? 'CertAIn' : /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(s) ? `${s}_` : s;
}

/** A folder for a new library that nothing occupies yet: `name`, `name 2`, … */
export async function freeFolder(parent: string, name: string): Promise<string> {
  for (let n = 1; ; n++) {
    const dir = joinPath(parent, n === 1 ? folderName(name) : `${folderName(name)} ${n}`);
    const there = await browseFolder(dir).catch(() => null);
    if (!there || there.empty) return dir;
  }
}
