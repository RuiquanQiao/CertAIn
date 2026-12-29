import type { CSSProperties } from 'react';

/** Width of a `.num-field` (styles.css): as wide as the longest number it takes. */
export const digits = (max: number, decimals = 0): CSSProperties =>
  ({ '--digits': String(Math.trunc(max)).length + (decimals ? decimals + 1 : 0) }) as CSSProperties;
