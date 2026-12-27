import { store } from '@/db';
import { PREF_KEYS } from '@/lib/prefsVault';
import { activeLibrary } from './registry';

/** Choices that describe the data, so they belong to the library. Everything
 *  else (theme, language, layout) belongs to the app and stays put. */
export const LIBRARY_PREF_KEYS = [
  'certain.taskTypes.v1',
  'certain.taskStatuses.v1',
  'certain.tableFilter.v1',
  'certain.swimlaneFilter.v1',
];
const ADOPTED_KEY = 'certain.libraryPrefsFor';
export const mirrorKey = (key: string) => `prefs:${key}`;

/** Before the first render: when a different library has been opened, swap in
 *  its types, statuses and filters. Otherwise make sure the library holds a
 *  current copy of every choice, so a saved or exported one is complete. */
export async function adoptLibraryPrefs(): Promise<void> {
  const { id } = activeLibrary();
  const from = localStorage.getItem(ADOPTED_KEY);
  if (from !== null && from !== id) {
    const raws = await Promise.all(LIBRARY_PREF_KEYS.map((k) => store.getKV<{ raw: string }>(mirrorKey(k))));
    LIBRARY_PREF_KEYS.forEach((k, i) => {
      const raw = raws[i]?.raw;
      if (raw) localStorage.setItem(k, raw);
      else localStorage.removeItem(k);
      localStorage.removeItem(`${k}.bak`);
    });
  }
  localStorage.setItem(ADOPTED_KEY, id);
  await flushPrefs();
}

export async function flushPrefs(): Promise<void> {
  for (const k of PREF_KEYS) {
    const raw = localStorage.getItem(k);
    if (raw === null) continue;
    const had = await store.getKV<{ raw: string }>(mirrorKey(k));
    if (had?.raw !== raw) await store.setKV(mirrorKey(k), { raw, updatedAt: Date.now() });
  }
}
