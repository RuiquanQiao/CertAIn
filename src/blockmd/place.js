/** Where floating parts go. */

const EDGE = 8;

/** Under `rect`, or above it where there is no room, never past the window's edge. */
export function placeNear(el, rect, align = 'start') {
  const { offsetWidth: w, offsetHeight: h } = el;
  const x = align === 'end' ? rect.right - w : rect.left;
  const below = rect.bottom + 6;
  const y = below + h <= window.innerHeight - EDGE ? below : Math.max(EDGE, rect.top - 6 - h);
  el.style.left = `${Math.max(EDGE, Math.min(x, window.innerWidth - w - EDGE))}px`;
  el.style.top = `${Math.min(y, Math.max(EDGE, window.innerHeight - h - EDGE))}px`;
}

/** The text column: the editor without the gutter kept in its padding for the handle. */
export function columnOf(dom) {
  const r = dom.getBoundingClientRect();
  const gutter = parseFloat(getComputedStyle(dom).paddingLeft) || 0;
  return { left: r.left + gutter, width: r.width - gutter };
}
