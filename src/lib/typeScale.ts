/** The text roles of the type scale (the `--text-*` table in styles.css). */
export type TextRole = 'micro' | 'caption' | 'label' | 'body' | 'prose' | 'heading' | 'title' | 'display';

/**
 * A role's size in pixels as the browser resolves it, for code that has to
 * measure text on a canvas. Read from the stylesheet, so there is no second
 * copy of the numbers here.
 */
export function textPx(role: TextRole): number {
  if (typeof document === 'undefined') return NaN;
  const probe = document.createElement('span');
  probe.style.cssText = `position:absolute;visibility:hidden;font-size:var(--text-${role})`;
  document.documentElement.append(probe);
  const px = parseFloat(getComputedStyle(probe).fontSize);
  probe.remove();
  // Without a stylesheet (unit tests) any plausible size will do.
  return px || 14;
}
