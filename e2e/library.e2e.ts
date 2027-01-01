/** Libraries: several of them, kept in folders, exported and imported whole. */
import { expect, test, type Page } from '@playwright/test';
import fs from 'node:fs';
import type { TaskStore } from '../src/db/store';

const HOME = 'D:\\Docs\\CertAIn';

/** Wait for the app to be up. When the machine's network changes mid-load (VPN,
 *  Wi-Fi), the browser drops requests to the dev server too and the page stays
 *  blank; that is not the app's doing, so load it again. */
async function ready(page: Page) {
  for (let i = 0; ; i++) {
    const up = await page.locator('nav[data-views]').waitFor({ timeout: 10_000 }).then(() => true, () => false);
    if (up) break;
    if (i === 2) throw new Error('the app did not start');
    await page.reload();
  }
  await page.waitForTimeout(600);
}

/** A stand-in for the desktop shell: a folder tree kept in sessionStorage. */
async function open(page: Page, desktop: boolean, lang: 'zh' | 'en' = 'zh') {
  await page.addInitScript(({ desktop, lang, HOME }) => {
    if (!localStorage.getItem('certain.appPrefs.v1'))
      localStorage.setItem('certain.appPrefs.v1', JSON.stringify({ onboarded: true, language: lang, modules: { views: ['table', 'agent'] } }));
    if (!desktop) return;
    type FS = Record<string, string>;
    const load = (): FS => JSON.parse(sessionStorage.getItem('fs') ?? JSON.stringify({ [`${HOME}\\readme.txt`]: '' }));
    const w = window as unknown as Record<string, unknown>;
    w.isTauri = true;
    w.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
      invoke: async (cmd: string, a: { dir: string; path: string; files: FS }) => {
        if (cmd.startsWith('plugin:') || cmd === 'titlebar_max_button') return null; // the title bar
        const d = load();
        if (cmd === 'library_home') return HOME;
        if (cmd === 'library_write') {
          if (sessionStorage.getItem('failWrites')) throw 'disk full';
          for (const [k, v] of Object.entries(a.files)) d[`${a.dir}\\${k.replace('/', '\\')}`] = v;
          sessionStorage.setItem('fs', JSON.stringify(d));
          return null;
        }
        if (cmd === 'library_read') {
          const out: FS = {};
          for (const [k, v] of Object.entries(d)) {
            const rel = k.startsWith(`${a.dir}\\`) ? k.slice(a.dir.length + 1).replace('\\', '/') : '';
            if (rel === 'library.json' || rel.startsWith('data/')) out[rel] = v;
          }
          return out['library.json'] ? out : null;
        }
        if (cmd === 'library_browse') {
          const base = a.path.endsWith('\\') ? a.path : `${a.path}\\`;
          const under = Object.keys(d).filter((k) => k.startsWith(base));
          if (!under.length) throw 'not found';
          const names = [...new Set(under.map((k) => k.slice(base.length)).filter((k) => k.includes('\\')).map((k) => k.split('\\')[0]!))];
          return {
            path: a.path, parent: a.path.replace(/\\[^\\]+$/, '') || null, library: under.includes(`${base}library.json`), empty: false,
            folders: names.map((n) => ({ name: n, path: base + n, library: `${base}${n}\\library.json` in d })),
          };
        }
        throw `unexpected ${cmd}`;
      },
    };
  }, { desktop, lang, HOME });
  await page.goto('/');
  await ready(page);
}
const act = <T>(page: Page, f: string): Promise<T> =>
  page.evaluate(async (f) => {
    const url = '/src/db/index.ts';
    const { store } = (await import(/* @vite-ignore */ url)) as { store: TaskStore };
    return (await new Function('store', `return (async()=>{${f}})()`)(store)) as T;
  }, f);
const titles = (page: Page) => act<string[]>(page, 'return (await store.listTasks()).map(t=>t.title).sort()');
const add = (page: Page, title: string) => act(page, `await store.createTask({title:${JSON.stringify(title)},status:'todo'})`);
const settings = async (page: Page) => {
  await page.locator('[data-open-settings]').click();
  await page.locator('[data-settings-page=data]').click();
  await expect(page.locator('[data-library-section]')).toBeVisible();
};
const section = (page: Page) => page.locator('[data-library-section]');
const disk = (page: Page) => page.evaluate(() => JSON.parse(sessionStorage.getItem('fs') ?? '{}') as Record<string, string>);
async function create(page: Page, name: string) {
  await settings(page);
  await section(page).getByRole('button', { name: '新建资料库' }).click();
  await section(page).locator('[data-library-create] input').fill(name);
  await Promise.all([page.waitForEvent('load'), section(page).getByText('新建并打开').click()]);
  await ready(page);
}

test('library · a new one starts empty, the old one is untouched, types come along', async ({ page }) => {
  await open(page, false);
  await add(page, 'Old work');
  await page.evaluate(() => localStorage.setItem('certain.taskTypes.v1', JSON.stringify([{ id: 'x', label: 'MyType', color: '#ff0000' }])));
  await page.reload();
  await ready(page);
  await create(page, '新的开始');
  expect(await titles(page)).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem('certain.taskTypes.v1'))).toContain('MyType');
  await add(page, 'New work');
  await page.evaluate(() => localStorage.setItem('certain.taskTypes.v1', '[]'));
  await settings(page);
  await Promise.all([page.waitForEvent('load'), section(page).getByText('打开', { exact: true }).click()]);
  await ready(page);
  expect(await titles(page)).toEqual(['Old work']);
  expect(await page.evaluate(() => localStorage.getItem('certain.taskTypes.v1'))).toContain('MyType');
});

const fromMenu = async (page: Page, name: string) => {
  await section(page).locator('[aria-current] [data-library-more]').click();
  await page.getByRole('menuitem', { name, exact: true }).click();
};
const saved = (page: Page, key: string) => page.evaluate((k) => localStorage.getItem(k), key);

test('library · a row shows one action, the rest are in its menu; Esc closes the menu alone', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  await open(page, true, 'en');
  await page.evaluate((HOME) => {
    sessionStorage.setItem('fs', JSON.stringify({ [`${HOME}\\旧资料库\\library.json`]: '{}' }));
    localStorage.setItem('certain.libraries.v1', JSON.stringify({ active: 'main', list: [{ id: 'b', name: '旧资料库', db: 'certain-b', dir: `${HOME}\\旧资料库` }, { id: 'main', name: '我的资料库', db: 'certain', dir: `${HOME}\\我的资料库` }] }));
  }, HOME);
  await page.reload();
  await ready(page);
  await settings(page);
  const words = await section(page).locator('button').evaluateAll((all) => all.map((b) => b.textContent!.trim()).filter(Boolean));
  expect(words).toEqual(['Open', 'New library', 'Open or import']);
  const items = async () => (await page.getByRole('menuitem').allTextContents()).map((s) => s.trim());
  await section(page).locator('[data-library-more]').first().click();
  expect(await items()).toEqual(['Show in folder']);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menuitem')).toHaveCount(0);
  await section(page).getByText('Open or import').click();
  expect(await items()).toEqual(['Open library folder', 'Import library file']);
  await page.keyboard.press('Escape');
  await expect(section(page)).toBeVisible();
  await section(page).locator('[aria-current] [data-library-more]').click();
  expect(await items()).toEqual(['Rename', 'Show in folder', 'Change location', 'Export library', 'Export spreadsheets (CSV)']);
  await page.screenshot({ path: '.cache/playwright/library-menu.png' });
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await page.keyboard.type('课程');
  await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('certain.libraries.v1')!).list[1].name)).toBe('课程');
});

test('library · each one is a whole user: features, look, memory and conversations stay apart', async ({ page }) => {
  await open(page, false);
  await page.evaluate(async () => {
    const p = JSON.parse(localStorage.getItem('certain.appPrefs.v1')!);
    localStorage.setItem('certain.appPrefs.v1', JSON.stringify({ ...p, look: 'notion', theme: 'sepia', cursors: 'system', modules: { views: ['table', 'calendar', 'agent'] } }));
    localStorage.setItem('certain.swimlaneZoom.v1', '77');
    const url = '/src/lib/agent/memory.ts';
    ((await import(/* @vite-ignore */ url)) as { setMemory: (s: string) => void }).setMemory('# 养猫的人');
  });
  await page.reload();
  await ready(page);
  const views = await page.locator('nav[data-views]').innerText();
  await act(page, `await store.setKV('certain.agentChat.v1',[{role:'user',content:'旧对话',at:1}])`);
  await settings(page);
  await expect(section(page).locator('[data-library-list] > li')).toHaveCount(1);
  // Another person: everything as on a first start.
  await section(page).getByRole('button', { name: '新建资料库' }).click();
  await section(page).locator('[data-library-create] input').fill('另一位用户');
  await section(page).getByRole('checkbox').click();
  await Promise.all([page.waitForEvent('load'), section(page).getByText('新建并打开').click()]);
  await ready(page);
  const fresh = JSON.parse((await saved(page, 'certain.appPrefs.v1'))!);
  expect(fresh).toMatchObject({ look: 'pi', onboarded: false, language: 'zh', cursors: 'system' });
  expect(fresh.modules.views).not.toContain('calendar');
  expect(await saved(page, 'certain.agentMemory.v1')).toBeNull();
  expect(await saved(page, 'certain.swimlaneZoom.v1')).toBeNull();
  await expect(page.getByText('旧对话')).toHaveCount(0);
  // The list keeps its order; only the mark moves.
  await settings(page);
  const rows = section(page).locator('[data-library-list] > li');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1)).toContainText('使用中');
  await expect(rows.nth(0)).not.toContainText('使用中');
  // And back: nothing of the first person was lost.
  await Promise.all([page.waitForEvent('load'), rows.nth(0).getByText('打开', { exact: true }).click()]);
  await ready(page);
  expect(JSON.parse((await saved(page, 'certain.appPrefs.v1'))!)).toMatchObject({ look: 'notion', theme: 'sepia', cursors: 'system', onboarded: true });
  expect(await page.locator('nav[data-views]').innerText()).toBe(views);
  expect(await saved(page, 'certain.agentMemory.v1')).toBe('# 养猫的人');
  expect(await saved(page, 'certain.swimlaneZoom.v1')).toBe('77');
  // Same person, new library: settings and memory come along when asked to.
  await create(page, '同一个人');
  expect(JSON.parse((await saved(page, 'certain.appPrefs.v1'))!)).toMatchObject({ look: 'notion', theme: 'sepia' });
  expect(await saved(page, 'certain.agentMemory.v1')).toBe('# 养猫的人');
});

test('library · choices recorded at the start reach the folder without another change', async ({ page }) => {
  await open(page, true);
  await create(page, '课程');
  const file = `${HOME}\\课程\\data\\kv.jsonl`;
  await expect.poll(async () => (await disk(page))[file] ?? '', { timeout: 6000 }).toContain('prefs:complete');
  await page.waitForTimeout(3000);
  await page.evaluate(() => localStorage.setItem('certain.agentMemory.v1', '记忆甲'));
  await page.reload();
  await ready(page);
  await expect.poll(async () => (await disk(page))[file], { timeout: 6000 }).toContain('记忆甲');
  await expect(page.locator('[data-library-notice]')).toHaveCount(0);
});

test('library · one saved before settings were kept leaves the memory alone', async ({ page }) => {
  await open(page, false);
  await create(page, '早期资料库');
  await act(page, `await store.setKV('prefs:complete', undefined); await store.setKV('prefs:certain.agentMemory.v1', undefined);`);
  await page.evaluate(() => {
    localStorage.setItem('certain.libraryPrefsFor', 'main');
    localStorage.setItem('certain.agentMemory.v1', '记忆');
  });
  await page.reload();
  await ready(page);
  expect(await saved(page, 'certain.agentMemory.v1')).toBe('记忆');
});

test('library · an exported file imports as a new library with identical content', async ({ page }) => {
  await open(page, false);
  await act(page, `const a=await store.createTask({title:'换行\\n"引号" 😀',status:'doing',estimateMinutes:0.1+0.2,description:'<p>x</p>',graphX:-1.5});
    const b=await store.createTask({title:'b',status:'done',archivedAt:5}); await store.createRelation({fromTaskId:a.id,toTaskId:b.id,type:'contains'});
    const t=await store.startTimeBlock(a.id); await store.stopTimeBlock(t.id); await store.setKV('k',{n:null,a:[1,{}]});`);
  const all = () =>
    page.evaluate(async () => {
      const url = '/src/db/dexie-store.ts';
      const m = (await import(/* @vite-ignore */ url)) as { dumpLibrary: () => Promise<Record<string, Array<Record<string, unknown>>>> };
      const d = await m.dumpLibrary();
      // The blueprint's record is brought up to date in the background too.
      d.kv = d.kv!.filter((r) => !String(r.key).startsWith('prefs:') && r.key !== 'certain.blueprint.v1');
      // The graph lays out new tasks in the background; `loadLibrary` itself
      // compares every field, and format.test.ts covers these.
      for (const t of d.tasks!) for (const k of ['graphX', 'graphY', 'updatedAt']) delete t[k];
      return d;
    });
  // Once today has been laid out, which happens the first time there is a task.
  await page.reload();
  await ready(page);
  await expect.poll(async () => JSON.stringify(await all())).toContain('certain.today.laidOut');
  const before = await all();
  await settings(page);
  const [dl] = await Promise.all([page.waitForEvent('download'), fromMenu(page, '导出资料库')]);
  expect(dl.suggestedFilename()).toMatch(/^我的资料库-\d{4}-\d\d-\d\d\.certain$/);
  const file = await dl.path();
  const choose = (name: string, buffer: Buffer) => section(page).locator('input[type=file]').setInputFiles({ name, mimeType: 'text/plain', buffer });
  await choose('bad.certain', Buffer.from(fs.readFileSync(file, 'utf8').slice(0, -50)));
  await expect(page.locator('[data-library-note]')).toContainText('不是 CertAIn 资料库');
  await Promise.all([page.waitForEvent('load'), choose('good.certain', fs.readFileSync(file))]);
  await ready(page);
  expect(await all()).toEqual(before);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('certain.libraries.v1')!).list.length)).toBe(2);
});

test('library · a running timer blocks switching', async ({ page }) => {
  await open(page, false);
  await act(page, `const a=await store.createTask({title:'a',status:'doing'}); await store.startTimeBlock(a.id);`);
  await settings(page);
  await section(page).getByRole('button', { name: '新建资料库' }).click();
  await section(page).locator('[data-library-create] input').fill('n');
  await section(page).getByText('新建并打开').click();
  await expect(page.locator('[data-library-note]')).toContainText('请先停止计时');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('certain.libraries.v1')!).list.length)).toBe(1);
});

test('library · folder: saves changes, takes outside edits, asks on conflict, reports failure', async ({ page }) => {
  await open(page, true);
  await create(page, '课程');
  const dir = `${HOME}\\课程`;
  await add(page, 'Alpha');
  const file = `${dir}\\data\\tasks.jsonl`;
  await expect.poll(async () => (await disk(page))[file] ?? '', { timeout: 6000 }).toContain('Alpha');
  const edit = (from: string, to: string) =>
    page.evaluate(([f, a, b]) => {
      const d = JSON.parse(sessionStorage.getItem('fs')!);
      d[f!] = d[f!].replace(a!, b!);
      sessionStorage.setItem('fs', JSON.stringify(d));
    }, [file, from, to]);
  // Changed outside only → loaded.
  await edit('Alpha', 'Beta');
  await Promise.all([page.waitForEvent('load'), page.evaluate(() => window.dispatchEvent(new Event('focus')))]);
  await ready(page);
  expect(await titles(page)).toEqual(['Beta']);
  // Changed on both sides → nothing overwritten, the user chooses.
  await edit('Beta', 'Outside');
  await add(page, 'Inside');
  await expect(page.locator('[data-library-notice=conflict]')).toBeVisible({ timeout: 6000 });
  expect((await disk(page))[file]).toContain('Outside');
  await page.getByText('保留应用中的内容').click();
  await expect(page.locator('[data-library-notice]')).toHaveCount(0);
  const after = await disk(page);
  expect(after[file]).toContain('Inside');
  expect(Object.entries(after).some(([k, v]) => k.includes('backups') && v.includes('Outside'))).toBe(true);
  // A failed save is said out loud and can be retried.
  await page.evaluate(() => sessionStorage.setItem('failWrites', '1'));
  await add(page, 'Later');
  await expect(page.locator('[data-library-notice=error]')).toContainText('disk full', { timeout: 6000 });
  await page.evaluate(() => sessionStorage.removeItem('failWrites'));
  await page.getByText('重试').click();
  await expect.poll(async () => (await disk(page))[file]).toContain('Later');
  await expect(page.locator('[data-library-notice]')).toHaveCount(0);
});

for (const lang of ['zh', 'en'] as const)
  test(`library · settings and folder picker fit (${lang})`, async ({ page }) => {
    await page.setViewportSize({ width: 880, height: 560 });
    await open(page, true, lang);
    await page.evaluate((HOME) => {
      const d: Record<string, string> = {};
      d[`${HOME}\\${'很长的文件夹名称LongUnbrokenName'.repeat(5)}\\library.json`] = '{}';
      for (let i = 0; i < 30; i++) d[`${HOME}\\folder ${i}\\x`] = '';
      sessionStorage.setItem('fs', JSON.stringify(d));
      const long = `${HOME}\\${'很长的文件夹名称LongUnbrokenName'.repeat(5)}`;
      localStorage.setItem('certain.libraries.v1', JSON.stringify({ active: 'main', list: [
        { id: 'main', name: '名称Name'.repeat(20), db: 'certain', dir: long }, { id: 'b', name: '名称Name'.repeat(20), db: 'certain-b', dir: long }] }));
    }, HOME);
    await page.reload();
    await ready(page);
    await settings(page);
    const fits = async (sel: string) => {
      const bad = await page.locator(sel).evaluate((root) => {
        const r = root.getBoundingClientRect();
        return [...root.querySelectorAll('*')].filter((e) => {
          const b = e.getBoundingClientRect();
          return b.width > 0 && (b.right > r.right + 1 || b.left < r.left - 1);
        }).map((e) => e.outerHTML.slice(0, 80));
      });
      expect(bad).toEqual([]);
    };
    await section(page).getByText(/^(新建资料库|New library)$/).click();
    await fits('[data-library-section]');
    await page.screenshot({ path: `.cache/playwright/library-settings-${lang}.png` });

    await section(page).getByText(/^(更改位置|Change location)$/).last().click();
    await page.waitForTimeout(300);
    await fits('[data-folder-picker]');
    await page.screenshot({ path: `.cache/playwright/library-picker-${lang}.png` });
  });

test('library · taken in from its folder while the app runs, it is not written over with what the window still holds', async ({ page }) => {
  await open(page, false);
  const kept = await page.evaluate(async () => {
    const [db, prefs] = ['/src/db/dexie-store.ts', '/src/lib/library/prefs.ts'];
    const m = (await import(/* @vite-ignore */ db!)) as typeof import('../src/db/dexie-store');
    const { flushPrefs, mirrorKey, readoptLibraryPrefs } = (await import(/* @vite-ignore */ prefs!)) as typeof import('../src/lib/library/prefs');
    const key = mirrorKey('certain.appPrefs.v1');
    await flushPrefs();
    const dump = await m.dumpLibrary();
    const row = (dump.kv as { key: string; value: { raw: string } }[]).find((r) => r.key === key)!;
    row.value.raw = JSON.stringify({ ...JSON.parse(row.value.raw), fontSize: 'large' });
    await m.loadLibrary('certain', dump);
    // A setting of this window, saved a moment late.
    await m.dexieStore.setKV(key, { raw: '{}', updatedAt: 1 }).catch(() => {});
    readoptLibraryPrefs();
    return JSON.parse((await m.dexieStore.getKV<{ raw: string }>(key))!.raw).fontSize;
  });
  expect(kept).toBe('large');
  await page.reload();
  await ready(page);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('certain.appPrefs.v1')!).fontSize)).toBe('large');
  await act(page, `await store.createTask({title:'照常保存',status:'todo'});`);
});
