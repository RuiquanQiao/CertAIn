/**
 * Every icon's size, in pixels, by where it stands (docs/ui-chrome.md U16).
 * Never written as a number anywhere else: iconSize.test.ts sees to that.
 */
export const ICON = {
  /** inside dense nodes, chips and chart ticks */
  xs: 12,
  /** beside secondary text; the cross that takes a chip away */
  sm: 14,
  /** beside the words of a control */
  md: 16,
  /** a control that is only an icon: close, collapse, page back and forth */
  lg: 18,
  /** navigation, and the head of a row */
  xl: 20,
  /** an empty page or a large tile */
  xxl: 24,
} as const;
