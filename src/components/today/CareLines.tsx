import { useEffect, useState } from 'react';
import { CalendarClock, ChevronDown, Coffee, Sprout, X } from 'lucide-react';
import clsx from 'clsx';
import type { Task, TimeBlock } from '@/types/domain';
import type { TaskTreeIndex } from '@/lib/taskTree';
import { useT } from '@/lib/i18n';
import { ICON } from '@/lib/iconSize';
import { tip } from '../ui/tip';
import { changeProgress, endChange } from '@/lib/habits';
import { checkInAnswered, checkInShown, dismissPlan, saveChange, undoPlan, useCare } from '@/lib/care';
import { checkIn as pickCheckIn } from '@/lib/checkIn';
import { donePatch } from '@/lib/today';
import { store } from '@/db';

const QUIET = 'whitespace-nowrap rounded-md px-2 py-1 text-label text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]';

/** On the Today page: one small question after something was finished, the change being tried this week, and what was given a new date. */
export function CareLines({
  tasks, index, blocks, startHour, date, onChange, onSelect, onAskAgent,
}: {
  tasks: Task[];
  index: TaskTreeIndex;
  blocks: TimeBlock[];
  startHour: number;
  date: (ms: number, opts: Intl.DateTimeFormatOptions) => string;
  onChange: () => Promise<void> | void;
  onSelect: (id: string) => void;
  onAskAgent?: (text: string) => void;
}) {
  const t = useT();
  const { change, plan, checkIn } = useCare();
  const [open, setOpen] = useState(false);
  const c = change.current;
  const p = c && changeProgress(c, tasks, index, Date.now(), startHour);
  const byId = new Map(tasks.map((x) => [x.id, x] as const));
  const moves = plan?.moves.filter((m) => byId.has(m.taskId)) ?? [];
  const ask = checkIn && pickCheckIn({ tasks, index, blocks, state: checkIn, now: Date.now(), startHour });
  const freshId = ask?.fresh ? ask.task.id : undefined;
  useEffect(() => {
    if (freshId) void checkInShown(freshId);
  }, [freshId]);
  if (!c && !moves.length && !ask) return null;
  const md: Intl.DateTimeFormatOptions = { month: 'numeric', day: 'numeric' };
  return (
    <section className="mt-10 space-y-4 border-t border-[var(--color-border)] pt-5">
      {ask && (
        <div data-check-in className="flex items-start gap-3">
          <Coffee size={ICON.lg} className="mt-0.5 shrink-0 text-[var(--color-accent)]" />
          <div className="min-w-0 flex-1">
            <div className="text-label text-[var(--color-fg-dim)] [overflow-wrap:anywhere]">
              {ask.after ? t('checkIn.after', { x: ask.after.title }) : t('checkIn.stretch')}
            </div>
            <button onClick={() => onSelect(ask.task.id)} className="mt-0.5 text-left text-body [overflow-wrap:anywhere] hover:underline">
              {t('checkIn.ask', { x: ask.task.title })}
            </button>
            <div className="-ml-2 mt-1 flex flex-wrap">
              <button className={QUIET} onClick={() => void store.updateTask(ask.task.id, donePatch(ask.task, true, Date.now())).then(checkInAnswered).then(onChange)}>{t('checkIn.done')}</button>
              <button className={QUIET} onClick={() => void checkInAnswered()}>{t('checkIn.same')}</button>
              {onAskAgent && <button className={QUIET} onClick={() => void checkInAnswered().then(() => onAskAgent(t('checkIn.newsAsk', { x: ask.task.title })))}>{t('checkIn.news')}</button>}
            </div>
          </div>
        </div>
      )}
      {c && p && (
        <div data-change className="flex items-start gap-3">
          <Sprout size={ICON.lg} className="mt-0.5 shrink-0 text-[var(--color-accent)]" />
          <div className="min-w-0 flex-1">
            <div className="text-label text-[var(--color-fg-dim)]">
              {p.over ? t('change.over', { n: c.days }) : t('change.day', { a: p.day, b: c.days })}
            </div>
            <div className="mt-0.5 text-body [overflow-wrap:anywhere]">{c.action}</div>
            <div className="mt-0.5 text-caption tabular-nums text-[var(--color-fg-dim)]">{t('change.count', { a: p.done, b: p.perWeekBefore })}</div>
            {p.over && onAskAgent && (
              <button onClick={() => onAskAgent(t('change.reviewAsk'))} className={clsx(QUIET, '-ml-2 mt-1')}>
                {t('change.review')}
              </button>
            )}
          </div>
          <button
            onClick={() => void saveChange(endChange(change, 'drop', Date.now()))}
            aria-label={t('change.stop')}
            {...tip(t('change.stop'))}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
          >
            <X size={ICON.md} />
          </button>
        </div>
      )}
      {moves.length > 0 && (
        <div data-replanned className="flex items-start gap-3">
          <CalendarClock size={ICON.lg} className="mt-0.5 shrink-0 text-[var(--color-fg-dim)]" />
          <div className="min-w-0 flex-1">
            <button aria-expanded={open} onClick={() => setOpen((v) => !v)} className="flex items-center gap-1 text-left text-body">
              {t('replan.moved', { n: moves.length })}
              <ChevronDown size={ICON.md} className={clsx('shrink-0 text-[var(--color-fg-dim)] transition-transform', open && 'rotate-180')} />
            </button>
            {open && (
              <div className="mt-1 grid grid-cols-[minmax(0,1fr)_auto_auto] gap-x-3">
                {moves.map((m) => (
                  <button key={m.taskId} onClick={() => onSelect(m.taskId)} className="col-span-3 grid grid-cols-subgrid items-baseline rounded-md py-1 text-left hover:bg-[var(--color-bg-hover)]">
                    <span className="text-body [overflow-wrap:anywhere]">{byId.get(m.taskId)!.title}</span>
                    <span className="text-right text-caption tabular-nums text-[var(--color-fg-dim)]">{m.from !== undefined && date(m.from, md)}</span>
                    <span className="text-right text-caption tabular-nums">{date(m.to, md)}</span>
                  </button>
                ))}
              </div>
            )}
            <button onClick={() => void undoPlan().then(onChange)} className={clsx(QUIET, '-ml-2 mt-1')} {...tip(t('replan.undoTip'))} aria-label={t('replan.undo')}>
              {t('replan.undo')}
            </button>
          </div>
          <button
            onClick={() => void dismissPlan()}
            aria-label={t('replan.close')}
            {...tip(t('replan.close'))}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
          >
            <X size={ICON.md} />
          </button>
        </div>
      )}
    </section>
  );
}
