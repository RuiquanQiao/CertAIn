import { mkdirSync, writeFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import type { PageId } from '../../src/lib/flow/spec';
import { newly, wordsOf } from '../../src/lib/flow/atoms';
import type { Measured, Told, Value } from '../../src/lib/flow/judge';
import { MEASURED, factOf } from '../../src/lib/flow/shown';
import { desktop, enter, standStill, still, type Seen } from './measure';
import { PART, VALUES, VIEWS, WAYS } from './pages';
import { CHANGES, world, type World } from './world';

/** What src/lib/flow/measured.json is made of: each fact is changed in turn and
 *  nothing else, and what every page answers is written down. GitHub does so for
 *  every push (FLOW_RECORD) and puts the new record in place; without that, the
 *  answers are held against the record there is. The app is the real one in a browser;
 *  only its clock stands still. */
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
const values = (p: Pictures, when?: string): Value[] => VALUES.map((v) => ({
  what: v.what,
  ...(when ? { when } : {}),
  // A page need not always give it; as things are to begin with, it has to.
  pages: Object.fromEntries(Object.entries(v.on).map(([id, read]) => [id, read!(p[id]!.text.join(' ¦ ')) ?? (when ? '' : 'not found')]).filter(([, x]) => x)),
}));
const clash = (v: Value) => new Set(Object.values(v.pages)).size > 1;
const told = (c: { what: string; of?: string }, before: Pictures, after: Pictures, w: World): Told => {
  const [words, ids] = [wordsOf(w), Object.keys(before)];
  const says = ids.filter((p) => !same(before[p]!.text, after[p]!.text));
  return {
    fact: factOf(c.what), what: c.what, ...(c.of ? { of: c.of } : {}),
    says: Object.fromEntries(says.map((p) => [p, newly(before[p]!.text, after[p]!.text, words)])),
    looks: ids.filter((p) => !says.includes(p) && !same(before[p]!.look, after[p]!.look)),
  };
};
/** Put on record, or held against it. */
const RECORD = process.env.FLOW_RECORD;
const settle = (name: string, now: Partial<Measured>) => {
  if (RECORD) { mkdirSync(RECORD, { recursive: true }); writeFileSync(`${RECORD}/${name}.json`, JSON.stringify(now)); return; }
  for (const t of now.told ?? []) expect.soft(t).toEqual(MEASURED.told.find((m) => m.what === t.what && m.of === t.of));
  for (const v of now.values ?? []) expect.soft(v).toEqual(MEASURED.values.find((m) => m.what === v.what && m.when === v.when) ?? { ...v, pages: 'not on record' });
  for (const l of now.live ?? []) expect.soft(l).toEqual(MEASURED.live.find((m) => m.act === l.act));
};

const N = 14;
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
  const now: Measured = { told: [], values: g === groups[0] ? values(base) : [], live: [] };
  for (const c of g.on) {
    const w = world(views);
    c.do(w);
    const after = await all(page, w);
    now.told.push(told(c, base, after, w));
    // Whatever is changed, no two pages may come to disagree.
    const name = c.of ? `${c.what}（${c.of}）` : c.what;
    now.values.push(...values(after, name).filter((v, i) => clash(v) && !same(v.pages, values(base)[i]!.pages)));
  }
  settle(g.name, now);
});

/** Every length of time written there, in minutes. */
const minutes = (text: string[]) => text.flatMap((x) => [...x.matchAll(/(?:(\d+) ?(?:h|小时))? ?(?:(\d+) ?(?:m(?!\w)|分钟))?/g)].filter((m) => m[1] || m[2]).map((m) => Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0)));
test('one quantity has one value, whichever page gives it', async ({ page }) => {
  test.setTimeout(120_000);
  await standStill(page);
  const before = await all(page, world(views));
  const w = world(views);
  CHANGES.find((c) => c.what === '估时' && !c.of)!.do(w);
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
  '勾选完成一件任务': async (page: Page) => {
    await WAYS.checklist![0]!(page);
    await page.locator('main [data-task-id="b"] button').nth(1).click();
  },
  '把任务移出今天': async (page: Page) => {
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
  if (!RECORD) for (const p of Object.keys(live)) expect.soft({ p, ...live[p] }).toEqual({ p, ...anew[p] });
  settle(name, { live: [{ act: name, late: Object.keys(live).filter((p) => !same(live[p], anew[p])) }] });
});
