/** Every page of the app at every width it can have, checked with misfits(). */
import { expect, test, type Page } from '@playwright/test';
import { misfits } from './fit';
import { FIRST_REPLY, READY, open as openDesktop, toAgent, toFloat } from './fakeClaude';
import { seed } from './seed';

const VIEWS = ['today', 'checklist', 'table', 'calendar', 'kanban', 'graph', 'swimlane', 'stack', 'timeline', 'timeBlocks', 'schedule', 'diary', 'analytics', 'desk'];
const EXTRAS = ['timer', 'estimate', 'pace', 'journal'];
/** Window width, and whether the conversation takes its share of it. */
const WIDTHS: [number, boolean][] = [[1600, true], [1280, true], [1100, false], [880, true]];
const TYPES = [
  { language: 'zh', typeface: 'sans', fontSize: 'md', look: 'pi' },
  { language: 'en', typeface: 'mono', fontSize: 'md', look: 'notion' },
  { language: 'en', typeface: 'mono', fontSize: 'lg', look: 'certain' },
];

// Failures are read from the list of faults; a trace of each would triple the run.
test.use({ trace: 'off', screenshot: 'off' });

async function start(page: Page, prefs: object, more: Record<string, unknown> = {}) {
  await page.addInitScript(([p, more]) => {
    if (localStorage.getItem('certain.appPrefs.v1')) return;
    localStorage.setItem('certain.appPrefs.v1', JSON.stringify(p));
    for (const [k, v] of Object.entries(more as object)) localStorage.setItem(k, JSON.stringify(v));
  }, [{ onboarded: true, theme: 'light', gamification: true, extras: EXTRAS, chat: { open: true, place: 'left', paged: true }, ...prefs }, more] as const);
  await page.goto('/');
  await seed(page);
  await page.reload();
  await page.waitForLoadState('networkidle');
}

async function sweep(page: Page, found: Map<string, string>) {
  for (const [width, chat] of WIDTHS) {
    await page.setViewportSize({ width, height: 800 });
    const toggle = page.locator('[data-chat-toggle]');
    if (((await toggle.getAttribute('aria-pressed')) === 'true') !== chat) await toggle.click();
    await page.mouse.move(0, 0);
    await page.waitForTimeout(500);
    for (const f of await misfits(page)) if (!found.has(f)) found.set(f, `${width}${chat ? ' with chat' : ''}`);
  }
}
const list = (found: Map<string, string>) => [...found].map(([f, at]) => `[${at}] ${f}`);

for (const type of TYPES) {
  for (const view of VIEWS) {
    test(`${view} · ${type.language} ${type.typeface} ${type.fontSize}: everything fits`, async ({ page }) => {
      await page.setViewportSize({ width: 1600, height: 800 });
      await start(page, { ...type, modules: { views: [view, 'agent'] } });
      const found = new Map<string, string>();
      await sweep(page, found);
      expect(list(found)).toEqual([]);
    });
  }
}

// Analytics columns are the user's to set: every block, in columns of three and
// of two, at each width (2026-12-29: buttons of the game record hung outside).
const BLOCKS = ['rankClimb', 'goalDays', 'typeBreakdown', 'goalBreakdown', 'dayBreakdown', 'timeHistory', 'completionHistory', 'journal', 'goals', 'paceCards', 'paceTrend', 'accuracyTrend'];
for (const type of TYPES) {
  for (const per of [2, 3]) {
    test(`analytics in ${per} columns · ${type.language} ${type.typeface} ${type.fontSize}: everything fits`, async ({ page }) => {
      const rows = [];
      for (let i = 0; i < BLOCKS.length; i += per)
        rows.push(BLOCKS.slice(i, i + per).map((kind, c) => ({ id: `c-${kind}`, weight: c === 1 ? 1.6 : 1, blocks: [{ id: kind, kind, breakdownVariant: per === 2 ? 'pie' : 'bar', tasksVariant: per === 2 ? 'pie' : 'list' }] })));
      await page.setViewportSize({ width: 1600, height: 800 });
      await start(page, { ...type, modules: { views: ['analytics', 'agent'] } }, { 'certain.analyticsBlocks.v3': rows });
      const found = new Map<string, string>();
      await sweep(page, found);
      expect(list(found)).toEqual([]);
    });
  }
}

test('the style cards in Settings start and end level', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  await start(page, { language: 'en', typeface: 'mono', fontSize: 'md', look: 'notion', modules: { views: ['today', 'agent'] } });
  await page.locator('[data-open-settings]').click();
  await page.locator('[data-settings] nav button').nth(1).click();
  const rows = await page.locator('[data-look-choice]').evaluateAll((els) => {
    const by = new Map<number, number[]>();
    for (const e of els) {
      const row = Math.round(e.getBoundingClientRect().top);
      by.set(row, [...(by.get(row) ?? []), Math.round(e.firstElementChild!.getBoundingClientRect().top)]);
    }
    return [...by.values()].map((tops) => Math.max(...tops) - Math.min(...tops));
  });
  expect(rows.length).toBeGreaterThan(1);
  expect(rows.every((d) => d === 0), String(rows)).toBe(true);
});

/** Opens each menu, panel and dialog the page's own bar offers, one at a time. */
const TRIGGERS = 'main button:not([data-layout-skip])';
for (const type of TYPES) {
  for (const view of VIEWS) {
    test(`${view} · ${type.language} ${type.typeface} ${type.fontSize}: what its buttons open fits`, async ({ page }) => {
      await page.setViewportSize({ width: 960, height: 700 });
      await start(page, { ...type, modules: { views: [view, 'agent'] } });
      const found = new Set<string>();
      const buttons = await page.locator(TRIGGERS).elementHandles();
      // The bars at the top of a page: what is below repeats per task.
      const keys = await page.evaluate((all) =>
        all.map((node) => {
          const b = node as HTMLButtonElement;
          const r = b.getBoundingClientRect();
          if (r.top > 190 || r.bottom < 0 || r.right > innerWidth || !r.width || b.disabled) return '';
          return b.getAttribute('aria-label') ?? b.textContent ?? '';
        }), buttons);
      for (const [i, key] of keys.entries()) {
        if (!key || keys.indexOf(key) !== i) continue;
        const button = buttons[i]!;
        const before = await page.locator('body *').count();
        await button.click({ timeout: 1000 }).catch(() => {});
        await page.mouse.move(0, 0);
        await page.waitForTimeout(120);
        if ((await page.locator('body *').count()) > before + 3) {
          for (const [w, h] of [[960, 700], [880, 560]] as const) {
            await page.setViewportSize({ width: w, height: h });
            await page.waitForTimeout(60);
            // Still laying itself out on a busy machine: what is wrong stays wrong.
            for (let n = 0; n < 10 && (await misfits(page)).length; n++) await page.waitForTimeout(500);
            for (const f of await misfits(page)) found.add(`[after "${key.trim().slice(0, 24)}" ${w}] ${f}`);
          }
          await page.setViewportSize({ width: 960, height: 700 });
        }
        await page.keyboard.press('Escape');
      }
      expect([...found]).toEqual([]);
    });
  }

  test(`panels · ${type.language} ${type.typeface} ${type.fontSize}: a task's details, the timer, settings, profile, right-click`, async ({ page }) => {
    await page.setViewportSize({ width: 960, height: 700 });
    await start(page, { ...type, modules: { views: ['table', 'graph', 'analytics', 'agent'] } });
    const found = new Set<string>();
    const look = async (what: string) => {
      await page.mouse.move(0, 0);
      await page.waitForTimeout(350);
      for (const f of await misfits(page)) found.add(`[${what}] ${f}`);
    };
    const row = page.locator('main').getByText('Lone 3').first();
    await row.click({ button: 'right' });
    await look('right-click');
    await page.keyboard.press('Escape');
    const details = async () => {
      // A table still settling scrolls, and scrolling closes a menu.
      await expect(async () => {
        await row.click({ button: 'right' });
        await page.getByRole('menuitem').first().click({ timeout: 700 });
      }).toPass();
    };
    await page.locator('[data-open-settings]').click();
    for (const tab of await page.locator('[data-settings-page]').all()) {
      await tab.click();
      await look(`settings ${await tab.getAttribute('data-settings-page')}`);
    }
    await page.setViewportSize({ width: 880, height: 560 });
    await look('settings, smallest window');
    await page.keyboard.press('Escape');
    await page.locator('[data-workspace-bar] .ws-icon').nth(-2).click();
    await look('profile');
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 960, height: 700 });
    await page.evaluate(async () => {
      const url = '/src/db/index.ts';
      const { store } = await import(/* @vite-ignore */ url);
      const task = (await store.listTasks()).find((x: { title: string }) => x.title.startsWith('Assignment 4'));
      await store.startTimeBlock(task.id);
    });
    await page.reload();
    await page.waitForLoadState('networkidle');
    await look('timer running');
    await page.screenshot({ path: `.cache/playwright/panels-${type.language}-${type.fontSize}.png` });
    await details();
    for (const [w, h] of [[1280, 800], [880, 560]] as const) {
      await page.setViewportSize({ width: w, height: h });
      await look(`details ${w}`);
    }
    expect([...found]).toEqual([]);
  });
}

/** The assistant answering in every place it can sit, in every look, light and
 *  dark, in the desktop app, so with the app's own title bar. */
const ANSWER = [
  '## A plan for the exam week', 'Start with **statistical machine learning**, then deep learning.', '',
  '```python', 'def f(x):', '    return x + 1  # ' + 'very_long_name_'.repeat(20), '```', '',
  '| Course | When | What | Who | Note |', '|---|---|---|---|---|', '| Statistical machine learning | Monday 09:00 | Chapters three to five | me | bring the notes |', '',
  'https://example.com/' + 'a'.repeat(180), '',
  ...Array.from({ length: 9 }, (_, i) => `${i + 1}. Step ${i + 1}: do the exercises and write down how long they took.`),
].join('\n');
for (const look of ['certain', 'pi', 'notion', 'linear', 'things']) {
  test(`conversation · ${look}: every place, light and dark`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openDesktop(page, READY, 'en');
    await page.evaluate((look) => {
      const key = 'certain.appPrefs.v1';
      localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key)!), look, typeface: 'mono', chat: { open: true, place: 'left', paged: true } }));
    }, look);
    await page.reload();
    await page.evaluate((text) => ((window as any).script = () => ({ text })), ANSWER);
    const input = page.locator('[data-chat-input]');
    await input.fill('Plan my week ' + 'x'.repeat(120));
    await input.press('Enter');
    await expect(page.getByRole('heading', { name: 'A plan for the exam week' })).toBeVisible(FIRST_REPLY);
    const found = new Set<string>();
    const check = async (what: string) => {
      await page.mouse.move(0, 300);
      await page.waitForTimeout(250);
      for (const f of await misfits(page)) found.add(`[${what}] ${f}`);
    };
    for (const theme of ['light', 'dark']) {
      await page.evaluate((v) => (document.documentElement.dataset.theme = v), theme);
      await check(`column ${theme}`);
      await page.screenshot({ path: `.cache/playwright/look-${look}-${theme}.png` });
    }
    await page.setViewportSize({ width: 880, height: 560 });
    await check('column 880');
    await page.locator('[data-chat-menu]').click();
    await check('conversation menu 880');
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 1280, height: 800 });
    await toFloat(page);
    await check('floating');
    await page.setViewportSize({ width: 880, height: 560 });
    await check('floating 880');
    await toAgent(page);
    await check('whole window 880');
    expect([...found]).toEqual([]);
  });
}

test('an empty table says so where it can be read', async ({ page }) => {
  for (const width of [1280, 880]) {
    await page.setViewportSize({ width, height: 700 });
    await openDesktop(page, READY, 'en');
    const at = (await page.locator('[data-table-empty]').boundingBox())!;
    const main = (await page.locator('main').boundingBox())!;
    expect(at.x).toBeGreaterThanOrEqual(main.x);
    expect(at.x + at.width).toBeLessThanOrEqual(main.x + main.width + 1);
  }
});

test('ranked climb in a half-width column: a game is one line, activity and types share a row', async ({ page }) => {
  // The user's own window: maximised, conversation open, two columns.
  await page.setViewportSize({ width: 1707, height: 900 });
  // Early in the morning there is nothing of today's to show yet.
  await page.clock.install({ time: new Date().setHours(18, 30, 0, 0) });
  await start(page, { language: 'en', typeface: 'mono', fontSize: 'md', look: 'notion', chat: { open: true, place: 'left', paged: true }, modules: { views: ['analytics', 'agent'], extras: ['game'] } }, {
    'certain.analyticsBlocks.v3': [['rankClimb', 'typeBreakdown'].map((kind) => ({ id: `c-${kind}`, weight: 1, blocks: [{ id: kind, kind }] }))],
  });
  await page.evaluate(async () => {
    const url = '/src/db/index.ts';
    const { store } = await import(/* @vite-ignore */ url);
    await store.createManualGame({ title: '', mode: 'ranked', playedAt: Date.now() - 60_000 });
  });
  await page.reload();
  const rows = page.locator('[data-game-row]');
  await expect(rows.first()).toContainText('Off-desk');
  await expect(rows.first().getByText('Off-desk')).toHaveCount(1);
  const tall = await rows.evaluateAll((all) => all.map((r) => r.getBoundingClientRect().height));
  expect(Math.max(...tall), String(tall)).toBeLessThan(50);
  // With verdicts, so the types card has its rows: name, record and rate on one line.
  for (let i = 0; i < 5; i++) await rows.nth(i).getByRole('button', { name: i % 2 ? 'Loss' : 'Win' }).click();
  const types = page.locator('[data-rank-companions] > :last-child li');
  await expect(types.first()).toBeVisible();
  expect(Math.max(...(await types.evaluateAll((all) => all.map((r) => r.firstElementChild!.getBoundingClientRect().height))))).toBeLessThan(26);
  const tops = await page.locator('[data-rank-companions] > *').evaluateAll((all) => all.map((c) => c.getBoundingClientRect().top));
  expect(tops[0]).toBe(tops[1]);
  await page.locator('[data-rank-companions]').scrollIntoViewIfNeeded();
  await page.screenshot({ path: '.cache/playwright/rank-half.png' });
  expect(await misfits(page)).toEqual([]);
});

test('the swimlane axis may end a day or two into a month', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.clock.install({ time: new Date(2027, 0, 1, 18, 30) });
  await start(page, { language: 'en', typeface: 'mono', fontSize: 'lg', look: 'certain', modules: { views: ['swimlane', 'agent'] } });
  expect(await misfits(page)).toEqual([]);
  await expect(page.locator('main').getByText('Feb 2027')).toBeVisible();
});
