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

test('what was told stands by matter: how it is understood, what came of it, and behind that each thing said', async ({ page }) => {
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
      { at, text: 'An exhibition before autumn', said: 'before autumn I want to show them', to: { kind: 'task', id: task.id }, topic: 'show' },
      { at, text: 'The kiln is being repaired', said: 'the kiln broke again', to: { kind: 'note', id: note.id }, topic: '' },
      { at, text: long, said: long, to: { kind: 'known' }, topic: 'own' },
      { at, text: 'A new oven', said: 'I need a new oven', to: { kind: 'proposal', at: 5 }, topic: '' },
      { at, text: 'Shifts at the cafe', said: 'I could do shifts at the cafe', to: { kind: 'said' }, topic: 'cafe' },
    ]);
    const spoke = at - 1000;
    const d = new Date(spoke);
    await store.setKV(`certain.talk.v1:${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, [{ role: 'user', content: 'before autumn I want to show them', at: spoke }]);
    await store.setKV('certain.topics.v1', { v: 4, readTo: at, topics: [
      { id: 'show', title: 'A small exhibition', gist: 'To show twenty pieces before autumn, so that the work is seen by people who might commission some. The place is settled; the lighting is not.', points: [{ at: spoke, text: 'Before autumn' }] },
      { id: 'own', title: 'A studio of their own', gist: long, points: [] },
      { id: 'cafe', title: 'Part-time work at a cafe', gist: 'Income while the studio is being set up.', over: { at, by: 'teach', why: 'Teaching brings in the same and builds a name.' }, points: [{ at: spoke, text: 'Three days a week' }] },
      { id: 'teach', title: 'Teaching a beginners’ class', gist: 'Two evenings a week, ten students.', points: [{ at: spoke, text: 'Two evenings a week' }] },
    ] });
    await store.setKV('certain.self.v1', { aims: [], passed: [], trials: [], log: [
      { day: 2, at, looked: ['Which galleries nearby take unsolicited proposals?'], headline: 'Two galleries take proposals in March', found: ['The Harbour Gallery answers within three weeks', long], did: 'x', next: 'Ask for the size of the rooms' },
      { day: 1, at: at - 86_400_000, looked: [], did: 'Read three reports on kilns. Electric ones cost 20.5% less to run. None fits the room yet.', next: '' },
    ] });
const { lookOver } = await import(/* @vite-ignore */ '/src/lib/agent/noticed.ts' as string);
    const { buildTaskTreeIndex } = await import(/* @vite-ignore */ '/src/lib/taskTree.ts' as string);
    const look = async (ms: number) => { const tasks = await store.listTasks(); await lookOver(tasks, buildTaskTreeIndex(tasks, await store.listRelations()), ms); };
    // The app may have looked by itself already: what it has now is taken as known.
    await look(at);
    await look(at + 61_000);
    await store.updateTask(task.id, { deadline: at + 3 * 86_400_000, status: 'doing', description: 'rooms to ask for' });
    await store.createTask({ title: long, status: 'todo' });
    await look(at + 62_000);
    await look(at + 190_000);
  });
  await page.reload();
  await page.locator('[data-chat-toggle], [data-view=agent]').first().click();
  // One matter, from its name in the contents; then all of them.
  const told = page.locator('[data-heard]');
  const openAll = async () => {
    if (!(await page.locator('[data-open-matters]').count())) await page.locator('[data-outline-button]').click();
    await page.locator('[data-open-matters]').click();
  };
  if (!(await page.locator('[data-open-matters]').count())) await page.locator('[data-outline-button]').click();
  await page.locator('[data-topic=show]').hover();
  await page.locator('[data-open-matter=show]').click();
  await expect(told.locator('[data-matter-of]')).toHaveCount(1);
  await expect(told.locator('[data-heard-to=task]')).toBeVisible();
  await page.screenshot({ path: '.cache/playwright/matter.png' });
  await page.keyboard.press('Escape');
  await expect(told).toHaveCount(0);
  await openAll();
  await expect(told.locator('[data-matter-of]')).toHaveCount(4);
  const show = told.locator('[data-matter-of=show]');
  await expect(show.locator('[data-gist]')).toContainText('The place is settled');
  await expect(show.getByRole('button', { name: 'Hold a small exhibition' })).toBeVisible();
  // What was given up is kept apart, with what it has turned into; that one says what it grew out of.
  await expect(told.locator('[data-matter-of=teach] [data-before]')).toHaveText('Grew out of: Part-time work at a cafe');
  await told.getByRole('button', { name: 'Finished or changed course (1)' }).click();
  await expect(told.locator('[data-matter-of=cafe] [data-over]')).toContainText('Teaching a beginners’ class');
  for (const b of await told.locator('[data-heard-items]').all()) await b.click();
  await expect(told.locator('[data-heard-to]')).toHaveCount(5);
  await expect(told.locator('[data-heard-to=task]')).toContainText('Task: Hold a small exhibition');
  await expect(told.locator('[data-heard-to=gone]')).toHaveCount(1);
  await page.screenshot({ path: '.cache/playwright/told.png' });
  for (const width of [1200, 520]) {
    await page.setViewportSize({ width, height: 1000 });
    expect(await misfits(page)).toEqual([]);
    expect(await misaligned(page)).toEqual([]);
  }
  await page.setViewportSize({ width: 1200, height: 1000 });
  await told.locator('[data-heard-to=known]').getByRole('button').first().click();
  await expect(page.locator('[data-user-profile]')).toBeVisible();
  // Wrong about it: taken to the conversation, to be put right.
  await page.locator('[data-assistant-tab=talk]').click();
  await openAll();
  await show.locator('[data-correct]').click();
  await expect(page.locator('[data-chat-composer]')).toContainText('A small exhibition');
  await page.locator('[data-assistant-tab=notes]').click();
  // The last day is open, the one before a line; an old entry is taken apart by its sentences.
  const log = page.locator('[data-work-day]');
  await expect(log.nth(0).locator('[data-found] li')).toHaveCount(2);
  await expect(log.nth(1).locator('[data-found]')).toHaveCount(0);
  await log.nth(1).getByRole('button').click();
  await expect(log.nth(1).locator('[data-found] li')).toHaveText(['Electric ones cost 20.5% less to run.', 'None fits the room yet.']);
  await expect(page.locator('[data-taken-in]')).toContainText('status To do → Doing');
  await page.locator('[data-work-log]').scrollIntoViewIfNeeded();
  await page.screenshot({ path: '.cache/playwright/worklog.png' });
  for (const width of [1200, 520]) {
    await page.setViewportSize({ width, height: 1000 });
    expect(await misfits(page)).toEqual([]);
    expect(await misaligned(page)).toEqual([]);
  }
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

for (const lang of ['zh', 'en'] as const)
  test(`work handed to Claude Code goes on beside the talk, and its end is told (${lang})`, async ({ page }) => {
    await page.setViewportSize({ width: 1200, height: 1000 });
    await open(page, READY, lang);
    await places(page);
    await linkedJs(page, 'link', 'D:\\Docs', { folder: true });
    await linkedJs(page, 'markSurveyed', (await linkedJs(page, 'theLinked'))[0].id);
    await page.locator('[data-chat-toggle], [data-view=agent]').first().click();
    const ask = lang === 'zh' ? '用 learn-on-demand 写进教材：釉为什么会开片？'.repeat(4) : 'With learn-on-demand, add to the textbook: why does a glaze craze? '.repeat(4);
    await page.evaluate(async (ask) => void (await import(/* @vite-ignore */ '/src/lib/agent/work.ts' as string)).startWork('D:\\Docs', ask), ask);
    const line = page.locator('[data-chat-work]').first();
    await expect(line).toContainText(lang === 'zh' ? 'Claude Code 正在处理' : 'Claude Code is working on');
    expect(await page.evaluate(() => (window as any).workedIn)).toBe('D:\\Docs');
    expect(await misfits(page)).toEqual([]);
    await page.screenshot({ path: `.cache/playwright/work-${lang}.png` });
    await page.evaluate(() => (window as any).workEnds('**3.2** 釉与坯的收缩不同'));
    await expect(page.getByText('釉与坯的收缩不同').first()).toBeVisible();
    await expect(line).toHaveCount(0);
    await page.locator('[data-assistant-tab=notes]').click();
    const place = page.locator('[data-place=Docs]');
    await expect(place.getByRole('switch')).toBeChecked();
    await place.locator('[data-jobs]').click();
    await expect(place).toContainText(lang === 'zh' ? '已完成' : 'Done');
    for (const width of [1200, 520]) {
      await page.setViewportSize({ width, height: 1000 });
      expect(await misfits(page)).toEqual([]);
      expect(await misaligned(page)).toEqual([]);
    }
    await place.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `.cache/playwright/work-place-${lang}.png` });
    await place.getByRole('switch').click();
    await expect(place.getByRole('switch')).not.toBeChecked();
  });
