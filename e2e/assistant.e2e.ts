/** The assistant's own page: its notebook, the sources it watches, its name and
 *  face, and that its notes show with the task they are about. */
import { expect, test, type Page } from '@playwright/test';
import { misfits } from './fit';
import { open, READY, toAgent } from './fakeClaude';

const shot = (page: Page, name: string) => page.screenshot({ path: `.cache/playwright/assistant-${name}.png` });
const about = (page: Page) => page.locator('[data-assistant-page]');
const LONG = '等候某某机构对一份名称很长的申请材料的书面答复并在收到之后立即核对其中列出的每一项补充要求'.repeat(2);
const FEED = `<rss><channel><title>示例博客</title>${[1, 2, 3].map((n) => `<item><title>第 ${n} 篇</title><link>https://blog.example.org/${n}</link></item>`).join('')}</channel></rss>`;

async function start(page: Page, lang: 'zh' | 'en' = 'zh') {
  await page.addInitScript((feed) => void ((window as any).pages = { 'https://blog.example.org/feed': feed }), FEED);
  await open(page, READY, lang);
  await page.evaluate(async (long) => {
    const load = (p: string) => import(/* @vite-ignore */ p as string);
    const { store } = await load('/src/db/index.ts');
    const { addNote, closeNote } = await load('/src/lib/agent/notebook.ts');
    const t = await store.createTask({ title: '提交奖学金申请', status: 'todo', auto: { at: 1, title: '提交奖学金申请' } });
    await addNote({ text: '周五询问推荐信是否已发出', due: Date.now() + 2 * 86_400_000, taskId: t.id });
    await addNote({ text: long, everyDays: 7, due: Date.now() + 86_400_000 });
    const d = await addNote({ text: '核对报名日期' });
    await closeNote(d.id, '日期未变');
  }, LONG);
  await page.reload();
  await toAgent(page, /AI/);
  await page.locator('[data-assistant-open]').click();
  await expect(about(page)).toBeVisible();
  await about(page).locator('[data-assistant-tab=notes]').click();
}

test('a tab of its own: the picture in the conversation opens it', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.addInitScript(() => localStorage.getItem('certain.appPrefs.v1') || localStorage.setItem('certain.appPrefs.v1', JSON.stringify({ onboarded: true, language: 'zh', theme: 'dark', modules: { views: ['table', 'desk', 'agent'] } })));
  await open(page, READY);
  await toAgent(page);
  await page.locator('[data-assistant-open]').click();
  await expect(page.locator('main [data-assistant-page]')).toBeVisible();
  await expect(page.locator('[data-chat-composer]')).toHaveCount(0);
  await shot(page, 'tab-dark');
  expect(await misfits(page)).toEqual([]);
});

test('its notebook: read, add, settle, edit, turn into a task; shown with the task', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await start(page);
  const rows = about(page).locator('[data-note]');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('每 7 天重复');
  await shot(page, 'notes');
  await about(page).locator('[data-note-new]').fill('月底核对订阅费用');
  await page.keyboard.press('Enter');
  await expect(rows).toHaveCount(3);
  await rows.last().locator('textarea').fill('月底核对全部订阅费用');
  await page.keyboard.press('Enter');
  await about(page).getByRole('button', { name: '显示已处理的记事' }).click();
  await expect(about(page)).toContainText('日期未变');
  // Turned into a task: in the library, and settled here.
  await rows.last().getByRole('button', { name: '转为任务' }).click();
  await expect(rows).toHaveCount(2);
  await expect(page.getByText('月底核对全部订阅费用').first()).toBeVisible();
  await page.keyboard.press('Escape');
  // The task it is about shows it.
  await rows.filter({ hasText: '推荐信' }).or(rows.nth(1)).first().getByRole('button', { name: '提交奖学金申请' }).click();
  await expect(page.locator('[data-own-notes]')).toContainText('周五询问推荐信是否已发出');
  await shot(page, 'task');
  expect(await misfits(page)).toEqual([]);
});

test('sources: added by address, refused with a reason, imported, removed', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await start(page);
  await about(page).locator('[data-assistant-tab=sources]').click();
  const add = async (x: string) => {
    await about(page).locator('[data-source-new]').fill(x);
    await page.keyboard.press('Enter');
  };
  const says = about(page).getByRole('status');
  await add('blog.example.org');
  await expect(says).toContainText('已开始关注「示例博客」');
  await add('https://blog.example.org/feed');
  await expect(says).toContainText('已在关注');
  await add('http://192.168.1.1');
  await expect(says).toContainText('地址无效');
  await add('https://gone.example.org');
  await expect(says).toContainText('无法关注此地址');
  await expect(about(page).locator('[data-source]')).toHaveCount(1);
  await shot(page, 'sources');
  // In order by any side, and narrowed by any other: what a word says is a way to the others like it.
  const groups = about(page).locator('[data-shelf] h4');
  const before = await groups.allTextContents();
  await about(page).getByRole('combobox').click();
  await page.getByRole('option', { name: '立场' }).click();
  await expect(groups).toHaveText(['介绍自家产品或成果', '立场独立', '多方说法']);
  expect(before).not.toEqual(await groups.allTextContents());
  await about(page).locator('[data-shelved]').getByRole('button', { name: '版本与变更' }).first().click();
  await expect(about(page).locator('[data-only]')).toHaveText('形式：版本与变更');
  await expect(groups).toHaveText(['介绍自家产品或成果']);
  await shot(page, 'sources-filtered');
  expect(await misfits(page)).toEqual([]);
  await about(page).locator('[data-only]').click();
  // One from the shelf, which then leaves the shelf.
  const shelf = about(page).locator('[data-shelved]');
  const n = await shelf.count();
  await page.evaluate((feed) => void ((window as any).pages['https://openai.com/news/rss.xml'] = feed), FEED);
  await shelf.filter({ hasText: 'OpenAI News' }).getByRole('button', { name: '关注此来源' }).click();
  await expect(shelf).toHaveCount(n - 1);
  await expect(about(page).locator('[data-source]')).toHaveCount(2);
  await about(page).locator('[data-source]').filter({ hasText: 'OpenAI News' }).getByRole('button', { name: '停止关注' }).click();
  await about(page).locator('input[type=file]').setInputFiles({ name: 'a.opml', mimeType: 'text/xml', buffer: Buffer.from('<opml><body><outline text="另一个" xmlUrl="https://gone.example.org/feed"/><outline text="示例" xmlUrl="https://blog.example.org/feed"/></body></opml>') });
  await expect(says).toContainText('无法读取：另一个');
  await about(page).getByRole('button', { name: '停止关注' }).click();
  await expect(about(page).locator('[data-source]')).toHaveCount(0);
});

test('name and face: chosen, a picture of one’s own, kept after a restart', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await start(page);
  await about(page).locator('[data-assistant-tab=look]').click();
  await about(page).locator('[data-face=glasses]').click();
  await expect(about(page).locator('[data-face=glasses]')).toHaveAttribute('aria-checked', 'true');
  await shot(page, 'look');
  await about(page).locator('[data-assistant-name]').fill('老周');
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-assistant-open]')).toHaveText('老周');
  const png = await page.locator('[data-assistant-open] [data-avatar]').screenshot();
  await about(page).locator('input[type=file]').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: png });
  await expect(page.locator('[data-assistant-open] img')).toBeVisible();
  await about(page).locator('input[type=file]').setInputFiles({ name: 'b.png', mimeType: 'image/png', buffer: Buffer.from('no picture') });
  await expect(about(page).getByRole('alert')).toBeVisible();
  await page.reload();
  await toAgent(page, /老周|AI/);
  await expect(page.locator('[data-assistant-open]')).toHaveText('老周');
  await expect(page.locator('[data-assistant-open] img')).toBeVisible();
});

for (const lang of ['zh', 'en'] as const)
  test(`everything fits at any width, ${lang}`, async ({ page }) => {
    await start(page, lang);
    for (const [width, height] of [[1400, 900], [900, 620], [700, 900]] as const) {
      await page.setViewportSize({ width, height });
      for (const tab of ['overview', 'notes', 'sources', 'look']) {
        await about(page).locator(`[data-assistant-tab=${tab}]`).click();
        await page.waitForTimeout(150);
        expect(await misfits(page), `${width} ${tab}`).toEqual([]);
      }
    }
    await about(page).locator('[data-assistant-tab=notes]').click();
    await shot(page, `narrow-${lang}`);
  });
