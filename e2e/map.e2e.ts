import { expect, test } from '@playwright/test';
import { pathToFileURL } from 'node:url';

/** docs/information-flow.html, opened from the disk as a reader would. */
const MAP = pathToFileURL('docs/information-flow.html').href;
const broken: string[] = [];
test.beforeEach(async ({ page }) => {
  broken.length = 0;
  page.on('pageerror', (e) => broken.push(e.message));
  page.on('console', (m) => void (m.type() === 'error' && broken.push(m.text())));
  await page.goto(MAP);
});
test.afterEach(() => expect(broken).toEqual([]));

/** What does not fit its box, on the canvas or beside it. */
const spills = (page: import('@playwright/test').Page) => page.evaluate(() => {
  const side = document.querySelector('aside')!, out: string[] = [];
  if (side.scrollWidth > side.clientWidth) out.push('the words beside it');
  for (const n of document.querySelectorAll<HTMLElement>('.node')) {
    const r = document.createRange(), box = n.getBoundingClientRect();
    for (const t of n.querySelectorAll('b, .asks, .slot, .count')) { r.selectNodeContents(t); const b = r.getBoundingClientRect(); if (b.right > box.right + 8 || b.bottom > box.bottom + 1) out.push(t.textContent!); }
    for (const c of n.querySelectorAll('.count')) { const e = n.querySelector('.en')!; if (e.getBoundingClientRect().right > c.getBoundingClientRect().left && Math.abs(e.getBoundingClientRect().top - c.getBoundingClientRect().top) < 8) out.push(`${e.textContent} under its count`); }
  }
  return out;
});

test('the graph says of Today and Blueprint that they are one page, and is satisfied when they are', async ({ page }) => {
  const side = page.locator('aside');
  await expect(side.locator('h2')).toHaveText('四项检测全部通过');
  await page.getByRole('button', { name: /^合并前/ }).click();
  await expect(side).toContainText('蓝图（Blueprint）应并入今天（Today）');
  await page.locator('.tag', { hasText: '重合' }).click();
  await expect(side.locator('h2')).toHaveText('蓝图 与 今天');
  await page.getByRole('button', { name: '假设把蓝图并入今天' }).click();
  await expect(side).not.toContainText('应并入');
  await expect(page.locator('[data-node="desk"]')).toHaveCount(0);
  await page.getByRole('button', { name: '取消假设' }).click();
  await expect(side).toContainText('应并入');
});

test('without a page, what only it told is missed at once', async ({ page }) => {
  await page.locator('.node [data-page="brief"]').click();
  await page.getByRole('button', { name: '假设没有这一页' }).click();
  await expect(page.locator('aside')).toContainText('在默认显示的页面上都看不到');
});

for (const [width, height] of [[1920, 1000], [1280, 720], [700, 900]] as const) test(`everything fits its place: ${width} by ${height}`, async ({ page }) => {
  await page.setViewportSize({ width, height });
  for (const v of ['现在', /^合并前/]) {
    await page.getByRole('button', { name: v }).first().click();
    expect(await spills(page)).toEqual([]);
    for (const q of ['[data-page="today"]', '[data-page="detail"]']) { await page.locator(`.node ${q}`).evaluate((b: HTMLElement) => b.click()); expect(await spills(page)).toEqual([]); }
    await page.locator('[data-fact="估时"]').evaluate((b: HTMLElement) => b.click());
    expect(await spills(page)).toEqual([]);
  }
});

test('nodes and canvas follow the pointer, and a drag is not a click', async ({ page }) => {
  const node = page.locator('[data-node="graph"]'), was = (await node.boundingBox())!;
  await page.mouse.move(was.x + 40, was.y + 10);
  await page.mouse.down(); await page.mouse.move(was.x + 100, was.y + 50, { steps: 4 }); await page.mouse.up();
  const now = (await node.boundingBox())!;
  expect([Math.round(now.x - was.x), Math.round(now.y - was.y)]).toEqual([60, 40]);
  await expect(page.locator('aside h2')).toHaveText('四项检测全部通过');
  await page.mouse.wheel(0, -400);
  expect((await node.boundingBox())!.width).toBeGreaterThan(was.width * 1.3);
  await page.getByRole('button', { name: '显示全部' }).click();
  await node.locator('button').click();
  await expect(page.locator('aside h2')).toContainText('关系图');
  await page.keyboard.press('Escape');
  await expect(page.locator('aside h2')).toHaveText('四项检测全部通过');
});
