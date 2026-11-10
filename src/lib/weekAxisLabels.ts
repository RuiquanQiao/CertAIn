/**
 * Which label each week of the graph's time-axis header gets at a given zoom.
 *
 * The header text stays one size at every zoom, but the week columns don't:
 * an empty week is 130 world px, so at 3% it is 4 px on screen. Giving every
 * week its full two-line label inside its own column made narrow columns wrap
 * "WK / 7/27 – 8/2" into a tall stack of fragments that spilled over each other
 * (user, 2026-11-10: "如此基础的缩放后的文字显示取舍都做不好！？"). Same
 * trade every chart axis and map makes: a label is shown only where it fits,
 * shortened before it is dropped, and never drawn on top of another one.
 *
 * Tiers, best first — a week takes the best one that fits:
 *   - `full`  — "WK" over "M/d – M/d", centred in the column (the two lines
 *               stack, so it is as wide as the wider of them);
 *   - `start` — the week's first day "M/d", centred in the column;
 *   - `tick`  — the first day, starting at the column's left divider and
 *               running to the right over narrower neighbours (a tick label,
 *               the usual way to name a boundary too tight to write inside);
 *   - `none`.
 * The first two stay inside their own column, so they can never collide with
 * each other. A `tick` is placed only where it overlaps no other label (plus a
 * gap); ticks are tried left to right, so a run of tiny weeks gets evenly
 * spaced dates instead of a smear. The current week is placed before anything
 * else, so "this week" is always named.
 *
 * Pure, and `measure`-free: the caller passes each label's rendered width in
 * screen px (it owns the font). Tested in weekAxisLabels.test.ts.
 */

export type WeekLabelTier = 'full' | 'start' | 'tick' | 'none';

export interface WeekLabelInput {
  /** Column left edge and width, world px (`TimeAxisWeek.colX` / `colW`). */
  colX: number;
  colW: number;
  isCurrent: boolean;
  /** Rendered widths, screen px, of the three texts a label can be made of. */
  wkW: number;
  rangeW: number;
  startW: number;
}

/** Clear space kept between a centred label and its column's edges, per side. */
export const WEEK_LABEL_PAD = 4;
/** Minimum clear space between two labels. */
export const WEEK_LABEL_GAP = 8;
/** A tick label starts this far right of its column's divider line. */
export const WEEK_TICK_INSET = 3;

export function planWeekLabels(weeks: readonly WeekLabelInput[], k: number): WeekLabelTier[] {
  const out: WeekLabelTier[] = weeks.map(() => 'none');
  /** Placed labels as screen-px intervals [l, r). Few hundred at most. */
  const placed: Array<[number, number]> = [];
  const collides = (l: number, r: number) =>
    placed.some(([pl, pr]) => l < pr + WEEK_LABEL_GAP && pl < r + WEEK_LABEL_GAP);

  const inColumn = (w: WeekLabelInput): { tier: WeekLabelTier; width: number } | null => {
    const room = w.colW * k - 2 * WEEK_LABEL_PAD;
    const fullW = Math.max(w.wkW, w.rangeW);
    if (fullW <= room) return { tier: 'full', width: fullW };
    if (w.startW <= room) return { tier: 'start', width: w.startW };
    return null;
  };

  const tryPlace = (i: number): void => {
    const w = weeks[i]!;
    const left = w.colX * k;
    const fit = inColumn(w);
    if (fit) {
      const l = left + (w.colW * k - fit.width) / 2;
      if (collides(l, l + fit.width)) return;
      placed.push([l, l + fit.width]);
      out[i] = fit.tier;
      return;
    }
    const l = left + WEEK_TICK_INSET;
    if (collides(l, l + w.startW)) return;
    placed.push([l, l + w.startW]);
    out[i] = 'tick';
  };

  const current = weeks.findIndex((w) => w.isCurrent);
  if (current >= 0) tryPlace(current);
  // Labels that fit their own column first (they can't hit each other), then
  // the overflowing ticks left to right in whatever room is left.
  const ticks: number[] = [];
  weeks.forEach((w, i) => {
    if (i === current) return;
    if (inColumn(w)) tryPlace(i);
    else ticks.push(i);
  });
  for (const i of ticks) tryPlace(i);
  return out;
}
