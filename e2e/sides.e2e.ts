import { expect, test } from '@playwright/test';
import { misfits } from './fit';
import { misaligned } from './align';
import { open, READY } from './fakeClaude';

/** What the assistant's side shows and what the settings do (docs/ai-agent.md 4.5, docs/ai-runtime.md 1). */
for (const lang of ['zh', 'en'] as const)
  test(`only the chosen way of running is set up, and its use is counted there (${lang})`, async ({ page }) => {
    await page.setViewportSize({ width: 1200, height: 1000 });
    await open(page, READY, lang);
    await page.evaluate(async () => {
      const { openSettings } = await import(/* @vite-ignore */ '/src/lib/openSettings.ts' as string);
      openSettings('ai');
    });
    const ai = page.locator('[data-ai-section]');
    await expect(ai).toBeVisible();
    await expect(ai.locator('[data-api-providers]')).toHaveCount(0);
    await expect(ai.locator('[data-token-usage]')).toHaveCount(1);
    await page.screenshot({ path: `.cache/playwright/settings-ai-${lang}.png` });
    expect(await misfits(page)).toEqual([]);
    await ai.getByRole('radio', { name: 'API' }).click();
    await expect(ai.locator('[data-api-providers]')).toHaveCount(1);
    await ai.getByRole('radio', { name: 'Claude Code' }).click();
    await expect(ai.locator('[data-api-providers]')).toHaveCount(0);
  });

/** A computer with a folder of two projects and a file in it. */
const places = (page: import('@playwright/test').Page) => page.evaluate(() => {
  const w = window as any;
  const was = w.__TAURI_INTERNALS__.invoke;
  const at = Date.now() - 3_600_000;
  w.__TAURI_INTERNALS__.invoke = async (cmd: string, a: any) => {
    if (cmd === 'library_browse') return { path: 'D:\\Docs', parent: null, library: false, empty: false, folders: [{ name: 'works', path: 'D:\\Docs\\works', library: false }], files: [{ name: 'work-history.md', path: 'D:\\Docs\\work-history.md' }] };
    if (cmd === 'linked_read') return { text: 'Baker, 2019 to 2024' };
    if (cmd === 'folder_list') return { entries: [{ name: 'glaze-notes', dir: true, at, readable: false, commits: [{ at, message: 'second firing' }] }], more: 0, commits: [] };
    if (cmd === 'folder_read') return { text: 'Two kilns' };
    return was(cmd, a);
  };
});
const linkedJs = (page: import('@playwright/test').Page, fn: string, ...args: unknown[]) =>
  page.evaluate(async ([f, a]) => (await import(/* @vite-ignore */ '/src/lib/agent/linked.ts' as string))[f as string](...(a as unknown[])), [fn, args] as const);

for (const lang of ['zh', 'en'] as const)
  test(`where it may look is chosen by hand, and what it read is listed (${lang})`, async ({ page }) => {
    await page.setViewportSize({ width: 1200, height: 1000 });
    await open(page, READY, lang);
    await places(page);
    await page.locator('[data-chat-toggle], [data-view=agent]').first().click();
    await page.locator('[data-assistant-tab=notes]').click();
    const linked = page.locator('[data-linked]');
    await linked.scrollIntoViewIfNeeded();
    await linked.getByRole('button', { name: lang === 'zh' ? '添加文件夹' : 'Add a folder' }).click();
    await expect(page.locator('[data-file]')).toHaveCount(0);
    await page.screenshot({ path: `.cache/playwright/places-pick-${lang}.png` });
    await page.getByRole('button', { name: lang === 'zh' ? '允许查看' : 'Allow' }).click();
    await linked.getByRole('button', { name: lang === 'zh' ? '添加文件' : 'Add a file', exact: true }).click();
    await page.getByText('work-history.md').click();
    await page.getByRole('button', { name: lang === 'zh' ? '添加文件' : 'Add a file', exact: true }).last().click();
    await expect(linked.locator('[data-place]')).toHaveCount(2);
    expect(await linkedJs(page, 'readLinkedByName', 'work-history')).toContain('Baker, 2019 to 2024');
    expect(await linkedJs(page, 'lookInFolder', 'Docs')).toContain('second firing');
    expect(await linkedJs(page, 'lookInFolder', 'Docs', 'glaze-notes/README.md')).toContain('Two kilns');
    await linked.locator('[data-looks]').click();
    await expect(linked.locator('[data-place=Docs]')).toContainText('glaze-notes/README.md');
    await linked.locator('[data-place=Docs]').scrollIntoViewIfNeeded();
    await page.screenshot({ path: `.cache/playwright/places-${lang}.png` });
    for (const width of [1200, 520]) {
      await page.setViewportSize({ width, height: 1000 });
      expect(await misfits(page)).toEqual([]);
      expect(await misaligned(page)).toEqual([]);
    }
    await linked.locator('[data-place=Docs]').getByRole('button').last().click();
    await expect(linked.locator('[data-place]')).toHaveCount(1);
  });

test('each thing told is listed with where it went', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 1000 });
  await open(page, READY, 'en');
  await page.evaluate(async () => {
    const { store } = await import(/* @vite-ignore */ '/src/db/index.ts' as string);
    const { hear } = await import(/* @vite-ignore */ '/src/lib/agent/heard.ts' as string);
    const { addNote } = await import(/* @vite-ignore */ '/src/lib/agent/notebook.ts' as string);
    const task = await store.createTask({ title: 'Hold a small exhibition', status: 'todo' });
    const note = await addNote({ text: 'Ask how the kiln repair went' });
    const at = Date.now();
    const long = 'a studio of their own with room for twelve students and two kilns '.repeat(4).trim();
    await hear([
      { at, text: 'An exhibition before autumn', said: 'before autumn I want to show them', to: { kind: 'task', id: task.id } },
      { at, text: 'The kiln is being repaired', said: 'the kiln broke again', to: { kind: 'note', id: note.id } },
      { at, text: long, said: long, to: { kind: 'known' } },
      { at, text: 'A new oven', said: 'I need a new oven', to: { kind: 'proposal', at: 5 } },
      ...Array.from({ length: 9 }, (_, i) => ({ at, text: `Matter ${i}`, said: `words ${i}`, to: { kind: 'said' } })),
    ]);
  });
  await page.reload();
  await page.locator('[data-chat-toggle], [data-view=agent]').first().click();
  await page.locator('[data-assistant-tab=notes]').click();
  const told = page.locator('[data-heard]');
  await expect(told.locator('li')).toHaveCount(8);
  await told.getByRole('button', { name: /Show earlier \(5\)/ }).click();
  await expect(told.locator('li')).toHaveCount(13);
  await expect(told.locator('[data-heard-to=task]')).toContainText('Task: Hold a small exhibition');
  await expect(told.locator('[data-heard-to=gone]')).toHaveCount(1);
  await told.locator('[data-heard-to=task]').scrollIntoViewIfNeeded();
  await page.screenshot({ path: '.cache/playwright/told.png' });
  for (const width of [1200, 520]) {
    await page.setViewportSize({ width, height: 1000 });
    expect(await misfits(page)).toEqual([]);
    expect(await misaligned(page)).toEqual([]);
  }
  await told.locator('[data-heard-to=known]').getByRole('button').first().click();
  await expect(page.locator('[data-user-profile]')).toBeVisible();
});

test('what another tool leaves in the inbox becomes a message, once', async ({ page }) => {
  test.setTimeout(120_000); // The app looks once a minute.
  await page.setViewportSize({ width: 1200, height: 900 });
  await page.addInitScript(() => {
    const r = { active: 'main', list: [{ id: 'main', name: 'Mine', db: 'certain', dir: 'D:\\Docs\\Mine' }] };
    localStorage.getItem('certain.libraries.v1') ?? localStorage.setItem('certain.libraries.v1', JSON.stringify(r));
  });
  await open(page, READY, 'en');
  await page.evaluate(async () => {
    const w = window as any;
    const was = w.__TAURI_INTERNALS__.invoke;
    w.left = [{ name: '1.md', text: 'via: Dictation\n\nI want to hold an exhibition before autumn.' }];
    w.taken = [];
    w.__TAURI_INTERNALS__.invoke = async (cmd: string, a: any) => {
      if (cmd === 'inbox_list') return w.left;
      if (cmd === 'inbox_done') return void (w.taken.push(a.name), (w.left = []));
      return was(cmd, a);
    };
  });
  await expect.poll(() => page.evaluate(() => (window as any).taken), { timeout: 75_000 }).toEqual(['1.md']);
  await page.locator('[data-chat-toggle], [data-view=agent]').first().click();
  await expect(page.locator('[data-message=user]')).toHaveCount(1);
  await expect(page.locator('[data-via]')).toHaveText('Passed on by Dictation');
  await page.screenshot({ path: '.cache/playwright/via.png' });
  expect(await misfits(page)).toEqual([]);
});

test('the days of each goal: what was finished, and what was worked on', async ({ page }) => {
  await open(page, READY, 'en');
  await page.evaluate(async () => {
    const { store } = await import(/* @vite-ignore */ '/src/db/index.ts' as string);
    const now = Date.now();
    for (let g = 0; g < 3; g++) {
      const goal = await store.createTask({ title: `Goal ${g} with a name that is rather long and goes on for a while`, status: 'doing' });
      for (let i = 0; i < 9; i++) {
        const k = await store.createTask({ title: `Step ${i} of goal ${g}, described at some length`, status: i % 2 ? 'done' : 'doing', ...(i % 2 ? { completedAt: now - (i % 4) * 86_400_000 } : {}) });
        await store.createRelation({ fromTaskId: goal.id, toTaskId: k.id, type: 'contains' });
        const b = await store.startTimeBlock(k.id);
        await store.updateTimeBlock(b.id, { startedAt: now - (i % 3) * 86_400_000 - 3_000_000, endedAt: now - (i % 3) * 86_400_000 - 60_000 });
      }
    }
    const prefs = JSON.parse(localStorage.getItem('certain.appPrefs.v1')!);
    localStorage.setItem('certain.appPrefs.v1', JSON.stringify({ ...prefs, modules: { views: ['analytics', 'agent'] } }));
  });
  await page.reload();
  await page.locator('[data-view=analytics]').click();
  const block = page.locator('[data-goal-days]');
  await expect(block.locator('[data-goal-row]')).toHaveCount(3);
  for (const width of [1500, 1000, 620]) {
    await page.setViewportSize({ width, height: 1000 });
    await block.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `.cache/playwright/goal-days-${width}.png` });
    expect(await misfits(page)).toEqual([]);
    expect(await misaligned(page)).toEqual([]);
  }
  await block.getByRole('button', { name: 'Seven days earlier' }).click();
  await expect(block).toContainText('Nothing was finished or timed');
});
