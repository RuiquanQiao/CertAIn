import { describe, expect, it } from 'vitest';
import {
  LibraryError, MANIFEST, TABLE_KEYS, TABLE_NAMES, decodeLibrary, encodeLibrary, packLibrary, tablePath, unpackLibrary,
  type LibraryDump,
} from './format';

const nasty = '换行\n\r\n制表\t引号"\\ \u2028\u2029 \u0000 😀 \ud800 </script>';
const full = (): LibraryDump =>
  Object.fromEntries(
    TABLE_NAMES.map((t) => [
      t,
      ['b', 'a', '中文'].map((id) => ({
        [TABLE_KEYS[t]]: id, text: nasty, n: 0.1 + 0.2, neg: -1.5e-9, big: 1798450000123, yes: true, nil: null, nested: { a: [1, { b: '' }], empty: {} },
      })),
    ]),
  ) as unknown as LibraryDump;
const empty = () => Object.fromEntries(TABLE_NAMES.map((t) => [t, []])) as unknown as LibraryDump;
const byKey = (d: LibraryDump) =>
  Object.fromEntries(TABLE_NAMES.map((t) => [t, new Map(d[t].map((r) => [r[TABLE_KEYS[t]], r]))]));
const code = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    return e instanceof LibraryError ? e.code : e;
  }
  return 'no error';
};

describe('library format', () => {
  it('returns every record of every table unchanged, through a folder and a packed file', () => {
    const d = full();
    const files = encodeLibrary({ id: 'x', name: '我的资料库' }, d);
    for (const f of [files, unpackLibrary(packLibrary(files))]) {
      const back = decodeLibrary(f);
      expect(byKey(back.dump)).toEqual(byKey(d));
      expect(back.manifest.name).toBe('我的资料库');
    }
  });
  it('handles an empty library', () => {
    expect(decodeLibrary(encodeLibrary({ id: 'x', name: '' }, empty())).dump).toEqual(empty());
  });
  it('writes the same text whatever order the rows come in', () => {
    const d = full();
    const r = full();
    for (const t of TABLE_NAMES) r[t].reverse();
    expect(encodeLibrary({ id: 'x', name: 'n' }, r)).toEqual(encodeLibrary({ id: 'x', name: 'n' }, d));
  });
  it('survives CRLF line endings (git on Windows)', () => {
    const files = encodeLibrary({ id: 'x', name: 'n' }, full());
    const crlf = Object.fromEntries(Object.entries(files).map(([p, s]) => [p, s.replace(/\n/g, '\r\n')]));
    expect(byKey(decodeLibrary(crlf).dump)).toEqual(byKey(full()));
  });
  it.each([NaN, Infinity, new Date(0), new Map(), [undefined], 1n])('refuses to write a value JSON would change (%s)', (v) => {
    const d = empty();
    d.kv = [{ key: 'k', value: v }];
    expect(code(() => encodeLibrary({ id: 'x', name: '' }, d))).toBe('unsupportedValue');
  });
  it('refuses an incomplete, damaged, foreign or newer library', () => {
    const make = () => encodeLibrary({ id: 'x', name: '' }, full());
    const p = tablePath('timeBlocks');
    const missing = make();
    delete missing[p];
    expect(code(() => decodeLibrary(missing))).toBe('damaged');
    const short = make();
    short[p] = short[p]!.split('\n').slice(1).join('\n');
    expect(code(() => decodeLibrary(short))).toBe('damaged');
    expect(decodeLibrary(short, { strictCounts: false }).dump.timeBlocks).toHaveLength(2);
    const cut = make();
    cut[p] = cut[p]!.slice(0, -9);
    expect(code(() => decodeLibrary(cut, { strictCounts: false }))).toBe('damaged');
    const dup = make();
    dup[p] += dup[p]!.split('\n')[0] + '\n';
    expect(code(() => decodeLibrary(dup, { strictCounts: false }))).toBe('damaged');
    const newer = make();
    newer[MANIFEST] = newer[MANIFEST]!.replace('"format": 1', '"format": 2');
    expect(code(() => decodeLibrary(newer))).toBe('newer');
    expect(code(() => decodeLibrary({}))).toBe('notLibrary');
    expect(code(() => unpackLibrary('{"app":"certain","kind":"prefs"}'))).toBe('notLibrary');
  });
});
