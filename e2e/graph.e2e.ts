/** The graph with a made-up user: what a new line would run through makes way
 *  for it (docs/views/graph.md P1); a goal with stages is a row, and its name stays
 *  in sight (P3.1); what the app arranges it arranges evenly (P6). */
import { expect, test, type Page } from '@playwright/test';
import type { TaskStore } from '../src/db/store';
import { open, READY } from './fakeClaude';
import { misfits } from './fit';

const box = (page: Page, title: string) => page.locator('[data-graph-nodes] [data-graph-node]').filter({ has: page.getByText(title, { exact: true }) });

test('a line drawn across a task: the task goes out of its way, and stays there', async ({ page }) => {
  await page.addInitScript(() => localStorage.getItem('certain.appPrefs.v1') || localStorage.setItem('certain.appPrefs.v1', JSON.stringify({ onboarded: true, language: 'en', theme: 'light', autoFill: false, modules: { views: ['graph', 'agent'] }, chat: { open: false } })));
  await open(page, READY, 'en');
  await page.evaluate(async () => {
    const { store } = (await import(/* @vite-ignore */ '/src/db/index.ts' as string)) as { store: TaskStore };
    const goal = await store.createTask({ title: 'Ten pieces for the first show', status: 'todo', deadline: Date.now() + 9 * 86_400_000, graphHand: { inside: true } });
    for (const [i, title] of ['Throw', 'Photograph', 'Glaze'].entries()) {
      const t = await store.createTask({ title, status: 'todo' });
      await store.createRelation({ fromTaskId: goal.id, toTaskId: t.id, type: 'contains' });
      await store.updateTask(t.id, { graphX: i * 300, graphY: 0 });
    }
  });
  await page.reload();
  await expect(box(page, 'Glaze')).toBeVisible();
  await page.waitForTimeout(1500);
  const was = { throw: (await box(page, 'Throw').boundingBox())!, middle: (await box(page, 'Photograph').boundingBox())!, glaze: (await box(page, 'Glaze').boundingBox())! };
  expect(Math.abs(was.middle.y - was.throw.y)).toBeLessThan(2);

  await box(page, 'Throw').hover();
  const port = box(page, 'Throw').locator('[data-graph-port]');
  const ports = await port.evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }));
  const from = ports.reduce((a, b) => (b.x > a.x ? b : a));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(was.glaze.x - 40, was.glaze.y + 60, { steps: 6 });
  await page.mouse.move(was.glaze.x + 12, was.glaze.y + was.glaze.height / 2, { steps: 4 });
  await page.mouse.up();

  const through = () =>
    page.evaluate(() => {
      const nodes = [...document.querySelectorAll('[data-graph-nodes] [data-graph-node]')].filter((n) => n.textContent!.includes('Photograph') && !n.textContent!.includes('Ten pieces'));
      const r = nodes[0]!.getBoundingClientRect();
      const lines = [...document.querySelectorAll<SVGPathElement>('path')].filter((p) => / C /.test(p.getAttribute('d') ?? '') && p.getTotalLength() > 250 && p.getScreenCTM());
      return {
        lines: lines.length,
        hit: lines.some((p) => Array.from({ length: 101 }, (_, i) => p.getPointAtLength((p.getTotalLength() * i) / 100).matrixTransform(p.getScreenCTM()!)).some((q) => q.x > r.left && q.x < r.right && q.y > r.top && q.y < r.bottom)),
      };
    });
  await expect.poll(async () => (await through()).lines).toBeGreaterThan(0);
  await expect.poll(async () => (await through()).hit).toBe(false);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: '.cache/playwright/graph-line.png' });
  const now = { throw: (await box(page, 'Throw').boundingBox())!, glaze: (await box(page, 'Glaze').boundingBox())! };
  expect(Math.abs(now.throw.x - was.throw.x) + Math.abs(now.glaze.x - was.glaze.x)).toBeLessThan(3);
  expect(Math.abs(now.throw.y - now.glaze.y)).toBeLessThan(2);
  expect(await misfits(page, 'main')).toEqual([]);

  await page.reload();
  await expect(box(page, 'Glaze')).toBeVisible();
  await page.waitForTimeout(1500);
  expect((await through()).hit).toBe(false);
});

test('a library with projects: each is a goal with its stages in their weeks, named while its beginning is out of sight', async ({ page }) => {
  await page.addInitScript(() => localStorage.getItem('certain.appPrefs.v1') || localStorage.setItem('certain.appPrefs.v1', JSON.stringify({ onboarded: true, language: 'en', theme: 'light', autoFill: false, modules: { views: ['today', 'graph', 'agent'] }, chat: { open: false } })));
  await open(page, READY, 'en');
  await page.evaluate(async () => {
    const { store } = (await import(/* @vite-ignore */ '/src/db/index.ts' as string)) as { store: TaskStore };
    const DAY = 86_400_000;
    const now = Date.now();
    const d = new Date(now + 200 * DAY);
    const make = async (title: string, o: object, steps: [string, number][], ago?: number, line = true) => {
      const g = await store.createTask({ title, status: 'todo', type: 'grind', ...o } as Parameters<TaskStore['createTask']>[0]);
      let last: string | undefined;
      for (const [i, [s, h]] of steps.entries()) {
        const t = await store.createTask({ title: s, status: ago && ago > 7 ? 'done' : 'todo', type: 'grind', estimateMinutes: h * 60 });
        await store.createRelation({ fromTaskId: g.id, toTaskId: t.id, type: 'contains' });
        if (last && line) await store.createRelation({ fromTaskId: last, toTaskId: t.id, type: 'precedes' });
        if (ago !== undefined) {
          const b = await store.startTimeBlock(t.id);
          await store.stopTimeBlock(b.id, b.startedAt + 1);
          await store.updateTimeBlock(b.id, { startedAt: now - ago * DAY - 600_000 * i - 3_600_000 * h, endedAt: now - ago * DAY - 600_000 * i });
        }
        last = t.id;
      }
      return g;
    };
    const P = { project: 'A studio of their own' };
    await make('Find the clay that suits', { ...P, status: 'done', graphH: 300 }, [['Order five samples', 1], ['Fire each twice', 6], ['Choose one', 1]], 30);
    await make('Ten pieces for the first show', { ...P, status: 'done' }, [['Throw', 9], ['Glaze', 6], ['Photograph them by the window', 3]], 15);
    await make('The first twenty orders', { ...P, deadline: now + 9 * DAY }, [['Write what each piece is', 2], ['Open the shop page', 4], ['Tell those who came to the show', 2], ['Pack and send', 5]], 0.1);
    await make('Read Japanese menus', { project: 'Six weeks in Kyoto', deadline: now + 20 * DAY }, [['Learn the 46 hiragana', 5], ['Learn katakana', 5], ['Forty dishes by name', 6], ['Order aloud, recorded', 3], ['Numbers and prices', 2]], 1, false);
    await make('Renew the insurance', {}, [], undefined);
    await store.setKV('certain.projects.v1', { 'A studio of their own': { aim: 'Three hundred pieces sold a month', by: Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) }, 'Six weeks in Kyoto': { aim: 'Get by without English' } });
  });
  await page.reload();
  await page.getByRole('tab', { name: 'Graph' }).or(page.getByRole('button', { name: 'Graph', exact: true })).first().click().catch(() => {});
  await expect(box(page, 'The first twenty orders')).toBeVisible();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: '.cache/playwright/graph-row.png' });
  // The row is deepest where most time went, and no stage is deeper than the ground it stands on.
  const seen = await page.evaluate(() => {
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    const light = (c: string) => {
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, 1, 1);
      ctx.fillStyle = c;
      ctx.fillRect(0, 0, 1, 1);
      return [...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)].reduce((a, b) => a + b, 0);
    };
    const nodes = [...document.querySelectorAll<HTMLElement>('[data-graph-node]')];
    const of = (t: string) => nodes.find((n) => n.textContent!.startsWith(t))!;
    const row = of('A studio of their own');
    const stops = [...getComputedStyle(row).backgroundImage.matchAll(/((?:color|rgba?|oklab|oklch)\([^)]*\)) (-?[\d.]+)px/g)].map((m) => ({ x: Number(m[2]), l: light(m[1]!) }));
    const at = (x: number) => [...stops].reverse().find((s) => s.x <= x)?.l ?? stops[0]!.l;
    return ['Find the clay that suits', 'Ten pieces for the first show', 'The first twenty orders'].map((t) => {
      const n = of(t);
      return { ground: at(n.offsetLeft - row.offsetLeft + 1), box: light(getComputedStyle(n).backgroundImage.match(/(?:color|rgba?|oklab|oklch)\([^)]*\)/)![0]) };
    });
  });
  for (const s of seen) expect(s.ground, JSON.stringify(seen)).toBeLessThanOrEqual(s.box + 3);
  expect(seen[1]!.ground, JSON.stringify(seen)).toBeLessThan(seen[0]!.ground - 10);
  const names = page.locator('[data-graph-row-names] > div');
  const studio = names.filter({ hasText: 'A studio of their own' });
  await expect(names).toHaveCount(2);
  const at = async (t: string) => (await box(page, t).boundingBox())!;
  const canvas = page.locator('[data-layout-viewport]').filter({ has: page.locator('[data-graph-nodes]') });
  const row = await at('A studio of their own');
  const now = await at('The first twenty orders');
  // Its beginning is weeks back: its name holds to the edge, clear of the boxes' own titles.
  expect(row.x).toBeLessThan((await canvas.boundingBox())!.x);
  await expect(studio).toBeVisible();
  const chip = (await studio.locator('span').boundingBox())!;
  expect(chip.y).toBeGreaterThanOrEqual(row.y);
  expect(chip.y + chip.height).toBeLessThanOrEqual(now.y);
  // Scrolled to where it begins, the title itself is there and the name goes.
  await canvas.hover();
  await page.mouse.wheel(row.x - 300, 0);
  await expect(studio).toBeHidden();
  const [a, b] = [await at('Find the clay that suits'), await at('Ten pieces for the first show')];
  await page.screenshot({ path: '.cache/playwright/graph-row-start.png' });
  expect(b.x).toBeGreaterThan(a.x + a.width);
  expect(Math.abs((await at('Order five samples')).x - a.x)).toBeLessThan(30);
  expect(await misfits(page, 'main')).toEqual([]);

  // Moved by hand, it stays where it was put; asked to, the app arranges the box again.
  const choose = await at('Choose one');
  await page.mouse.move(choose.x + choose.width / 2, choose.y + choose.height / 2 + 6);
  await page.mouse.down();
  await page.mouse.move(choose.x + choose.width / 2 + 40, choose.y + choose.height / 2 + 40, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(800);
  await page.screenshot({ path: '.cache/playwright/graph-hand.png' });
  expect((await at('Choose one')).y - (await at('Order five samples')).y).toBeGreaterThan(20);
  await box(page, 'Find the clay that suits').click({ button: 'right', position: { x: 120, y: 12 } });
  await page.getByText('Arrange its sub-tasks').click();
  await expect.poll(async () => Math.abs((await at('Choose one')).y - (await at('Order five samples')).y)).toBeLessThan(2);
  // And the box, pulled larger than it need be, is drawn around them again.
  await expect.poll(async () => (await at('Find the clay that suits')).height).toBeLessThan(150);

  await page.getByRole('button', { name: 'Today', exact: true }).first().click();
  const head = page.locator('[data-staged="A studio of their own"]');
  await expect(head).toContainText('The first twenty orders');
  await expect(head).toContainText('Three hundred pieces sold a month');
  await expect(head).not.toContainText('Find the clay that suits');
  await head.scrollIntoViewIfNeeded();
  await page.screenshot({ path: '.cache/playwright/today-stages.png' });
  expect(await misfits(page, 'main')).toEqual([]);
});
