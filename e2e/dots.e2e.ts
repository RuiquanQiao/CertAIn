/** A state dot stands at the middle of the letters beside it (components/ui/Dot.tsx), in every font. */
import { expect, test } from '@playwright/test';
import type { TaskStore } from '../src/db/store';

for (const title of ['统计机器学习', 'VPN HUB'])
  for (const [look, typeface] of [['certain', 'look'], ['pi', 'look'], ['notion', 'look'], ['linear', 'look'], ['certain', 'mono'], ['certain', 'serif']] as const)
    test(`dots · ${title} · ${look} ${typeface}`, async ({ page }) => {
      await page.addInitScript((p) => {
        if (!localStorage.getItem('certain.appPrefs.v1')) localStorage.setItem('certain.appPrefs.v1', JSON.stringify({ onboarded: true, language: 'zh', theme: 'light', modules: { views: ['table', 'agent'] }, ...p }));
      }, { look, typeface });
      await page.goto('/');
      await page.evaluate(async (title) => {
        const url = '/src/db/index.ts';
        const { store } = (await import(/* @vite-ignore */ url)) as { store: TaskStore };
        const a = await store.createTask({ title, status: 'doing' });
        const b = await store.createTask({ title: `${title} 2`, status: 'todo' });
        await store.createRelation({ fromTaskId: a.id, toTaskId: b.id, type: 'contains' });
      }, title);
      await page.reload();
      await expect(async () => {
        await page.locator('main').getByText(title, { exact: true }).first().click({ button: 'right', timeout: 1000 });
        await page.getByRole('menuitem').first().click({ timeout: 700 });
        await expect(page.locator('aside dl')).toBeVisible({ timeout: 1500 });
      }).toPass();
      await page.evaluate(() => document.fonts.ready);
      const found = await page.evaluate((title) => {
        const pen = document.createElement('canvas').getContext('2d')!;
        // Where the ink of `el`'s first line is, from its font and its baseline.
        const ink = (el: HTMLElement) => {
          const s = getComputedStyle(el);
          pen.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
          const m = pen.measureText(title);
          const mark = document.createElement('span');
          mark.style.cssText = 'display:inline-block;width:0;height:0';
          let base: number;
          if (el instanceof HTMLTextAreaElement) {
            const twin = document.createElement('div');
            twin.style.cssText = `position:fixed;left:0;top:${el.getBoundingClientRect().top}px;font:${s.font};line-height:${s.lineHeight}`;
            twin.append(mark, title);
            document.body.append(twin);
            base = mark.getBoundingClientRect().bottom;
            twin.remove();
          } else {
            el.prepend(mark);
            base = mark.getBoundingClientRect().bottom;
            mark.remove();
          }
          return { mid: base - (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2, tall: m.actualBoundingBoxAscent + m.actualBoundingBoxDescent };
        };
        return [...document.querySelectorAll<HTMLElement>('[data-dot]')].flatMap((d) => {
          const holder = d.closest('.note-title') ?? d.parentElement!;
          const words = holder.querySelector<HTMLElement>('textarea') ?? [...holder.querySelectorAll<HTMLElement>('*')].find((e) => !e.children.length && e.textContent!.startsWith(title));
          if (!words) return [];
          const r = d.firstElementChild!.getBoundingClientRect();
          const { mid, tall } = ink(words);
          return [{ where: words.className.slice(0, 40), off: Math.round((r.top + r.height / 2 - mid) * 10) / 10, part: Math.round((r.height / tall) * 100), px: parseFloat(getComputedStyle(words).fontSize) }];
        });
      }, title);
      if (process.env.DOTS) console.log(look, typeface, found.map((f) => f.off).join(' '));
      expect(found.length).toBeGreaterThanOrEqual(4); // two rows, the title, the sub-item
      expect(found.filter((f) => Math.abs(f.off) > Math.max(1, f.px * 0.045)), JSON.stringify(found)).toEqual([]);
      // The title's dot is the title's size, not a list's.
      expect(found.find((f) => f.where.includes('note-title'))!.part).toBeGreaterThan(45);
    });
