/** What a page tells a person, as measured on the screen. */
import type { Page } from '@playwright/test';
import type { World } from './world';
import { NOW } from './world';

/** Everything that can be seen: `text` the words in order, `look` where each
 *  thing stands and how it is painted. Two states with the same of both cannot
 *  be told apart by looking. */
export interface Seen { text: string[]; look: string[] }
export const seen = (page: Page, part = 'main'): Promise<Seen> => page.evaluate((part) => {
  const text: string[] = [];
  const look: string[] = [];
  const walk = (e: Element) => {
    if (e.matches('nav[data-views], [data-titlebar], script, style')) return;
    const s = getComputedStyle(e);
    if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return;
    const r = e.getBoundingClientRect();
    if (r.width && r.height) look.push([e.tagName, ...[r.x, r.y, r.width, r.height].map(Math.round), s.color, s.backgroundColor, s.borderColor, s.backgroundImage, s.boxShadow, s.fontWeight, s.textDecorationLine, s.opacity, ...['d', 'fill', 'stroke', 'stroke-dasharray', 'points'].map((a) => e.getAttribute(a) ?? '')].join(' '));
    if (e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement) { const v = e instanceof HTMLInputElement && e.type === 'checkbox' ? String(e.checked) : e.value; if (v) text.push(v); }
    for (const c of e.childNodes) {
      if (c.nodeType === 3) { const x = c.textContent!.replace(/\s+/g, ' ').trim(); if (x) text.push(x); }
      else if (c.nodeType === 1) walk(c as Element);
    }
  };
  const root = document.querySelector(part);
  if (!root) throw new Error(`no ${part}`);
  walk(root);
  return { text, look };
}, part);
/** Once three looks in a row are the same. */
export async function still(page: Page, part?: string): Promise<Seen> {
  await page.evaluate(() => document.fonts.ready.then(() => {}));
  let was = '';
  let same = 0;
  let last: Seen | undefined;
  for (let i = 0; i < 50; i++) {
    const now = await seen(page, part);
    const s = JSON.stringify(now);
    same = s === was ? same + 1 : 0;
    if (same === 2) return now;
    [was, last] = [s, now];
    await page.waitForTimeout(80);
  }
  const end = await seen(page, part);
  throw new Error(`${part ?? 'the page'} does not come to rest: ${JSON.stringify(end.look.filter((x, i) => x !== last!.look[i]).slice(0, 3))}`);
}
/** Put a world in place and open the app on it. */
export async function enter(page: Page, w: World): Promise<void> {
  await page.goto('/package.json');
  await page.evaluate(async (dump) => {
    const [db, prefs] = ['/src/db/dexie-store.ts', '/src/lib/library/prefs.ts'];
    localStorage.clear();
    const { loadLibrary } = (await import(/* @vite-ignore */ db!)) as any;
    const { readoptLibraryPrefs } = (await import(/* @vite-ignore */ prefs!)) as any;
    await loadLibrary('certain', dump);
    readoptLibraryPrefs();
  }, w as any);
  await page.goto('/');
  await page.locator('nav[data-views]').waitFor();
}
export const standStill = async (page: Page) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.setFixedTime(NOW);
};
/** As far as the page can tell, the desktop app; it answers nothing. */
export const desktop = (page: Page) => page.addInitScript(() => Object.assign(window, {
  isTauri: true,
  __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
  __TAURI_INTERNALS__: {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
    transformCallback: () => 1, unregisterCallback() {},
    invoke: async (c: string) => (c === 'plugin:window|is_maximized' ? false : null),
  },
}));
