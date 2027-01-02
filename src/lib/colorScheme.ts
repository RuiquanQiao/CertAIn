import type { Task } from '@/types/domain';
import type { GraphPrefs } from '@/types/prefs';

/**
 * Compose a CSS `background` for a "block", parameterised by a colour scheme:
 *
 *   blockColor: 'status' | 'type' | 'mono'   — hue source
 *   blockDepth: 'actual' | 'estimate' | 'off' — alpha-intensity source
 *
 * `containerDepth` (tree depth, 0=root) adds 0.03 per level where depth stands
 * for nothing (`off`), so that nested boxes can be told apart. Where it stands
 * for time it adds nothing: a subtask would look like more than its parent.
 *
 * `typeColor` / `statusColor` are the resolved option colours (any CSS colour
 * string) the caller looks up from `useTaskTypes` / `useTaskStatuses` — both
 * are now user-editable, so the palette can't be hardcoded here anymore.
 *
 * Used by the graph's node blocks and, with the title cell standing in for a
 * "block", by the table's title column.
 */
/** Lower / upper bound of the tint alpha — the "colour depth" band. */
export const TINT_FLOOR = 0.18;
export const TINT_CAP = 0.6;

/**
 * What a block's colour DEPTH is computed from. Both numbers are the
 * **rolled-up** ones — own + every descendant — because that is what the app
 * means by "how much work is this" everywhere else (table's Estimated / Actual
 * columns, the detail panel's `Σ`, the stack's weight; `docs/views/stack.md`
 * S5).
 *
 * The caller supplies them rather than the function digging them out of the
 * `Task`, and that is the whole point: a `Task` only carries its OWN estimate,
 * so a function reading `task.estimateMinutes` can only ever produce the own
 * number. That is exactly the bug this shape retired (2026-08-22) — a purely
 * organisational parent with its hours split across children rendered at the
 * lightest end of the band while its row printed the biggest total on screen.
 * So a task's estimate is always its own plus its subtasks'.
 */
export interface BlockMetric {
  /** Rolled-up time actually spent, in ms. */
  elapsedMs: number;
  /** Rolled-up estimate, in minutes. 0 when nothing in the subtree is estimated. */
  estimateMin: number;
}

/**
 * The depth metric (in hours) that drives intensity for the active scheme, or
 * null when intensity is off / mono. Exported so a caller can build the min/max
 * across its tasks for the dynamic mapping and stay in lockstep with the alpha
 * this function derives per task.
 */
export function depthMetricHours(metric: BlockMetric, scheme: GraphPrefs): number | null {
  if (scheme.blockColor === 'mono' || scheme.blockDepth === 'off') return null;
  if (scheme.blockDepth === 'estimate') return Math.max(0, metric.estimateMin) / 60;
  return Math.max(0, metric.elapsedMs) / 3_600_000; // 'actual'
}

/**
 * Observed min/max of the active depth metric (hours) across `items`, for the
 * dynamic intensity mapping. Returns undefined when intensity is off/mono or
 * there's no spread — callers then pass nothing and get the fixed cascade.
 */
export function intensityRangeOf(
  items: Iterable<BlockMetric>,
  scheme: GraphPrefs,
): { min: number; max: number } | undefined {
  if (scheme.blockColor === 'mono' || scheme.blockDepth === 'off') return undefined;
  let min = Infinity;
  let max = -Infinity;
  for (const metric of items) {
    const h = depthMetricHours(metric, scheme);
    if (h === null) continue;
    if (h < min) min = h;
    if (h > max) max = h;
  }
  return Number.isFinite(min) && max > min ? { min, max } : undefined;
}

/**
 * The tint alpha `blockTintBackground` paints with — split out so callers that
 * can't use a translucent background string (charts: an SVG `fill` takes a
 * colour, not a `linear-gradient(...)` layer stack) can flatten the very same
 * intensity onto a solid colour via `solidTint`.
 *
 * Returns `null` for `blockColor: 'mono'` — that scheme has no hue at all, so
 * there's no alpha to speak of and the caller decides what "no hue" means for
 * its surface (a block paints bare `--color-bg-elev`; a chart has to fall back
 * to some palette, since an invisible slice isn't an option).
 */
export function blockTintAlpha(
  metric: BlockMetric,
  containerDepth: number,
  scheme: GraphPrefs,
  /** Min/max of the depth metric (hours) across the caller's task set — see
   *  `blockTintBackground`'s `range`. */
  range?: { min: number; max: number },
): number | null {
  if (scheme.blockColor === 'mono') return null;

  // The depth band [floor, cap] is user-adjustable per scheme; fall back to the
  // built-in bounds, and guard against an inverted/degenerate band.
  const floor = scheme.depthMin ?? TINT_FLOOR;
  const cap = Math.max(floor + 0.01, scheme.depthMax ?? TINT_CAP);

  const hours = depthMetricHours(metric, scheme) ?? 0;
  if (range && range.max > range.min) {
    // Dynamic: normalise this task's metric within the visible [min,max] and
    // stretch it across the whole depth band. No container-depth kicker here —
    // it would break the "longest task = deepest" correspondence the mapping
    // promises (a deeply-nested short task could out-darken a long shallow one).
    const norm = Math.min(1, Math.max(0, (hours - range.min) / (range.max - range.min)));
    return floor + (cap - floor) * norm;
  }
  // Fixed cascade — kept linear in absolute hours so the change is continuous;
  // for 'off' the only contribution is the container-depth kicker.
  return Math.min(cap, floor + (scheme.blockDepth === 'off' ? 0.03 * Math.min(containerDepth, 4) : 0.035 * hours));
}

/**
 * Flatten `color` at `alpha` (0..1) onto the elevated surface, yielding a SOLID
 * CSS colour that renders identically to the translucent tint
 * `blockTintBackground` layers over `--color-bg-elev`. Charts need the solid
 * form: SVG `fill` / `stroke` can't take a gradient-layer background string.
 */
export function solidTint(color: string, alpha: number): string {
  const pct = Math.round(Math.min(1, Math.max(0, alpha)) * 100);
  return `color-mix(in srgb, ${color} ${pct}%, var(--color-bg-elev))`;
}

export function blockTintBackground(
  metric: BlockMetric,
  typeColor: string | undefined,
  containerDepth: number,
  scheme: GraphPrefs,
  statusColor?: string | undefined,
  /** Min/max of the depth metric (hours) across the caller's task set. When
   *  given (and non-degenerate), intensity maps LINEARLY across this observed
   *  range onto the full [FLOOR, CAP] band — the shortest task is lightest, the
   *  longest is deepest, decided dynamically. Omit for the original fixed
   *  cascade (absolute hours → alpha, plus the per-nesting-depth kicker). */
  range?: { min: number; max: number },
): string {
  const layer = blockTintLayer(metric, typeColor, containerDepth, scheme, statusColor, range);
  return layer === null ? 'var(--color-bg-elev)' : `${layer}, var(--color-bg-elev)`;
}

/**
 * The translucent tint on its own — a `background-image` layer with no opaque
 * base under it, or `null` for `blockColor: 'mono'`.
 *
 * Split out for surfaces that need to keep their own `background-color` live
 * underneath: a row that also wants `:hover` shading can't take the `background`
 * shorthand (an inline shorthand ends with an opaque `--color-bg-elev` that
 * buries whatever the hover class sets), but it can take this as
 * `background-image` and let the two compose.
 */
export function blockTintLayer(
  metric: BlockMetric,
  typeColor: string | undefined,
  containerDepth: number,
  scheme: GraphPrefs,
  statusColor?: string | undefined,
  range?: { min: number; max: number },
): string | null {
  const a = blockTintAlpha(metric, containerDepth, scheme, range);
  if (a === null) return null;

  // The hue is the resolved option colour for whichever axis the scheme uses;
  // color-mix lets us tint any CSS colour string without parsing it. Falls
  // back to a neutral dim when the option was deleted (undefined).
  const c = (scheme.blockColor === 'type' ? typeColor : statusColor) ?? 'var(--color-fg-dim)';
  const pct = Math.round(a * 100);
  const tint = `color-mix(in srgb, ${c} ${pct}%, transparent)`;
  return `linear-gradient(${tint}, ${tint})`;
}

/** Alpha the neutral (mono) progress fill paints at. Mono means "a colour with
 *  no meaning attached", so progress there is drawn in ink, not in hue. */
const MONO_PROGRESS_ALPHA = 0.1;

/**
 * `blockTintBackground`, except the block IS its own progress bar.
 *
 * Two signals share one rectangle without fighting for the same pixels:
 *
 *  - **depth** (the alpha the scheme computes) still says how heavy this task
 *    is — unchanged, same `blockTintAlpha` as everywhere else;
 *  - **horizontal extent** says how far along it is: the done fraction paints
 *    at that depth, the rest drops to the FLOOR of the depth band.
 *
 * The rule dates from 2026-08-22, and it exists because the old shape — a
 * 3px bar in the raw hue, laid over a block already washed in the same hue —
 * became unreadable for whichever member the dynamic range sends to the band
 * cap. And the dynamic mapping always sends exactly one member there, so that
 * wasn't bad luck; it was guaranteed for somebody, every time.
 *
 * The boundary carries a 1.5px line a notch deeper than the fill: when a block
 * already sits AT the floor (the lightest member, or `blockDepth:'off'`), fill
 * and remainder are the same alpha and the edge is the only thing left that can
 * say where progress stands.
 */
export function blockProgressBackground(
  metric: BlockMetric,
  typeColor: string | undefined,
  containerDepth: number,
  scheme: GraphPrefs,
  statusColor: string | undefined,
  /** Same observed range as `blockTintBackground` — see there. */
  range: { min: number; max: number } | undefined,
  /** 0..1, already clamped by the caller's own definition of "done". */
  progress: number,
  opts?: {
    /**
     * What the NOT-yet-done part is painted with.
     *
     *  - `'floor'` (default, the stack): the depth band's floor, plus an elevated
     *    base underneath. A stack member at 0% is still a member you must be able
     *    to see and identify by hue, so its rectangle can never be blank.
     *  - `'none'` (the schedule): **transparent, and no base layer either**. There
     *    a cell at 0% means "I did nothing in this period", and nothing is exactly
     *    what it should look like (2026-09-19): a period nobody worked in is blank,
     *    while the stack does need to show a member at 0%.
     *
     * The two are genuinely different meanings of zero, which is why this is a
     * parameter rather than one of them quietly winning.
     */
    rest?: 'floor' | 'none';
  },
): string {
  const p = Math.min(1, Math.max(0, progress));
  const a = blockTintAlpha(metric, containerDepth, scheme, range);
  const mono = a === null;
  const emptyRest = opts?.rest === 'none';

  const hue = mono
    ? 'var(--color-fg-dim)'
    : ((scheme.blockColor === 'type' ? typeColor : statusColor) ?? 'var(--color-fg-dim)');
  // Mono has no band to speak of: nothing left behind, a whisper of ink ahead.
  const restAlpha = mono || emptyRest ? 0 : (scheme.depthMin ?? TINT_FLOOR);
  const fillAlpha = mono ? MONO_PROGRESS_ALPHA : a;
  const edgeAlpha = Math.min(1, fillAlpha + (mono ? 0.16 : 0.3));

  const mix = (alpha: number) =>
    `color-mix(in srgb, ${hue} ${Math.round(Math.min(1, Math.max(0, alpha)) * 100)}%, transparent)`;
  const fill = mix(fillAlpha);
  const rest = mix(restAlpha);

  let layer: string;
  if (p <= 0.001) layer = `linear-gradient(${rest}, ${rest})`;
  else if (p >= 0.999) layer = `linear-gradient(${fill}, ${fill})`;
  else {
    // With a transparent remainder the fill's own edge already marks where
    // progress stands, so the extra 1.5px line would just be a stray darker
    // stripe hanging in the blank — it exists for the case where fill and rest
    // share an alpha, which can't happen when rest is nothing.
    const edge = emptyRest ? fill : mix(edgeAlpha);
    const stop = `${(p * 100).toFixed(2)}%`;
    layer =
      `linear-gradient(to right, ${fill} 0 calc(${stop} - 1.5px), ` +
      `${edge} calc(${stop} - 1.5px) ${stop}, ${rest} ${stop} 100%)`;
  }
  // No elevated base under a transparent remainder: the point of `rest: 'none'`
  // is that an untouched cell is indistinguishable from the page behind it.
  return emptyRest ? layer : `${layer}, var(--color-bg-elev)`;
}

/** Title colour for a node/row, given the active scheme. Returns `undefined`
 *  to fall back to the consumer's default foreground colour. */
export function resolveTitleColor(
  _task: Task,
  typeColor: string | undefined,
  scheme: GraphPrefs,
  statusColor?: string | undefined,
): string | undefined {
  if (scheme.titleColor === 'type') return typeColor;
  if (scheme.titleColor === 'status') return statusColor;
  return undefined;
}
