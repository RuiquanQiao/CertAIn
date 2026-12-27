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

    await seen(page, 'Goal Alpha').first().click({ button: 'right' });
    await page.getByRole('menuitem', { name: '归档', exact: true }).click();
    await page.locator('[data-scope=archive]').click();
    await expect(seen(page, 'Goal Alpha').first()).toBeVisible();
    await expect(seen(page, 'Solo Gamma')).toHaveCount(0);
    await seen(page, 'Goal Alpha').first().click({ button: 'right' });
    await page.getByRole('menuitem', { name: '取消归档', exact: true }).click();
    await page.locator('[data-scope=current]').click();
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
    await page.reload();
    await page.waitForTimeout(1200);
    await expect(seen(page, 'Solo Gamma')).toHaveCount(0);
    await page.screenshot({ path: `.cache/playwright/archive-${view}-empty.png` });
    await page.locator('[data-scope=archive]').click();
    await page.waitForTimeout(800);
    await page.screenshot({ path: `.cache/playwright/archive-${view}-archive.png` });
    await expect(seen(page, 'Solo Gamma').first()).toBeAttached();
    // Labels on the switch are whole, in the narrow sidebar too.
    for (const b of await page.locator('[data-scope]').all())
      expect(await b.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
    expect(errors).toEqual([]);
  });
}

test('archive · a task made while viewing the archive is shown as current', async ({ page }) => {
  await open(page, 'table', 'en');
  await page.locator('[data-scope=archive]').click();
  await page.locator('main input').first().fill('Fresh start');
  await page.keyboard.press('Enter');
  await expect(seen(page, 'Fresh start').first()).toBeVisible();
  await expect(page.locator('[data-scope=current]')).toHaveAttribute('aria-checked', 'true');
});

test('archive · the goal list in statistics drops archived goals', async ({ page }) => {
  await open(page, 'analytics');
  await expect(page.locator('[data-goal-card]')).toHaveCount(2);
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
