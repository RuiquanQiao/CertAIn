/**
 * Flow one line of text across several boxes in order, the way a sentence
 * wraps onto the next line — used by the stack view's month band, where a
 * campaign's bar breaks across week rows and its name has to break with it
 * (user, 2026-10-01: "那么长的一条 stack 凭什么不能显示全啊，非得挤在一行！").
 *
 * Returns one chunk per box (an empty string for a box too narrow to be worth
 * writing in). Latin text breaks at a space when it can, so a word isn't torn
 * in half across rows; CJK breaks anywhere, as it does in any paragraph. Only
 * when the LAST box still can't hold what's left does the text end in "…" —
 * the caller shows the full name somewhere else (the hover card).
 *
 * `measure` returns the rendered width of a string in the same units as
 * `widths`; the caller owns the font. Pure, so it's tested without a DOM.
 */
export function flowText(
  text: string,
  widths: number[],
  measure: (s: string) => number,
): string[] {
  const out: string[] = widths.map(() => '');
  let rest = Array.from(text.trim());

  for (let i = 0; i < widths.length && rest.length > 0; i++) {
    const width = widths[i]!;
    const isLast = i === widths.length - 1;
    const restStr = rest.join('');
    if (measure(restStr) <= width) {
      out[i] = restStr;
      rest = [];
      break;
    }

    if (isLast) {
      out[i] = fitWithEllipsis(rest, width, measure);
      rest = [];
      break;
    }

    let n = fitCount(rest, width, measure);
    // A sliver that holds a character or two isn't a line — writing "C" in it
    // and "OMP8020" on the next row reads worse than skipping it.
    if (n < 2) continue;
    // Prefer to break at a space, if the cut would land inside a word.
    if (rest[n] !== undefined && !/\s/.test(rest[n]!) && !/\s/.test(rest[n - 1]!)) {
      const chunk = rest.slice(0, n);
      let space = -1;
      for (let k = chunk.length - 1; k > 0; k--) {
        if (/\s/.test(chunk[k]!)) {
          space = k;
          break;
        }
      }
      // Only Latin words get this treatment: a cut between two CJK characters
      // is an ordinary line break and needs no space to land on.
      if (space > 0 && isWordChar(rest[n]!) && isWordChar(rest[n - 1]!)) n = space;
    }
    out[i] = rest.slice(0, n).join('').trimEnd();
    rest = rest.slice(n);
    while (rest.length > 0 && /\s/.test(rest[0]!)) rest.shift();
  }
  return out;
}

/** Characters that make up a Latin-ish "word" a line shouldn't split. */
function isWordChar(ch: string): boolean {
  return /[\p{Script=Latin}\p{Nd}_'’\-]/u.test(ch);
}

/** How many leading characters of `chars` fit in `width`. Binary search: the
 *  width is monotonic in the prefix length. */
function fitCount(chars: string[], width: number, measure: (s: string) => number): number {
  let lo = 0;
  let hi = chars.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (measure(chars.slice(0, mid).join('')) <= width) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

function fitWithEllipsis(chars: string[], width: number, measure: (s: string) => number): string {
  const room = width - measure('…');
  if (room <= 0) return '';
  const n = fitCount(chars, room, measure);
  return n === 0 ? '' : chars.slice(0, n).join('').trimEnd() + '…';
}
