/** Controls no larger than what they hold, beside their label (docs/ui-chrome.md U18). */
import { expect, test, type Page } from '@playwright/test';
import { misaligned } from './align';
import { misfits } from './fit';
import { seed } from './seed';

test.use({ trace: 'off', screenshot: 'off' });

const wrong = (page: Page) => page.evaluate(() => {
  const out: string[] = [];
  const ctx = document.createElement('canvas').getContext('2d')!;
  const wide = (e: Element, text: string) => { const c = getComputedStyle(e); ctx.font = `${c.fontWeight} ${c.fontSize} ${c.fontFamily}`; return ctx.measureText(text).width; };
  for (const e of document.querySelectorAll<HTMLInputElement>('input[type=number]')) {
    const r = e.getBoundingClientRect();
    if (!r.width) continue;
    const need = wide(e, '0'.repeat(Math.max(e.max.length, e.value.length)));
    if (r.width > need + 44) out.push(`number field ${Math.round(r.width)}px for ${e.max}: ${e.getAttribute('aria-label')}`);
    if (r.width < wide(e, e.value) + 6) out.push(`number cut off: ${e.value}`);
  }
  for (const e of document.querySelectorAll<HTMLInputElement>('[data-time]')) {
    if (!e.clientWidth) continue;
    if (!/^\d\d:\d\d$/.test(e.value)) out.push(`time reads ${e.value}`);
    if (e.clientWidth < wide(e, e.value) + 4) out.push(`time cut off: ${e.value}`);
  }
  // What a panel holds stays inside its padding (a slider pushed its number out).
  for (const e of document.querySelectorAll('input[type=range]')) {
    const row = e.parentElement!;
    if (row.lastElementChild!.getBoundingClientRect().right > row.getBoundingClientRect().right + 0.6) out.push(`pushed out: ${row.textContent}`);
  }
  for (const e of document.querySelectorAll('[data-setting] [role=combobox]')) {
    const row = e.closest('[data-setting]')!.getBoundingClientRect();
    const r = e.getBoundingClientRect();
    if (r.width > row.width / 2) out.push(`list box ${Math.round(r.width)}px of ${Math.round(row.width)}px: ${e.textContent}`);
  }
  for (const g of document.querySelectorAll('[role=radiogroup]')) {
    const names = [...g.children].map((b) => b.textContent!.trim());
    if (names.length === 2 && names.every((n) => /^(on|off|开|关|开启|关闭)$/i.test(n))) out.push(`two buttons for a switch: ${names.join(' / ')}`);
  }
  // Right edges of the controls beside labels line up (a switch by its track).
  const rights = [...document.querySelectorAll('[data-setting=beside]')].map((r) => (r.querySelector('.look-switch') ?? r.lastElementChild!).getBoundingClientRect().right);
  if (rights.length && Math.max(...rights) - Math.min(...rights) > 0.6) out.push(`right edges: ${rights.map(Math.round).join(' ')}`);
  // A box around choices ends where the choices end.
  for (const g of document.querySelectorAll('[data-setting] [role=radiogroup]')) {
    const c = getComputedStyle(g);
    if (parseFloat(c.borderRightWidth) && g.getBoundingClientRect().right - Math.max(...[...g.children].map((b) => b.getBoundingClientRect().right)) > 12) out.push(`blank space in ${g.textContent!.slice(0, 20)}`);
  }
  // A control stands beside its label, not under it.
  for (const row of document.querySelectorAll('[data-setting=beside]')) {
    const [a, b] = [row.firstElementChild!, row.lastElementChild!].map((x) => x.getBoundingClientRect());
    if (b!.width < row.getBoundingClientRect().width / 2 && b!.top >= a!.bottom - 1) out.push(`under its label: ${row.textContent!.slice(0, 20)}`);
  }
  return out;
});

for (const language of ['zh', 'en'])
  for (const look of ['certain', 'pi'])
    test(`settings · ${language} ${look}: each control fits its content`, async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.addInitScript((p) => localStorage.setItem('certain.appPrefs.v1', JSON.stringify(p)), { onboarded: true, language, look, theme: 'light', modules: { views: ['today', 'agent'] }, extras: ['timer'] });
      await page.goto('/');
      await page.locator('[data-open-settings]').click();
      const found: string[] = [];
      for (const key of ['features', 'looks', 'assistant', 'ai', 'time', 'data']) {
        await page.locator(`[data-settings-page=${key}]`).click();
        await page.mouse.move(0, 0);
        await page.waitForTimeout(250);
        for (const f of [...(await wrong(page)), ...(await misfits(page)), ...(await misaligned(page))]) found.push(`[${key}] ${f}`);
        await page.screenshot({ path: `.cache/people/set-${language}-${look}-${key}.png` });
        if (key === 'assistant') {
          const s = page.getByRole('switch').first();
          await expect(s).toHaveAttribute('aria-checked', 'true');
          await s.click();
          await expect(s).toHaveAttribute('aria-checked', 'false');
        }
        if (key === 'time') {
          // Choosing another value does not change the width.
          const box = page.locator('[data-setting] [role=combobox]').first();
          const before = (await box.boundingBox())!.width;
          await box.click();
          await page.getByRole('option').nth(3).click();
          expect((await box.boundingBox())!.width).toBe(before);
        }
      }
      expect(found).toEqual([]);
    });

test('number fields elsewhere are as wide as their numbers', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => localStorage.setItem('certain.appPrefs.v1', JSON.stringify({ onboarded: true, language: 'zh', theme: 'light', gamification: true, modules: { views: ['stack', 'timeBlocks', 'schedule', 'agent'], extras: ['timer', 'game'] }, extras: ['timer', 'estimate', 'pace', 'journal', 'game'] })));
  await page.goto('/');
  await seed(page);
  await page.evaluate(async () => {
    const { store } = await import('/src/db/index.ts' as string);
    await store.appendStackEvent('push', (await store.listTasks())[0].id);
  });
  await page.reload();
  const found: string[] = [];
  let fields = 0;
  await page.locator('[data-view=stack]').first().click();
  await page.getByRole('button', { name: '任务栈设置' }).click();
  await expect(page.locator('input[type=number]')).toHaveCount(3);
  for (const f of await wrong(page)) found.push(`[stack] ${f}`);
  await page.screenshot({ path: '.cache/people/num-stack.png' });
  await page.keyboard.press('Escape');
  for (const view of ['stack', 'timeBlocks', 'schedule']) {
    await page.locator(`[data-view=${view}]`).first().click();
    await page.waitForTimeout(400);
    // Whatever a button of the page opens, one at a time.
    const n = await page.locator('main button').count();
    for (let i = 0; i < Math.min(n, 24); i++) {
      const before = await page.locator('input[type=number]').count();
      await page.locator('main button').nth(i).click({ timeout: 500 }).catch(() => {});
      await page.waitForTimeout(80);
      const now = await page.locator('input[type=number]').count();
      if (now > before) {
        fields += now;
        await page.screenshot({ path: `.cache/people/num-${view}-${i}.png` });
      }
      for (const f of await wrong(page)) found.push(`[${view}] ${f}`);
      await page.keyboard.press('Escape');
    }
  }
  await page.keyboard.press('Escape');
  await page.evaluate(async () => {
    const { store } = await import('/src/db/index.ts' as string);
    await store.startTimeBlock((await store.listTasks())[0].id);
  });
  await page.reload();
  await page.locator('[data-timer-settings-btn]').click();
  await page.getByRole('button', { name: '倒计时' }).click();
  await page.waitForTimeout(300);
  for (const f of [...(await wrong(page)), ...(await misfits(page))]) found.push(`[timer] ${f}`);
  await page.screenshot({ path: '.cache/people/num-timer.png' });
  expect(found).toEqual([]);
  expect(fields).toBeGreaterThan(2);
});

test('a time of day is typed, in 24 hours, whatever the system speaks', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => localStorage.setItem('certain.appPrefs.v1', JSON.stringify({ onboarded: true, language: 'zh', theme: 'light', modules: { views: ['schedule', 'agent'] } })));
  await page.goto('/');
  await page.locator('[data-view=schedule]').first().click();
  // Typed the short way, moved with the arrows, put back with Escape.
  await page.locator('main').getByText('小时', { exact: true }).click();
  const time = page.locator('[data-time]').first();
  await time.fill('730');
  await time.press('Enter');
  await expect(time).toHaveValue('07:30');
  await time.evaluate((e: HTMLInputElement) => e.setSelectionRange(0, 0));
  await time.press('ArrowDown');
  await expect(time).toHaveValue('06:30');
  await time.fill('99');
  await time.press('Tab');
  await expect(time).toHaveValue('06:30');
  expect(await wrong(page)).toEqual([]);
  await page.screenshot({ path: '.cache/people/num-time.png' });
});
