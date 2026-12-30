import { useSyncExternalStore } from 'react';
import { readInbox } from '@/lib/library/native';
import { activeLibrary } from '@/lib/library/registry';
import { receive } from './diary';

/** Where the phone's files arrive. A place on this computer, so it is kept
 *  here and not in the library; one per library, so that somebody else's
 *  library never takes in this person's words. */
const at = () => `certain.diaryInbox.${activeLibrary().id}`;
let failed = false;
const listeners = new Set<() => void>();
const say = () => {
  for (const l of listeners) l();
};
export const inboxDir = (): string => window.localStorage.getItem(at()) ?? '';
export function setInboxDir(dir: string): void {
  if (dir) window.localStorage.setItem(at(), dir);
  else window.localStorage.removeItem(at());
  failed = false;
  say();
  void checkInbox();
}
export const useInbox = (): string =>
  useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    },
    () => `${failed ? '!' : ' '}${inboxDir()}`,
  );
export async function checkInbox(): Promise<void> {
  const dir = inboxDir();
  if (!dir) return;
  try {
    await receive(await readInbox(dir));
    failed = false;
  } catch {
    failed = true;
  }
  say();
}
