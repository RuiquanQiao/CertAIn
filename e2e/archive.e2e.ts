/** Archiving: tasks leave the planning views, their time stays, and they come back. */
import { expect, test, type Page } from '@playwright/test';
import type { TaskStore } from '../src/db/store';

async function open(page: Page, view: string, lang: 'zh' | 'en' = 'zh') {
  await page.addInitScript(({ view, lang }) => {
    if (localStorage.getItem('certain.appPrefs.v1')) return;
    localStorage.setItem('certain.appPrefs.v1', JSON.stringify({ onboarded: true, language: lang, modules: { views: [view, 'agent'] } }));
  }, { view, lang });
  await page.goto('/');
  await page.evaluate(async () => {
    const url = '/src/db/index.ts';
    const { store } = (await import(/* @vite-ignore */ url)) as { store: TaskStore };
    const goal = await store.createTask({ title: 'Goal Alpha', status: 'doing', deadline: Date.now() + 864e5 });
    const kid = await store.createTask({ title: 'Kid Beta', status: 'todo', deadline: Date.now() + 864e5 });
    await store.createTask({ title: 'Solo Gamma', status: 'todo', deadline: Date.now() + 864e5 });
    await store.createRelation({ fromTaskId: goal.id, toTaskId: kid.id, type: 'contains' });
  });
  await page.reload();
  await page.waitForTimeout(1200);
}
/** Through the bar where there is one, else the table's filter panel. */
async function showArchive(page: Page) {
  const bar = page.locator('[data-scope-bar] button');
  if (await bar.count()) return bar.click();
  await page.locator('main button:has(.lucide-list-filter)').first().click();
  await page.locator('[data-filter-archived]').click();
  await page.keyboard.press('Escape');
}
const dbArchived = (page: Page) =>
  page.evaluate(async () => {
    const url = '/src/db/index.ts';
    const { store } = (await import(/* @vite-ignore */ url)) as { store: TaskStore };
    return (await store.listTasks()).filter((t) => t.archivedAt !== undefined).map((t) => t.title).sort();
  });
const seen = (page: Page, s: string) => page.locator('main').getByText(s, { exact: true }).filter({ visible: true });

for (const view of ['table', 'graph']) {
  test(`archive · ${view}: right-click takes the subtree, undo and scope bring it back`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await open(page, view);
    await seen(page, 'Goal Alpha').first().click({ button: 'right' });
    await page.getByRole('menuitem', { name: '归档', exact: true }).click();
    await expect(seen(page, 'Goal Alpha')).toHaveCount(0);
    expect(await dbArchived(page)).toEqual(['Goal Alpha', 'Kid Beta']);
    await expect(page.locator('[data-archive-notice]')).toContainText('已归档 2 项任务');
    await page.locator('[data-archive-notice]').getByText('撤销').click();
    await expect(seen(page, 'Goal Alpha').first()).toBeVisible();
    expect(await dbArchived(page)).toEqual([]);

    await expect(page.locator('[data-scope-bar]')).toHaveCount(0);
    // Archive everything, so the bar that leads to the archive appears.
    for (const name of ['Goal Alpha', 'Solo Gamma']) {
      const word = seen(page, name).first();
      // The right end of the title: on the graph the toolbar can lie over its middle.
      await word.click({ button: 'right', position: { x: (await word.boundingBox())!.width - 4, y: 10 } });
      await page.getByRole('menuitem', { name: '归档', exact: true }).click();
      await expect(seen(page, name)).toHaveCount(0);
    }
    await showArchive(page);
    await expect(seen(page, 'Goal Alpha').first()).toBeVisible();
    await seen(page, 'Goal Alpha').first().click({ button: 'right' });
    await page.getByRole('menuitem', { name: '取消归档', exact: true }).click();
    await page.locator('[data-scope-bar] button').click();
    await expect(seen(page, 'Goal Alpha').first()).toBeVisible();
    expect(errors).toEqual([]);
  });
}

for (const view of ['checklist', 'table', 'graph', 'calendar', 'kanban', 'swimlane']) {
  test(`archive · ${view}: everything archived opens empty and still works`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await open(page, view);
    await page.evaluate(async () => {
      const url = '/src/db/index.ts';
      const { store } = (await import(/* @vite-ignore */ url)) as { store: TaskStore };
      await store.setArchived((await store.listTasks()).map((t) => t.id), Date.now());
    });
    // The lanes hold goals only; a standalone task is not one.
    const name = view === 'swimlane' ? 'Goal Alpha' : 'Solo Gamma';
    await page.reload();
    await page.waitForTimeout(1200);
    await expect(seen(page, name)).toHaveCount(0);
    await page.screenshot({ path: `.cache/playwright/archive-${view}-empty.png` });
    await showArchive(page);
    await page.waitForTimeout(800);
    await page.screenshot({ path: `.cache/playwright/archive-${view}-archive.png` });
    await expect(seen(page, name).first()).toBeAttached();
    expect(errors).toEqual([]);
  });
}

test('archive · a task made while viewing the archive is shown as current', async ({ page }) => {
  await open(page, 'table', 'en');
  await showArchive(page);
  await page.locator('main input').first().fill('Fresh start');
  await page.keyboard.press('Enter');
  await expect(seen(page, 'Fresh start').first()).toBeVisible();
  await expect(page.locator('[data-scope-bar]')).toHaveCount(0);
});

test('archive · the goal list in statistics drops archived goals', async ({ page }) => {
  // Not on the page until it is added to it.
  await page.addInitScript(() => localStorage.setItem('certain.analyticsBlocks.v3', JSON.stringify([[{ id: 'c', blocks: [{ id: 'g', kind: 'goals' }, { id: 'b', kind: 'goalBreakdown' }] }]])));
  await open(page, 'analytics');
  await expect(page.locator('[data-goal-card]')).toHaveCount(1); // Goal Alpha; Solo Gamma stands alone
  await page.evaluate(async () => {
    const url = '/src/db/index.ts';
    const { store } = (await import(/* @vite-ignore */ url)) as { store: TaskStore };
    const solo = (await store.listTasks()).find((t) => t.title === 'Solo Gamma')!;
    await store.startTimeBlock(solo.id);
  });
  await page.evaluate(async () => {
    const url = '/src/db/index.ts';
    const { store } = (await import(/* @vite-ignore */ url)) as { store: TaskStore };
    await store.setArchived((await store.listTasks()).map((t) => t.id), Date.now());
  });
  await page.reload();
  await page.waitForTimeout(1200);
  await expect(page.locator('[data-goal-card]')).toHaveCount(0);
  // The charts are a record: time spent on an archived goal is still there.
  await expect(page.locator('main').getByText('Solo Gamma').first()).toBeAttached();
});
