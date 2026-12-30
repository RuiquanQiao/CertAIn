import { expect, it } from 'vitest';
import { JUDGED, SIDES, grouped, readTags, sortOut, valueOf, type Judged } from './facets';
import { SHELF } from './shelf';

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;
const s = (more: object = {}) => ({ goals: [], by: 'assistant' as const, addedAt: NOW - 14 * DAY, came: 0, told: 0, ...more });

it('every source on the shelf is placed on every side', () => {
  for (const x of SHELF) for (const k of Object.keys(JUDGED) as Judged[]) expect(JUDGED[k] as readonly string[], `${x.name} ${k}`).toContain(x.tags[k]);
  // A side on which they are all alike tells nothing.
  for (const k of Object.keys(JUDGED) as Judged[]) expect(new Set(SHELF.map((x) => x.tags[k])).size, k).toBeGreaterThan(1);
});
it('what it has brought is counted, not judged', () => {
  expect([s(), s({ came: 9 }), s({ came: 20, told: 1 }), s({ came: 5, told: 2 })].map((x) => valueOf(x, 'use', NOW))).toEqual(['new', 'none', 'some', 'often']);
  expect([s({ came: 40 }), s({ came: 3 }), s({ came: 1 }), s({ came: 9, addedAt: NOW - DAY })].map((x) => valueOf(x, 'pace', NOW))).toEqual(['daily', 'weekly', 'rare', 'watching']);
  expect(valueOf(s({ feed: 'x', failed: 5 }), 'way')).toBe('broken');
  for (const side of SIDES) expect(typeof valueOf(s(), side, NOW)).toBe('string');
});
it('groups come in the order of the values, the unknown last', () => {
  const list = [s(), s({ tags: { origin: 'hub' } }), s({ tags: { origin: 'official' } })];
  expect(grouped(list, (x) => valueOf(x, 'origin'), 'origin').map(([k]) => k)).toEqual(['official', 'hub', '']);
});
it('only values there are get in; one left out is not asked about again', async () => {
  expect(readTags({ origin: 'hub', stake: 'rich', x: 1 })).toEqual({ origin: 'hub' });
  const provider = { chat: async () => ({ content: '{"list":[{"n":2,"origin":"maker"}]}' }) };
  const got = await sortOut(provider as never, [{ id: 'a', name: 'A', url: 'u' }, { id: 'b', name: 'B', url: 'v' }]);
  expect([...got]).toEqual([['a', {}], ['b', { origin: 'maker' }]]);
});
