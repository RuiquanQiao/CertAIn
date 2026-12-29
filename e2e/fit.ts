/**
 * Does everything fit? Measured on every word and control on screen, whatever
 * it says (layout.e2e.ts looks only at short labels with a time in them, which
 * is how a row of buttons hanging out of its card got past it on 2026-12-29).
 *
 *   escapes   sticks out of a card, or of the column it is laid out in
 *   cut       sliced by an edge that hides what is past it (an ellipsis is fine)
 *   squeezed  has an ellipsis, but so little room that a word or less is left
 *   covers    lies on top of other words or controls
 *   broken    a button's or heading's few words run onto a second line
 *
 * Past the edge of something that scrolls is not a fault, nor is a canvas
 * marked `data-layout-viewport`. `data-layout-ok` marks a deliberate exception
 * and says why.
 */
import type { Page } from '@playwright/test';

export async function misfits(page: Page, scope = 'body'): Promise<string[]> {
  return page.evaluate((scope) => {
    type Box = { l: number; t: number; r: number; b: number };
    const out = new Set<string>();
    const box = (r: DOMRect): Box => ({ l: r.left, t: r.top, r: r.right, b: r.bottom });
    const style = new Map<Element, CSSStyleDeclaration>();
    const css = (e: Element) => style.get(e) ?? (style.set(e, getComputedStyle(e)), style.get(e)!);
    const clear = (c: string) => c === 'transparent' || /, 0\)$|\/ 0\)$/.test(c);
    const framed = (e: Element) => {
      const c = css(e);
      return parseFloat(c.borderLeftWidth) + parseFloat(c.borderRightWidth) > 0 || c.boxShadow !== 'none' || !clear(c.backgroundColor);
    };
    const path = (e: Element) =>
      e.tagName.toLowerCase() + '.' + String(e.getAttribute('class') ?? '').split(/\s+/).slice(0, 5).join('.');
    const units: { el: Element; name: string; seen: Box; layer: Element | null; control: boolean }[] = [];

    const check = (el: Element, r: Box, name: string, control: boolean) => {
      if (el.closest('[data-layout-ok]')) return;
      const seen = { ...r };
      let escaped = false;
      let floating = false;
      let layer: Element | null = null;
      for (let a: Element | null = control ? el.parentElement : el; a && a !== document.documentElement; a = a.parentElement) {

        const c = css(a);
        const ar = box(a.getBoundingClientRect());
        const hidesX = c.overflowX !== 'visible';
        const hidesY = c.overflowY !== 'visible';
        const scrollsX = c.overflowX === 'auto' || c.overflowX === 'scroll';
        const scrollsY = c.overflowY === 'auto' || c.overflowY === 'scroll';
        const canvas = a.hasAttribute('data-layout-viewport');
        const past = Math.max(ar.l - r.l, r.r - ar.r);
        const below = Math.max(ar.t - r.t, r.b - ar.b);
        if (c.display !== 'inline' && c.display !== 'contents' && !floating && !escaped) {
          if (!hidesX && past > (framed(a) ? 1.5 : 12)) {
            out.add(`escapes: "${name}" is ${Math.round(past)}px past ${path(a)}`);
            escaped = true;
          } else if (!hidesY && framed(a) && below > 3) {
            out.add(`escapes: "${name}" is ${Math.round(below)}px above or below ${path(a)}`);
            escaped = true;
          }
        }
        if (hidesX || hidesY) {
          const dots = c.textOverflow === 'ellipsis' || c.webkitLineClamp !== 'none';
          if (dots && !control) {
            const room = a.clientWidth - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight);
            if (a.scrollWidth > a.clientWidth + 1 && room < 3.2 * parseFloat(c.fontSize) && (a.textContent ?? '').trim().length > 2)
              out.add(`squeezed: "${name}" has ${Math.round(room)}px in ${path(a)}`);
          } else if (!escaped && !canvas) {
            if (hidesX && !scrollsX && past > 1.5 && r.l < ar.r && r.r > ar.l) {
              out.add(`cut: "${name}" by ${Math.round(past)}px in ${path(a)}`);
              escaped = true;
            } else if (hidesY && !scrollsY && below > 4 && r.t < ar.b && r.b > ar.t) {
              out.add(`cut: "${name}" by ${Math.round(below)}px (height) in ${path(a)}`);
              escaped = true;
            }
          }
          if (hidesX) { seen.l = Math.max(seen.l, ar.l); seen.r = Math.min(seen.r, ar.r); }
          if (hidesY) { seen.t = Math.max(seen.t, ar.t); seen.b = Math.min(seen.b, ar.b); }
          // Past a scroller's edge is a scroll away; from here on only what shows counts.
          if (dots) seen.r = Math.min(seen.r, ar.r - parseFloat(c.paddingRight));
          if (scrollsX || canvas || dots) { r = { ...r, l: Math.max(r.l, ar.l), r: Math.min(r.r, ar.r) }; }
          if (scrollsY || canvas || dots) { r = { ...r, t: Math.max(r.t, ar.t), b: Math.min(r.b, ar.b) }; }
          if (r.r <= r.l || r.b <= r.t) return;
        }
        if (c.position === 'absolute' || c.position === 'fixed') floating = true;
        if (c.position === 'fixed') {
          // Placed against the window: no ancestor clips it, only the window does.
          if (r.l < -1 || r.t < -1 || r.r > innerWidth + 1 || r.b > innerHeight + 1) out.add(`cut: "${name}" by the window's edge in ${path(a)}`);
          layer ??= a;
          break;
        }
        if (!layer && (c.position === 'fixed' || c.position === 'sticky' || (c.position === 'absolute' && c.zIndex !== 'auto'))) layer = a;
      }
      if (seen.r - seen.l > 1 && seen.b - seen.t > 1) units.push({ el, name, seen, layer, control });
    };

    for (const root of document.querySelectorAll(scope)) {
      const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const done = new Set<Node>();
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        const el = n.parentElement!;
        const unit: Node = el.childElementCount === 0 ? el : n;
        const text = (unit.textContent ?? '').replace(/\s+/g, ' ').trim();
        if (!text || done.has(unit)) continue;
        done.add(unit);
        if (el.closest('script, style, title, option, [aria-hidden="true"]')) continue;
        if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
        const range = document.createRange();
        range.selectNodeContents(unit);
        const rects = [...range.getClientRects()].filter((q) => q.width > 0 && q.height > 0);
        if (!rects.length) continue;
        const name = text.slice(0, 30);
        const tops = rects.map((q) => q.top).sort((a, b) => a - b);
        const tall = Math.min(...rects.map((q) => q.height));
        const lines = tops.filter((v, i) => i === 0 || v - tops[i - 1]! > tall / 2).length;
        const inline = el.closest('button, [role=tab], h2, h3');
        const wide = [...text].reduce((w, ch) => w + (ch.charCodeAt(0) > 0x2e80 ? 2 : 1), 0);
        if (lines > 1 && inline && wide <= 16 && !el.closest('[data-layout-prose]')) out.add(`broken: "${name}" on ${lines} lines in ${path(inline)}`);
        const all = range.getBoundingClientRect();
        if (lines > 2 && !el.closest('[data-layout-viewport]') && all.width < 2.2 * parseFloat(css(el).fontSize)) out.add(`broken: "${name}" is a column of letters`);
        // Line boxes are taller than their letters; the letters are what is seen.
        const slack = Math.max(0, (tall - parseFloat(css(el).fontSize)) / 2);
        check(el, { l: all.left, r: all.right, t: all.top + slack, b: all.bottom - slack }, name, false);
      }
      for (const el of root.querySelectorAll('button, input:not([type=file]), textarea, [role=switch], [role=slider]')) {
        if (el.closest('[aria-hidden="true"]') || !el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
        const q = el.getBoundingClientRect();
        if (q.width < 2 || q.height < 2) continue;
        const name = (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 30) || el.tagName.toLowerCase();
        check(el, box(q), name, true);
      }
    }

    for (let i = 0; i < units.length; i++) {
      for (let j = i + 1; j < units.length; j++) {
        const [a, b] = [units[i]!, units[j]!];
        if (a.layer !== b.layer || a.el.contains(b.el) || b.el.contains(a.el)) continue;
        const w = Math.min(a.seen.r, b.seen.r) - Math.max(a.seen.l, b.seen.l);
        const h = Math.min(a.seen.b, b.seen.b) - Math.max(a.seen.t, b.seen.t);
        if (w > 3 && h > 3) out.add(`covers: "${a.name}" and "${b.name}" by ${Math.round(w)}×${Math.round(h)}px (${path(a.el)})`);
      }
    }
    if (document.documentElement.scrollWidth > innerWidth + 1) out.add('page scrolls sideways');
    return [...out];
  }, scope);
}
