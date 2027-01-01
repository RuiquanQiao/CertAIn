/** For tests that write to the assistant's memory: what the page and the library
 *  offer it, kept in this process. `vi.mock('@/db', () => import('./memory.testdata'))` */
export const kv = new Map<string, unknown>();
export const store = {
  getKV: async (k: string) => kv.get(k),
  setKV: async (k: string, v: unknown) => void kv.set(k, v),
  listKV: async () => [],
  listManualGames: async () => [],
};
const kept = new Map<string, string>();
const page = new EventTarget() as EventTarget & { localStorage?: unknown };
page.localStorage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
(globalThis as { window?: unknown }).window ??= page;
