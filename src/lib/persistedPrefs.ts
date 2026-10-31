/**
 * The one rule every persisted preference store in this app obeys:
 *
 *   **A VALUE THAT CAME FROM A FAILED READ IS NEVER WRITTEN BACK.**
 *
 * ── What this exists to prevent (2026-08-17, real incident) ──────────────
 *
 * Every store used to be written the same way:
 *
 *     const [state, setState] = useState(() => {
 *       try { …read, parse, migrate… } catch { }
 *       return DEFAULTS;                    // ← any throw lands here
 *     });
 *     useEffect(() => localStorage.setItem(KEY, JSON.stringify(state)), [state]);
 *
 * Those two halves are individually reasonable and together they are a data
 * shredder: one throw anywhere in the load makes the state DEFAULTS, and the
 * persist effect then writes those defaults straight over the user's real
 * settings. The failure is silent, immediate, and irreversible — localStorage
 * has no history.
 *
 * It fired for real: a migration step called a function from a module that Vite
 * HMR had not yet resolved, which threw a TypeError inside that `catch`, and a
 * user lost every per-view colour scheme they had tuned. Nothing about the
 * throw was interesting; the destructive part was that a failed READ was
 * allowed to become a WRITE.
 *
 * ── The guarantee ────────────────────────────────────────────────────────
 *
 * `loadPersisted` reports whether the read actually succeeded. `persistPersisted`
 * refuses to write when it didn't. So the worst a broken load can now do is
 * show defaults for one session; the bytes on disk survive, and the next
 * successful start reads them back. A failure became recoverable instead of
 * terminal.
 *
 * Two smaller safeguards ride along:
 *   - the previous value is copied to `<key>.bak` before each write, so there
 *     is always one generation to fall back on by hand;
 *   - `migrate` is called inside the same try, so a store can do arbitrary
 *     schema work without any of it being able to destroy anything.
 *
 * An explicit user reset is NOT a failed read — see `markLoadOk` in the hooks:
 * "restore defaults" must still write defaults.
 */

import { mirrorPref } from './prefsVault';

export interface LoadResult<T> {
  value: T;
  /**
   * True when the stored value was read (or was legitimately absent) and
   * migrated without throwing. FALSE means `value` is a fallback and MUST NOT
   * be persisted.
   */
  ok: boolean;
}

/**
 * Read + migrate one key.
 *
 * A missing key counts as success — a first run has nothing to lose, and
 * refusing to persist then would mean the app could never save anything.
 */
export function loadPersisted<T>(
  key: string,
  defaults: T,
  migrate: (stored: unknown) => T,
): LoadResult<T> {
  if (typeof window === 'undefined') return { value: defaults, ok: false };
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(key);
  } catch {
    // Storage itself is unavailable (private mode, quota, locked profile).
    return { value: defaults, ok: false };
  }
  if (raw === null) return { value: defaults, ok: true };
  try {
    return { value: migrate(JSON.parse(raw)), ok: true };
  } catch (err) {
    // Loud on purpose. The old code swallowed this and then ate the data.
    // eslint-disable-next-line no-console
    console.error(
      `[CertAIn] could not load "${key}" — keeping what is on disk and running on defaults for this session.`,
      err,
    );
    return { value: defaults, ok: false };
  }
}

/** Where the previous value of `key` is kept. One generation, by hand-recovery. */
export function backupKeyFor(key: string): string {
  return `${key}.bak`;
}

/**
 * Write `value` — unless the load that produced it failed, in which case this
 * is a no-op and the stored bytes are left alone. That refusal IS the feature.
 */
export function persistPersisted<T>(key: string, value: T, loadOk: boolean): void {
  if (!loadOk) return;
  if (typeof window === 'undefined') return;
  try {
    const previous = window.localStorage.getItem(key);
    const next = JSON.stringify(value);
    if (previous === next) return;
    if (previous !== null) window.localStorage.setItem(backupKeyFor(key), previous);
    window.localStorage.setItem(key, next);
    // Durable second copy in the database (lib/prefsVault.ts). localStorage is
    // the fast read path; this is the one that survives it being wiped.
    mirrorPref(key, next);
  } catch {
    /* a failed write must not take the app down with it */
  }
}

/**
 * For values whose loss costs a click and whose load cannot fail structurally:
 * a window position, a derived layout cache, a "seen this once" set.
 *
 * It exists so those sites don't have to fake a `loadOk` flag they don't have —
 * naming the category is more honest than passing `true` and hoping a reader
 * works out why. Everything that holds a real preference must use
 * `persistPersisted` and carry the interlock.
 */
export function persistDisposable<T>(key: string, value: T): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* a failed write of something disposable is, by definition, fine */
  }
}
