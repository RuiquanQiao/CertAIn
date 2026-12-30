import { invoke } from '@tauri-apps/api/core';
import { localDateString } from '@/lib/calendarDays';
import { hasFolders } from './native';
import { activeLibrary, patchLibrary } from './registry';
import { saveNow, syncStatus } from './sync';

/**
 * The library's history in git, where its folder lies in a repository: one
 * commit a day on which something changed (docs/library.md). On by itself only
 * in a repository that holds nothing but libraries.
 */
export interface LibraryRepo {
  only_libraries: boolean;
  /** Seconds. */
  last: number | null;
  ahead: boolean;
}
export type CommitResult = 'same' | 'committed' | 'pushed' | 'key' | 'pushFailed' | 'commitFailed';

export const libraryRepo = async (): Promise<LibraryRepo | null> => {
  const { dir } = activeLibrary();
  return hasFolders() && dir ? invoke<LibraryRepo | null>('library_repo', { dir }).catch(() => null) : null;
};
export const commitsDaily = (repo: LibraryRepo): boolean => activeLibrary().git ?? repo.only_libraries;
export const setCommitsDaily = (on: boolean): void => patchLibrary(activeLibrary().id, { git: on });

export async function commitNow(): Promise<CommitResult> {
  await saveNow();
  const { dir } = activeLibrary();
  if (!dir || syncStatus().state !== 'saved') return 'commitFailed';
  return invoke<CommitResult>('library_commit', { dir, message: `Libraries ${localDateString()} ${new Date().toTimeString().slice(0, 5)}` });
}
/** Once a day, and again while a push is still owed. */
export async function commitDaily(): Promise<CommitResult | null> {
  const repo = await libraryRepo();
  if (!repo || !commitsDaily(repo)) return null;
  const today = repo.last !== null && localDateString(repo.last * 1000) === localDateString();
  return today && !repo.ahead ? null : commitNow();
}
