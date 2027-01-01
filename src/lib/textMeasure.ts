/** Shared offscreen 2D context for measuring text width. */
type Ruler = Pick<CanvasRenderingContext2D, 'font' | 'measureText'>;
let ctx: Ruler | null = null;
/** Where there is no canvas (tests, a worker): full-width letters one em, others half. */
const roughly: Ruler = {
  font: '',
  measureText(text) {
    const em = Number(/([\d.]+)px/.exec(this.font)?.[1] ?? 14);
    return { width: [...text].reduce((w, c) => w + (c > '\u2e7f' ? em : em * 0.55), 0) } as TextMetrics;
  },
};
function getCtx(): Ruler {
  ctx ??= (typeof document !== 'undefined' && document.createElement('canvas').getContext('2d')) || roughly;
  return ctx;
}
/** How wide `text` is on one line. */
export function textWidth(text: string, font: string): number {
  const c = getCtx();
  c.font = font;
  return c.measureText(text).width;
}

/**
 * Approximate how many lines `text` wraps into when laid out in a box of
 * `maxWidth` pixels with the given CSS `font` shorthand. Mirrors CSS greedy
 * word wrapping plus `overflow-wrap: break-word` for words longer than the box.
 * Used to size graph leaf nodes so multi-line titles aren't clipped.
 */
export function countWrappedLines(text: string, maxWidth: number, font: string): number {
  const c = getCtx();
  c.font = font;
  let total = 0;
  for (const paragraph of text.split('\n')) total += linesForParagraph(c, paragraph, maxWidth);
  return Math.max(1, total);
}

function linesForParagraph(
  c: Ruler,
  text: string,
  maxWidth: number,
): number {
  const words = text.split(/\s+/).filter((w) => w.length > 0);
  if (words.length === 0) return 1;
  let count = 1;
  let line = '';
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (c.measureText(candidate).width <= maxWidth) {
      line = candidate;
      continue;
    }
    // Word doesn't fit on the current line.
    if (line) {
      count++;
      line = '';
    }
    if (c.measureText(word).width <= maxWidth) {
      line = word;
    } else {
      // Break the over-long word character by character (break-word).
      let chunk = '';
      for (const ch of word) {
        if (c.measureText(chunk + ch).width <= maxWidth) {
          chunk += ch;
        } else if (chunk) {
          count++;
          chunk = ch;
        } else {
          chunk = ch; // single char already wider than the box — keep it
        }
      }
      line = chunk;
    }
  }
  return count;
}
