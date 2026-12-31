import { useMemo, useState } from 'react';
import { addDays, format, startOfDay } from 'date-fns';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import clsx from 'clsx';
import type { Task, TimeBlock } from '@/types/domain';
import type { TaskTreeIndex } from '@/lib/taskTree';
import { clipBlocksToWindow, groupIntoSessions, windowGoalBreakdown, type SessionGoalGroup } from '@/lib/sessions';
import { projectOf } from '@/lib/projects';
import { useTaskTypes } from '@/hooks/useTaskTypes';
import { formatDurationMs } from '@/lib/duration';
import { useDateFmt, useT } from '@/lib/i18n';
import { ICON } from '@/lib/iconSize';
import { SessionTree } from '../ui/SessionTree';
import { tip } from '../ui/tip';

/** One day, and what its time went into: the same tree as a day's card in Time
 *  Blocks (docs/views/analytics.md A14), with the days before it a click away. */
export function DayBreakdown({ blocks, tasksById, index, now, dayStartMs, onSelectTask }: {
  blocks: TimeBlock[];
  tasksById: Map<string, Task>;
  index: TaskTreeIndex;
  now: number;
  dayStartMs: number;
  onSelectTask?: (id: string) => void;
}) {
  const t = useT();
  const { fmt } = useDateFmt();
  const { byId: typeById } = useTaskTypes();
  // The last day with anything on it: an empty today says nothing.
  const [back, setBack] = useState(() => {
    const last = Math.max(0, ...blocks.map((b) => (b.endedAt ?? now) - 1));
    return last ? Math.min(3650, Math.max(0, Math.round((dayStartMs - startOfDay(last).getTime()) / 86_400_000))) : 0;
  });
  const [by, setBy] = useState<'goal' | 'project'>('goal');
  const from = addDays(dayStartMs, -back).getTime();
  const to = addDays(from, 1).getTime();
  const clipped = useMemo(() => clipBlocksToWindow(blocks, from, to, now), [blocks, from, to, now]);
  const total = clipped.reduce((n, b) => n + ((b.endedAt ?? now) - b.startedAt), 0);
  const groups = useMemo<SessionGoalGroup[]>(() => {
    const colorOf = (task: Task) => typeById(task.type)?.color;
    if (by === 'goal') return windowGoalBreakdown({ blocks: clipped, startMs: from, endMs: to, tasksById, index, typeColorOf: colorOf, nowMs: now, deletedLabel: t('common.deletedTask') });
    const out = new Map<string, Map<string, number>>();
    for (const b of clipped) {
      const p = projectOf(b.taskId, tasksById, index) ?? '';
      const own = out.get(p) ?? new Map<string, number>();
      own.set(b.taskId, (own.get(b.taskId) ?? 0) + (b.endedAt ?? now) - b.startedAt);
      out.set(p, own);
    }
    const sum = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0);
    return [...out].sort((a, b) => Number(!a[0]) - Number(!b[0]) || sum(b[1]) - sum(a[1])).map(([p, own]) => ({
      goalId: `project:${p}`,
      title: p || t('project.none'),
      color: p ? 'var(--color-fg)' : 'var(--color-fg-dim)',
      totalMs: sum(own),
      tasks: [...own].sort((a, b) => b[1] - a[1]).map(([taskId, ms]) => {
        const task = tasksById.get(taskId);
        return { taskId, title: task?.title ?? t('common.deletedTask'), color: (task && colorOf(task)) || 'var(--color-fg-dim)', ms, depth: 0 };
      }),
    }));
  }, [by, clipped, from, to, tasksById, index, typeById, now, t]);
  const hasProjects = useMemo(() => [...tasksById.values()].some((x) => x.project), [tasksById]);
  const sittings = useMemo(() => groupIntoSessions(clipped, now).length, [clipped, now]);
  const arrow = 'flex h-7 w-7 items-center justify-center rounded text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)] disabled:opacity-30 disabled:hover:bg-transparent';
  return (
    <section data-day-breakdown className="space-y-2">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="look-title data-title">{t('analytics.block.dayBreakdown')}</h2>
        <div className="flex items-center">
          <button type="button" className={arrow} aria-label={t('analytics.day.prev')} {...tip(t('analytics.day.prev'))} onClick={() => setBack((n) => n + 1)}><ChevronLeft size={ICON.lg} /></button>
          <button type="button" className={arrow} aria-label={t('analytics.day.next')} {...tip(t('analytics.day.next'))} disabled={!back} onClick={() => setBack((n) => n - 1)}><ChevronRight size={ICON.lg} /></button>
        </div>
        {hasProjects && (
          <div role="radiogroup" aria-label={t('analytics.day.by')} className="ml-auto flex overflow-hidden rounded-md border border-[var(--color-border)]">
            {(['goal', 'project'] as const).map((k) => (
              <button key={k} type="button" role="radio" aria-checked={by === k} onClick={() => setBy(k)} className={clsx('px-2.5 py-1 text-label', by === k ? 'bg-[var(--color-accent)]/15 text-[var(--color-accent)]' : 'text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)]')}>
                {t(`analytics.day.by.${k}`)}
              </button>
            ))}
          </div>
        )}
      </header>
      <p className="text-label tabular-nums text-[var(--color-fg-dim)]">
        {fmt(from, 'fullDate')}
        {clipped.length > 0 && ` · ${format(Math.min(...clipped.map((b) => b.startedAt)), 'HH:mm')} – ${clipped.some((b) => b.endedAt === undefined) ? t('common.inProgress') : format(Math.max(...clipped.map((b) => b.endedAt!)), 'HH:mm')} · ${t('analytics.day.sum', { d: formatDurationMs(total), n: sittings })}`}
      </p>
      {groups.length ? (
        <SessionTree groups={groups} onSelectTask={onSelectTask && ((id) => { if (tasksById.has(id)) onSelectTask(id); })} className="data-card max-w-[44rem] p-3 text-body" />
      ) : (
        <p className="data-card p-3 text-body text-[var(--color-fg-dim)]">{t('analytics.day.none')}</p>
      )}
    </section>
  );
}
