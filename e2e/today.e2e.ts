/**
 * The Today view and what changed around it (docs/relation-graph.md 第十部分):
 * three concrete picks, "done" decided by finished tasks alone, and goal lanes
 * that hold goals only. Everything is driven the way a person would.
 */
import { expect, test, type Page } from '@playwright/test';
import type { TaskStore } from '../src/db/store';

const LONG = '完成一份非常长的任务标题用于检查换行是否正确并且不会撑破容器'.repeat(3) + 'https://example.com/' + 'a'.repeat(160);

async function open(page: Page, views: string[], opts: { lang?: string; long?: boolean; theme?: string; size?: [number, number] } = {}) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  if (opts.size) await page.setViewportSize({ width: opts.size[0], height: opts.size[1] });
  await page.addInitScript(({ views, lang, theme }) => {
    if (localStorage.getItem('certain.appPrefs.v1')) return;
    localStorage.setItem('certain.appPrefs.v1', JSON.stringify({ onboarded: true, language: lang, theme, modules: { views: [...views, 'agent'] } }));
  }, { views, lang: opts.lang ?? 'zh', theme: opts.theme ?? 'dark' });
  await page.goto('/');
  await page.evaluate(async (long) => {
    const url = '/src/db/index.ts';
    const { store } = (await import(/* @vite-ignore */ url)) as { store: TaskStore };
    const goal = await store.createTask({ title: long ?? '通过机器学习期末考试', status: 'doing', deadline: Date.now() + 9 * 86_400_000 });
    const kid = await store.createTask({ title: long ?? '做完近三年真题', status: 'doing', estimateMinutes: 400 });
    await store.createRelation({ fromTaskId: goal.id, toTaskId: kid.id, type: 'contains' });
    await store.createTask({ title: '交实验报告', status: 'todo', estimateMinutes: 60 });
    // A long sitting that finished nothing: it must not read as an achievement.
    const now = Date.now();
    const b = await store.startTimeBlock(kid.id);
    await store.updateTimeBlock(b.id, { startedAt: now - 60_000 * 5, endedAt: now });
  }, opts.long ? LONG : null);
  await page.reload();
  await page.waitForLoadState('networkidle');
  return errors;
}

const goTo = (page: Page, view: string) => page.locator('nav[data-views]').getByRole('button', { name: view, exact: true }).click();
const picks = (page: Page) => page.locator('[data-today-pick]');
const state = (page: Page) => page.locator('[data-today-state]');

test('choose, define done, finish: the day is done and asks for nothing more', async ({ page }) => {
  const errors = await open(page, ['today', 'swimlane']);
  await expect(state(page)).toHaveText('请选定今天要完成的事');
  const box = page.getByRole('combobox');
  // Find an existing one by the keyboard.
  await box.fill('实验');
  await box.press('ArrowDown');
  await box.press('Enter');
  await expect(picks(page)).toHaveCount(1);
  // Create a new one by typing.
  await page.getByRole('combobox').fill('补完第一周习题');
  await page.getByRole('combobox').press('Enter');
  await expect(picks(page)).toHaveCount(2);
  await expect(state(page)).toHaveText('已完成 0/2');
  const criterion = picks(page).nth(1).getByRole('textbox');
  await criterion.fill('全部做完并核对答案');
  await criterion.press('Enter');
  // The offered task fills the third place; then there is nowhere to add.
  await page.getByRole('button', { name: /做完近三年真题/ }).first().click();
  await expect(picks(page)).toHaveCount(3);
  await expect(page.getByRole('combobox')).toHaveCount(0);
  await expect(picks(page).nth(2)).toContainText('建议拆分');
  await picks(page).nth(2).getByRole('button', { name: '移出今天' }).click();
  await expect(picks(page)).toHaveCount(2);

  await picks(page).nth(0).getByRole('checkbox').click();
  await expect(state(page)).toHaveText('已完成 1/2');
  await picks(page).nth(1).getByRole('checkbox').click();
  await expect(state(page)).toHaveText('今日已完成');
  await expect(page.getByRole('combobox')).toHaveCount(0);
  await expect(page.getByText('可选任务')).toHaveCount(0);
  await expect(page.locator('[data-today-week]')).toContainText('补完第一周习题');

  await page.reload();
  await expect(state(page)).toHaveText('今日已完成');
  await expect(picks(page).nth(1).getByRole('textbox')).toHaveValue('全部做完并核对答案');
  // Still free to add one by hand.
  await page.getByRole('button', { name: '再添加一件' }).click();
  await expect(page.getByRole('combobox')).toHaveCount(1);
  // Reopening is possible too.
  await picks(page).nth(0).getByRole('checkbox').click();
  await expect(state(page)).toHaveText('已完成 1/2');
  expect(errors).toEqual([]);
});

test('the detail panel adds to today and edits the criterion', async ({ page }) => {
  await open(page, ['checklist', 'today']);
  await goTo(page, '清单');
  await page.getByText('交实验报告').first().click();
  await page.getByRole('button', { name: '加入今天' }).click();
  await expect(page.getByRole('button', { name: '移出今天' })).toHaveCount(1);
  await page.getByRole('textbox', { name: '完成标准' }).fill('已提交');
  await page.getByRole('textbox', { name: '完成标准' }).press('Enter');
  await goTo(page, '今天');
  await expect(picks(page)).toHaveCount(1);
  await expect(picks(page).getByRole('textbox')).toHaveValue('已提交');
});

test('a task menu in the table adds to today', async ({ page }) => {
  await open(page, ['table', 'today']);
  await goTo(page, '表格');
  await page.getByText('交实验报告').first().click({ button: 'right' });
  await page.getByText('加入今天').click();
  // The Today page is kept alive behind the table and now holds this title too.
  await page.getByText('交实验报告').filter({ visible: true }).first().click({ button: 'right' });
  await expect(page.getByText('移出今天').filter({ visible: true })).toBeVisible();
});

test('goal lanes hold goals only, and say what was finished rather than a fraction', async ({ page }) => {
  await open(page, ['swimlane']);
  await expect(page.getByText('通过机器学习期末考试').first()).toBeVisible();
  await expect(page.getByText('交实验报告')).toHaveCount(0);
  await expect(page.getByText('今天尚无已完成的任务')).toBeVisible();
  await expect(page.locator('body')).not.toContainText(/件大事|问心无愧|≈\s*1\//);
  const loose = page.getByRole('button').filter({ hasText: '独立任务 1' });
  await loose.click();
  await expect(page.getByText('交实验报告').first()).toBeVisible();
  await page.reload();
  await expect(page.getByText('交实验报告').first()).toBeVisible();
});

for (const [name, size, lang, theme] of [
  ['narrow zh dark', [720, 560], 'zh', 'dark'],
  ['wide en light', [1600, 1000], 'en', 'light'],
] as const) {
  test(`long content stays inside: ${name}`, async ({ page }) => {
    await open(page, ['today'], { long: true, lang, theme, size: [...size] });
    const choice = page.locator('[data-today-view] button', { hasText: 'example.com' }).first();
    await choice.click();
    await expect(picks(page)).toHaveCount(1);
    const field = picks(page).getByRole('textbox');
    await field.fill(LONG);
    await field.press('Enter');
    await page.getByRole('combobox').fill('a');
    await expect(page.locator('[data-today-options]')).toBeVisible();
    const over = await page.evaluate(() => {
      const out: string[] = [];
      if (document.documentElement.scrollWidth > innerWidth) out.push('page');
      for (const root of document.querySelectorAll('[data-today-view], [data-today-options]')) {
        if (root.scrollWidth > root.clientWidth + 1) out.push('container');
        const r = root.getBoundingClientRect();
        for (const el of root.querySelectorAll('button, textarea, span, div')) {
          const b = el.getBoundingClientRect();
          if (b.width && !el.closest('.truncate') && (b.right > r.right + 1 || b.left < r.left - 1)) out.push(el.className);
        }
      }
      return out;
    });
    expect(over).toEqual([]);
    await page.screenshot({ path: `.cache/playwright/today-${name.replace(/ /g, '-')}.png` });
    await page.keyboard.press('Escape');
    await picks(page).getByRole('checkbox').click();
    await page.screenshot({ path: `.cache/playwright/today-done-${name.replace(/ /g, '-')}.png` });
  });
}
