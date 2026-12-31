import { DEFAULT_PACE_SEGMENTS, normalisePaceSegments, paceSegmentLabel, type PaceSegment } from '@/lib/dailySchedule';
import { minutesToHHMM } from '@/lib/schedule';

/** The user's usual day, as the conversation reads it and fills it in
 *  (docs/ai-agent.md 4.4). It lives in the app's settings; the app hands over
 *  how to change it. */
let setter: ((next: PaceSegment[]) => void) | null = null;
export function registerRhythm(fn: typeof setter): () => void {
  setter = fn;
  return () => {
    if (setter === fn) setter = null;
  };
}
const clock = (min: number) => (min >= 1440 ? '24:00' : minutesToHHMM(min));
const at = (v: unknown): number | null => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(v ?? '').trim());
  const min = m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
  return min >= 0 && min <= 1440 && Number(m![2]) < 60 ? min : null;
};
export function setRhythm(list: unknown): string {
  if (!setter) return '错误：此处无法修改作息';
  const rows = Array.isArray(list) ? (list as { from?: unknown; to?: unknown; name?: unknown; work?: unknown }[]) : [];
  if (!rows.length) return '错误：periods 不能为空';
  const next: PaceSegment[] = [];
  for (const [i, r] of rows.slice(0, 24).entries()) {
    const [startMin, endMin] = [at(r?.from), at(r?.to)];
    if (startMin === null || endMin === null) return `错误：第 ${i + 1} 段的时间须写成 HH:MM（24:00 为当天结束）`;
    if (endMin <= startMin) return `错误：第 ${i + 1} 段的结束须晚于开始；跨过午夜的分成两段`;
    next.push({ id: `said-${i}`, label: String(r.name ?? '').trim().slice(0, 40), startMin, endMin, kind: r.work === false ? 'away' : 'desk', strictPct: (5 / 6) * 100 });
  }
  const sorted = [...next].sort((a, b) => a.startMin - b.startMin);
  if (sorted.some((x, i) => i > 0 && x.startMin < sorted[i - 1]!.endMin)) return '错误：各段不能重叠';
  const done = normalisePaceSegments(sorted);
  setter(done);
  return `已更新作息：${done.map((s) => `${clock(s.startMin)}–${clock(s.endMin)} ${s.label}`).join('；')}`;
}
export function rhythmNote(segments: PaceSegment[], t: (key: string) => string): string {
  if (JSON.stringify(segments) === JSON.stringify(DEFAULT_PACE_SEGMENTS))
    return '用户的作息：尚未得知。他谈到时用 set_rhythm 记下，不为此专门盘问。';
  return `用户的作息（通常的一天，显示在「今天」页，变了用 set_rhythm 更新）：${segments.map((s) => `${clock(s.startMin)}–${clock(s.endMin)} ${paceSegmentLabel(s, t) || '未命名'}${s.kind === 'away' ? '（不工作）' : ''}`).join('；')}`;
}
