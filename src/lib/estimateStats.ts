import { firstEstimate } from '@/lib/overrun';
import type { Task } from '@/types/domain';
import { rollupSum, type TaskTreeIndex } from '@/lib/taskTree';

const RECENT_WINDOW = 30;
const OVERRUN_TOLERANCE = 0.05;
const MIN_SAMPLES_FOR_TREND = 5;

export interface BiasStats {
  /** How many completed tasks contributed to these stats. */
  sampleCount: number;
  /** mean(actual / estimate); 1.0 = unbiased, >1 = systematic underestimation. */
  avgRatio: number;
  /** Fraction of tasks where actual exceeded estimate by ≥ 5% — the "延期率". */
  overrunRate: number;
  /** When tasks DID overrun, by how much on average (mean(actual/estimate − 1) over overruns). */
  avgOverrunMagnitude: number;
}

export interface CompletedSample {
  taskId: string;
  title: string;
  estimateMin: number;
  actualMin: number;
  completedAt: number;
}

export type TrendKind = 'improved' | 'worsened' | 'steady';

/**
 * Structured trend signal — language-agnostic so the UI can render it via i18n
 * while the AI prompt formats its own Chinese sentence from the same data.
 */
export interface TrendSignal {
  kind: TrendKind;
  recentCount: number;
  /** Pre-formatted "+18%" / "-5%" deltas, relative to the unbiased 1.0 baseline. */
  lifetimeBiasPct: string;
  recentBiasPct: string;
  /** Pre-formatted "45%" overrun rates. */
  lifetimeOverrunPct: string;
  recentOverrunPct: string;
}

export interface EstimationProfile {
  /** All completed tasks that had both an estimate AND logged actual time, newest first. */
  samples: CompletedSample[];
  /** Stats over the most recent N (default 30). */
  recent: BiasStats;
  /** Stats over every qualifying task. */
  lifetime: BiasStats;
  /** Chinese trend sentence for the AI prompt; null when not enough signal. */
  trend: string | null;
  /** Structured trend for the UI; null when not enough signal. */
  trendSignal: TrendSignal | null;
  /** Total ms of tracked time across ALL tasks (not just samples). */
  totalElapsedMs: number;
}

/**
 * Build a portrait of the user's estimation accuracy. Single source of truth
 * for: the AI estimator's bias context AND the in-app user-profile panel.
 */
export function buildEstimationProfile({
  allTasks,
  index,
  ownElapsedByTaskId,
  recentWindow = RECENT_WINDOW,
}: {
  allTasks: Task[];
  index: TaskTreeIndex;
  ownElapsedByTaskId: Map<string, number>;
  recentWindow?: number;
}): EstimationProfile {
  const samples: CompletedSample[] = [];
  let totalElapsedMs = 0;
  for (const t of allTasks) {
    const ms = ownElapsedByTaskId.get(t.id) ?? 0;
    totalElapsedMs += ms;
    if (t.status !== 'done' || !t.completedAt) continue;
    const estimateMin = firstEstimate(t);
    if (estimateMin === undefined || estimateMin <= 0) continue;
    const actualMs = rollupSum(t.id, ownElapsedByTaskId, index);
    if (actualMs <= 0) continue;
    samples.push({
      taskId: t.id,
      title: t.title,
      estimateMin,
      actualMin: Math.max(1, Math.round(actualMs / 60_000)),
      completedAt: t.completedAt,
    });
  }
  samples.sort((a, b) => b.completedAt - a.completedAt);

  const lifetime = computeBias(samples);
  const recent = computeBias(samples.slice(0, recentWindow));
  const trend = describeTrend(recent, lifetime);
  const trendSignal = describeTrendSignal(recent, lifetime);
  return { samples, recent, lifetime, trend, trendSignal, totalElapsedMs };
}

export function computeBias(items: Array<{ estimateMin: number; actualMin: number }>): BiasStats {
  if (items.length === 0) {
    return { sampleCount: 0, avgRatio: 1, overrunRate: 0, avgOverrunMagnitude: 0 };
  }
  let sumRatio = 0;
  let overrunCount = 0;
  let sumOverrunMag = 0;
  for (const it of items) {
    const ratio = it.actualMin / it.estimateMin;
    sumRatio += ratio;
    if (ratio > 1 + OVERRUN_TOLERANCE) {
      overrunCount++;
      sumOverrunMag += ratio - 1;
    }
  }
  return {
    sampleCount: items.length,
    avgRatio: sumRatio / items.length,
    overrunRate: overrunCount / items.length,
    avgOverrunMagnitude: overrunCount > 0 ? sumOverrunMag / overrunCount : 0,
  };
}

/** Decide the trend window comparison, returning a language-agnostic signal. */
export function describeTrendSignal(recent: BiasStats, lifetime: BiasStats): TrendSignal | null {
  if (recent.sampleCount < MIN_SAMPLES_FOR_TREND) return null;
  if (lifetime.sampleCount < recent.sampleCount + MIN_SAMPLES_FOR_TREND) return null;

  const recentDeviation = Math.abs(recent.avgRatio - 1);
  const lifetimeDeviation = Math.abs(lifetime.avgRatio - 1);
  const biasImproved = recentDeviation < lifetimeDeviation * 0.85;
  const biasWorsened = recentDeviation > lifetimeDeviation * 1.2;
  const overrunImproved = recent.overrunRate < lifetime.overrunRate - 0.1;
  const overrunWorsened = recent.overrunRate > lifetime.overrunRate + 0.1;

  const kind: TrendKind =
    (biasImproved && !overrunWorsened) || (overrunImproved && !biasWorsened)
      ? 'improved'
      : biasWorsened || overrunWorsened
        ? 'worsened'
        : 'steady';

  return {
    kind,
    recentCount: recent.sampleCount,
    lifetimeBiasPct: pctDelta(lifetime.avgRatio),
    recentBiasPct: pctDelta(recent.avgRatio),
    lifetimeOverrunPct: pct(lifetime.overrunRate),
    recentOverrunPct: pct(recent.overrunRate),
  };
}

/** Chinese trend sentence for the AI prompt (kept Chinese on purpose). */
export function describeTrend(recent: BiasStats, lifetime: BiasStats): string | null {
  const s = describeTrendSignal(recent, lifetime);
  if (!s) return null;
  if (s.kind === 'improved') {
    return [
      `最近 ${s.recentCount} 个任务的估算能力比过往整体明显进步`,
      `平均偏差 ${s.lifetimeBiasPct}→${s.recentBiasPct}`,
      `延期率 ${s.lifetimeOverrunPct}→${s.recentOverrunPct}`,
      '——可适度信任用户最新水平',
    ].join('；');
  }
  if (s.kind === 'worsened') {
    return [
      `最近 ${s.recentCount} 个任务比过往整体退步`,
      `平均偏差 ${s.lifetimeBiasPct}→${s.recentBiasPct}`,
      `延期率 ${s.lifetimeOverrunPct}→${s.recentOverrunPct}`,
      '——建议更多参考过往整体偏差进行校准',
    ].join('；');
  }
  return `最近 ${s.recentCount} 个任务的估算水平与过往整体相当（偏差 ${s.recentBiasPct}、延期率 ${s.recentOverrunPct}）`;
}

/**
 * One row of the "pace acceleration by type" output. Same shape as the
 * global EstimationProfile but scoped to a single Task.type bucket, so
 * the UI can render "for Grind tasks: recent +5% vs lifetime +18%, ↓
 * improving" without having to slice the global samples itself.
 *
 * `typeId === undefined` means tasks the user never tagged (we still bucket
 * those — losing the count would hide a real signal).
 */
export interface TypeAcceleration {
  typeId: string | undefined;
  samples: CompletedSample[];
  lifetime: BiasStats;
  recent: BiasStats;
  trendSignal: TrendSignal | null;
}

/**
 * Group the completed-task samples by `task.type` and compute per-bucket
 * recent vs lifetime bias + a trend signal. Returns rows sorted by sample
 * count desc so the type the user does most lands on top — that's where a
 * trend is most actionable.
 */
export function computeAccelerationByType({
  allTasks,
  index,
  ownElapsedByTaskId,
  recentWindow = RECENT_WINDOW,
}: {
  allTasks: Task[];
  index: TaskTreeIndex;
  ownElapsedByTaskId: Map<string, number>;
  recentWindow?: number;
}): TypeAcceleration[] {
  // Same sample-building loop as buildEstimationProfile but partitioned.
  const groups = new Map<string | undefined, CompletedSample[]>();
  for (const t of allTasks) {
    if (t.status !== 'done' || !t.completedAt) continue;
    const estimateMin = firstEstimate(t);
    if (estimateMin === undefined || estimateMin <= 0) continue;
    const actualMs = rollupSum(t.id, ownElapsedByTaskId, index);
    if (actualMs <= 0) continue;
    const sample: CompletedSample = {
      taskId: t.id,
      title: t.title,
      estimateMin,
      actualMin: Math.max(1, Math.round(actualMs / 60_000)),
      completedAt: t.completedAt,
    };
    const key = t.type;
    const arr = groups.get(key) ?? [];
    arr.push(sample);
    groups.set(key, arr);
  }

  const rows: TypeAcceleration[] = [];
  for (const [typeId, samples] of groups) {
    samples.sort((a, b) => b.completedAt - a.completedAt);
    const lifetime = computeBias(samples);
    const recent = computeBias(samples.slice(0, recentWindow));
    rows.push({
      typeId,
      samples,
      lifetime,
      recent,
      trendSignal: describeTrendSignal(recent, lifetime),
    });
  }
  rows.sort((a, b) => b.samples.length - a.samples.length);
  return rows;
}

// ── Interval estimates (docs/ai-agent.md 2.2) ───────────────────────────────

/** Fewer finished-and-timed tasks than this and the user's own spread says
 *  nothing yet — the range falls back to `DEFAULT_RATIOS`. */
export const MIN_SAMPLES_FOR_RANGE = 5;
/** With no history: the planning-fallacy rule of thumb (things take about as
 *  long as you think, and one in ten takes half again as long). Shown as a
 *  default, never as the user's data. */
export const DEFAULT_RATIOS = { p50: 1, p90: 1.5 } as const;

export interface RatioQuantiles {
  /** Median of actual ÷ estimate — "usually it takes this many times my guess". */
  p50: number;
  /** 90th percentile — "nine times in ten it's done by this many times". */
  p90: number;
  /** Samples the two were read from; 0 = defaults. */
  sampleCount: number;
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return NaN;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

/**
 * How the user's actual time spreads around their estimates, from their most
 * recent `window` finished tasks (the same samples the calibration uses). The
 * range narrows by itself as the user gets more consistent — that is the
 * "my plans are getting more trustworthy" the product promises (X4).
 */
export function ratioQuantiles(samples: CompletedSample[], window = RECENT_WINDOW): RatioQuantiles {
  const recent = samples.slice(0, window).map((s) => s.actualMin / s.estimateMin).filter((r) => Number.isFinite(r) && r > 0);
  if (recent.length < MIN_SAMPLES_FOR_RANGE) return { ...DEFAULT_RATIOS, sampleCount: 0 };
  recent.sort((a, b) => a - b);
  const p50 = quantile(recent, 0.5);
  const p90 = Math.max(p50, quantile(recent, 0.9));
  return { p50, p90, sampleCount: recent.length };
}

/** An estimate as a range: [usually, nine times in ten], in minutes. */
export function estimateRange(estimateMin: number, q: RatioQuantiles): { p50: number; p90: number } {
  return { p50: Math.round(estimateMin * q.p50), p90: Math.round(estimateMin * q.p90) };
}

/**
 * The factor a deadline is padded by — the user's own median over-run, never
 * below 1 (finishing early is not a reason to plan tighter than the estimate)
 * and 1.2 until there's history. Replaces the fixed × 1.2 everywhere a date is
 * worked out from remaining estimates (deadline shift, the daily digest).
 */
export function personalBuffer(q: RatioQuantiles): number {
  return q.sampleCount === 0 ? 1.2 : Math.max(1, q.p50);
}

// ── Accuracy over time (X4 made visible) ────────────────────────────────────

export interface AccuracyPoint {
  /** Start of the bucket (local month start, ms). */
  at: number;
  /** Tasks finished in the bucket that had an estimate and tracked time. */
  count: number;
  /** Median |actual − estimate| ÷ estimate — how far off a typical guess was. */
  medianError: number;
  /** Median actual ÷ estimate — >1 = under-estimating. */
  medianRatio: number;
}

/** One point per calendar month with finished samples, oldest first. */
export function accuracyByMonth(samples: CompletedSample[]): AccuracyPoint[] {
  const buckets = new Map<number, number[]>();
  for (const s of samples) {
    const d = new Date(s.completedAt);
    const key = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
    const arr = buckets.get(key) ?? [];
    arr.push(s.actualMin / s.estimateMin);
    buckets.set(key, arr);
  }
  return [...buckets.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([at, ratios]) => {
      const r = [...ratios].sort((a, b) => a - b);
      const e = ratios.map((x) => Math.abs(x - 1)).sort((a, b) => a - b);
      return { at, count: ratios.length, medianError: quantile(e, 0.5), medianRatio: quantile(r, 0.5) };
    });
}

/** "+18%" / "-5%" — relative to the unbiased baseline of 1.0. */
export function biasPctDelta(ratio: number): string {
  return pctDelta(ratio);
}

/** "45%" — 0–1 fraction formatted as percentage. */
export function fractionPct(x: number): string {
  return pct(x);
}

function pct(x: number): string {
  return `${Math.round(x * 100)}%`;
}

function pctDelta(ratio: number): string {
  const sign = ratio >= 1 ? '+' : '';
  return `${sign}${Math.round((ratio - 1) * 100)}%`;
}
