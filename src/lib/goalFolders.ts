import { useSyncExternalStore } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { loadPersisted, persistPersisted } from '@/lib/persistedPrefs';

/**
 * The folder on this computer where a goal's work happens (docs/ai-agent.md
 * 2.14). Only folders the user picked are ever looked at, and only their
 * readme, commit subjects and the names of recently changed files. Kept on this
 * computer rather than in the library: the path means nothing elsewhere.
 */
const KEY = 'certain.goalFolders.v1';
type Folders = Record<string, string>;
const read = () =>
  loadPersisted<Folders>(KEY, {}, (raw) => Object.fromEntries(Object.entries((raw ?? {}) as Folders).filter(([, v]) => typeof v === 'string')));
let state = read();
const listeners = new Set<() => void>();

export const canLinkFolders = (): boolean => isTauri();
export const folderOf = (taskId: string): string | undefined => state.value[taskId];
export const useFolderOf = (taskId: string): string | undefined =>
  useSyncExternalStore((l) => (listeners.add(l), () => void listeners.delete(l)), () => folderOf(taskId));
export function linkFolder(taskId: string, dir: string | undefined): void {
  const { [taskId]: _was, ...rest } = state.value;
  state = { ...state, value: dir ? { ...rest, [taskId]: dir } : rest };
  persistPersisted(KEY, state.value, state.ok);
  for (const l of listeners) l();
}

export interface FolderLook {
  readme: string | null;
  /** "2026-12-30 subject", newest first; empty without git. */
  log: string[];
  /** Relative path and time of last change, newest first. */
  files: Array<[string, number]>;
}
export const lookAt = (dir: string) => invoke<FolderLook>('folder_look', { dir });
