/**
 * Do rows line up? In every list (three or more siblings stacked one above the
 * other), a word or control is compared with what sits over the same place in
 * the other rows. Sharing a left edge, a right edge or a centre is a column.
 * Being a few pixels off all three is a slip: nobody chooses 4px (2026-12-29,
 * the delete button in the game record pushed Win/Loss/Void out of line).
 * A set of options (radiogroup) is a run of words, not a column. Far apart is not judged: that is indentation, or text that simply flows on.
 */
import type { Page } from '@playwright/test';

export async function misaligned(page: Page, scope = 'body'): Promise<string[]> {
  return page.evaluate((scope) => {
    type Unit = { name: string; l: number; r: number; t: number; b: number; control: boolean };
    const out = new Map<string, string>();
    const shown = (e: Element) => e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && !e.closest('[role=radiogroup], [data-layout-ok], [data-layout-viewport], .katex');
    const units = (row: Element): Unit[] => {
      const list: Unit[] = [];
      for (const e of [row, ...row.querySelectorAll('*')]) {
        if (!shown(e)) continue;
        const control = e.matches('button, input, [role=checkbox], [role=switch]');
        if (!control && e.closest('button') && e !== row) continue;
        const text = [...e.childNodes].filter((n) => n.nodeType === 3 && n.textContent!.trim());
        const icon = e.tagName === 'svg';
        if (!control && !text.length && !icon) continue;
        // Words that flow after other words in the same line have no column.
        if (!control && getComputedStyle(e).display === 'inline' && e.previousSibling) continue;
        let q = e.getBoundingClientRect();
        if (!control && text.length) {
          const range = document.createRange();
          range.selectNodeContents(text[0]!);
          q = range.getBoundingClientRect();
        }
        if (q.width < 2 || q.height < 2) continue;
        list.push({ name: (e.getAttribute('aria-label') ?? e.getAttribute('data-tip') ?? e.textContent ?? '').trim().slice(0, 24) || e.tagName, l: q.left, r: q.right, t: q.top, b: q.bottom, control });
      }
      return list;
    };
    for (const root of document.querySelectorAll(scope)) for (const parent of root.querySelectorAll('*')) {
      if (parent.children.length < 3 || !shown(parent)) continue;
      const rows = [...parent.children].filter((e) => shown(e) && e.getBoundingClientRect().height > 8).slice(0, 40);
      const at = rows.map((e) => e.getBoundingClientRect());
      if (rows.length < 3 || !at.every((q, i) => i === 0 || (q.top >= at[i - 1]!.bottom - 2 && Math.abs(q.left - at[0]!.left) < 2 && q.height < 90))) continue;
      const all = rows.map(units);
      for (let i = 0; i < all.length; i++) for (let j = i + 1; j < Math.min(all.length, i + 6); j++) for (const a of all[i]!) for (const b of all[j]!) {
        if (a.control !== b.control) continue;
        // The same line of each row.
        if (Math.abs(a.t - at[i]!.top - (b.t - at[j]!.top)) > 5) continue;
        const off = [Math.abs(a.l - b.l), Math.abs(a.r - b.r), Math.abs((a.l + a.r) / 2 - (b.l + b.r) / 2)];
        const least = Math.min(...off);
        if (least < 0.6 || Math.max(off[0]!, off[1]!) > 12) continue;
        const key = `${parent.tagName.toLowerCase()}.${String(parent.getAttribute('class') ?? '').slice(0, 50)} ${a.control}${Math.round(a.l / 12)}`;
        if (!out.has(key)) out.set(key, `"${a.name}" and "${b.name}" are ${least.toFixed(1)}px out of line (left ${off[0]!.toFixed(1)}, right ${off[1]!.toFixed(1)}) in ${key}`);
      }
    }
    return [...out.values()];
  }, scope);
}
