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
const chat = (page: Page) => page.locator('[data-chat-toggle]');
const notes = (page: Page) => page.locator('[data-chat] [data-message=assistant]');

const desk = (page: Page) => page.locator('main [data-blueprint-page]');
const own = (page: Page) => page.locator('[data-assistant-page]');
const DESK = { onboarded: true, language: 'zh', theme: 'light', chat: { open: false }, modules: { views: ['table', 'desk', 'agent'] } };
const withDesk = (page: Page, more = {}) => page.addInitScript((p) => localStorage.getItem('certain.appPrefs.v1') || localStorage.setItem('certain.appPrefs.v1', JSON.stringify(p)), { ...DESK, ...more });

test('work that ran over: no message, one question at a time on the blueprint, and the answer changes the estimate', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await withDesk(page);
  await start(page, [{ title: '调试登录', est: 60, spent: 95 }, { title: LONG, est: 30, spent: 80 }]);
  await page.locator('[data-view=desk]').click();
  const rows = desk(page).locator('[data-matter=over]');
  await expect(rows).toHaveCount(1, { timeout: 60_000 });
  await expect(desk(page).locator('[data-attention]')).toContainText('此后另有 1 项');
  // Nothing was said, nothing opened, nothing counts.
  await expect(page.locator('[data-chat-column]')).toHaveCount(0);
  await expect(chat(page).locator('[data-chat-news]')).toHaveCount(0);
  const row = rows.filter({ hasText: '调试登录' });
  // Whichever of the two comes first, this one is dealt with first here.
  if (!(await row.count())) await rows.getByRole('button', { name: '不再询问' }).click();
  await expect(row).toContainText('已投入 1 小时 35 分钟，预估为 1 小时');
  await shot(page, 'over');
  for (const [width, height] of [[1400, 900], [900, 620], [700, 900]] as const) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(300);
    expect(await misfits(page), `${width}`).toEqual([]);
  }
  await page.setViewportSize({ width: 1400, height: 900 });
  await row.getByRole('button', { name: '还需约 30 分钟' }).click();
  await expect.poll(async () => (await task(page, '调试登录')).estimateMinutes).toBe(135);
  expect(await task(page, '调试登录')).toMatchObject({ estimateWas: 60 });
  await expect(row).toHaveCount(0);
  if (await rows.count()) await rows.getByRole('button', { name: '不再询问' }).click();
  await expect(desk(page).locator('[data-attention]')).toHaveCount(0);
  await page.reload();
  await page.locator('[data-view=desk]').click();
  await expect(desk(page).locator('[data-blueprint]')).toBeVisible();
  await expect(desk(page).locator('[data-attention]')).toHaveCount(0);
});

test('a corrected estimate is not reported, only listed with its reason, and can be taken back; the first one stays visible', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await withDesk(page);
  await start(page, [{ title: '写报告', est: 60, spent: 90 }], JSON.stringify({ tasks: [{ id: '$id', moreMin: 40, why: '三节中还有一节' }] }));
  await page.locator('[data-view=desk]').click();
  const row = desk(page).locator('[data-adjusted]');
  await expect(row).toContainText('助手已直接调整 1 处', { timeout: 80_000 });
  await row.locator('[aria-expanded]').click();
  await expect(row).toContainText('预估由 1 小时 改为 2 小时 15 分钟。依据：三节中还有一节。');
  await expect(page.locator('[data-chat-column]')).toHaveCount(0);
  await row.getByRole('button', { name: '写报告' }).click();
  await expect(page.locator('[data-estimate-was]')).toHaveText('原为 1h');
  await shot(page, 'detail');
  await page.keyboard.press('Escape');
  await row.getByRole('button', { name: '恢复原值' }).click();
  await expect.poll(async () => (await task(page, '写报告')).estimateMinutes).toBe(60);
  await expect(row).toHaveCount(0);
});

test('news from outside: on the page, only what cannot wait in the conversation, dead links left out', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 1000 });
  await withDesk(page, { chat: { open: true, place: 'left', paged: true } });
  await start(page, [{ title: '开发记账应用', due: 40 }, { title: '完成第一个版本', under: '开发记账应用' }, { title: '通过语言考试', due: 60 }, { title: '报名', under: '通过语言考试' }]);
  await page.evaluate(() => {
    const item = (n: string, more = {}) => ({ what: `第 ${n} 条：同类应用已免费提供自动记账`, date: '2026-01-02', url: `https://example.org/${n}`, source: '示例新闻', effect: '自动记账不再是与众不同之处', ...more });
    const entry = (n: number) => `<item><title>第 ${n} 篇</title><link>https://example.org/blog/${n}</link></item>`;
    (window as any).pages = { 'https://example.org/1': '好', 'https://example.org/2': '好', 'https://example.org/blog/1': '三家应用同日开放自动记账。', 'https://example.org/blog/2': '均不限次数。', 'https://example.org/blog': `<rss><channel><title>博客</title>${entry(1)}${entry(2)}</channel></rss>` };
    (window as any).script = (asked: string) => {
      const id = (t: string) => new RegExp(`id=(\\S+) 「${t}」`).exec(asked)?.[1];
      if (/前些天的简报：/.test(asked)) return { text: JSON.stringify({ weight: 'usual', headline: '自动记账免费了', overview: '同类应用开始免费提供自动记账。', did: '读了两篇报道，三家应用同日开放。', next: '', stories: [1, 2].map((n) => ({ size: 'story', title: `同类应用已免费提供自动记账（${n}）`, text: '三家应用同日开放，均不限次数。', refs: [n], id: id('开发记账应用') })) }) };
      if (/今天新到的消息：/.test(asked)) return { text: '三家应用同日开放：https://example.org/2' };
      if (/用户的目标：/.test(asked) && !/消息/.test(asked)) return { text: JSON.stringify({ aims: ['为记账应用找到第一批用户'], look: ['同类应用怎样获得第一批用户'] }) };
      return id('开发记账应用')
        ? { search: ['记账 应用 自动记账'], text: JSON.stringify({ goals: [{ id: id('开发记账应用'), items: [item('1'), item('gone'), item('2', { now: true })], sources: [{ url: 'https://example.org/blog', name: '示例博客' }] }, { id: id('通过语言考试'), items: [] }] }) }
        : { text: '好的' };
    };
  });
  await page.getByRole('button', { name: '设置' }).first().click();
  await page.locator('[data-settings-page=assistant]').click();
  await shot(page, 'settings');
  expect(await misfits(page)).toEqual([]);
  await page.locator('[data-world-now]').click();
  await expect(page.getByText(/上次查找：/)).toBeVisible(FIRST_REPLY);
  await page.keyboard.press('Escape');
  // A dot on the tab until it is looked at.
  await expect(page.locator('[data-desk-news="2"]')).toBeVisible(FIRST_REPLY);
  await expect(notes(page)).toHaveCount(1);
  await expect(notes(page).getByRole('heading')).toHaveText('外界动态');
  await expect(notes(page)).toContainText('第 2 条');
  await expect(notes(page).locator('[data-note-choices]')).toHaveCount(0);
  await shot(page, 'world');
  await page.locator('[data-assistant-open]').click();
  await page.locator('[data-assistant-tab=brief]').click();
  const read = own(page).locator('[data-story]');
  await expect(read).toHaveCount(2);
  await expect(own(page).locator('[data-overview]')).toHaveText('同类应用开始免费提供自动记账。');
  await expect(own(page)).toContainText('关注 1 个来源');
  await shot(page, 'desk');
  expect(await misfits(page)).toEqual([]);
  await page.locator('[data-view=table]').click();
  await expect(page.locator('[data-desk-news]')).toHaveCount(0);
  await page.locator('[data-assistant-open]').click();
  await page.locator('[data-assistant-tab=brief]').click();
  // Taken to the conversation as a quotation, for the user to say what he likes about it.
  await read.first().getByRole('button', { name: '在对话中讨论' }).click();
  await expect(page.locator('[data-chat-composer]')).toContainText('同类应用已免费提供自动记账');
  await page.locator('[data-assistant-tab=brief]').click();
  await own(page).locator('[data-all-news]').click();
  await expect(own(page).locator('[data-received]')).toHaveCount(2);
  // What it is after and what it did are on its own page; an aim can be taken off it.
  await own(page).locator('[data-assistant-tab=notes]').click();
  await expect(own(page).locator('[data-work-log]')).toContainText('读了两篇报道');
  await expect(own(page).locator('[data-aims] li')).toHaveText('为记账应用找到第一批用户');
  await shot(page, 'workspace');
  expect(await misfits(page)).toEqual([]);
  await own(page).locator('[data-aims] button').click();
  await expect(own(page).locator('[data-aims] li')).toHaveCount(0);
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
