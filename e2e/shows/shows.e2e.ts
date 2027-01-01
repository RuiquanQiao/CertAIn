import { expect, test, type Page } from '@playwright/test';
import type { PageId } from '../../src/lib/flow/spec';
import { SHOWN } from '../../src/lib/flow/shown';
import { desktop, enter, standStill, still, type Seen } from './measure';
import { PART, VIEWS, WAYS } from './pages';
import { CHANGES, world, type World } from './world';

/** src/lib/flow/shown.ts, held against the screen: each fact is changed in turn
 *  and nothing else, and the pages that look different have to be the ones it
 *  says. The app is the real one in a browser; only its clock stands still. */
test.use({ trace: 'off', screenshot: 'off', viewport: { width: 1600, height: 1400 } });
type Pictures = Record<string, Seen>;
const views = [...VIEWS, 'agent'];
async function picture(page: Page, id: PageId): Promise<Seen> {
  const all: Seen = { text: [], look: [] };
  for (const go of WAYS[id]!) {
    await go(page);
    const s = await still(page, PART[id]);
    all.text.push(...s.text);
    all.look.push(...s.look);
  }
  return all;
}
async function pictures(page: Page): Promise<Pictures> {
  const r: Pictures = {};
  for (const id of Object.keys(WAYS) as PageId[]) r[id] = await picture(page, id);
  // The contents lie over the rest.
  await page.keyboard.press('Escape');
  await page.locator('[data-heard]').waitFor({ state: 'hidden' });
  return r;
}
const all = async (page: Page, w: World) => (await enter(page, w), pictures(page));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const differing = (a: Pictures, b: Pictures) => ({
  says: Object.keys(a).filter((p) => !same(a[p]!.text, b[p]!.text)).sort(),
  looks: Object.keys(a).filter((p) => same(a[p]!.text, b[p]!.text) && !same(a[p]!.look, b[p]!.look)).sort(),
});

const N = 12;
const groups = [
  ...Array.from({ length: N }, (_, n) => ({ name: `${n + 1} of ${N}`, on: CHANGES.filter((c) => !c.desktop).filter((_, i) => i % N === n) })),
  { name: 'desktop app', on: CHANGES.filter((c) => c.desktop) },
];
for (const g of groups) test(`each page tells what it is said to: ${g.name}`, async ({ page }) => {
  test.setTimeout(300_000);
  await standStill(page);
  if (g.on.some((c) => c.desktop)) await desktop(page);
  const base = await all(page, world(views));
  // With nothing changed nothing differs, or the rest would mean nothing.
  const again = await all(page, world(views));
  for (const p of Object.keys(base)) expect({ p, ...again[p] }).toEqual({ p, ...base[p] });
  for (const c of g.on) {
    const w = world(views);
    c.do(w);
    const claim = SHOWN.find((s) => s.what === c.what);
    expect.soft({ what: c.what, ...differing(base, await all(page, w)) }).toEqual({ what: c.what, says: [...(claim?.says ?? [])].sort(), looks: [...(claim?.looks ?? [])].sort() });
  }
});

/** Every length of time written there, in minutes. */
const minutes = (text: string[]) => text.flatMap((x) => [...x.matchAll(/(?:(\d+) ?(?:h|小时))? ?(?:(\d+) ?(?:m(?!\w)|分钟))?/g)].filter((m) => m[1] || m[2]).map((m) => Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0)));
test('one quantity has one value, whichever page gives it', async ({ page }) => {
  test.setTimeout(120_000);
  await standStill(page);
  const before = await all(page, world(views));
  const w = world(views);
  CHANGES.find((c) => c.what === '估时')!.do(w);
  const now = await all(page, w);
  // 谈妥供货 from 120 to 157 minutes, 45 of them done; 装好冷柜 180; 选定铺面 90.
  const known = new Map([[157, 'the task'], [112, 'left of it'], [427, 'the goal'], [292, 'left of the goal'], [337, 'on the stack'], [142, 'for tomorrow'], [236, 'the task, judging by the past'], [641, 'the goal, judging by the past']]);
  for (const [p, s] of Object.entries(now)) {
    const was = minutes(before[p]!.text);
    expect.soft({ p, unknown: [...new Set(minutes(s.text))].filter((m) => !was.includes(m) && !known.has(m)) }).toEqual({ p, unknown: [] });
  }
  for (const p of ['graph', 'table', 'checklist', 'kanban', 'swimlane']) expect.soft({ p, goal: minutes(now[p]!.text).includes(427) }).toEqual({ p, goal: true });
  // The same work, the same pace, the same day.
  const [today, stack] = [now.today!.text.join(' '), now.stack!.text.join(' ')];
  expect(today).toContain('每天约可投入 3 小时');
  expect(today).toMatch(/3月12日/);
  expect(stack).toMatch(/1\.6 天 · 3 月 12 日/);
});

for (const [name, act] of Object.entries({
  'ticking a task off': async (page: Page) => {
    await WAYS.checklist![0]!(page);
    await page.locator('main [data-task-id="b"] button').nth(1).click();
  },
  'taking a task off today': async (page: Page) => {
    await WAYS.today![0]!(page);
    await page.locator('main').getByRole('button', { name: '移出今天' }).first().click();
  },
})) test(`a change reaches every page that is already open: ${name}`, async ({ page }) => {
  test.setTimeout(120_000);
  await standStill(page);
  await all(page, world(views));
  await act(page);
  const live = await pictures(page);
  await page.reload();
  await page.locator('nav[data-views]').waitFor();
  const anew = await pictures(page);
  for (const p of Object.keys(live)) expect.soft({ p, ...live[p] }).toEqual({ p, ...anew[p] });
});
