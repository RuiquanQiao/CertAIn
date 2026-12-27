/**
 * The one visual + geometric definition of a hover card ("tooltip"), shared by
 * BOTH tooltip mechanisms so they are indistinguishable on screen:
 *
 *   - `<Tooltip>`   — wraps one element, carries rich ReactNode content, can be
 *                     pinned open as a panel.
 *   - `<TipLayer>`  — one global listener that renders plain-text tips for any
 *                     element carrying `data-tip` (see `tip.ts`).
 *
 * Nothing in the app is allowed to use the native `title=` attribute: on
 * Windows that renders an OS tooltip — grey system chrome, system font, ~1 s
 * delay — which looks nothing like the rest of the UI. Everything that shows
 * information on hover goes through one of the two components above.
 */

/** Hover dwell before a tip appears. Native `title` waits ~1 s; this is snappy. */
export const TIP_SHOW_DELAY_MS = 180;
/** Once a tip is already on screen, moving to a neighbouring anchor swaps
 *  almost immediately — the "should I show something?" question is settled. */
export const TIP_SWAP_DELAY_MS = 60;
/** Distance between the anchor's edge and the card. */
export const TIP_GAP = 6;
/** Keep the card at least this far from every viewport edge. */
export const TIP_VIEWPORT_MARGIN = 8;

/**
 * Card chrome. `z-[80]` deliberately sits ABOVE the modal layer (`z-[70]`) —
 * tips are also used inside modals (the Time Blocks inspector, the goal
 * evaluator), and a card rendered under the modal backdrop would be dimmed to
 * the point of being unreadable.
 */
export const TIP_CARD_BASE =
  'fixed z-[80] px-2 py-1.5 rounded-md border bg-[var(--color-bg-elev)] text-[var(--color-fg)] ' +
  'text-label leading-snug shadow-xl max-w-xs whitespace-pre-line';

/**
 * Collision-aware placement: centre on the anchor, prefer above, drop below
 * when the card's REAL height doesn't fit above (and there's more room below),
 * then clamp both axes inside the viewport. Measuring the rendered card (not a
 * guess) is what keeps a tall breakdown card near the top of a chart from being
 * cut off.
 */
export function placeTipCard(
  anchor: DOMRect,
  cardW: number,
  cardH: number,
  viewportW = window.innerWidth,
  viewportH = window.innerHeight,
): { left: number; top: number } {
  let left = anchor.left + anchor.width / 2 - cardW / 2;
  left = Math.max(
    TIP_VIEWPORT_MARGIN,
    Math.min(left, viewportW - cardW - TIP_VIEWPORT_MARGIN),
  );

  const roomAbove = anchor.top - TIP_GAP - TIP_VIEWPORT_MARGIN;
  const roomBelow = viewportH - anchor.bottom - TIP_GAP - TIP_VIEWPORT_MARGIN;
  const placeBelow = cardH > roomAbove && roomBelow > roomAbove;
  let top = placeBelow ? anchor.bottom + TIP_GAP : anchor.top - TIP_GAP - cardH;
  top = Math.max(
    TIP_VIEWPORT_MARGIN,
    Math.min(top, viewportH - cardH - TIP_VIEWPORT_MARGIN),
  );

  return { left, top };
}
