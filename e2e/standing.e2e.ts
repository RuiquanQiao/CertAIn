/** What the assistant says by itself (lib/standing.ts): where it is gathered,
 *  how it is answered, and that a Mission deadline is the user's alone. */
import { expect, test, type Page } from '@playwright/test';
import type { TaskStore } from '../src/db/store';
import { misfits } from './fit';
import { FIRST_REPLY, open, READY } from './fakeClaude';

const LONG = '完成一份非常长的课程项目报告标题用于检查换行是否正确并且不会撑破容器'.repeat(3);
const shot = (page: Page, name: string) => page.screenshot({ path: `.cache/playwright/standing-${name}.png` });

/** Tasks in the library before the app is looked at; `spent` = minutes timed. */
async function start(page: Page, make: Array<{ title: string; est?: number; spent?: number; type?: string; due?: number; under?: string }>, script?: string, lang: 'zh' | 'en' = 'zh') {
  await page.addInitScript((text) => void ((window as any).script = (asked: string) => (((window as any).asked ??= []).push(asked), { text: text ? text.replace('$id', /id=(\S+) 「写报告」/.exec(asked)?.[1] ?? '') : '{"tasks":[]}' })), script);
  await open(page, READY, lang);
  await page.evaluate(async (make) => {
    const { store } = (await import(/* @vite-ignore */ '/src/db/index.ts' as string)) as { store: TaskStore };
    const ids = new Map<string, string>();
    for (const m of make) {
      const t = await store.createTask({
        title: m.title, status: 'todo', estimateMinutes: m.est, type: m.type, doneWhen: '全部完成', auto: { at: 1, title: m.title },
        ...(m.due !== undefined ? { deadline: Date.now() + m.due * 86_400_000 } : {}),
      });
      ids.set(m.title, t.id);
      if (m.under) await store.createRelation({ fromTaskId: ids.get(m.under)!, toTaskId: t.id, type: 'contains' });
      if (m.spent) {
        const b = await store.startTimeBlock(t.id);
        await store.stopTimeBlock(b.id, b.startedAt + 1);
        await store.updateTimeBlock(b.id, { startedAt: Date.now() - m.spent * 60_000, endedAt: Date.now() });
      }
    }
  }, make);
  await page.reload();
  await page.locator('nav[data-views]').waitFor();
}
const task = (page: Page, title: string) =>
  page.evaluate(async (title) => {
    const { store } = (await import(/* @vite-ignore */ '/src/db/index.ts' as string)) as { store: TaskStore };
    return (await store.listTasks()).find((t) => t.title === title)!;
  }, title);
const desk = (page: Page) => page.locator('[data-chat-desk]');
const notes = (page: Page) => page.locator('[data-chat] [data-message=assistant]');

test('work that ran over: a question waits with a count, and the answer changes the estimate', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await start(page, [{ title: '调试登录', est: 60, spent: 95 }, { title: LONG, est: 30, spent: 80 }]);
  // Nothing opens by itself.
  await expect(desk(page).locator('[data-chat-news]')).toHaveText('2', { timeout: 40_000 });
  await expect(page.locator('[data-chat-title]')).not.toHaveText('助手');
  await shot(page, 'count');
  // Kept until it is read, also over a restart.
  await page.reload();
  await expect(desk(page).locator('[data-chat-news]')).toHaveText('2', { timeout: 20_000 });
  await desk(page).click();
  await expect(page.locator('[data-chat-title]')).toHaveText('助手');
  await expect(desk(page)).toHaveCount(0);
  const note = notes(page).filter({ hasText: '「调试登录」' });
  await expect(note).toContainText('已投入 1 小时 35 分钟，超出预估的 1 小时');
  await shot(page, 'ask');
  await note.getByRole('button', { name: '还需约 30 分钟' }).click();
  await expect(note).toContainText('已选择：还需约 30 分钟');
  expect(await task(page, '调试登录')).toMatchObject({ estimateMinutes: 135, estimateWas: 60 });
  // The other one still has its own answers.
  await expect(notes(page).filter({ hasText: LONG.slice(0, 20) }).locator('[data-note-choices] button')).toHaveCount(3);
  await shot(page, 'answered');
  for (const [width, height] of [[1400, 900], [900, 620], [700, 900]] as const) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(300);
    expect(await misfits(page), `${width}`).toEqual([]);
  }
  await shot(page, 'narrow');
  await page.setViewportSize({ width: 1400, height: 900 });
  // On top of the list, whatever is newer, and without a delete button.
  await page.locator('[data-chat-title]').click();
  const row = page.locator('[data-chat-row]').first();
  await expect(row).toContainText('助手');
  await row.hover();
  await expect(row.getByRole('button')).toHaveCount(1);
  await shot(page, 'list');
});

test('a new estimate is reported with its reason and can be taken back; the first one stays visible', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await start(page, [{ title: '写报告', est: 60, spent: 90 }], JSON.stringify({ tasks: [{ id: '$id', moreMin: 40, why: '三节中还有一节' }] }));
  await expect(desk(page).locator('[data-chat-news]')).toBeVisible({ timeout: 80_000 });
  await desk(page).click();
  const said = notes(page).first();
  await expect(said).toContainText('依据：三节中还有一节');
  expect(await task(page, '写报告')).toMatchObject({ estimateMinutes: 135, estimateWas: 60 });
  await shot(page, 'changed');
  await page.getByText('写报告').last().click();
  await expect(page.locator('[data-estimate-was]')).toHaveText('原为 1h');
  await shot(page, 'detail');
  await said.getByText('撤销这次改动').click();
  await expect.poll(async () => (await task(page, '写报告')).estimateMinutes).toBe(60);
});

test('news from outside: searched for on request, dead links left out, a folder asked for once', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 1000 });
  await start(page, [{ title: '开发记账应用', due: 40 }, { title: '完成第一个版本', under: '开发记账应用' }, { title: '通过语言考试', due: 60 }, { title: '报名', under: '通过语言考试' }]);
  await page.evaluate(() => {
    const item = (n: string, more = {}) => ({ what: `第 ${n} 条：同类应用已免费提供自动记账`, date: '2026-01-02', url: `https://example.org/${n}`, source: '示例新闻', effect: '自动记账不再是与众不同之处，首个版本以此为卖点的理由不成立', suggest: '将首个版本的重点改为多人共用账本', ...more });
    (window as any).script = (asked: string) => {
      const id = (t: string) => new RegExp(`id=(\\S+) 「${t}」`).exec(asked)?.[1];
      return id('开发记账应用')
        ? { search: ['记账 应用 自动记账'], text: JSON.stringify({ goals: [{ id: id('开发记账应用'), forOthers: true, onComputer: true, items: [item('1'), item('gone'), item('3', { date: '近期' })] }, { id: id('通过语言考试'), items: [] }] }) }
        : { text: '好的' };
    };
  });
  await page.getByRole('button', { name: '设置' }).first().click();
  await page.getByRole('button', { name: '日期与时间' }).click();
  await shot(page, 'settings');
  expect(await misfits(page)).toEqual([]);
  await page.locator('[data-world-now]').click();
  await expect(page.getByText(/上次查找：/)).toBeVisible(FIRST_REPLY);
  await page.keyboard.press('Escape');
  await expect(desk(page).locator('[data-chat-news]')).toHaveText('2');
  await desk(page).click();
  const news = notes(page).first();
  await expect(news.getByRole('link')).toHaveCount(1);
  await expect(news).toContainText('「通过语言考试」：已查找，未发现需要调整计划的变化。');
  await expect(news).toContainText('多少位他人实际使用过');
  await shot(page, 'world');
  expect(await misfits(page)).toEqual([]);
  await notes(page).nth(1).getByRole('button', { name: '选择文件夹' }).click();
  await page.locator('[data-folder-picker]').getByText('my-project').click();
  await shot(page, 'folder');
  await page.getByRole('button', { name: '选择此文件夹' }).click();
  await expect(notes(page).nth(1)).toContainText('已选择：D:\\my-project');
  // The suggestion goes to the assistant in the user's words, with what it is about.
  await news.getByRole('button', { name: '按建议调整「开发记账应用」' }).click();
  await expect(page.locator('[data-message=user]').last()).toContainText('多人共用账本');
  await expect(page.locator('[data-message=user]').last()).not.toContainText('#');
  await expect(notes(page).last()).toContainText('好的', FIRST_REPLY);
  await shot(page, 'adopt');
});

test('Mission dates are locked, and which types are is the user’s choice', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await start(page, [{ title: '期末论文', type: 'mission', due: 5 }, { title: '写博客', type: 'forge', due: 5 }]);
  await page.getByText('期末论文').first().click();
  await expect(page.locator('[data-deadline-kind=locked]')).toBeVisible();
  await shot(page, 'locked');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '类型', exact: true }).first().click();
  const locks = page.locator('button[aria-pressed]').filter({ has: page.locator('svg.lucide-lock, svg.lucide-lock-open') });
  await expect(locks).toHaveCount(4);
  await expect(locks.first()).toHaveAttribute('aria-pressed', 'true');
  await locks.nth(2).click({ force: true });
  await expect(locks.nth(2)).toHaveAttribute('aria-pressed', 'true');
  await shot(page, 'types');
  await page.keyboard.press('Escape');
  await page.getByText('写博客').first().click();
  await expect(page.locator('[data-deadline-kind=locked]')).toBeVisible();
});

test('the library in a git repository: a switch, on by itself only where nothing else is kept', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.addInitScript(() => {
    localStorage.setItem('certain.libraries.v1', JSON.stringify({ active: 'main', list: [{ id: 'main', name: '', db: 'certain', dir: 'D:\\Docs\\lib' }] }));
    localStorage.setItem('test.repo', JSON.stringify({ only_libraries: true, last: 1767000000, ahead: true }));
  });
  await start(page, []);
  await page.getByRole('button', { name: '设置' }).first().click();
  await page.getByRole('button', { name: '数据' }).click();
  await expect(page.locator('[data-library-git] [role=switch]')).toHaveAttribute('aria-checked', 'true');
  await shot(page, 'git');
  expect(await misfits(page)).toEqual([]);
});
