/**
 * A library on disk: a folder of plain text the user can see, copy and put
 * under git. One record per line, sorted by key, so a one-task edit is a
 * one-line diff.
 *
 *   library.json            what this is, and how many records each file holds
 *   data/<table>.jsonl      one JSON record per line
 *
 * A `.certain` file is the same set of files packed into one JSON document.
 *
 * The rule here is LOSSLESS OR REFUSE. Encoding rejects any value JSON would
 * silently change, and decoding rejects anything it does not fully understand
 * (missing file, wrong count, unknown table, newer format), so a damaged copy
 * can never pass for a complete one.
 */
export const LIBRARY_FORMAT = 1;

/** Every table of the database, with its primary key. `dexie-store` asserts at
 *  startup that this list matches the real schema. */
export const TABLE_KEYS = {
  tasks: 'id',
  relations: 'id',
  estimates: 'id',
  delays: 'id',
  timeBlocks: 'id',
  journals: 'id',
  scheduleLogs: 'id',
  tokenUsage: 'id',
  sessionResults: 'sessionId',
  sessionKda: 'sessionId',
  manualGames: 'id',
  stackEvents: 'id',
  kv: 'key',
} as const;
export type TableName = keyof typeof TABLE_KEYS;
export const TABLE_NAMES = Object.keys(TABLE_KEYS) as TableName[];

export type Row = Record<string, unknown>;
export type LibraryDump = Record<TableName, Row[]>;
/** Relative path → text. */
export type LibraryFiles = Record<string, string>;

export interface LibraryManifest {
  app: 'certain';
  kind: 'library';
  format: number;
  id: string;
  name: string;
  counts: Record<string, number>;
}

export type LibraryErrorCode = 'notLibrary' | 'newer' | 'damaged' | 'unsupportedValue';
export class LibraryError extends Error {
  constructor(
    readonly code: LibraryErrorCode,
    detail: string,
  ) {
    super(`${code}: ${detail}`);
  }
}

export const MANIFEST = 'library.json';
export const tablePath = (t: TableName) => `data/${t}.jsonl`;

/** Throws on anything JSON would drop or alter. `undefined` object fields are
 *  the one exception: absent and undefined mean the same throughout the app. */
function assertPlain(v: unknown, at: string): void {
  if (v === null || v === undefined || typeof v === 'string' || typeof v === 'boolean') return;
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new LibraryError('unsupportedValue', `${at} = ${v}`);
    return;
  }
  if (Array.isArray(v)) {
    v.forEach((x, i) => {
      if (x === undefined) throw new LibraryError('unsupportedValue', `${at}[${i}] = undefined`);
      assertPlain(x, `${at}[${i}]`);
    });
    return;
  }
  if (typeof v === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(v))) {
    for (const [k, x] of Object.entries(v)) assertPlain(x, `${at}.${k}`);
    return;
  }
  throw new LibraryError('unsupportedValue', `${at} (${Object.prototype.toString.call(v)})`);
}

export function encodeTable(table: TableName, rows: Row[]): string {
  const key = TABLE_KEYS[table];
  const id = (r: Row) => String(r[key]);
  return [...rows]
    .sort((a, b) => (id(a) < id(b) ? -1 : id(a) > id(b) ? 1 : 0))
    .map((r) => {
      assertPlain(r, `${table}/${id(r)}`);
      return `${JSON.stringify(r)}\n`;
    })
    .join('');
}

export function encodeLibrary(meta: { id: string; name: string }, dump: LibraryDump): LibraryFiles {
  const files: LibraryFiles = {};
  const counts: Record<string, number> = {};
  for (const t of TABLE_NAMES) {
    files[tablePath(t)] = encodeTable(t, dump[t]);
    counts[t] = dump[t].length;
  }
  const manifest: LibraryManifest = { app: 'certain', kind: 'library', format: LIBRARY_FORMAT, ...meta, counts };
  files[MANIFEST] = `${JSON.stringify(manifest, null, 2)}\n`;
  return files;
}

export function readManifest(text: string | undefined): LibraryManifest {
  let m: Partial<LibraryManifest>;
  try {
    m = JSON.parse(text ?? '') as Partial<LibraryManifest>;
  } catch {
    throw new LibraryError('notLibrary', MANIFEST);
  }
  if (m?.app !== 'certain' || m.kind !== 'library' || typeof m.id !== 'string' || typeof m.format !== 'number')
    throw new LibraryError('notLibrary', MANIFEST);
  if (m.format > LIBRARY_FORMAT) throw new LibraryError('newer', `format ${m.format}`);
  return { ...m, name: typeof m.name === 'string' ? m.name : '', counts: m.counts ?? {} } as LibraryManifest;
}

/** `strictCounts` off is for a folder the user edits by hand: the lines are
 *  then the truth, not the tally. Every line must still parse. */
export function decodeLibrary(
  files: LibraryFiles,
  { strictCounts = true }: { strictCounts?: boolean } = {},
): { manifest: LibraryManifest; dump: LibraryDump } {
  const manifest = readManifest(files[MANIFEST]);
  for (const t of Object.keys(manifest.counts))
    if (!(t in TABLE_KEYS)) throw new LibraryError('newer', `table ${t}`);
  const dump = {} as LibraryDump;
  for (const t of TABLE_NAMES) {
    const text = files[tablePath(t)];
    if (text === undefined) {
      // A table added after this library was saved. One it did have must be there.
      if (manifest.counts[t] === undefined) {
        dump[t] = [];
        continue;
      }
      throw new LibraryError('damaged', `${tablePath(t)} missing`);
    }
    const seen = new Set<string>();
    dump[t] = text
      .split(/\r?\n/)
      .filter((l) => l.trim() !== '')
      .map((line, i) => {
        let row: Row;
        try {
          row = JSON.parse(line) as Row;
        } catch {
          throw new LibraryError('damaged', `${tablePath(t)}:${i + 1}`);
        }
        const id = row?.[TABLE_KEYS[t]];
        if (typeof id !== 'string' || seen.has(id)) throw new LibraryError('damaged', `${tablePath(t)}:${i + 1} key`);
        seen.add(id);
        return row;
      });
    if (strictCounts && dump[t].length !== manifest.counts[t])
      throw new LibraryError('damaged', `${t}: ${dump[t].length} of ${manifest.counts[t]}`);
  }
  return { manifest, dump };
}

export const packLibrary = (files: LibraryFiles): string =>
  JSON.stringify({ app: 'certain', kind: 'library-file', format: LIBRARY_FORMAT, files });

export function unpackLibrary(text: string): LibraryFiles {
  let p: { app?: string; kind?: string; format?: number; files?: LibraryFiles };
  try {
    p = JSON.parse(text);
  } catch {
    throw new LibraryError('notLibrary', 'file');
  }
  if (p?.app !== 'certain' || p.kind !== 'library-file' || typeof p.files !== 'object' || p.files === null)
    throw new LibraryError('notLibrary', 'file');
  if ((p.format ?? 0) > LIBRARY_FORMAT) throw new LibraryError('newer', `format ${p.format}`);
  return p.files;
}
