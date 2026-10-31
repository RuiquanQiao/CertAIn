/**
 * `tip()` — the app-wide replacement for the native `title=` attribute.
 *
 * Spread it onto any element (HTML or SVG) that should explain itself on
 * hover:
 *
 *     <button {...tip(t('graph.fit'))} onClick={fit}><Maximize2 /></button>
 *
 * It emits two attributes:
 *   - `data-tip`   — picked up by the single global <TipLayer/> mounted at the
 *                    app root, which renders a styled card in the app's own
 *                    palette / font instead of the Windows system tooltip.
 *   - `aria-label` — preserves the accessible name that `title` used to give
 *                    icon-only buttons, so screen readers don't regress.
 *
 * A falsy value produces NO attributes at all, so the conditional form that
 * `title` supported keeps working unchanged:
 *
 *     <div {...tip(collapsed ? label : undefined)} />
 *
 * For rich content (multiple lines with their own markup, a chart breakdown, a
 * pinned panel) use the `<Tooltip>` component instead — same look, same
 * placement rules, because both share `tipCard.ts`.
 */
export interface TipAttrs {
  'data-tip'?: string;
  'aria-label'?: string;
}

export function tip(text: string | number | false | null | undefined): TipAttrs {
  if (text === false || text === null || text === undefined) return {};
  const s = String(text);
  if (!s) return {};
  return { 'data-tip': s, 'aria-label': s };
}
