/** The diary (docs/ai-agent.md 2.13): the password, writing, what the AI makes of it. */
import { expect, test, type Page } from '@playwright/test';
import type { TaskStore } from '../src/db/store';
import { misaligned } from './align';
import { misfits } from './fit';

const PASSWORD = 'a test password';
const LONG = '整理一份非常长的说明用于检查换行是否正确并且不会撑破容器'.repeat(4);

async function open(page: Page, prefs: object = {}) {
  await page.addInitScript((prefs) => {
    if (!localStorage.getItem('certain.appPrefs.v1')) localStorage.setItem('certain.appPrefs.v1', JSON.stringify({ onboarded: true, language: 'zh', theme: 'light', autoFill: false, modules: { views: ['diary', 'checklist', 'agent'] }, ...prefs }));
  }, prefs);
  await page.goto('/');
  await page.locator('[data-view=diary]').click();
  await page.locator('[data-diary]').waitFor();
}
const rows = (page: Page) => page.evaluate(async () => {
  const { store } = (await import(/* @vite-ignore */ '/src/db/index.ts' as string)) as { store: TaskStore };
  return JSON.stringify(await store.listKV('diary:'));
});
const write = async (page: Page, text: string) => {
  await page.getByLabel('写下此刻所想，不必有条理').fill(text);
  await page.keyboard.press('Control+Enter');
  await expect(page.locator('[data-diary-entry]').filter({ hasText: text })).toHaveCount(1);
};
const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });
const sound = async (page: Page) => expect([...(await misfits(page)), ...(await misaligned(page))]).toEqual([]);

test('a password, asked for again at every start, and nothing readable underneath', async ({ page }) => {
  await open(page);
  await sound(page);
  await page.screenshot({ path: '.cache/people/diary-new.png' });
  const set = page.getByRole('button', { name: '设置密码' });
  await field(page, '密码').fill('short');
  await set.click();
  await expect(page.getByRole('alert')).toContainText('至少 8 个字符');
  await field(page, '密码').fill(PASSWORD);
  await field(page, '再次输入密码').fill(`${PASSWORD}!`);
  await set.click();
  await expect(page.getByRole('alert')).toContainText('不一致');
  await field(page, '再次输入密码').fill(PASSWORD);
  await set.click();
  await write(page, '今天又停在登录那一步');
  await page.getByLabel('写下此刻所想，不必有条理').fill('写到一半的内容');
  await expect.poll(() => rows(page)).toContain('diary:draft');
  expect(await rows(page)).not.toMatch(/登录|一半/);

  await page.reload();
  await page.locator('[data-view=diary]').click();
  await expect(page.locator('[data-diary=locked]')).toBeVisible();
  await expect(page.getByText('今天又停在登录那一步')).toHaveCount(0);
  await field(page, '密码').fill('another password');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert')).toContainText('密码不正确');
  await field(page, '密码').fill(PASSWORD);
  await page.keyboard.press('Enter');
  await expect(page.getByText('今天又停在登录那一步')).toBeVisible();
  await expect(page.getByLabel('写下此刻所想，不必有条理')).toHaveValue('写到一半的内容');

  // Changed in place, then deleted, which asks first.
  const entry = page.locator('[data-diary-entry]');
  await entry.hover();
  await entry.getByLabel('编辑').click();
  await entry.getByRole('textbox').fill('改过的内容');
  await entry.getByRole('button', { name: '保存' }).click();
  await expect(entry).toContainText('改过的内容');
  await expect(entry).toContainText('修改于');
  await entry.hover();
  await entry.getByLabel('删除').click();
  await page.getByRole('button', { name: '取消' }).click();
  await expect(entry).toHaveCount(1);
  await entry.hover();
  await entry.getByLabel('删除').click();
  await page.getByRole('button', { name: '删除', exact: true }).last().click();
  await expect(entry).toHaveCount(0);

  await page.getByLabel('立即锁定').click();
  await expect(page.locator('[data-diary=locked]')).toBeVisible();
});

test('without a password first, then with one: what was there is sealed too', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: '不使用密码' }).click();
  await write(page, '未加密的内容');
  expect(await rows(page)).toContain('未加密的内容');
  await page.getByLabel('日记设置').click();
  await sound(page);
  await page.screenshot({ path: '.cache/people/diary-settings.png' });
  await page.getByRole('button', { name: '设置密码' }).click();
  await field(page, '新密码').fill(PASSWORD);
  await field(page, '再次输入密码').fill(PASSWORD);
  await page.getByRole('button', { name: '保存' }).last().click();
  await expect(page.getByText('日记已加密。')).toBeVisible();
  expect(await rows(page)).not.toContain('未加密的内容');
});

const ANSWER = {
  timeline: [
    { when: '2016 年 9 月', start: '2016-09', sure: false, basis: '初中三年级', title: '开始上网课', what: LONG, entries: [1] },
    { when: '2025 年 7 月 1 日', start: '2025-07-01', sure: true, title: '抵达堪培拉', what: '第一次独自出国。', entries: [2] },
    { when: '时间不明', title: `https://example.com/${'x'.repeat(200)}`.slice(0, 80), what: '', entries: [2] },
  ],
  insights: [{ title: '停在需要登录网站的一步', seen: `两次都停在登录：${LONG}`, records: '近 28 天完成了 3 件事，与“什么都没做成”不符。', step: '登录 Vercel 一次', entries: [1, 2] }],
};

test('the chronicle and the patterns, with their sources, and a step that becomes a task', async ({ page }) => {
  let reply: () => object = () => ({ status: 429, json: { error: { message: 'busy' } } });
  const asked: string[] = [];
  await page.route('https://api.deepseek.com/**', async (r) => {
    if (r.request().url().endsWith('/models')) return r.fulfill({ json: { data: [{ id: 'deepseek-flash' }] } });
    asked.push(r.request().postDataJSON().messages.at(-1).content as string);
    return r.fulfill(reply());
  });
  await open(page);
  await page.getByRole('button', { name: '不使用密码' }).click();
  await write(page, '初中的时候开始上网课。');
  await write(page, `去年七月一日到了堪培拉。${LONG}`);
  await page.getByRole('tab', { name: '编年史' }).click();
  await sound(page);
  await page.getByRole('button', { name: '开始整理' }).click();
  await expect(page.getByRole('alert')).toContainText('整理未完成');
  expect(await rows(page)).not.toContain('diary:chronicle');
  reply = () => ({ json: { choices: [{ message: { content: JSON.stringify(ANSWER) } }] } });
  await page.getByRole('button', { name: '开始整理' }).click();
  await expect(page.locator('[data-happening]')).toHaveCount(3);
  await expect(page.locator('[data-happening]').first()).toContainText('抵达堪培拉');
  expect(asked.at(-1)).toMatch(/任务记录[\s\S]*#1 [\s\S]*网课[\s\S]*#2 /);
  await page.locator('[data-happening]').last().getByText('相关日记 1 条').click();
  await expect(page.locator('blockquote')).toContainText('堪培拉');
  await page.screenshot({ path: '.cache/people/diary-chronicle.png' });
  for (const width of [1600, 880, 420]) {
    await page.setViewportSize({ width, height: 800 });
    await page.waitForTimeout(300);
    await sound(page);
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole('tab', { name: '问题' }).click();
  await sound(page);
  await page.screenshot({ path: '.cache/people/diary-insight.png' });
  await page.getByRole('button', { name: '添加为任务' }).click();
  await expect(page.getByRole('button', { name: '已添加' })).toBeDisabled();
  await page.locator('[data-view=checklist]').click();
  await expect(page.getByRole('button', { name: '登录 Vercel 一次', exact: true })).toBeVisible();

  // Something new makes it out of date, and says so.
  await page.locator('[data-view=diary]').click();
  await page.getByRole('tab', { name: '记录' }).click();
  await write(page, '又想起一件事。');
  await page.screenshot({ path: '.cache/people/diary-write.png' });
  await page.getByRole('tab', { name: '编年史' }).click();
  await expect(page.getByText('此后有 1 条日记新增')).toBeVisible();
});

for (const theme of ['dark', 'light'] as const)
  test(`in English and ${theme}: nothing is cut off`, async ({ page }) => {
    await open(page, { language: 'en', theme, typeface: 'mono', fontSize: 'lg', look: 'notion' });
    await sound(page);
    await page.getByRole('button', { name: 'Continue without a password' }).click();
    await page.getByLabel('Diary settings').click();
    await sound(page);
    await page.screenshot({ path: `.cache/people/diary-en-${theme}.png` });
  });

test('what the phone saved comes in by itself; the choice of folder is kept', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('certain.appPrefs.v1', JSON.stringify({ onboarded: true, language: 'zh', theme: 'light', modules: { views: ['diary', 'agent'] } }));
    const w = window as unknown as Record<string, any>;
    w.isTauri = true;
    w.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
    w.files = [{ name: '1.txt', modified: new Date(2026, 0, 5, 9, 30).getTime(), text: '路上想到的事' }];
    w.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
      transformCallback: () => 1,
      unregisterCallback: () => {},
      invoke: async (cmd: string, a: any) => {
        if (cmd === 'library_home') return 'C:\\Docs';
        if (cmd === 'library_browse') return { path: 'D:\\iCloudDrive\\日记', parent: 'D:\\iCloudDrive', library: false, empty: false, folders: [] };
        if (cmd === 'diary_inbox') return w.gone ? Promise.reject('gone') : a.dir === 'D:\\iCloudDrive\\日记' ? w.files : [];
        return null;
      },
    };
  });
  await page.goto('/');
  await page.locator('[data-view=diary]').click();
  await page.getByRole('button', { name: '不使用密码' }).click();
  await page.getByLabel('日记设置').click();
  await page.getByRole('button', { name: '选择文件夹' }).click();
  await page.getByRole('button', { name: '使用此文件夹' }).or(page.getByRole('button', { name: '选择此文件夹' })).click();
  await expect(page.locator('[data-diary-settings]')).toContainText('D:\\iCloudDrive\\日记');
  await sound(page);
  await page.screenshot({ path: '.cache/people/diary-inbox.png' });
  await page.keyboard.press('Escape');
  const entry = page.locator('[data-diary-entry]');
  await expect(entry).toHaveCount(1);
  await expect(entry).toContainText('来自手机');
  await expect(entry).toContainText('09:30');
  // Another one, noticed when the window is returned to; the first not twice.
  await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    w.files = [...w.files, { name: '2.txt', modified: Date.now(), text: '又说了一段' }];
    window.dispatchEvent(new Event('focus'));
  });
  await expect(entry).toHaveCount(2);
  await page.evaluate(() => {
    (window as unknown as Record<string, any>).gone = true;
    window.dispatchEvent(new Event('focus'));
  });
  await page.getByLabel('日记设置').click();
  await expect(page.getByRole('alert')).toContainText('无法读取此文件夹');
});
