import { store } from '@/db';

/**
 * A durable second home for the preference keys, inside the DATABASE.
 *
 * WHY (2026-08-17): personal preferences belong in the database, and the incident
 * that led here proved it. localStorage is a single unversioned
 * string per key with no transactions and no history: one bad write and the
 * value is gone for good. The tasks have never had that problem, because they
 * live in Dexie.
 *
 * ── The shape: write-through cache, not a move ───────────────────────────
 *
 * Preferences are read SYNCHRONOUSLY during the first render (theme has to be
 * on `<html>` before anything paints, or the app flashes the wrong colours).
 * IndexedDB is async, so it cannot be the read path without introducing a
 * render gate. So localStorage stays the fast cache and the DB becomes the
 * durable record:
 *
 *   write → localStorage (sync, immediate) AND the `kv` table (durable)
 *   boot  → read localStorage; if a key is missing or unreadable, restore it
 *           from the DB before React mounts
 *
 * That is the standard write-through arrangement, and it turns the failure
 * that cost this user their settings into a self-healing one: even if the
 * localStorage copy is wiped, the next start puts it back from the database.
 *
 * The `kv` table already existed for app flags, so this adds no schema —
 * prefs mirrors are namespaced under `prefs:`.
 */

const MIRROR_PREFIX = 'prefs:';

/** Every key holding something the user chose. Import/export and the boot-time
 *  recovery both walk this list, so a new store must be added here to be
 *  protected — that is deliberate: it forces the decision to be made once. */
export const PREF_KEYS = [
  'certain.appPrefs.v1',
  'certain.timerPrefs.v1',
  'certain.taskTypes.v1',
  'certain.taskStatuses.v1',
  'certain.analyticsBlocks.v3',
  'certain.analyticsKnownKinds.v1',
  'certain.tableSorts.v1',
  'certain.tableFilter.v1',
  'certain.tableColPrefs.v1',
  'certain.tableColWidths.v1',
  'certain.swimlaneFilter.v1',
  // The Ideal mirror block was removed 2026-10-31 and nothing reads this any
  // more. Kept so what the user wrote there still rides along in backups.
  'certain.idealSelf.v1',
] as const;

interface MirrorRecord {
  /** The exact string that was in localStorage — no re-serialisation, so the
   *  mirror can never disagree with the cache about formatting. */
  raw: string;
  updatedAt: number;
}

/** Mirror one key into the database. Fire-and-forget: a failed mirror must
 *  never break the app, it just means this key is cache-only until next write. */
export function mirrorPref(key: string, raw: string): void {
  void store
    .setKV<MirrorRecord>(`${MIRROR_PREFIX}${key}`, { raw, updatedAt: Date.now() })
    .catch(() => {
      /* durability is best-effort; the sync cache already has it */
    });
}

/**
 * Boot-time repair: for every known key that localStorage cannot produce a
 * usable value for, put the database's copy back.
 *
 * Deliberately conservative — it only fills GAPS. A key that reads fine is
 * never touched, because the cache is the live value and the mirror may be one
 * write behind. Returns the keys it restored, for logging.
 */
export async function recoverPrefsFromDb(): Promise<string[]> {
  if (typeof window === 'undefined') return [];
  const restored: string[] = [];
  for (const key of PREF_KEYS) {
    let current: string | null = null;
    try {
      current = window.localStorage.getItem(key);
      if (current !== null) {
        JSON.parse(current); // readable? then the cache wins, leave it alone
        continue;
      }
    } catch {
      current = null; // unparseable — treat as missing and try the mirror
    }
    try {
      const rec = await store.getKV<MirrorRecord>(`${MIRROR_PREFIX}${key}`);
      if (!rec?.raw) continue;
      JSON.parse(rec.raw); // never restore a mirror that is itself broken
      window.localStorage.setItem(key, rec.raw);
      restored.push(key);
    } catch {
      /* nothing usable for this key; the store will fall back to defaults */
    }
  }
  if (restored.length) {
    // eslint-disable-next-line no-console
    console.info(`[CertAIn] restored ${restored.length} preference key(s) from the database:`, restored);
  }
  return restored;
}

/** Everything the user has chosen, as one portable object. */
export interface PrefsExport {
  app: 'certain';
  kind: 'prefs';
  /** Bumped when the export SHAPE changes, not when a pref changes. */
  version: 1;
  exportedAt: string;
  values: Record<string, string>;
}

export function exportPrefs(): PrefsExport {
  const values: Record<string, string> = {};
  for (const key of PREF_KEYS) {
    try {
      const raw = window.localStorage.getItem(key);
      if (raw !== null) values[key] = raw;
    } catch {
      /* skip what we can't read */
    }
  }
  return {
    app: 'certain',
    kind: 'prefs',
    version: 1,
    exportedAt: new Date().toISOString(),
    values,
  };
}

/**
 * Restore an exported bundle. Validates before touching anything, and only
 * writes keys from `PREF_KEYS` whose payload actually parses — so a truncated
 * or foreign file can't half-apply.
 *
 * Returns the number of keys written. The caller reloads: every store reads its
 * value once at mount, so a live patch would leave the UI disagreeing with disk.
 */
export function importPrefs(json: string): number {
  const parsed = JSON.parse(json) as Partial<PrefsExport>;
  if (parsed.app !== 'certain' || parsed.kind !== 'prefs' || typeof parsed.values !== 'object') {
    throw new Error('not a CertAIn preferences export');
  }
  const allowed = new Set<string>(PREF_KEYS);
  const usable: Array<[string, string]> = [];
  for (const [key, raw] of Object.entries(parsed.values ?? {})) {
    if (!allowed.has(key) || typeof raw !== 'string') continue;
    JSON.parse(raw); // validate every entry BEFORE writing any of them
    usable.push([key, raw]);
  }
  for (const [key, raw] of usable) {
    window.localStorage.setItem(key, raw);
    mirrorPref(key, raw);
  }
  return usable.length;
}
