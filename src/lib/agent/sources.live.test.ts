import { beforeAll, expect, it, vi } from 'vitest';
import { SHELF } from './shelf';

vi.mock('@/db', () => ({ store: { getKV: async () => undefined, setKV: async () => {} } }));

/** Asks every shelved source over the real network. Run after changing the
 *  shelf: LIVE_WEB=1 npx vitest run sources.live */
beforeAll(() => void vi.stubGlobal('window', { fetch }));
it.runIf(process.env.LIVE_WEB)('every source on the shelf answers with entries', async () => {
  const { findWay } = await import('./sources');
  const bad: string[] = [];
  const rest = [...SHELF];
  await Promise.all(Array.from({ length: 12 }, async () => {
    for (let x = rest.shift(); x; x = rest.shift()) {
      const way = (await findWay(x.url)) ?? (await findWay(x.url));
      const newest = way && Math.max(0, ...way.items.map((i) => i.at ?? 0));
      console.log(`${way ? 'ok ' : 'BAD'} ${x.name} | ${way?.feed ? 'feed' : way?.log ? 'log' : 'links'} | ${way?.items.length} | ${newest ? new Date(newest).toISOString().slice(0, 10) : '-'} | ${way?.items[0]?.title.slice(0, 60)}`);
      if (!way) bad.push(x.name);
    }
  }));
  expect(bad).toEqual([]);
}, 110_000);
