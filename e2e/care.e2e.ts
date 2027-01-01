/** What the app looks after by itself (lib/care.ts): details of new tasks,
 *  planned dates after a missed day, and the change being tried this week. */
import { expect, test, type Page } from '@playwright/test';
import type { TaskStore } from '../src/db/store';
import { misaligned } from './align';
import { misfits } from './fit';

const DAY = 86_400_000;
const LONG = '整理一份非常长的任务标题用于检查换行是否正确并且不会撑破容器'.repeat(3);

async function open(page: Page, make: { title: string; planned?: number; fixed?: number; est?: number }[], lang = 'zh', kv: Record<string, unknown> = {}, on = true) {
  await page.addInitScript((lang) => {
    if (!localStorage.getItem('certain.appPrefs.v1')) localStorage.setItem('certain.appPrefs.v1', JSON.stringify({ onboarded: true, language: lang, theme: 'light', autoFill: false, modules: { views: ['today', 'checklist', 'agent'] } }));
  }, lang);
  await page.goto('/');
  // The app saves its own preferences as it starts: written before that, these would be lost.
  await page.locator('nav[data-views]').waitFor();
  await page.evaluate(async ([make, kv, on]) => {
    const { store } = (await import(/* @vite-ignore */ '/src/db/index.ts' as string)) as { store: TaskStore };
    const at = (n: number) => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, 23, 59).getTime(); };
    for (const m of make) {
      const n = m.planned ?? m.fixed;
      await store.createTask({ title: m.title, status: 'todo', ...(m.est ? { estimateMinutes: m.est } : {}), ...(n !== undefined ? { deadline: at(n) } : {}), ...(m.planned !== undefined ? { auto: { deadline: true, at: 1, title: m.title } } : {}) });
    }
    for (const [k, v] of Object.entries(kv)) await store.setKV(k, v);
    // Off while the data goes in, so that nothing is laid out halfway.
    const p = JSON.parse(localStorage.getItem('certain.appPrefs.v1')!);
    localStorage.setItem('certain.appPrefs.v1', JSON.stringify({ ...p, autoFill: on }));
  }, [make, kv, on] as const);
  await page.reload();
  await page.locator('nav[data-views]').waitFor();
}
const tasks = (page: Page) => page.evaluate(async () => {
  const { store } = (await import(/* @vite-ignore */ '/src/db/index.ts' as string)) as { store: TaskStore };
  const today = new Date(); today.setHours(0, 0, 0, 0);
  return Object.fromEntries((await store.listTasks()).map((t) => [t.title, { ...t, in: t.deadline === undefined ? undefined : Math.round((new Date(t.deadline).setHours(0, 0, 0, 0) - today.getTime()) / 86_400_000) }]));
});

test('new tasks are filled in without being asked, and what the user wrote stands', async ({ page }) => {
  test.setTimeout(100_000); // waits out the quiet period twice
  const asked: string[] = [];
  await page.route('https://api.deepseek.com/**', async (r) => {
    if (r.request().url().endsWith('/models')) return r.fulfill({ json: { data: [{ id: 'deepseek-flash' }] } });
    const text = r.request().postDataJSON().messages.at(-1).content as string;
    asked.push(text);
    const answer = { tasks: [...text.matchAll(/id=(\S+) 「(.+?)」/g)].map(([, id, title]) => ({ id, estimateMinutes: 90, doneWhen: `${title}完成并检查过`, due: null, soon: true, someday: title === '学吉他' })) };
    return r.fulfill({ json: { choices: [{ message: { content: JSON.stringify(answer) } }] } });
  });
  await open(page, [{ title: '写第二章' }, { title: '学吉他' }, { title: '交报告', fixed: 3, est: 40 }]);
  await expect.poll(async () => (await tasks(page))['写第二章']!.doneWhen, { timeout: 45_000 }).toBe('写第二章完成并检查过');
  const t = await tasks(page);
  expect(t['写第二章']).toMatchObject({ estimateMinutes: 90, in: 0, auto: { estimate: true, doneWhen: true, deadline: true } });
  expect(t['学吉他']).toMatchObject({ estimateMinutes: 90, in: undefined });
  expect(t['交报告']).toMatchObject({ estimateMinutes: 40, in: 3, auto: { doneWhen: true } });
  expect(t['交报告']!.auto!.deadline).toBeUndefined();
  // Nothing opened by itself.
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // In the task: marked as filled in; a date typed by hand becomes fixed.
  await page.locator('[data-view=checklist]').click();
  await page.getByRole('button', { name: '写第二章', exact: true }).click();
  await expect(page.locator('[data-filled]')).toHaveCount(2);
  const kind = page.locator('[data-deadline-kind]');
  await expect(kind).toHaveAttribute('data-deadline-kind', 'planned');
  expect(await misfits(page)).toEqual([]);
  await page.screenshot({ path: '.cache/people/care-detail.png' });
  await kind.click();
  await expect(kind).toHaveAttribute('data-deadline-kind', 'fixed');
  await page.waitForTimeout(13_500);
  expect(asked).toHaveLength(1); // looked at once
});

for (const lang of ['zh', 'en']) test(`a missed day: the rest moves along, fixed dates stay, and it can be put back (${lang})`, async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 1000 });
  await page.route('https://api.deepseek.com/**', (r) => r.abort());
  await open(page, [{ title: 'a', planned: -1, est: 180 }, { title: LONG, planned: 0, est: 180 }, { title: 'exam', fixed: 1, est: 180 }, { title: 'late', fixed: -4, est: 30 }], lang, {
    'certain.change.v1': { current: { habit: 'tooMany', action: '只留两件在进行，做完一件才开下一件', startedAt: Date.now() - 8 * DAY, days: 7 }, past: [], declined: {} },
  });
  // The blueprint is switched off here: told with the assistant's work instead.
  await page.locator('[data-chat-toggle]').click();
  await page.locator('[data-assistant-tab=notes]').click();
  const note = page.locator('[data-adjusted]');
  await expect(note).toContainText('2');
  // The notice is saved first, then the dates, one task at a time.
  await expect.poll(async () => (await tasks(page))[LONG]!.in).toBe(2);
  expect(await tasks(page)).toMatchObject({ a: { in: 0 }, [LONG]: { in: 2 }, exam: { in: 1 }, late: { in: -4 } });
  await note.locator('[aria-expanded]').click();
  for (const width of [1100, 800]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.waitForTimeout(300);
    expect(await misfits(page)).toEqual([]);
    expect(await misaligned(page)).toEqual([]);
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: `.cache/people/care-today-${lang}.png` });
  await note.getByRole('button', { name: /恢复原日期|Restore/ }).click();
  await expect(note).toHaveCount(0);
  await expect.poll(async () => (await tasks(page))[LONG]!.in).toBe(0);
  await page.reload();
  await page.locator('nav[data-views]').waitFor();
  await page.waitForTimeout(800);
  // Put back means put back: they are fixed now and stay where they were.
  expect(await tasks(page)).toMatchObject({ a: { in: -1 }, [LONG]: { in: 0 } });
  await expect(note).toHaveCount(0);

  const change = page.locator('[data-change]');
  await expect(change).toContainText(/已到期|are up/);
  await change.getByRole('button', { name: /结束此改变|End this change/ }).click();
  await expect(change).toHaveCount(0);
});

test('closed in the middle of moving dates: all of them moved or none, never half', async ({ page }) => {
  await page.route('https://api.deepseek.com/**', (r) => r.abort());
  await open(page, [], 'zh', {}, false);
  const cut = await page.evaluate(async () => {
    const { store } = (await import(/* @vite-ignore */ '/src/db/index.ts' as string)) as { store: TaskStore };
    const make = (title: string) => store.createTask({ title, status: 'todo', deadline: 1, auto: { deadline: true } });
    const [a, b] = [await make('a'), await make('b')];
    // The second write fails, as when the window goes away.
    const put = IDBObjectStore.prototype.put;
    let n = 0;
    IDBObjectStore.prototype.put = function (...x: Parameters<typeof put>) {
      if (this.name === 'tasks' && ++n === 2) throw new Error('gone');
      return put.apply(this, x);
    };
    await store.movePlanned([a, b].map((t) => ({ taskId: t.id, from: 1, to: 2 }))).catch(() => undefined);
    IDBObjectStore.prototype.put = put;
    const left = (await store.listTasks()).map((t) => t.deadline);
    await store.updateTask(b.id, { deadline: 5 }); // by hand: fixed from now on
    const moved = await store.movePlanned([{ taskId: a.id, from: 1, to: 2 }, { taskId: b.id, from: 5, to: 9 }]);
    return { n, left, moved: moved.size, end: (await store.listTasks()).map((t) => t.deadline).sort() };
  });
  expect(cut).toEqual({ n: 2, left: [1, 1], moved: 1, end: [2, 5] });
});

test('switched off in Settings, nothing is touched', async ({ page }) => {
  await page.route('https://api.deepseek.com/**', (r) => r.abort());
  await open(page, [{ title: 'a', planned: -1, est: 60 }], 'zh', {}, false);
  await page.waitForTimeout(1500);
  expect(await tasks(page)).toMatchObject({ a: { in: -1 } });
  await page.locator('[data-open-settings]').click();
  await page.locator('[data-settings-page=assistant]').click();
  await expect(page.getByText('自动补全与排期', { exact: true })).toBeVisible();
  await page.screenshot({ path: '.cache/people/care-settings.png' });
});

for (const lang of ['zh', 'en']) test(`one small question after something is finished, and a date on the user's own calendar (${lang})`, async ({ page }) => {
  await page.route('https://api.deepseek.com/**', (r) => r.abort());
  await open(page, [{ title: '写第二章', fixed: 0 }], lang, {}, false);
  await page.evaluate(async (title) => {
    const { store } = (await import(/* @vite-ignore */ '/src/db/index.ts' as string)) as { store: TaskStore };
    const t = await store.createTask({ title, status: 'onhold' });
    // Left alone for five days: written past the store, which stamps every change.
    const db = await new Promise<IDBDatabase>((res) => { const o = indexedDB.open('certain'); o.onsuccess = () => res(o.result); });
    await new Promise((res) => { const tx = db.transaction('tasks', 'readwrite'); tx.objectStore('tasks').put({ ...t, graphX: 0, graphY: 0, updatedAt: Date.now() - 5 * 86_400_000 }); tx.oncomplete = res; });
    db.close();
  }, LONG);
  await page.reload();
  await page.locator('[data-today-view]').waitFor();
  const ask = page.locator('[data-check-in]');
  await page.waitForTimeout(800);
  await expect(ask).toHaveCount(0); // not for opening the app
  await page.evaluate(async () => {
    const { store } = (await import(/* @vite-ignore */ '/src/db/index.ts' as string)) as { store: TaskStore };
    const t = (await store.listTasks()).find((x) => x.title === '写第二章')!;
    await store.updateTask(t.id, { status: 'done', completedAt: Date.now() });
  });
  await page.reload();
  await expect(ask).toContainText(LONG);
  await expect(ask).toContainText('写第二章');
  for (const width of [1440, 800]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.waitForTimeout(300);
    expect(await misfits(page)).toEqual([]);
  }
  await page.screenshot({ path: `.cache/people/check-in-${lang}.png` });
  await ask.getByRole('button', { name: /暂无变化|No change/ }).click();
  await expect(ask).toHaveCount(0);
  await page.reload();
  await page.locator('[data-today-view]').waitFor();
  await page.waitForTimeout(800);
  await expect(ask).toHaveCount(0); // once a day

  await page.setViewportSize({ width: 1100, height: 900 });
  await page.evaluate(async () => {
    const { store } = (await import(/* @vite-ignore */ '/src/db/index.ts' as string)) as { store: TaskStore };
    await store.createTask({ title: 'visa', status: 'todo', deadline: new Date(2027, 0, 5, 23, 59).getTime() });
  });
  await page.addInitScript(() => { window.open = ((u: string) => { (window as unknown as { opened: string }).opened = u; return null; }) as typeof window.open; });
  await page.reload();
  await page.locator('[data-view=checklist]').click();
  await page.getByRole('button', { name: 'visa', exact: true }).click();
  const add = page.getByRole('button', { name: /加入日历|Add to calendar/ });
  await add.click();
  const menu = page.getByRole('menu', { name: /加入日历|Add to calendar/ });
  expect(await misfits(page)).toEqual([]);
  await page.screenshot({ path: `.cache/people/calendar-${lang}.png` });
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await add.click();
  await menu.getByRole('menuitem').first().click();
  await expect(menu).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { opened: string }).opened)).toMatch(/^https:\/\/outlook\.live\.com\/.*subject=visa/);
});
