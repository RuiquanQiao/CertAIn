import { textPx } from '@/lib/typeScale';
import { G } from './graphLayout';
import { countWrappedLines, textWidth } from './textMeasure';

/** The graph's title-measurement font string (matches TaskGraphView.measureFont). */
export function graphMeasureFont(): string {
  const family =
    (typeof document !== 'undefined'
      ? getComputedStyle(document.documentElement).getPropertyValue('--app-font').trim()
      : '') || 'sans-serif';
  return `500 ${textPx('body')}px ${family}`;
}

/** The width at which a title stands on one line (docs/views/graph.md P4.1). */
export const fittedWidth = (title: string, font: string): number =>
  Math.min(G.FIT_MAX_W, Math.max(G.LEAF_W, Math.ceil(textWidth(title, font)) + G.LEAF_CHROME_W + 4));

/** The height of a box of width `w` with this title. */
export const titleHeight = (title: string, w: number, font: string): number =>
  G.LEAF_H + (countWrappedLines(title, w - G.LEAF_CHROME_W, font) - 1) * G.LEAF_LINE_H;
