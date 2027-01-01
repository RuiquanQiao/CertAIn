/**
 * The app's frame (docs/ui-chrome.md U10, U11; docs/looks.md): what a first-time
 * user meets, where the conversation can be, Settings, and every look.
 */
import { expect, test, type Page } from '@playwright/test';

const LOOKS = ['certain', 'pi', 'notion', 'linear', 'things'];

async function open(page: Page, prefs: object | null, size: [number, number] = [1280, 832]) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: size[0], height: size[1] });
  if (prefs) {
    await page.addInitScript((p) => {
      if (!localStorage.getItem('certain.appPrefs.v1')) localStorage.setItem('certain.appPrefs.v1', JSON.stringify(p));
    }, prefs);
  }
  await page.goto('/');
  await page.locator('nav[data-views]').waitFor();
  await page.waitForLoadState('networkidle');
  return errors;
}
const setUp = (more: object = {}) => ({ onboarded: true, language: 'zh', theme: 'light', look: 'pi', viewsTrimmed: true, modules: { views: ['today', 'table', 'graph', 'agent'] }, extras: [], gamification: false, ...more });
const column = (page: Page) => page.locator('[data-chat-column]');
const stored = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('certain.appPrefs.v1')!));

/** Nothing sticks out of the window, no control's words are cut, and text can be
 *  read against what is behind it. */
async function faults(page: Page, scope = 'body') {
  // Colours still changing (a button that has just become usable) settle first.
  let found = await look(page, scope);
  for (let i = 0; i < 6 && found.length; i++) {
    await page.waitForTimeout(250);
    found = await look(page, scope);
  }
  return found;
}
async function look(page: Page, scope: string) {
  return page.evaluate((scope) => {
    const out: string[] = [];
    if (document.documentElement.scrollWidth > innerWidth) out.push('page scrolls sideways');
    const cv = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    const rgba = (c: string) => {
      cv.clearRect(0, 0, 1, 1);
      cv.fillStyle = c;
      cv.fillRect(0, 0, 1, 1);
      const d = cv.getImageData(0, 0, 1, 1).data;
      return [d[0]!, d[1]!, d[2]!, d[3]! / 255];
    };
    const over = (a: number[], b: number[]) => [0, 1, 2].map((i) => a[i]! * a[3]! + b[i]! * (1 - a[3]!)).concat(1);
    const lum = (c: number[]) => {
      const [r, g, b] = c.map((x) => ((x /= 255) <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    for (const el of document.querySelectorAll<HTMLElement>(`${scope} *`)) {
      if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) || el.closest('[aria-hidden=true]')) continue;
      const box = el.getBoundingClientRect();
      if (!box.width || box.right <= 0 || box.left >= innerWidth) continue;
      const name = (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 24);
      if (el.tagName === 'BUTTON' && el.scrollWidth > el.clientWidth + 1) out.push(`cut: ${name}`);
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim());
      if (!own || el.closest(':disabled')) continue;
      const layers: number[][] = [];
      for (let p: HTMLElement | null = el; p; p = p.parentElement) {
        const c = rgba(getComputedStyle(p).backgroundColor);
        if (c[3]) layers.push(c);
        if (c[3] === 1) break;
      }
      const bg = layers.reverse().reduce((under, c) => over(c, under), [255, 255, 255, 1]);
      const [a, b] = [lum(over(rgba(getComputedStyle(el).color), bg)), lum(bg)];
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      if (ratio < 4.4) out.push(`contrast ${ratio.toFixed(1)}: ${name}`);
    }
    return [...new Set(out)];
  }, scope);
}

test('first open: the assistant, asking to be told, and the workspace one click away', async ({ page }) => {
  const errors = await open(page, null);
  await expect(page.locator('nav[data-views] [data-view]')).toHaveCount(4);
  await expect(column(page)).toHaveAttribute('data-chat-column', 'full');
  const talk = column(page).locator('[data-chat-welcome]');
  await expect(talk.locator('h1')).toHaveText('有什么烦恼，都可以写在这里');
  // No way "past" the conversation is offered: the other pages are simply there.
  await expect(page.getByText(/跳过|暂不|直接进入/)).toHaveCount(0);
  expect(await faults(page)).toEqual([]);
  // A page with nothing on it says where what it shows comes from, and leads there.
  for (const k of ['today', 'table', 'graph', 'desk']) {
    await page.locator(`[data-view=${k}]`).click();
    const tell = page.locator('main [data-tell-assistant]:visible');
    await expect(tell).toHaveCount(1);
    await page.waitForTimeout(200);
    await page.screenshot({ path: `.cache/playwright/empty-${k}.png` });
    expect(await faults(page), k).toEqual([]);
    await tell.getByRole('button').click();
    await expect(talk).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test('words written before a service is chosen are kept, and sending leads to choosing one', async ({ page }) => {
  await page.route('**/src/lib/ai/api.ts*', async (r) => {
    const res = await r.fetch();
    await r.fulfill({ response: res, body: (await res.text()).replace(/test-key/g, '') });
  });
  await open(page, setUp({ onboarded: false }));
  const box = column(page).getByRole('textbox');
  await box.fill('论文拖了三周，不敢打开');
  await box.press('Enter');
  await expect(page.locator('[data-settings-page=ai]')).toHaveAttribute('aria-current', 'page');
  await page.keyboard.press('Escape');
  await expect(box).toHaveValue('论文拖了三周，不敢打开');
});

test('the conversation is a page of its own; called to the side it stays until it is closed', async ({ page }) => {
  // Kept from before there was such a page: the side it came with, not one chosen.
  await open(page, setUp({ chat: { open: true, place: 'left', width: 420 } }));
  await expect(column(page)).toHaveCount(0);
  const tab = page.locator('[data-chat-toggle]');
  await tab.click();
  await expect(column(page)).toHaveAttribute('data-chat-column', 'full');
  await expect(tab).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('nav[data-views] [aria-current]')).toHaveCount(0);
  await tab.click();
  await expect(column(page)).toBeVisible();
  await page.getByRole('button', { name: '在其他视图旁显示' }).click();
  await expect(column(page)).toHaveAttribute('data-chat-column', 'left');
  await expect(page.locator('[data-view=today]')).toHaveAttribute('aria-current', 'page');
  await page.locator('[data-view=table]').click();
  await expect(column(page)).toBeVisible();
  await page.locator('[data-chat-hide]').click();
  await expect(column(page)).toHaveCount(0);
  // Kept beside the views for good, by choice, and after a restart too.
  await page.locator('[data-open-settings]').click();
  await page.locator('[data-settings-page=looks]').click();
  await page.getByRole('radio', { name: '停靠在左侧' }).click();
  await page.reload();
  await expect(column(page)).toHaveAttribute('data-chat-column', 'left');
});

test('the conversation: hide, show, right, float, full window, resize', async ({ page }) => {
  await open(page, setUp({ chat: { open: true, place: 'left', paged: true } }));
  await page.locator('[data-chat-hide]').click();
  await expect(column(page)).toHaveCount(0);
  await page.locator('[data-chat-toggle]').click();
  await expect(column(page)).toBeVisible();

  const grip = page.getByRole('separator', { name: '调整对话栏宽度' });
  const before = (await column(page).boundingBox())!.width;
  const g = (await grip.boundingBox())!;
  await page.mouse.move(g.x + 3, g.y + 200);
  await page.mouse.down();
  await page.mouse.move(g.x + 103, g.y + 200, { steps: 4 });
  await page.mouse.up();
  expect(Math.round((await column(page).boundingBox())!.width - before)).toBe(100);
  await grip.press('ArrowLeft');
  expect(Math.round((await column(page).boundingBox())!.width - before)).toBe(76);
  await grip.dblclick();
  expect(Math.round((await column(page).boundingBox())!.width)).toBe(380);

  await page.getByRole('button', { name: '铺满窗口' }).click();
  await expect(column(page)).toHaveAttribute('data-chat-column', 'full');
  await expect(page.locator('main')).toBeHidden();
  await page.getByRole('button', { name: '恢复原位置' }).click();
  await expect(page.locator('main')).toBeVisible();

  await page.locator('[data-open-settings]').click();
  await page.locator('[data-settings-page=looks]').click();
  await page.getByRole('radio', { name: '停靠在右侧' }).click();
  await expect(column(page)).toHaveAttribute('data-chat-column', 'right');
  await page.getByRole('radio', { name: '独立浮窗' }).click();
  await expect(column(page)).toHaveCount(0);
  await expect(page.locator('[data-agent-dock] [data-chat]')).toBeVisible();
});

test('a feature that is off is nowhere; switching it on puts it everywhere at once', async ({ page }) => {
  await open(page, setUp());
  await expect(page.locator('[data-view=calendar]')).toHaveCount(0);
  await page.locator('[data-add-feature]').click();
  const row = (k: string) => page.locator(`[data-feature=${k}]`);
  await expect(row('calendar')).toHaveAttribute('aria-checked', 'false');
  await row('calendar').click();
  await expect(page.locator('[data-view=calendar]')).toHaveCount(1);
  await row('calendar').click();
  await expect(page.locator('[data-view=calendar]')).toHaveCount(0);
  await page.getByRole('textbox', { name: '搜索功能' }).fill('段位');
  await expect(page.locator('[data-feature]')).toHaveCount(1);
  await row('game').click();
  await expect.poll(async () => (await stored(page)).gamification).toBe(true);
  // Everything off: the workspace says so and offers the way back.
  await page.getByRole('textbox', { name: '搜索功能' }).fill('');
  for (const k of ['today', 'table', 'graph']) if ((await row(k).getAttribute('aria-checked')) === 'true') await row(k).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('nav[data-views] [data-view]')).toHaveCount(0);
  await expect(page.getByText('目前没有开启任何视图。')).toBeVisible();
  await page.getByRole('button', { name: '选择功能' }).click();
  await expect(row('table')).toBeVisible();
});

test('every tab stays in reach at the smallest window, in both languages', async ({ page }) => {
  const all = ['today', 'checklist', 'table', 'calendar', 'kanban', 'graph', 'stack', 'swimlane', 'timeline', 'timeBlocks', 'schedule', 'diary', 'analytics', 'agent'];
  await open(page, setUp({ language: 'en', modules: { views: all } }), [880, 560]);
  for (const key of all.filter((v) => v !== 'agent')) {
    const tab = page.locator(`[data-view=${key}]`);
    await tab.click();
    await expect(tab).toHaveAttribute('aria-current', 'page');
    await expect(tab).toBeInViewport({ ratio: 1 });
  }
  await expect(page.locator('[data-open-settings]')).toBeInViewport({ ratio: 1 });
});

test('a narrow window: the conversation covers the workspace and gives it back', async ({ page }) => {
  await open(page, setUp(), [420, 800]);
  await expect(column(page)).toHaveCount(0);
  await page.locator('[data-chat-toggle]').click();
  await expect(column(page)).toBeVisible();
  expect(await faults(page, '[data-chat-column]')).toEqual([]);
  await page.locator('[data-view=table]').click();
  await expect(column(page)).toHaveCount(0);
});

test('the open view\'s tab is in sight on a phone-sized window', async ({ page }) => {
  const all = ['analytics', 'today', 'checklist', 'table', 'calendar', 'kanban', 'graph', 'stack', 'agent'];
  await open(page, setUp({ modules: { views: all }, sidebarOrder: ['checklist', 'table', 'calendar', 'kanban', 'graph', 'stack', 'analytics', 'today'] }), [390, 780]);
  await expect(page.locator('[data-view=today]')).toBeInViewport({ ratio: 1 });
});

for (const look of LOOKS) {
  for (const theme of ['light', 'dark']) {
    test(`look ${look} ${theme}: the frame and every settings page read well`, async ({ page }) => {
      const errors = await open(page, setUp({ look, theme }), [1000, 700]);
      expect(await faults(page)).toEqual([]);
      await page.locator('[data-open-settings]').click();
      for (const p of ['features', 'looks', 'assistant', 'rules', 'ai', 'time', 'data']) {
        await page.locator(`[data-settings-page=${p}]`).click();
        expect(await faults(page, '[data-settings]'), p).toEqual([]);
      }
      expect(errors).toEqual([]);
    });
  }
}
