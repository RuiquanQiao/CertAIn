/** The graph with a made-up user: what a new line would run through makes way
 *  for it, and a goal says which project it is a stage of (docs/views/graph.md P1). */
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
    const goal = await store.createTask({ title: 'Ten pieces for the first show', status: 'todo', project: 'A studio of their own', deadline: Date.now() + 9 * 86_400_000 });
    for (const [i, title] of ['Throw', 'Photograph', 'Glaze'].entries()) {
      const t = await store.createTask({ title, status: 'todo' });
      await store.createRelation({ fromTaskId: goal.id, toTaskId: t.id, type: 'contains' });
      await store.updateTask(t.id, { graphX: i * 300, graphY: 0 });
    }
  });
  await page.reload();
  await expect(box(page, 'Glaze')).toBeVisible();
  await expect(page.locator('[data-graph-project]')).toHaveText('A studio of their own');
  await page.waitForTimeout(1500);
  const bar = (await page.getByText('100%', { exact: true }).boundingBox())!;
  expect((await page.locator('[data-graph-project]').boundingBox())!.y).toBeGreaterThan(bar.y + bar.height + 8);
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
