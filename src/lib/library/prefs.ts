import { store } from '@/db';
import { MEMORY_KEY } from '@/lib/agent/memory';
import { RULES_KEY } from '@/lib/agent/rules';
import { PREF_KEYS } from '@/lib/prefsVault';
import { DEFAULT_APP_PREFS, type AppPrefs } from '@/types/prefs';
import { activeLibrary } from './registry';

/**
 * A library is one person's whole CertAIn: besides tasks, records and
 * conversations it holds what they switched on, how it looks, and what the
 * assistant knows about them. Opening another library is sitting down at
 * another person's app.
 *
 * What stays with this computer: the AI connection and its keys (never written
 * to a library), panel and window positions, reading aloud, the pointers.
 */
const APP_PREFS = 'certain.appPrefs.v1';
/** Point at particular tasks or types, so they are not copied to a new library. */
const ABOUT_ITS_TASKS = ['certain.tableFilter.v1', 'certain.swimlaneFilter.v1', 'certain.checklistOpen.v1'];
export const LIBRARY_PREF_KEYS: readonly string[] = [
  ...PREF_KEYS,
  MEMORY_KEY,
  RULES_KEY,
  'certain.checklistOpen.v1',
  'certain.checklistHideDone.v1',
  'certain.calendarTrayCollapsed.v1',
  'certain.swimlaneZoom.v1',
  'certain.swimlaneLoose.v1',
  'certain.swimlaneShowEdges.v1',
];
/** Parts of the app preferences that describe the computer, not the person. */
const OF_THIS_COMPUTER = ['cursors'] as const satisfies readonly (keyof AppPrefs)[];

const ADOPTED_KEY = 'certain.libraryPrefsFor';
export const mirrorKey = (key: string) => `prefs:${key}`;
/** Present once a library holds every key above. Without it (saved before
 *  2026-12-29) a missing key means "never recorded", not "never chosen". */
const COMPLETE_KEY = mirrorKey('complete');

const parse = (raw: string | null): Partial<AppPrefs> => {
  try {
    return (JSON.parse(raw ?? '{}') as Partial<AppPrefs>) ?? {};
  } catch {
    return {};
  }
};
/** Another library's app preferences, with this computer's own parts kept. */
export function withThisComputer(raw: string, current: string | null): string {
  const now = parse(current);
  const next = parse(raw);
  for (const k of OF_THIS_COMPUTER) if (now[k] !== undefined) Object.assign(next, { [k]: now[k] });
  return JSON.stringify(next);
}

/** Before the first render: when a different library has been opened, put its
 *  choices in place. Otherwise make sure the library holds a current copy of
 *  every choice, so a saved or exported one is complete. Returns whether that
 *  copy changed: the folder then has to be written too. */
export async function adoptLibraryPrefs(): Promise<boolean> {
  const { id } = activeLibrary();
  const from = localStorage.getItem(ADOPTED_KEY);
  if (from !== null && from !== id) {
    const complete = (await store.getKV(COMPLETE_KEY)) !== undefined;
    const raws = await Promise.all(LIBRARY_PREF_KEYS.map((k) => store.getKV<{ raw: string }>(mirrorKey(k))));
    LIBRARY_PREF_KEYS.forEach((k, i) => {
      const raw = raws[i]?.raw;
      if (raw === undefined && !complete) return;
      if (raw === undefined) localStorage.removeItem(k);
      else localStorage.setItem(k, k === APP_PREFS ? withThisComputer(raw, localStorage.getItem(k)) : raw);
      localStorage.removeItem(`${k}.bak`);
    });
  }
  localStorage.setItem(ADOPTED_KEY, id);
  return await flushPrefs();
}

/** The library's content was replaced from its folder: the next start takes
 *  the choices in it too, instead of writing the present ones over them. */
export const readoptLibraryPrefs = () => localStorage.setItem(ADOPTED_KEY, '');

export async function flushPrefs(): Promise<boolean> {
  let wrote = false;
  for (const k of LIBRARY_PREF_KEYS) {
    const raw = localStorage.getItem(k);
    if (raw === null) continue;
    const had = await store.getKV<{ raw: string }>(mirrorKey(k));
    if (had?.raw === raw) continue;
    await store.setKV(mirrorKey(k), { raw, updatedAt: Date.now() });
    wrote = true;
  }
  if ((await store.getKV(COMPLETE_KEY)) === undefined) {
    await store.setKV(COMPLETE_KEY, true);
    wrote = true;
  }
  return wrote;
}

/** What a new library starts with: the present settings and memory, or nothing,
 *  exactly as on a first start (only the interface language stays readable). */
export async function startingPrefs(keep: boolean): Promise<Array<{ key: string; value: unknown }>> {
  const rows: Array<{ key: string; value: unknown }> = [{ key: COMPLETE_KEY, value: true }];
  if (keep) {
    await flushPrefs();
    for (const k of LIBRARY_PREF_KEYS) {
      if (ABOUT_ITS_TASKS.includes(k)) continue;
      const value = await store.getKV(mirrorKey(k));
      if (value !== undefined) rows.push({ key: mirrorKey(k), value });
    }
  } else {
    const language = parse(localStorage.getItem(APP_PREFS)).language ?? DEFAULT_APP_PREFS.language;
    rows.push({ key: mirrorKey(APP_PREFS), value: { raw: JSON.stringify({ ...DEFAULT_APP_PREFS, language }), updatedAt: Date.now() } });
  }
  return rows;
}
