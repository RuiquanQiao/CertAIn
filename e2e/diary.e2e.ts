/** The diary (docs/ai-agent.md 7): the password, writing, what the AI makes of it. */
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

const readableRows = async (page: Page) => (await rows(page)).replaceAll(/"iv":"[^"]*","data":"[^"]*"/g, '');
/** Fills in the dialog that sets the password. */
async function protect(page: Page, whole: boolean) {
  const dialog = page.locator('[data-diary-protect]');
  await field(page, '密码').fill(PASSWORD);
  await field(page, '再次输入密码').fill(PASSWORD);
  await dialog.getByRole('radio', { name: whole ? '整本日记' : '仅选定的日记' }).click();
  await dialog.getByRole('button', { name: '设置密码' }).click();
  await expect(dialog).toHaveCount(0);
}
const box = (page: Page) => page.getByLabel('写下此刻所想，不必有条理');

test('writing needs no password; one entry is encrypted with a right-click', async ({ page }) => {
  await open(page);
  await write(page, '平常的一天');
  await write(page, '今天又停在登录那一步');
  const secret = page.locator('[data-diary-entry]').filter({ hasText: '登录' });
  await secret.click({ button: 'right' });
  await page.screenshot({ path: '.cache/people/diary-menu.png' });
  await page.getByText('加密此条').click();
  await sound(page);
  await page.screenshot({ path: '.cache/people/diary-protect.png' });
  // Checked before anything is done.
  const set = page.locator('[data-diary-protect]').getByRole('button', { name: '设置密码' });
  await field(page, '密码').fill('short');
  await set.click();
  await expect(page.getByRole('alert')).toContainText('至少 8 个字符');
  await field(page, '密码').fill(PASSWORD);
  await field(page, '再次输入密码').fill(`${PASSWORD}!`);
  await set.click();
  await expect(page.getByRole('alert')).toContainText('不一致');
  expect(await rows(page)).toContain('登录');
  await protect(page, false);
  await expect(secret).toContainText('已加密');
  expect(await readableRows(page)).not.toContain('登录');
  expect(await rows(page)).toContain('平常的一天');

  await page.reload();
  await page.locator('[data-view=diary]').click();
  await expect(page.getByText('平常的一天')).toBeVisible();
  await expect(page.locator('[data-diary-closed]')).toHaveCount(1);
  await expect(page.getByText('停在登录')).toHaveCount(0);
  await sound(page);
  await page.screenshot({ path: '.cache/people/diary-closed.png' });
  await page.locator('[data-diary-closed]').getByRole('button', { name: '解锁' }).click();
  await field(page, '密码').fill('another password');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert')).toContainText('密码不正确');
  await field(page, '密码').fill(PASSWORD);
  await page.keyboard.press('Enter');
  await expect(secret).toBeVisible();
  await expect(page.locator('[data-diary-closed]')).toHaveCount(0);

  // One written to be sealed: not even its draft is readable, and it goes with the lock.
  await page.getByLabel('加密保存').click();
  await box(page).fill('写到一半的内容');
  await expect.poll(() => rows(page)).toContain('diary:draft:sealed');
  expect(await rows(page)).not.toContain('一半');
  await page.getByLabel('立即锁定').click();
  await expect(box(page)).toHaveValue('');
  await page.getByLabel('加密保存').click();
  await field(page, '密码').fill(PASSWORD);
  await page.keyboard.press('Enter');
  await expect(box(page)).toHaveValue('写到一半的内容');
  await page.keyboard.press('Control+Enter');
  await expect(page.locator('[data-diary-entry]').filter({ hasText: '写到一半的内容' })).toContainText('已加密');
  expect(await rows(page)).not.toContain('一半');

  // Changed in place; decrypted again; deleted, which asks first.
  await secret.hover();
  await secret.getByLabel('取消加密').click();
  await expect.poll(() => rows(page)).toContain('停在登录');
  await secret.hover();
  await secret.getByLabel('编辑').click();
  const entry = page.locator('[data-diary-entry]').nth(1);
  await entry.getByRole('textbox').fill('改过的内容');
  await entry.getByRole('button', { name: '保存' }).click();
  await expect(entry).toContainText('改过的内容');
  await expect(entry).toContainText('修改于');
  await entry.click({ button: 'right' });
  await page.getByText('删除', { exact: true }).click();
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await expect(page.getByText('改过的内容')).toBeVisible();
  await entry.click({ button: 'right' });
  await page.getByText('删除', { exact: true }).click();
  await page.getByRole('button', { name: '删除', exact: true }).last().click();
  await expect(page.getByText('改过的内容')).toHaveCount(0);
});

test('the whole diary, from its settings, and back', async ({ page }) => {
  await open(page);
  await write(page, '未加密的内容');
  await page.getByLabel('日记设置').click();
  await sound(page);
  await page.getByRole('radio', { name: '整本日记' }).click();
  await protect(page, true);
  expect(await rows(page)).not.toContain('未加密的内容');
  await page.reload();
  await page.locator('[data-view=diary]').click();
  await expect(page.locator('[data-diary=locked]')).toBeVisible();
  await expect(page.getByText('未加密的内容')).toHaveCount(0);
  await sound(page);
  await page.screenshot({ path: '.cache/people/diary-locked.png' });
  await field(page, '密码').fill(PASSWORD);
  await page.keyboard.press('Enter');
  await expect(page.getByText('未加密的内容')).toBeVisible();
  await page.getByLabel('日记设置').click();
  await page.getByRole('button', { name: '更改密码' }).click();
  await sound(page);
  await page.getByRole('button', { name: '取消' }).click();
  await page.screenshot({ path: '.cache/people/diary-settings.png' });
  await page.getByRole('radio', { name: '仅选定的日记' }).click();
  await expect.poll(() => rows(page)).toContain('未加密的内容');
});

test('Windows Hello: offered first, one press to open, the password beside it', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('certain.appPrefs.v1', JSON.stringify({ onboarded: true, language: 'zh', theme: 'light', modules: { views: ['diary', 'agent'] } }));
    const w = window as unknown as Record<string, any>;
    w.isTauri = true;
    w.asked = 0;
    w.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
    w.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
      transformCallback: () => 1,
      unregisterCallback: () => {},
      invoke: async (cmd: string, a: any) => {
        if (cmd === 'presence_kind') return 'hello';
        if (cmd !== 'presence_key') return null;
        w.asked++;
        if (w.refuse) throw w.refuse;
        return a.challenge;
      },
    };
  });
  await page.goto('/');
  await page.locator('[data-view=diary]').click();
  await write(page, '只给自己看的话');
  await page.getByLabel('日记设置').click();
  await page.getByRole('radio', { name: '整本日记' }).click();
  await expect(page.getByRole('radio', { name: 'Windows Hello' })).toHaveAttribute('aria-checked', 'true');
  await sound(page);
  await page.screenshot({ path: '.cache/people/diary-hello-setup.png' });
  await protect(page, true);
  await page.reload(); // starts in the diary
  const press = page.getByRole('button', { name: '使用 Windows Hello 解锁' });
  await expect(press).toBeFocused();
  expect(await page.evaluate(() => (window as any).asked)).toBe(0); // nothing pops up by itself
  await page.screenshot({ path: '.cache/people/diary-hello.png' });
  await page.evaluate(() => ((window as any).refuse = 'cancelled'));
  await press.click();
  await expect(page.getByRole('alert')).toContainText('验证未完成');
  await expect(field(page, '密码')).toHaveCount(0);
  await page.evaluate(() => ((window as any).refuse = undefined));
  await press.click();
  await expect(page.getByText('只给自己看的话')).toBeVisible();
  await page.getByLabel('立即锁定').click();
  await page.evaluate(() => ((window as any).refuse = 'broken'));
  await press.click();
  await expect(page.getByRole('alert')).toContainText('系统验证不可用');
  await field(page, '密码').fill(PASSWORD);
  await page.keyboard.press('Enter');
  await expect(page.getByText('只给自己看的话')).toBeVisible();
});

const ANSWER = {
  timeline: [
    { when: '2016 年 9 月', start: '2016-09', sure: false, basis: '初中三年级', title: '开始上网课', what: LONG, entries: [1] },
    { when: '2025 年 3 月 15 日', start: '2025-03-15', sure: true, title: '抵达里斯本', what: '第一次独自出国。', entries: [2] },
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
  await write(page, '初中的时候开始上网课。');
  await write(page, `去年三月十五日到了里斯本。${LONG}`);
  await page.getByRole('tab', { name: '编年史' }).click();
  await sound(page);
  await page.getByRole('button', { name: '开始整理' }).click();
  // It is tried again twice before it is given up.
  await expect(page.getByRole('alert')).toContainText('整理未完成', { timeout: 15_000 });
  expect(asked).toHaveLength(3);
  expect(await rows(page)).not.toContain('diary:chronicle');
  reply = () => ({ json: { choices: [{ message: { content: JSON.stringify(ANSWER) } }] } });
  await page.getByRole('button', { name: '开始整理' }).click();
  await expect(page.locator('[data-happening]')).toHaveCount(3);
  await expect(page.locator('[data-happening]').first()).toContainText('抵达里斯本');
  expect(asked.at(-1)).toMatch(/任务记录[\s\S]*#1 [\s\S]*网课[\s\S]*#2 /);
  await page.locator('[data-happening]').last().getByText('相关日记 1 条').click();
  await expect(page.locator('blockquote')).toContainText('里斯本');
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
    await page.getByLabel('Diary settings').click();
    await sound(page);
    await page.getByRole('radio', { name: 'The whole diary' }).click();
    await sound(page);
    await page.screenshot({ path: `.cache/people/diary-en-${theme}.png` });
  });
