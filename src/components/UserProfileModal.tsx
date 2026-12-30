import { useEffect, useMemo, useState } from 'react';
import clsx from 'clsx';
import { Loader2, Minus, Undo2, Sparkles, Target, TrendingDown, TrendingUp } from 'lucide-react';
import type { Task, TimeBlock } from '@/types/domain';
import type { TaskTreeIndex } from '@/lib/taskTree';
import {
  biasPctDelta,
  buildEstimationProfile,
  fractionPct,
  type BiasStats,
  type TrendSignal,
} from '@/lib/estimateStats';
import { useT } from '@/lib/i18n';
import { formatDurationMs } from '@/lib/duration';
import { useAgentMemory } from '@/hooks/useAgentMemory';
import { aiProvider } from '@/lib/ai';
import { aiErrorText } from '@/lib/ai/errors';
import { useAiSource } from '@/lib/ai/source';
import { consolidateMemory, withFact } from '@/lib/agent/memory';
import { loadLearned, unlearn, useLearned } from '@/lib/agent/learn';
import { localDateString } from '@/lib/calendarDays';
import { Modal } from './ui/Modal';
import { tip } from '@/components/ui/tip';
import { ICON } from '@/lib/iconSize';

export function UserProfileModal({ open, onClose, children }: { open: boolean; onClose: () => void; children: React.ReactNode }) {
  const t = useT();
  return (
    <Modal open={open} title={t('profile.title')} onClose={onClose} widthClass="w-[560px]">
      <div className="px-5 py-4">{children}</div>
    </Modal>
  );
}

/** What the assistant knows of the user, and what their records show: a tab of
 *  its page, or the dialog above. */
export function UserProfile({
  tasks,
  blocks,
  index,
  ownElapsedByTaskId,
}: {
  tasks: Task[];
  blocks: TimeBlock[];
  index: TaskTreeIndex;
  ownElapsedByTaskId: Map<string, number>;
}) {
  const t = useT();
  const { memory, setMemory } = useAgentMemory();
  const [consolidating, setConsolidating] = useState(false);
  const [cleaned, setCleaned] = useState<string | null>(null);
  const [consolidateError, setConsolidateError] = useState<string | null>(null);
  useAiSource();
  const canConsolidate = aiProvider.isAvailable() && memory.trim().length > 0;

  const runConsolidate = async () => {
    if (consolidating) return;
    setConsolidateError(null);
    setCleaned(null);
    setConsolidating(true);
    try {
      setCleaned(await consolidateMemory(aiProvider, memory));
    } catch (e) {
      setConsolidateError(aiErrorText(t, e));
    } finally {
      setConsolidating(false);
    }
  };

  const profile = useMemo(
    () => buildEstimationProfile({ allTasks: tasks, index, ownElapsedByTaskId }),
    [tasks, index, ownElapsedByTaskId],
  );

  const completedCount = tasks.filter((task) => task.status === 'done').length;
  const doingCount = tasks.filter((task) => task.status === 'doing').length;
  const todoCount = tasks.filter((task) => task.status === 'todo').length;
  const onholdCount = tasks.filter((task) => task.status === 'onhold').length;

  const totalSessionCount = blocks.length;
  const peakHourList = useMemo(() => describePeakHours(blocks), [blocks]);

  return (
      <div data-user-profile className="space-y-5">
        {/* Long-term memory — editable; the AI agent appends durable facts
            here and reads it every turn; its changes are listed below. */}
        <div>
          <div className="mb-2 flex items-center justify-between">
            <Heading>{t('profile.memory')}</Heading>
            {canConsolidate && (
              <button
                onClick={runConsolidate}
                disabled={consolidating}
                className="-mt-1 flex items-center gap-1 rounded-md border border-[var(--color-accent)]/40 px-1.5 py-0.5 text-caption text-[var(--color-accent)] hover:bg-[var(--color-accent)]/10 disabled:opacity-50"
                {...tip(t('profile.memoryConsolidateHint'))}
              >
                {consolidating ? <Loader2 size={ICON.sm} className="animate-spin" /> : <Sparkles size={ICON.sm} />}
                {t('profile.memoryConsolidate')}
              </button>
            )}
          </div>
          <textarea
            value={memory}
            onChange={(e) => setMemory(e.target.value)}
            placeholder={t('profile.memoryPlaceholder')}
            rows={6}
            className="block w-full resize-none rounded-lg [field-sizing:content] min-h-36 border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-body leading-relaxed outline-none focus:border-[var(--color-accent)] placeholder:text-[var(--color-fg-dim)]"
          />
          <div className="mt-1 text-micro text-[var(--color-fg-dim)]">{t('profile.memoryHint')}</div>
          {consolidateError && (
            <div className="mt-1 text-micro text-[var(--color-blocked-text)]">{consolidateError}</div>
          )}
          {cleaned !== null && (
            <div className="mt-2 rounded-lg border border-[var(--color-accent)]/40 bg-[var(--color-accent)]/5 p-2.5">
              <div className="mb-1 text-micro text-[var(--color-fg-dim)]">
                {t('profile.memoryCleanedPreview')}
              </div>
              <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words text-label leading-relaxed">
                {cleaned}
              </pre>
              <div className="mt-2 flex items-center justify-end gap-2">
                <button
                  onClick={() => setCleaned(null)}
                  className="rounded-md px-2 py-1 text-label text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
                >
                  {t('profile.memoryDiscard')}
                </button>
                <button
                  onClick={() => {
                    setMemory(cleaned);
                    setCleaned(null);
                  }}
                  className="rounded-md bg-[var(--color-accent-fill)] px-2.5 py-1 text-label font-medium text-[var(--color-on-accent)] hover:opacity-90"
                >
                  {t('profile.memoryApplyCleaned')}
                </button>
              </div>
            </div>
          )}
        </div>

        <LearnedList memory={memory} />

        {/* Headline counts */}
        <div className="grid grid-cols-3 gap-3">
          <Stat
            label={t('profile.totalFocus')}
            value={formatDurationMs(profile.totalElapsedMs)}
            sub={t('profile.totalFocusSub', { n: totalSessionCount })}
          />
          <Stat
            label={t('profile.totalTasks')}
            value={String(tasks.length)}
            sub={t('profile.totalTasksSub', { done: completedCount, doing: doingCount })}
          />
          <Stat
            label={t('profile.todoBlocked')}
            value={`${todoCount} / ${onholdCount}`}
            sub={t('profile.todoBlockedSub')}
          />
        </div>

        {/* Estimation profile */}
        <div>
          <Heading>{t('profile.skill')}</Heading>
          {profile.lifetime.sampleCount === 0 ? (
            <EmptyHint>{t('profile.emptySkill')}</EmptyHint>
          ) : (
            <div className="space-y-3">
              <BiasRow label={t('profile.allHistory')} stats={profile.lifetime} />
              {profile.recent.sampleCount > 0 &&
                profile.recent.sampleCount < profile.lifetime.sampleCount && (
                  <BiasRow
                    label={t('profile.recentN', { n: profile.recent.sampleCount })}
                    stats={profile.recent}
                  />
                )}
              {profile.trendSignal && <TrendBadge signal={profile.trendSignal} />}
            </div>
          )}
        </div>

        {/* Activity rhythm */}
        <div>
          <Heading>{t('profile.rhythm')}</Heading>
          {totalSessionCount === 0 ? (
            <EmptyHint>{t('profile.emptyRhythm')}</EmptyHint>
          ) : (
            <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2.5 text-body">
              {peakHourList ? t('profile.peakHours', { list: peakHourList }) : t('profile.notEnoughData')}
            </div>
          )}
        </div>
      </div>
  );
}

// — pieces ——————————————————————————————————————————————————————————

function Heading({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="mb-2 text-heading font-medium">
      {children}
    </h2>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2.5">
      <div className="text-micro text-[var(--color-fg-dim)]">{label}</div>
      <div className="mt-0.5 text-title font-semibold tabular-nums">{value}</div>
      {sub && <div className="text-micro text-[var(--color-fg-dim)] mt-0.5">{sub}</div>}
    </div>
  );
}

const SHOWN = 5;
/** What the assistant has changed in the memory by itself, on whose words. */
function LearnedList({ memory }: { memory: string }) {
  const t = useT();
  const log = useLearned();
  const [all, setAll] = useState(false);
  useEffect(() => void loadLearned().catch(() => {}), []);
  if (!log.length) return null;
  return (
    <div data-learned>
      <Heading>{t('profile.learned')}</Heading>
      <ul className="divide-y divide-[var(--color-border)] rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)]">
        {(all ? log : log.slice(0, SHOWN)).map((x) => (
          <li key={x.id} className="flex items-start gap-3 px-3 py-2">
            <div className="min-w-0 flex-1 break-words text-label leading-relaxed">
              {x.was && <div className="text-[var(--color-fg-dim)] line-through">{x.was}</div>}
              {x.now && <div>{x.now}</div>}
              <div className="mt-0.5 text-caption text-[var(--color-fg-dim)]">
                {[t(`profile.learned.${!x.was ? 'new' : x.now ? 'changed' : 'gone'}`), x.section, localDateString(x.at)].filter(Boolean).join(' · ')}
                {x.said && <div>{t('profile.learned.said', { said: x.said })}</div>}
              </div>
            </div>
            {/* Not when it has been rewritten since. */}
            {withFact(memory, { was: x.now, now: x.was, section: x.section }) !== null && (
              <button
                type="button"
                onClick={() => void unlearn(x.id)}
                className="shrink-0 rounded-md p-1 text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
                {...tip(t('profile.learned.undo'))}
              >
                <Undo2 size={ICON.md} />
              </button>
            )}
          </li>
        ))}
      </ul>
      {!all && log.length > SHOWN && (
        <button type="button" onClick={() => setAll(true)} className="mt-1.5 rounded-md px-2 py-1 text-label text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]">
          {t('profile.learned.all', { n: log.length })}
        </button>
      )}
    </div>
  );
}

function EmptyHint({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-dashed border-[var(--color-border)] px-3 py-2.5 text-label text-[var(--color-fg-dim)]">
      {children}
    </div>
  );
}

function BiasRow({ label, stats }: { label: string; stats: BiasStats }) {
  const t = useT();
  const dev = Math.abs(stats.avgRatio - 1);
  const direction =
    stats.avgRatio > 1.05
      ? t('profile.bias.underestimate')
      : stats.avgRatio < 0.95
        ? t('profile.bias.overestimate')
        : t('profile.bias.unbiased');
  const directionColor =
    dev < 0.1
      ? 'text-[var(--color-done)]'
      : dev < 0.3
        ? 'text-[var(--color-doing)]'
        : 'text-[var(--color-blocked-text)]';

  return (
    <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2.5">
      <div className="flex items-center justify-between mb-2">
        <div className="text-label text-[var(--color-fg-dim)]">
          {label} · {t('profile.samples', { n: stats.sampleCount })}
        </div>
        <div className={clsx('text-label font-medium', directionColor)}>
          {biasPctDelta(stats.avgRatio)} {direction}
        </div>
      </div>
      {/* Bias bar: -100% on the left, 0 in middle, +100% on the right */}
      <div className="relative h-1.5 rounded-full bg-[var(--color-bg-hover)] overflow-hidden">
        <div className="absolute left-1/2 top-0 bottom-0 w-px bg-[var(--color-fg-dim)]/30" />
        <div
          className="absolute top-0 bottom-0 bg-[var(--color-accent)] rounded-full"
          style={{
            left: stats.avgRatio >= 1 ? '50%' : `${50 - clamp01(1 - stats.avgRatio) * 50}%`,
            width: `${clamp01(Math.abs(stats.avgRatio - 1)) * 50}%`,
          }}
        />
      </div>
      <div className="mt-2 flex items-baseline justify-between text-caption text-[var(--color-fg-dim)]">
        <span>
          {t('profile.overrunRate')}{' '}
          <span className="text-[var(--color-fg)] font-medium tabular-nums">
            {fractionPct(stats.overrunRate)}
          </span>
        </span>
        {stats.avgOverrunMagnitude > 0 && (
          <span>{t('profile.overrunMag', { pct: fractionPct(stats.avgOverrunMagnitude) })}</span>
        )}
      </div>
    </div>
  );
}

function TrendBadge({ signal }: { signal: TrendSignal }) {
  const t = useT();
  const text = t(`profile.trend.${signal.kind}`, {
    n: signal.recentCount,
    lb: signal.lifetimeBiasPct,
    rb: signal.recentBiasPct,
    lo: signal.lifetimeOverrunPct,
    ro: signal.recentOverrunPct,
  });
  const icon =
    signal.kind === 'improved' ? (
      <TrendingUp size={ICON.md} className="text-[var(--color-done)]" />
    ) : signal.kind === 'worsened' ? (
      <TrendingDown size={ICON.md} className="text-[var(--color-blocked)]" />
    ) : (
      <Minus size={ICON.md} className="text-[var(--color-fg-dim)]" />
    );
  return (
    <div className="flex items-start gap-2 rounded-lg bg-[var(--color-accent)]/8 border border-[var(--color-accent)]/25 px-3 py-2 text-label leading-snug">
      <Target size={ICON.md} className="text-[var(--color-accent)] shrink-0 mt-0.5" />
      <div className="flex-1">{text}</div>
      <div className="shrink-0 mt-0.5">{icon}</div>
    </div>
  );
}

// — utilities ——————————————————————————————————————————————————————

function clamp01(n: number): number {
  return Math.min(1, Math.max(0, n));
}

/**
 * Summarize "peak hours": find the hour-of-day windows where the user
 * accumulated the most total time. Returns a comma-joined list of windows,
 * or null when there isn't enough tracked time. The caller wraps it with i18n.
 */
function describePeakHours(blocks: TimeBlock[]): string | null {
  const buckets = new Array<number>(24).fill(0);
  const now = Date.now();
  for (const b of blocks) {
    const start = b.startedAt;
    const end = b.endedAt ?? now;
    // Distribute duration across hour buckets it spans
    let cursor = start;
    while (cursor < end) {
      const dt = new Date(cursor);
      const hour = dt.getHours();
      const nextHour = new Date(dt);
      nextHour.setMinutes(60, 0, 0);
      const chunkEnd = Math.min(end, nextHour.getTime());
      buckets[hour]! += chunkEnd - cursor;
      cursor = chunkEnd;
    }
  }
  const total = buckets.reduce((a, b) => a + b, 0);
  if (total <= 0) return null;

  // Find top 3 hours
  const ranked = buckets
    .map((ms, hour) => ({ hour, ms }))
    .filter((x) => x.ms > 0)
    .sort((a, b) => b.ms - a.ms);
  const top = ranked.slice(0, 3);
  const pieces = top.map(
    ({ hour, ms }) =>
      `${String(hour).padStart(2, '0')}:00–${String(hour + 1).padStart(2, '0')}:00 (${formatDurationMs(ms)})`,
  );
  return pieces.join('，');
}
