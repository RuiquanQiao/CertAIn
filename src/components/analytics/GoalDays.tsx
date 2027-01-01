import { useMemo, useState } from 'react';
import { Check, ChevronLeft, ChevronRight } from 'lucide-react';
import clsx from 'clsx';
import type { Task, TimeBlock } from '@/types/domain';
import type { TaskTreeIndex } from '@/lib/taskTree';
import { goalDays, type DayOnGoal } from '@/lib/goalDays';
import { planDayOf } from '@/lib/today';
import { formatDurationMin } from '@/lib/duration';
import { useAppPrefs } from '@/hooks/useAppPrefs';
import { useT } from '@/lib/i18n';
import { ICON } from '@/lib/iconSize';
import { useDayName } from '../today/Ahead';
import { tip } from '../ui/tip';

const DAY_MS = 86_400_000;
const DAYS = 7;
const SHOWN = 4;

/** Seven days, goal by goal: what was finished and what was worked on
 *  (docs/views/analytics.md A16). */
export function GoalDays({ tasks, index, blocks, now, onSelectTask }: { tasks: Task[]; index: TaskTreeIndex; blocks: TimeBlock[]; now: number; onSelectTask?: (id: string) => void }) {
  const t = useT();
  const name = useDayName();
  const { dayStartHour } = useAppPrefs().prefs;
  const [back, setBack] = useState(0);
  const today = planDayOf(now, dayStartHour);
  const to = today - back * DAYS * DAY_MS;
  const from = to - (DAYS - 1) * DAY_MS;
  const rows = useMemo(() => goalDays({ tasks, index, blocks, from, to, startHour: dayStartHour, now }), [tasks, index, blocks, from, to, dayStartHour, now]);
  const days = Array.from({ length: DAYS }, (_, i) => from + i * DAY_MS);
  const arrow = 'flex h-7 w-7 items-center justify-center rounded text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)] disabled:opacity-30 disabled:hover:bg-transparent';
  return (
    <section data-goal-days className="space-y-2">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="look-title data-title">{t('analytics.block.goalDays')}</h2>
        <div className="flex items-center">
          <button type="button" className={arrow} aria-label={t('analytics.goalDays.prev')} {...tip(t('analytics.goalDays.prev'))} onClick={() => setBack((n) => n + 1)}><ChevronLeft size={ICON.lg} /></button>
          <button type="button" className={arrow} aria-label={t('analytics.goalDays.next')} {...tip(t('analytics.goalDays.next'))} disabled={!back} onClick={() => setBack((n) => n - 1)}><ChevronRight size={ICON.lg} /></button>
        </div>
        <span className="text-label tabular-nums text-[var(--color-fg-dim)]">{name(from)} – {name(to)}</span>
      </header>
      {rows.length === 0 ? <p className="data-card p-3 text-body text-[var(--color-fg-dim)]">{t('analytics.goalDays.none')}</p> : (
        <div className="space-y-5">
          {rows.map((r) => (
            <div key={r.goal?.id ?? 'none'} data-goal-row={r.goal?.id ?? ''}>
              {r.goal
                ? <button type="button" onClick={() => onSelectTask?.(r.goal!.id)} className="block max-w-full text-left text-body font-medium [overflow-wrap:anywhere] hover:underline">{r.goal.title}</button>
                : <div className="text-body font-medium text-[var(--color-fg-dim)]">{t('analytics.goalDays.alone')}</div>}
              <div className="mt-1.5 grid grid-cols-1 border-y border-[var(--color-border)] @3xl:grid-cols-7 @3xl:divide-x @3xl:divide-[var(--color-border)]">
                {days.map((d) => <Cell key={d} day={d} name={name(d)} today={d === today} c={r.days.get(d)} onSelectTask={onSelectTask} />)}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function Cell({ day, name, today, c, onSelectTask }: { day: number; name: string; today: boolean; c?: DayOnGoal; onSelectTask?: (id: string) => void }) {
  const t = useT();
  const [all, setAll] = useState(false);
  const lines = c ? [...c.done.map((task) => ({ task, min: undefined })), ...c.worked] : [];
  return (
    // One below the other, the days nothing happened on only take up room.
    <div data-goal-day={day} className={clsx('min-w-0 gap-3 px-2 py-2', c ? 'flex @3xl:block' : 'hidden @3xl:block')}>
      <div className={clsx('w-24 shrink-0 whitespace-nowrap text-caption tabular-nums @3xl:w-auto', today ? 'font-medium text-[var(--color-fg)]' : 'text-[var(--color-fg-dim)]')}>{name}</div>
      <div className="min-w-0 flex-1 space-y-1 @3xl:mt-1">
        {(all ? lines : lines.slice(0, SHOWN)).map(({ task, min }) => (
          <button key={task.id} type="button" onClick={() => onSelectTask?.(task.id)} className="flex w-full items-start gap-1 text-left text-label hover:underline" {...tip(task.title)}>
            {/* The mark has its column, so that every title starts at the same place. */}
            <span className="mt-1 flex w-3.5 shrink-0 justify-center">{min === undefined && <Check size={ICON.sm} strokeWidth={3} aria-label={t('analytics.goalDays.done')} className="text-[var(--color-done)]" />}</span>
            <span className="min-w-0 [overflow-wrap:anywhere]">
              <span className="line-clamp-2">{task.title}</span>
              {min !== undefined && <span className="block whitespace-nowrap text-caption tabular-nums text-[var(--color-fg-dim)]">{formatDurationMin(Math.round(min))}</span>}
            </span>
          </button>
        ))}
        {!all && lines.length > SHOWN && <button type="button" onClick={() => setAll(true)} className="text-caption text-[var(--color-fg-dim)] hover:text-[var(--color-fg)]">{t('ahead.more', { n: lines.length - SHOWN })}</button>}
      </div>
    </div>
  );
}
