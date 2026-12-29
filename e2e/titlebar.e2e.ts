/** The desktop window's own title bar (docs/ui-chrome.md U12). What only the
 *  real window can show, moving, snapping, is checked on the bench copy. */
import { expect, test, type Page } from '@playwright/test';
import { open, READY } from './fakeClaude';

const calls = (page: Page) => page.evaluate(() => (window as any).windowCalls ?? []);
const controls = (page: Page) => page.locator('[data-window-controls] button');

test('minimise, maximise, restore and close, each in the corner the bar leaves free', async ({ page }) => {
  await open(page, READY, 'en');
  await expect(controls(page)).toHaveCount(3);
  for (const width of [1400, 880]) {
    await page.setViewportSize({ width, height: 640 });
    const at = await controls(page).evaluateAll((all) => all.map((b) => b.getBoundingClientRect().toJSON()));
    expect(at.map((r) => [r.top, r.height, r.width])).toEqual([[0, 44, 46], [0, 44, 46], [0, 44, 46]]);
    expect(at[2].right).toBe(width);
    const last = await page.locator('[data-workspace-bar] button').last().boundingBox();
    expect(last!.x + last!.width).toBeLessThanOrEqual(at[0].left);
    // The native window that offers the snap layouts lies exactly on the button.
    await expect.poll(() => page.evaluate(() => (window as any).maxButton)).toEqual({ x: at[1].left, y: 0, width: 46, height: 44 });
  }
  await page.getByRole('button', { name: 'Minimize' }).click();
  await page.getByRole('button', { name: 'Maximize' }).click();
  await page.getByRole('button', { name: 'Restore' }).click();
  await expect(page.getByRole('button', { name: 'Maximize' })).toBeVisible();
  await controls(page).last().click();
  expect(await calls(page)).toEqual(['minimize', 'toggle_maximize', 'toggle_maximize', 'close']);
});

test('the pointer over the native part shows on the button', async ({ page }) => {
  await open(page, READY, 'en');
  const say = (payload: string) => page.evaluate((payload) => (window as any).heard['titlebar-max']({ payload }), payload);
  const max = controls(page).nth(1);
  const plain = await max.evaluate((b) => getComputedStyle(b).backgroundColor);
  await say('over');
  await expect(max).toHaveClass(/wc-over/);
  await expect.poll(() => max.evaluate((b) => getComputedStyle(b).backgroundColor)).not.toBe(plain);
  await say('out');
  await expect(max).not.toHaveClass(/wc-over/);
});

test('empty parts of the bar move the window, tabs and buttons do not', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 800 });
  await open(page, READY, 'en');
  const drags = (x: number, y: number) =>
    page.evaluate(([x, y]) => {
      const el = document.elementFromPoint(x!, y!)!;
      return !el.closest('button') && el.hasAttribute('data-tauri-drag-region');
    }, [x, y]);
  expect(await drags(900, 22)).toBe(true);
  expect(await drags(4, 4)).toBe(true);
  const tab = (await page.locator('[data-view]').first().boundingBox())!;
  expect(await drags(tab.x + 20, tab.y + 10)).toBe(false);

  await page.locator('[data-open-settings]').click();
  await expect(page.locator('[data-settings]')).toBeVisible();
  expect(await drags(300, 10), 'with a dialog open').toBe(true);
  await page.getByRole('button', { name: 'Minimize' }).click();
  await expect(page.locator('[data-settings]')).toBeVisible();
  expect(await calls(page)).toEqual(['minimize']);
});

test('a right click on the bar opens the app\'s own window menu', async ({ page }) => {
  await open(page, READY, 'en');
  await page.mouse.click(700, 22, { button: 'right' });
  await expect(page.getByRole('menuitem')).toHaveText(['Maximize', 'Minimize', /Close/]);
  await page.getByRole('menuitem', { name: 'Maximize' }).click();
  expect(await calls(page)).toEqual(['toggle_maximize']);
  await page.locator('[data-open-settings]').click({ button: 'right' });
  await expect(page.getByRole('menuitem')).toHaveCount(0);
});

test('a browser tab has no window buttons', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('[data-workspace-bar]')).toBeVisible();
  await expect(page.locator('[data-window-controls]')).toHaveCount(0);
});
