import { beforeAll, expect, it, vi } from 'vitest';
import type { Task } from '@/types/domain';
import { liveProvider } from './agent/liveProvider.testdata';

/** The whole way with a made-up user, a real model and the real network: from
 *  nothing to chosen sources to the first brief.
 *  LIVE_AI=1 LIVE_WEB=1 npx vitest run whole.live */
const kv = new Map<string, unknown>();
const tasks = new Map<string, Task>();
vi.mock('@/db', () => ({
  store: {
    getKV: async (k: string) => structuredClone(kv.get(k)),
    setKV: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)),
    listKV: async () => [], listTasks: async () => [...tasks.values()], getTask: async (id: string) => tasks.get(id),
  },
}));
/** There is no DOM here, so pages are read with a few patterns; the rest is real. */
vi.mock('./agent/webTools', async (all) => {
  const real = await all<typeof import('./agent/webTools')>();
  const get = (u: string) => fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(20_000) }).then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))));
  const text = (h: string) => h.replace(/<(script|style|nav|footer|header|svg)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
  return {
    ...real,
    fetchUrl: async (u: string, n = 8000) => (real.publicAddress(u) ? get(u).then((h) => text(h).slice(0, n), (e: Error) => `[fetch_url] ${e.message}`) : '[fetch_url] not a public address'),
    webSearch: async (q: string) => (await real.searchOpen(q, 6)).map((h, i) => `${i + 1}. **${h.title}**\n   ${h.url}\n   > ${h.snippet}`).join('\n') || '[web_search] no results',
  };
});
beforeAll(() => void vi.stubGlobal('window', { fetch }));

it.runIf(process.env.LIVE_AI === '1' && !!process.env.LIVE_WEB)('from nothing to the first brief', async () => {
  const { loadStanding, watchSources } = await import('./standing');
  const { theEditions, theReceived, theSources } = await import('./agent/sources');
  const { theMessages } = await import('./agent/chats');
  const { buildTaskTreeIndex } = await import('./taskTree');
  const { DEFAULT_APP_PREFS } = await import('@/types/prefs');
  const { translate } = await import('./i18n');
  const now = Date.now();
  for (const [id, title] of [['g', '发布自己开发的 AI 桌面应用'], ['a', '接入 Claude Code 与各家模型接口'], ['b', '早睡早起']] as const)
    tasks.set(id, { id, title, status: 'todo', createdAt: now, updatedAt: now, ...(id === 'g' ? { deadline: now + 40 * 86_400_000 } : {}) } as Task);
  const list = [...tasks.values()];
  const o = {
    tasks: list, blocks: [], now, memory: '', typeOptions: [], t: (k: string, v?: Record<string, string | number>) => translate(k, 'zh', v),
    prefs: { ...DEFAULT_APP_PREFS, onboarded: true }, index: buildTaskTreeIndex(list, [{ id: 'r', fromTaskId: 'g', toTaskId: 'a', type: 'contains' as const, createdAt: 0 }]),
  };
  await loadStanding();
  const at = Date.now();
  await watchSources(o, liveProvider());
  console.log(`${theSources().length} sources in ${Math.round((Date.now() - at) / 1000)} s: ${theSources().map((s) => `${s.name}(${s.feed ? 'feed' : s.log ? 'log' : 'page'})`).join(', ')}`);
  expect(theSources().length).toBeGreaterThanOrEqual(6);
  // The last seven days are taken in and judged at once; nothing older.
  expect(theReceived().every((r) => r.at && r.at > now - 7 * 86_400_000)).toBe(true);
  const got = theReceived();
  const kept = got.filter((r) => r.tier !== 'skip');
  console.log(`${got.length} new; ${JSON.stringify(got.map((r) => [r.tier, r.from, r.title]), null, 0)}`);
  console.log(`${Math.round((Date.now() - at) / 1000)} s; ${JSON.stringify(theEditions()[0], null, 1)}`);
  console.log('said:', theMessages().map((m) => m.content).join('\n---\n') || 'nothing');
  expect(got.length).toBeGreaterThan(0);
  expect(kept.length).toBeLessThan(got.length);
  expect(theEditions()).toHaveLength(1);
  const { theSelf } = await import('./agent/self');
  console.log(JSON.stringify(theSelf(), null, 1));
  expect(theSelf().log).toHaveLength(1);
}, 300_000);
