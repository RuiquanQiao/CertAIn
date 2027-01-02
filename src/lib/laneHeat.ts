import type { TimeBlock } from '@/types/domain';
import type { GraphPrefs } from '@/types/prefs';
import { blockTintAlpha, solidTint, type BlockMetric } from './colorScheme';
import { G } from './graphLayout';
import { INTER_WEEK_GAP, type TimeAxisWeek } from './graphTimeLayout';
import { allChildrenOf, type TaskTreeIndex } from './taskTree';

/**
 * How deep the row of a goal is, week by week (docs/views/graph.md P3.1): the
 * hours put into the goal in that week, on the scale every box is measured by.
 *
 * A box is as deep as all the time ever put into it and stands in its last week
 * only, so one worked on for several weeks would be deeper than the ground it
 * stands on. Such a week is deepened by what is missing, and with it every week
 * that had as much or more: a place with more hours is never the lighter one.
 */
export interface HeatWeek {
  /** Where the week begins on the canvas. */
  x: number;
  metric: BlockMetric;
}

export function groundLevels(put: readonly number[], standing: readonly number[]): number[] {
  return put.map((h, i) => h + Math.max(0, ...put.map((g, j) => (i === j || (g > 0 && g <= h) ? standing[j]! - g : 0))));
}

/** Time put in per week of `weeks`, under each of `roots`, in ms. What lies
 *  outside goes to the nearest week; what is still running is not counted. */
export function timeByWeek(roots: Iterable<string>, index: TaskTreeIndex, blocks: readonly TimeBlock[], weeks: readonly TimeAxisWeek[]): Map<string, number[]> {
  const out = new Map<string, number[]>();
  const rootOf = new Map<string, string>();
  for (const root of roots) {
    out.set(root, weeks.map(() => 0));
    const stack = [root];
    while (stack.length) {
      const id = stack.pop()!;
      if (rootOf.has(id)) continue;
      rootOf.set(id, root);
      stack.push(...allChildrenOf(id, index));
    }
  }
  for (const b of blocks) {
    const mine = out.get(rootOf.get(b.taskId) ?? '');
    if (!mine || b.endedAt === undefined) continue;
    let from = b.startedAt;
    for (let i = 0; i < weeks.length && from < b.endedAt; i++) {
      const to = Math.min(b.endedAt, weeks[i + 1]?.weekStartMs ?? Infinity);
      if (to <= from) continue;
      mine[i]! += to - from;
      from = to;
    }
  }
  return out;
}

/** The weeks a row reaches over, from the one it begins in. */
export function heatOfRow(row: { x: number; w: number }, time: readonly number[], stages: ReadonlyArray<{ x: number; metric: BlockMetric }>, weeks: readonly TimeAxisWeek[]): HeatWeek[] {
  const at = (x: number) => Math.max(0, weeks.filter((w) => w.colX <= x + 1).length - 1);
  // The frame begins a little before the week its first stage stands on.
  const begin = at(row.x + G.PAD);
  const last = Math.max(begin, at(row.x + row.w));
  const n = last - begin + 1;
  const put = Array.from({ length: n }, () => 0);
  time.forEach((ms, i) => void (put[Math.min(n - 1, Math.max(0, i - begin))]! += ms));
  const standing = put.map(() => 0);
  const estimate = put.map(() => 0);
  for (const s of stages) {
    const i = Math.min(n - 1, Math.max(0, at(s.x) - begin));
    standing[i] = Math.max(standing[i]!, s.metric.elapsedMs);
    estimate[i]! += s.metric.estimateMin;
  }
  return groundLevels(put, standing).map((elapsedMs, i) => ({ x: weeks[begin + i]!.colX, metric: { elapsedMs, estimateMin: estimate[i]! } }));
}

/** One week passes into the next in the gap before it, where no box stands. */
export function heatBackground(heat: readonly HeatWeek[], rowX: number, color: string | undefined, scheme: GraphPrefs, range: { min: number; max: number } | undefined): string {
  const fills = heat.map((h) => {
    const a = blockTintAlpha(h.metric, 0, scheme, range);
    return a === null ? 'var(--color-bg-elev)' : solidTint(color ?? 'var(--color-fg-dim)', a);
  });
  if (fills.every((f) => f === fills[0])) return fills[0]!;
  return `linear-gradient(to right, ${fills.flatMap((f, i) => [
    ...(i ? [`${f} ${Math.round(heat[i]!.x - rowX)}px`] : []),
    ...(heat[i + 1] ? [`${f} ${Math.round(heat[i + 1]!.x - INTER_WEEK_GAP - rowX)}px`] : []),
  ]).join(', ')})`;
}
