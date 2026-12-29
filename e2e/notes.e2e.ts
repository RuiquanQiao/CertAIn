/**
 * A task's page: its notes (src/blockmd, docs/relation-graph.md part 7) and its
 * property list. Driven the way a person would, in a real browser: contenteditable,
 * drag and drop and layout do not exist in jsdom.
 */
import { expect, test, type Page } from '@playwright/test';
import type { TaskStore } from '../src/db/store';
import { misfits } from './fit';

const NOTE = `# 期末复习计划
> 💡 先做真题，再看讲义
## 待办
- [ ] 第一章
  - [ ] 矩阵求导
- [x] 第二章
- 普通条目
    缩进的一行
1. 第一步
2. 第二步
行内有 **粗体**、\`代码\` 和 [链接](https://example.com/)
\`\`\`python
def f(x):
    return x + 1
\`\`\`
| 周 | 内容 |
| --- | --- |
| 1 | 概率 |
---
$$
E = mc^2
$$
最后一行`;

async function open(page: Page, note: string, prefs: Record<string, unknown> = {}, view = 'table') {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && m.text().includes('[notes]')) errors.push(m.text()); });
  await page.addInitScript(({ prefs, view }) => {
    if (localStorage.getItem('certain.appPrefs.v1')) return;
    localStorage.setItem('certain.appPrefs.v1', JSON.stringify({ onboarded: true, language: 'zh', theme: 'light', modules: { views: [view, 'agent'] }, ...prefs }));
  }, { prefs, view });
  await page.setViewportSize({ width: 1280, height: 1000 });
  await page.goto('/');
  await page.evaluate(async (note) => {
    const url = '/src/db/index.ts';
    const { store } = (await import(/* @vite-ignore */ url)) as { store: TaskStore };
    const goal = await store.createTask({ title: '通过期末考试', status: 'doing' });
    const part = await store.createTask({ title: '整理错题', status: 'todo' });
    await store.createTask({ title: '复习统计机器学习', status: 'doing', estimateMinutes: 90, description: note });
    await store.createRelation({ fromTaskId: goal.id, toTaskId: part.id, type: 'contains' });
  }, note);
  await page.reload();
  const row = page.locator('main').getByText('复习统计机器学习').first();
  await expect(async () => {
    if (view === 'graph') await row.click({ timeout: 1000 });
    else {
      await row.click({ button: 'right', timeout: 1000 });
      await page.getByRole('menuitem').first().click({ timeout: 700 });
    }
    await expect(page.locator('aside dl')).toBeVisible({ timeout: 1500 });
  }).toPass();
  await expect(pm(page)).toBeVisible();
  return errors;
}

const pm = (page: Page) => page.locator('[data-notes-editor] .ProseMirror');
const blocks = (page: Page) => page.locator('[data-notes-editor] .ProseMirror > *');
const saved = (page: Page) => page.evaluate(async () => {
  const url = '/src/db/index.ts';
  const { store } = (await import(/* @vite-ignore */ url)) as { store: TaskStore };
  return (await store.listTasks()).find((x) => x.title === '复习统计机器学习')!.description ?? '';
});

test('an old note opens as blocks, and opening it changes nothing stored', async ({ page }) => {
  const errors = await open(page, NOTE);
  const p = pm(page);
  await expect(p.locator('h1')).toHaveText('期末复习计划');
  await expect(p.locator('blockquote.bmd-callout')).toContainText('先做真题');
  await expect(p.locator('li[data-item-type=task]')).toHaveCount(3);
  await expect(p.locator('li li')).toHaveText('矩阵求导');
  await expect(p.locator('table')).toBeVisible();
  await expect(p.locator('.katex').first()).toBeVisible();
  await expect(p.locator('pre')).toContainText('return x + 1');
  await page.screenshot({ path: '.cache/playwright/notes-old.png' });
  await page.locator('[data-notes-editor]').evaluate((e) => { e.closest('.overflow-y-auto')!.scrollTop = 520; });
  await page.waitForTimeout(300);
  await page.screenshot({ path: '.cache/playwright/notes-old-2.png' });
  // Neither does putting the caret in it and leaving.
  await p.locator('h1').click();
  await page.keyboard.press('Escape');
  await page.locator('aside').getByRole('button', { name: '收起', exact: true }).click();
  await page.waitForTimeout(400);
  expect(await saved(page)).toBe(NOTE);
  expect(errors).toEqual([]);
});

test('write, shortcuts, slash menu, indent, reload', async ({ page }) => {
  const errors = await open(page, '');
  await expect(blocks(page).first()).toHaveAttribute('data-placeholder', /记录细节/);
  await pm(page).click();
  await page.keyboard.type('## 小标题');
  await page.keyboard.press('Enter');
  await expect(page.locator('.bmd-prompt-line')).toHaveAttribute('data-placeholder', /选择块类型/);
  await page.keyboard.type('- 一');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await page.keyboard.type('二');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('正文');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  // The slash menu, by a Chinese name, and by the key a Chinese input method gives.
  await page.keyboard.type('/待办');
  const menu = page.locator('.bmd-slash');
  await expect(menu).toBeVisible();
  await page.screenshot({ path: '.cache/playwright/notes-slash.png' });
  await page.keyboard.press('Enter');
  await page.keyboard.type('做完');
  await expect(menu).toBeHidden();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('、');
  await expect(menu).toBeVisible();
  // Escape closes the menu, and leaves the page open.
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(page.locator('aside dl')).toBeVisible();
  await expect.poll(() => saved(page)).toBe('## 小标题\n\n- 一\n  - 二\n\n\u2003\u2003正文\n\n- [ ] 做完');
  // Leaving at once does not lose the last words.
  await page.keyboard.type('尾');
  await page.locator('aside').getByRole('button', { name: '收起', exact: true }).click();
  await expect.poll(() => saved(page)).toMatch(/尾$/);
  expect(errors).toEqual([]);
});

test('the handle: add, move by dragging, turn into, duplicate, delete', async ({ page }) => {
  const errors = await open(page, '甲\n\n乙\n\n丙');
  const handle = page.locator('.bmd-handle');
  const over = async (n: number) => {
    const b = (await blocks(page).nth(n).boundingBox())!;
    await page.mouse.move(b.x + 60, b.y + b.height / 2, { steps: 4 });
    await expect(handle).toHaveAttribute('data-valid', '1');
    await expect.poll(async () => Math.abs((await handle.boundingBox())!.y + (await handle.boundingBox())!.height / 2 - b.y - b.height / 2)).toBeLessThan(4);
    const h = (await handle.boundingBox())!;
    // Clear of the panel's edge, and still beside its block.
    expect(h.x - (await page.locator('aside:has(dl)').boundingBox())!.x).toBeGreaterThanOrEqual(8);
    expect(b.x - h.x - h.width).toBeLessThan(10);
    // Beside the text, inside the panel.
    const text = await blocks(page).nth(n).evaluate((e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect().left; });
    expect(h.x + h.width).toBeLessThanOrEqual(text);
    expect(h.x).toBeGreaterThanOrEqual((await page.locator('aside').last().boundingBox())!.x);
  };
  await over(1);
  await page.screenshot({ path: '.cache/playwright/notes-handle.png' });
  await handle.locator('button, [role=button], .bmd-handle-btn').first().click();
  await expect(page.locator('.bmd-slash')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.type('新');
  await expect(blocks(page)).toHaveText(['甲', '乙', '新', '丙']);

  await over(0);
  const grip = handle.locator('.bmd-handle-btn').last();
  const target = (await blocks(page).nth(2).boundingBox())!;
  const g = (await grip.boundingBox())!;
  await page.mouse.move(g.x + 6, g.y + 8);
  await page.mouse.down();
  await page.mouse.move(target.x + 80, target.y + 10, { steps: 6 });
  await page.mouse.move(target.x + 80, target.y + target.height - 3, { steps: 4 });
  await page.mouse.up();
  await expect(blocks(page)).toHaveText(['乙', '新', '甲', '丙']);

  await over(1);
  await grip.click();
  const menu = page.locator('.bmd-menu').first();
  await expect(menu).toBeVisible();
  await menu.getByText('转换为').hover();
  await expect(page.locator('.bmd-menu').nth(1)).toBeVisible();
  await page.screenshot({ path: '.cache/playwright/notes-menu.png' });
  expect((await misfits(page, '.bmd-menu')).concat(await misfits(page, 'aside'))).toEqual([]);
  await page.locator('.bmd-menu').nth(1).getByText('标注').click();
  await expect(blocks(page).nth(1)).toHaveClass(/bmd-callout/);
  await expect.poll(() => saved(page)).toBe('乙\n\n> 💡 新\n\n甲\n\n丙');

  await over(2);
  await grip.click();
  await menu.getByText('创建副本').click();
  await expect(blocks(page)).toHaveCount(5);
  await over(4);
  await grip.click();
  await menu.getByText('删除').click();
  await expect(blocks(page)).toHaveCount(4);
  await expect.poll(() => saved(page)).toBe('乙\n\n> 💡 新\n\n甲\n\n甲');
  expect(errors).toEqual([]);
});

test('select a word: the toolbar formats it; pasted lines become blocks', async ({ page }) => {
  await open(page, '一个词');
  const word = (await pm(page).locator('p').boundingBox())!;
  await page.mouse.dblclick(word.x + 20, word.y + 14);
  const bar = page.locator('.bmd-toolbar');
  await expect(bar).toBeVisible();
  await page.screenshot({ path: '.cache/playwright/notes-toolbar.png' });
  await bar.locator('button').first().click();
  await expect.poll(() => saved(page)).toBe('**一个**词');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await pm(page).evaluate((el) => {
    const data = new DataTransfer();
    data.setData('text/plain', '# 粘贴\n第一行\n第二行\n- 项');
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect(pm(page).locator('h1')).toHaveText('粘贴');
  await expect(pm(page).locator(':scope > p')).toHaveCount(3);
});

test('text changed elsewhere is shown, and typing is not interrupted', async ({ page }) => {
  await open(page, '原文');
  await pm(page).locator('p').click();
  for (const c of '一二三四五六七八九十') { await page.keyboard.type(c); await page.waitForTimeout(60); }
  await expect.poll(() => saved(page)).toBe('原文一二三四五六七八九十');
  await expect(pm(page)).toBeFocused();
  await expect(pm(page)).toHaveText('原文一二三四五六七八九十');
});

test('over the graph: Delete, Ctrl+F and Escape in the note stay in the note', async ({ page }) => {
  await open(page, '甲乙丙', {}, 'graph');
  await pm(page).locator('p').click();
  await expect(pm(page)).toBeFocused();
  await page.waitForTimeout(400); // the editor settles a click before it follows the caret
  await page.keyboard.press('Home');
  await page.keyboard.press('Delete');
  await expect(pm(page)).toHaveText('乙丙');
  await page.keyboard.press('Control+f');
  await expect(page.locator('.bmd-find')).toBeVisible();
  await page.keyboard.type('丙');
  await page.screenshot({ path: '.cache/playwright/notes-find.png' });
  await page.keyboard.press('Escape');
  await expect(page.locator('.bmd-find')).toBeHidden();
  await expect(page.locator('aside dl')).toBeVisible();
  expect(await page.evaluate(async () => {
    const url = '/src/db/index.ts';
    const { store } = (await import(/* @vite-ignore */ url)) as { store: TaskStore };
    return [(await store.listTasks()).length, (await store.listRelations()).length];
  })).toEqual([3, 1]);
});

test('properties: a menu closes alone, relations and estimate can be set', async ({ page }) => {
  await open(page, '');
  const aside = page.locator('aside').filter({ has: page.locator('dl') });
  const value = (name: string) => aside.locator('dt', { hasText: name }).locator('+ dd');
  await value('状态').getByRole('button').first().click();
  await page.waitForTimeout(200);
  await page.screenshot({ path: '.cache/playwright/props-status.png' });
  await page.keyboard.press('Escape');
  await expect(aside.locator('dl')).toBeVisible();
  await value('预估').getByRole('button').first().click();
  await page.keyboard.press('Control+a');
  await page.keyboard.type('45');
  await page.keyboard.press('Enter');
  await expect(value('预估')).toContainText('45');
  await value('子任务').getByRole('button').first().click();
  await page.keyboard.type('做第一章');
  await page.waitForTimeout(200);
  await page.screenshot({ path: '.cache/playwright/props-relation.png' });
  await page.keyboard.press('Enter');
  await expect(value('子任务')).toContainText('做第一章');
});

for (const look of ['certain', 'pi', 'notion', 'linear', 'things']) {
  test(`${look}: the font follows the style, and everything fits`, async ({ page }) => {
    test.setTimeout(120_000);
    const LONG = `${NOTE}\nhttps://example.com/${'a'.repeat(160)}\n- ${'很长的一条'.repeat(30)}\n\`\`\`\n${'x'.repeat(200)}\n\`\`\``;
    await open(page, LONG, { look: look === 'certain' ? 'notion' : 'certain', typeface: 'mono' });
    await page.keyboard.press('Escape');
    await page.locator('[data-open-settings]').click();
    await page.locator('[data-settings-page=appearance], [data-settings-page=display], [data-settings-page]').first().click();
    const fonts = () => page.evaluate(() => {
      const f = (sel: string) => getComputedStyle(document.querySelector(sel)!).fontFamily;
      return { body: f('body'), nav: f('nav[data-views] button') };
    });
    const before = await fonts();
    for (const tab of await page.locator('[data-settings-page]').all()) {
      await tab.click();
      if (await page.locator(`[data-look-choice=${look}]`).count()) break;
    }
    await page.locator(`[data-look-choice=${look}]`).click();
    if (look !== 'pi') expect((await fonts()).body).not.toBe(before.body);
    expect((await fonts()).nav).toBe((await fonts()).body);
    await page.keyboard.press('Escape');
    for (const theme of ['light', 'dark']) {
      await page.evaluate((theme) => {
        const p = JSON.parse(localStorage.getItem('certain.appPrefs.v1')!);
        localStorage.setItem('certain.appPrefs.v1', JSON.stringify({ ...p, theme }));
      }, theme);
      await page.reload();
      const row = page.locator('main').getByText('复习统计机器学习').first();
      await expect(async () => {
        await row.click({ button: 'right', timeout: 1000 });
        await page.getByRole('menuitem').first().click({ timeout: 700 });
        await expect(pm(page)).toBeVisible({ timeout: 1500 });
      }).toPass();
      for (const [w, h] of [[1280, 860], [880, 560]] as const) {
        await page.setViewportSize({ width: w, height: h });
        await page.waitForTimeout(400);
        expect(await misfits(page, 'aside')).toEqual([]);
        const wide = await pm(page).evaluate((e) => e.scrollWidth - e.clientWidth);
        expect(wide).toBeLessThanOrEqual(0);
        if (w === 1280) await page.screenshot({ path: `.cache/playwright/page-${look}-${theme}.png` });
      }
    }
    // Numbers, clocks and the note share the one font.
    const all = await page.evaluate(() => {
      const f = (e: Element) => getComputedStyle(e).fontFamily;
      return [...document.querySelectorAll('aside dl *, aside .tabular-nums, .ProseMirror p')].map(f).filter((x) => x !== f(document.body));
    });
    expect(all).toEqual([]);
  });
}
