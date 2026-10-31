/**
 * Where a right-click menu actually goes.
 *
 * Pulled out as a pure function because the bug it fixes is a geometry bug, not
 * a rendering one: the per-view menus this replaces positioned themselves at the
 * raw click point with no idea how big they were, so a right-click near the
 * bottom or right edge of the window put half the menu outside the app. Nothing
 * about that is visible in a component test, and everything about it is
 * checkable here.
 *
 * The rule is the platform's own: open down-and-right from the click, flip to
 * the opposite side when the menu doesn't fit, and clamp rather than overflow
 * when it fits nowhere. Flipping is preferred over clamping because a clamped
 * menu covers the thing that was clicked.
 */

/** Distance kept between the menu and every viewport edge. */
export const MENU_VIEWPORT_MARGIN = 8;
/** Gap between the click point and the menu's near edge. */
export const MENU_CURSOR_GAP = 2;

export interface MenuPlacement {
  left: number;
  top: number;
  /** Cap for the menu's own `max-height`; it scrolls internally past this. */
  maxHeight: number;
}

export function placeContextMenu(
  clickX: number,
  clickY: number,
  menuW: number,
  menuH: number,
  viewportW: number,
  viewportH: number,
  margin: number = MENU_VIEWPORT_MARGIN,
): MenuPlacement {
  const maxHeight = Math.max(0, viewportH - margin * 2);
  const height = Math.min(menuH, maxHeight);

  // Horizontal: right of the cursor, flipped to its left when that overflows
  // and the left side has room.
  let left = clickX + MENU_CURSOR_GAP;
  if (left + menuW > viewportW - margin) {
    const flipped = clickX - MENU_CURSOR_GAP - menuW;
    if (flipped >= margin) left = flipped;
  }
  // Then clamp unconditionally. The flip alone isn't enough: a click INSIDE the
  // margin band (or in a window narrower than the menu) lands the flipped menu
  // back outside, which is exactly the "menu escapes the app" case.
  left = Math.max(margin, Math.min(left, viewportW - menuW - margin));

  // Vertical: same, below the cursor first. Uses the CAPPED height, so a menu
  // taller than the window is pinned to the top margin and scrolls internally
  // rather than being flipped out of sight.
  let top = clickY + MENU_CURSOR_GAP;
  if (top + height > viewportH - margin) {
    const flipped = clickY - MENU_CURSOR_GAP - height;
    if (flipped >= margin) top = flipped;
  }
  top = Math.max(margin, Math.min(top, viewportH - height - margin));

  return { left, top, maxHeight };
}
