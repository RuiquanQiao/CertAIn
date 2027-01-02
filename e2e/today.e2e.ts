/**
 * The Today view and what changed around it (docs/views/today.md):
 * the day laid out by the plan and moved by hand, "done" decided by finished
 * tasks alone, and goal lanes that hold goals only. Everything is driven the way
 * a person would.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { misfits } from './fit';
import type { TaskStore } from '../src/db/store';

const LONG = '完成一份非常长的任务标题用于检查换行是否正确并且不会撑破容器'.repeat(3) + 'https://example.com/' + 'a'.repeat(160);

async function open(page: Page, views: string[], opts: { lang?: string; long?: boolean; theme?: string; size?: [number, number] } = {}) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  if (opts.size) await page.setViewportSize({ width: opts.size[0], height: opts.size[1] });
  await page.addInitScript(({ views, lang, theme }) => {
    if (localStorage.getItem('certain.appPrefs.v1')) return;
    localStorage.setItem('certain.appPrefs.v1', JSON.stringify({ onboarded: true, language: lang, theme, extras: [], modules: { views: [...views, 'agent'] } }));
  }, { views, lang: opts.lang ?? 'zh', theme: opts.theme ?? 'dark' });
  await page.goto('/');
  await page.evaluate(async (long) => {
    const url = '/src/db/index.ts';
    const { store } = (await import(/* @vite-ignore */ url)) as { store: TaskStore };
    const goal = await store.createTask({ title: long ?? '通过机器学习期末考试', status: 'doing', deadline: Date.now() + 9 * 86_400_000 });
    const kid = await store.createTask({ title: long ?? '做完近三年真题', status: 'doing', estimateMinutes: 100 });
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

test('the day is laid out before it is looked at; finishing it ends the day', async ({ page }) => {
  const errors = await open(page, ['today', 'swimlane']);
  await expect(picks(page)).toHaveCount(2);
  await expect(state(page)).toHaveText('已完成 0/2');
  // Any number may be added by hand.
  for (const title of ['补完第一周习题', '寄出包裹']) {
    await page.getByRole('combobox').fill(title);
    await page.getByRole('combobox').press('Enter');
    await expect(picks(page).filter({ hasText: title })).toHaveCount(1);
  }
  await expect(picks(page)).toHaveCount(4);
  const mine = picks(page).filter({ hasText: '补完第一周习题' });
  await mine.getByRole('textbox').fill('全部做完并核对答案');
  await mine.getByRole('textbox').press('Enter');
  for (const title of ['寄出包裹', '交实验报告']) {
    await picks(page).filter({ hasText: title }).getByRole('button', { name: '移出今天' }).click();
    await expect(picks(page).filter({ hasText: title })).toHaveCount(0);
  }
  await page.waitForTimeout(400);
  // Taken off, it stays off: the day is laid out once.
  await page.reload();
  await expect(picks(page)).toHaveCount(2);
  await picks(page).nth(0).getByRole('checkbox').click();
  await expect(state(page)).toHaveText('已完成 1/2');
  await picks(page).nth(1).getByRole('checkbox').click();
  await expect(state(page)).toHaveText('今日已完成');
  await expect(page.getByRole('combobox')).toHaveCount(0);
  await expect(page.locator('[data-today-spare]')).toHaveCount(0);
  await expect(page.locator('[data-today-week]')).toContainText('补完第一周习题');
  await page.reload();
  await expect(state(page)).toHaveText('今日已完成');
  await expect(mine.getByRole('textbox')).toHaveValue('全部做完并核对答案');
  await page.getByRole('button', { name: '再添加一件' }).click();
  await expect(page.getByRole('combobox')).toHaveCount(1);
  await picks(page).nth(0).getByRole('checkbox').click();
  await expect(state(page)).toHaveText('已完成 1/2');
  expect(errors).toEqual([]);
});

const column = (page: Page, n: number) => page.locator('[data-ahead-day]').nth(n);
const drag = async (page: Page, from: Locator, to: Locator) => {
  await from.scrollIntoViewIfNeeded();
  const [a, b] = [(await from.boundingBox())!, (await to.boundingBox())!];
  await page.mouse.move(a.x + 20, a.y + 8);
  await page.mouse.down();
  await page.mouse.move(a.x + 40, a.y + 20, { steps: 4 });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 8 });
  await page.mouse.up();
};

test('what today changes is said for both cases; work is moved to another day by hand or by menu, and the rest makes room', async ({ page }) => {
  await open(page, ['today'], { size: [1400, 1200] });
  const goal = page.locator('[data-blueprint] [data-goal]');
  await expect(goal).toHaveCount(1);
  await expect(goal).toContainText('通过机器学习期末考试');
  await expect(goal).toContainText(/提前 \d+ 天/);
  // Days to spare are not said twice over.
  await expect(goal.locator('[data-skip]')).toHaveCount(0);
  // One colour for it on the list and in the days to come.
  await expect(picks(page).first().locator('[data-goal-mark]')).toHaveCount(1);
  await expect(page.locator('[data-ahead-day]')).toHaveCount(6);
  // Dragged off today onto the third day to come: there, and only there.
  const report = picks(page).filter({ hasText: '交实验报告' });
  await drag(page, report.getByRole('button', { name: '交实验报告' }), column(page, 2));
  await expect(report).toHaveCount(0);
  const card = (n: number) => column(page, n).locator('[data-ahead-card]').filter({ hasText: '交实验报告' });
  await expect(card(2)).toHaveCount(1);
  await expect(page.locator('[data-ahead-card]').filter({ hasText: '交实验报告' })).toHaveCount(1);
  await expect(card(2).getByLabel('已指定日期')).toBeVisible();
  await page.reload();
  await expect(card(2)).toHaveCount(1);
  await drag(page, card(2), column(page, 4));
  await expect(card(4)).toHaveCount(1);
  // The same without dragging, and back to where the plan would have it.
  await card(4).hover();
  await card(4).getByRole('button', { name: '改到其他日期' }).click();
  await page.locator('[data-move-to]').getByRole('menuitem', { name: '今天', exact: true }).click();
  await expect(report).toHaveCount(1);
  await report.getByRole('button', { name: '改到其他日期' }).click();
  await page.locator('[data-move-to]').getByRole('menuitem').nth(0).click();
  await expect(card(0)).toHaveCount(1);
  await card(0).hover();
  await card(0).getByRole('button', { name: '改到其他日期' }).click();
  await page.getByRole('menuitem', { name: '改为自动安排' }).click();
  await expect(page.getByLabel('已指定日期')).toHaveCount(0);
  await page.screenshot({ path: '.cache/playwright/today-ahead.png' });
});

test('the usual day is shown once it is the user’s own', async ({ page }) => {
  await open(page, ['today'], { size: [1200, 1200] });
  await expect(page.locator('[data-rhythm]')).toHaveCount(0);
  await page.evaluate(() => {
    const p = JSON.parse(localStorage.getItem('certain.appPrefs.v1')!);
    p.paceSegments = [{ id: 'a', label: '写作', startMin: 480, endMin: 720, kind: 'desk', strictPct: 80 }, { id: 'b', label: '店里', startMin: 840, endMin: 1200, kind: 'away', strictPct: 80 }];
    localStorage.setItem('certain.appPrefs.v1', JSON.stringify(p));
  });
  await page.reload();
  await expect(page.locator('[data-rhythm]')).toContainText('写作');
  await page.locator('[data-rhythm]').getByRole('button').click();
  await expect(page.locator('input').filter({ visible: true }).nth(3)).toBeVisible();
});

test('the detail panel adds to today and edits the criterion', async ({ page }) => {
  await open(page, ['checklist', 'today']);
  await goTo(page, '清单');
  await page.getByText('交实验报告').filter({ visible: true }).first().click();
  await page.getByRole('button', { name: '移出今天' }).click();
  await page.getByRole('button', { name: '加入今天' }).click();
  await expect(page.getByRole('button', { name: '移出今天' })).toHaveCount(1);
  await page.getByRole('textbox', { name: '完成标准' }).fill('已提交');
  await page.getByRole('textbox', { name: '完成标准' }).press('Enter');
  await goTo(page, '今天');
  await expect(picks(page)).toHaveCount(2);
  await expect(picks(page).filter({ hasText: '交实验报告' }).getByRole('textbox')).toHaveValue('已提交');
});

test('closed while it was laying out the day, the app still sees what the user takes off', async ({ page }) => {
  await open(page, ['today']);
  await expect(picks(page)).toHaveCount(2);
  await page.evaluate(async () => {
    const { store } = (await import(/* @vite-ignore */ '/src/db/index.ts' as string)) as { store: TaskStore };
    await store.setKV('certain.today.laidOut', undefined);
  });
  await page.reload();
  await expect(picks(page)).toHaveCount(2);
  await page.waitForTimeout(600);
  await picks(page).filter({ hasText: '交实验报告' }).getByRole('button', { name: '移出今天' }).click();
  await page.waitForTimeout(800);
  await expect(picks(page)).toHaveCount(1);
});

test('a task menu in the table adds to today', async ({ page }) => {
  await open(page, ['table', 'today']);
  await goTo(page, '表格');
  await page.getByText('交实验报告').filter({ visible: true }).first().click({ button: 'right' });
  await page.getByText('移出今天').click();
  // The Today page is kept alive behind the table and may hold this title too.
  // The menu says what held when it was opened, so it is opened again until the removal has come through.
  const add = page.getByText('加入今天').filter({ visible: true });
  await expect(async () => {
    await page.keyboard.press('Escape');
    await page.getByText('交实验报告').filter({ visible: true }).first().click({ button: 'right' });
    await expect(add).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 10_000 });
  await add.click();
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
    await expect(picks(page)).toHaveCount(2);
    const field = picks(page).first().getByRole('textbox');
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
    await picks(page).first().getByRole('checkbox').click();
    await page.screenshot({ path: `.cache/playwright/today-done-${name.replace(/ /g, '-')}.png` });
  });
}

test('what takes weeks and has no steps is on no day; the page says so and offers to work it out', async ({ page }) => {
  await open(page, ['today'], { lang: 'en', size: [1200, 900] });
  await page.evaluate(async () => {
    const { store } = (await import(/* @vite-ignore */ '/src/db/index.ts' as string)) as { store: TaskStore };
    await store.createTask({ title: 'Play the whole sonata', status: 'doing', estimateMinutes: 2400 });
  });
  await page.reload();
  await expect(picks(page)).toHaveCount(2);
  await expect(page.locator('[data-today-pick], [data-ahead-day]').filter({ hasText: 'sonata' })).toHaveCount(0);
  await expect(page.locator('[data-today-whole]')).toBeVisible();
  await page.screenshot({ path: '.cache/playwright/today-whole.png', fullPage: true });
  expect(await misfits(page)).toEqual([]);
  await expect(page.locator('[data-goal]').filter({ hasText: 'Play the whole sonata' })).toContainText('not broken into steps');
});
