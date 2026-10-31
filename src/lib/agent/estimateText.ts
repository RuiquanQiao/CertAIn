import type { EstimateContext } from '@/lib/ai';
import type { RatioQuantiles, TypeAcceleration } from '@/lib/estimateStats';

/**
 * The user's estimation history as text for the model — shared by the detail
 * panel's AI estimate, and the chat's `get_calibration` tool. Its own module
 * because `estimate.ts` imports the tool registry, which needs these too.
 */

/** Condense the user's estimation bias/history into a short calibration block
 *  to inject into the agent's context, so neighborhood estimates inherit the
 *  same "are they a chronic under/over-estimator?" correction the dedicated
 *  estimator uses. */
export function formatCalibration(ctx: EstimateContext): string {
  const lines: string[] = [];
  const { lifetime, recent, trend } = ctx.bias;
  if (lifetime.sampleCount === 0) {
    lines.push('（无历史数据；按任务本身合理且偏保守地估）');
  } else {
    const pct = (r: number) => `${r >= 1 ? '+' : ''}${Math.round((r - 1) * 100)}%`;
    lines.push(
      `过往 ${lifetime.sampleCount} 个任务：平均偏差 ${pct(lifetime.avgRatio)}、延期率 ${Math.round(lifetime.overrunRate * 100)}%`,
    );
    if (recent.sampleCount > 0 && recent.sampleCount < lifetime.sampleCount) {
      lines.push(`最近 ${recent.sampleCount} 个：平均偏差 ${pct(recent.avgRatio)}`);
    }
    if (trend) lines.push(`趋势：${trend}`);
  }
  if (ctx.history.length > 0) {
    lines.push(
      '最近估vs实：' +
        ctx.history
          .slice(0, 5)
          .map((h) => `「${h.title}」估${h.estimateMin}m/实${h.actualMin}m`)
          .join('；'),
    );
  }
  return lines.join('\n');
}

/**
 * Per-type acceleration summary, appended to the calibration block so the
 * agent doesn't just see one global trend line. The user's grind tasks may
 * be accelerating while their forge tasks stall — that matters when
 * estimating a fresh task of either type.
 *
 * Returns '' when no type has enough samples to show a directional signal
 * (silence beats noise). Only emits rows with `trendSignal` non-null.
 */
export function formatTypeAcceleration(
  rows: TypeAcceleration[],
  typeLabel: (id?: string) => string | undefined,
): string {
  const directional = rows.filter((r) => r.trendSignal !== null);
  if (directional.length === 0) return '';
  const verbal: Record<NonNullable<TypeAcceleration['trendSignal']>['kind'], string> = {
    improved: '↓ 提速',
    worsened: '↑ 变慢',
    steady: '─ 持平',
  };
  const lines = ['分类型加速度（最近 vs 过往）：'];
  for (const r of directional) {
    const ts = r.trendSignal!;
    const label = typeLabel(r.typeId) ?? '未分类';
    lines.push(
      `· ${label}：${ts.lifetimeBiasPct}→${ts.recentBiasPct} ${verbal[ts.kind]}（最近 ${ts.recentCount} 个）`,
    );
  }
  return lines.join('\n');
}

/** The spread as a sentence: "usually ×1.3, nine in ten within ×2.1". */
export function formatSpread(q: RatioQuantiles): string {
  if (q.sampleCount === 0) {
    return '区间估时：用户还没有足够的「估过时又计过时」的已完成任务（少于 5 个），区间用通行的经验值：通常 ×1.0、九成在 ×1.5 以内。';
  }
  return `区间估时（最近 ${q.sampleCount} 个已完成任务的实际÷估时）：通常 ×${q.p50.toFixed(2)}，九成在 ×${q.p90.toFixed(2)} 以内。给截止日期留余量时按这个用户自己的系数，不要用固定的 ×1.2。`;
}
