import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Guard rail for "a failed read may never become a write".
 *
 * On 2026-08-17 a user lost every per-view colour scheme they had tuned. The
 * bug was not exotic: every persisted store was written as
 *
 *     const [state] = useState(() => { try { …load… } catch {} return DEFAULTS });
 *     useEffect(() => localStorage.setItem(KEY, JSON.stringify(state)), [state]);
 *
 * so any throw during load silently replaced their settings with defaults AND
 * wrote those defaults over the originals. localStorage has no history, so it
 * was unrecoverable by design.
 *
 * Loads now go through `lib/persistedPrefs.ts`, which reports whether the read
 * succeeded, and writes are refused when it didn't. This test stops the raw
 * pattern from creeping back: it is easy to reintroduce, and it destroys user
 * data silently, which is the worst combination a defect can have.
 */

const SRC = path.resolve(__dirname, '..');
/** The two modules that own storage access: the interlock itself, and the
 *  durable mirror / export-import vault. Plus the website demo's seeding, which
 *  writes fresh prefs into storage it has just wiped, so there is no earlier
 *  value a failed load could overwrite, and the library list, which carries the
 *  same interlock itself (it must not be mirrored into any one library). */
const ALLOWED = new Set(['lib/persistedPrefs.ts', 'lib/prefsVault.ts', 'demo/demo.ts', 'lib/library/registry.ts']);

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) sourceFiles(p, out);
    else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}

/** Blank out comments so prose describing the ban doesn't trip it. */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:])\/\/[^\n]*/g, (m, p1: string) => p1 + ' '.repeat(m.length - p1.length));
}

const rel = (file: string) => path.relative(SRC, file).split(path.sep).join('/');
const lineOf = (src: string, index: number) => src.slice(0, index).split('\n').length;

describe('no blind persist', () => {
  const files = sourceFiles(SRC);

  it('finds source files to scan', () => {
    expect(files.length).toBeGreaterThan(20);
  });

  it('routes every STRUCTURED localStorage write through persistedPrefs', () => {
    // Where the line is: anything serialised with JSON.stringify is structured
    // state whose LOAD can throw, so its write must carry the interlock
    // (`persistPersisted`) or be explicitly labelled throwaway
    // (`persistDisposable`). A bare scalar — a '1'/'0' flag, String(width) —
    // has no load that can throw, so it isn't part of this hazard.
    const hits: string[] = [];
    for (const file of files) {
      const name = rel(file);
      if (ALLOWED.has(name)) continue;
      const src = stripComments(fs.readFileSync(file, 'utf8'));
      const re = /localStorage\s*\.\s*setItem\s*\([^;]*?JSON\s*\.\s*stringify/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(src))) hits.push(`${name}:${lineOf(src, m.index)}`);
    }
    expect(
      hits,
      'use persistPersisted(key, value, loadOk) — or persistDisposable(key, value) when losing it truly costs nothing',
    ).toEqual([]);
  });

  it('never hardcodes the interlock to true', () => {
    // The flag has to come from a real load result. Passing a literal `true`
    // would restore the exact behaviour this whole mechanism exists to stop,
    // while looking like it obeys the rule — so ban it outright.
    const hits: string[] = [];
    for (const file of files) {
      const name = rel(file);
      if (ALLOWED.has(name)) continue;
      const src = stripComments(fs.readFileSync(file, 'utf8'));
      const re = /persistPersisted\s*\([^;]*?,\s*true\s*\)/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(src))) hits.push(`${name}:${lineOf(src, m.index)}`);
    }
    expect(
      hits,
      'pass the ok flag from loadPersisted — or use persistDisposable if the value really is throwaway',
    ).toEqual([]);
  });
});
