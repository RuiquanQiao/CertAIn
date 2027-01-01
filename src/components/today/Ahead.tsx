import { useMemo, useRef, useState } from 'react';
import { useDraggable, useDroppable } from '@dnd-kit/core';
import { CalendarClock, Flag, Pin } from 'lucide-react';
import clsx from 'clsx';
import type { Task } from '@/types/domain';
import { isOutOfPlay } from '@/types/domain';
import type { DayShare, Outlook } from '@/lib/blueprint';
import { dateLocked } from '@/lib/lockedDates';
import { planDayOf } from '@/lib/today';
import { fromDayKey } from '@/lib/calendarDays';
import { spoken } from '@/lib/standing';
import { useAppPrefs } from '@/hooks/useAppPrefs';
import { useT } from '@/lib/i18n';
import { ICON } from '@/lib/iconSize';
import { tip } from '../ui/tip';
import { Popover } from '../ui/Popover';
import { dim, head } from '../desk/parts';
import { TimerCell } from '../TimerCell';
import { GoalMark, LoadBar } from './LoadBar';
import type { Timing } from './StartTimer';

const DAY_MS = 86_400_000;
/** The days to come that are laid out on the page; further off, the goals below. */
export const AHEAD_DAYS = 6;
const SHOWN = 5;
export const dayDrop = (day: number) => `day:${day}`;

export function useDayName(): (day: number, long?: true) => string {
  const { language } = useAppPrefs().prefs;
  // The month in letters in English: 4/1 is two different days.
  return (day, long) =>
    new Intl.DateTimeFormat(language === 'zh' ? 'zh-CN' : 'en-AU', { month: language === 'zh' ? 'numeric' : 'short', day: 'numeric', weekday: long ? 'long' : 'short' }).format(fromDayKey(day)).replace(',', '');
}

/** What the coming days would hold, worked out from the tasks each time. A card
 *  moved to another day stays there; the rest arranges itself around it. */
export function Ahead({ plan, tasks, goalTitle, color, timing, onPut, onSelect }: {
  color: (id: string) => string | undefined;
  timing: Timing;
  plan: Outlook;
  tasks: Task[];
  goalTitle: (id: string) => string | undefined;
  onPut: (id: string, day: number | null) => void;
  onSelect: (id: string) => void;
}) {
  const t = useT();
  const byId = useMemo(() => new Map(tasks.map((x) => [x.id, x] as const)), [tasks]);
  const due = useMemo(() => {
    const out = new Map<number, Task[]>();
    for (const x of tasks) {
      if (x.deadline === undefined || isOutOfPlay(x) || (x.auto?.deadline && !dateLocked(x))) continue;
      const d = planDayOf(x.deadline, 0);
      out.set(d, [...(out.get(d) ?? []), x]);
    }
    return out;
  }, [tasks]);
  const days = Array.from({ length: AHEAD_DAYS }, (_, i) => plan.day + (i + 1) * DAY_MS);
  return (
    <section data-ahead className="mt-10">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h2 className={head}>{t('ahead.title')}</h2>
        <p className={dim}>{t('ahead.note')}</p>
      </div>
      <div className="mt-3 grid grid-cols-1 divide-y divide-[var(--color-border)] border-y border-[var(--color-border)] @3xl:grid-cols-6 @3xl:divide-x @3xl:divide-y-0">
        {days.map((d) => (
          <DayColumn key={d} day={d} today={plan.day} before={new Set((plan.days.get(d - DAY_MS) ?? []).map((x) => x.id))} shares={(plan.days.get(d) ?? []).filter((x) => byId.has(x.id))} due={due.get(d) ?? []} ends={plan.ends} byId={byId} goalTitle={goalTitle} color={color} perDayMin={plan.perDayMin} timing={timing} onPut={onPut} onSelect={onSelect} />
        ))}
      </div>
    </section>
  );
}

function DayColumn({ day, today, before, shares, due, ends, byId, goalTitle, color, perDayMin, timing, onPut, onSelect }: {
  color: (id: string) => string | undefined;
  perDayMin: number;
  timing: Timing;
  day: number;
  today: number;
  /** What the day before holds. */
  before: ReadonlySet<string>;
  shares: DayShare[];
  due: Task[];
  ends: ReadonlyMap<string, number>;
  byId: ReadonlyMap<string, Task>;
  goalTitle: (id: string) => string | undefined;
  onPut: (id: string, day: number | null) => void;
  onSelect: (id: string) => void;
}) {
  const t = useT();
  const name = useDayName();
  const [all, setAll] = useState(false);
  const { setNodeRef, isOver } = useDroppable({ id: dayDrop(day) });
  const min = shares.reduce((n, x) => n + x.min, 0);
  return (
    <div ref={setNodeRef} data-ahead-day={day} className={clsx('flex min-w-0 gap-3 px-2 py-3 transition-colors @3xl:min-h-[11rem] @3xl:flex-col @3xl:gap-2', isOver && 'bg-[var(--color-accent)]/10')}>
      <div className="w-24 shrink-0 @3xl:w-auto">
        <div className="whitespace-nowrap text-label font-medium tabular-nums">{name(day)}</div>
        <div className="whitespace-nowrap text-caption tabular-nums text-[var(--color-fg-dim)]">{min >= 1 ? spoken(t, min) : t('ahead.free')}</div>
        <LoadBar shares={shares} perDayMin={perDayMin} color={color} label={min >= 1 ? spoken(t, min) : t('ahead.free')} className="mt-1.5 h-1.5" />
      </div>
      <div className="min-w-0 flex-1 space-y-1">
        {due.map((x) => {
          const late = Math.round(((ends.get(x.id) ?? day) - day) / DAY_MS);
          return (
            <button key={x.id} type="button" data-ahead-due onClick={() => onSelect(x.id)} className={clsx('flex w-full items-start gap-1.5 px-1.5 text-left text-caption hover:underline', late > 0 ? 'text-[var(--color-blocked-text)]' : 'text-[var(--color-doing)]')} {...tip(t('ahead.due', { x: x.title }))}>
              <Flag size={ICON.sm} className="mt-0.5 shrink-0" />
              <span className="min-w-0 [overflow-wrap:anywhere]"><span className="line-clamp-2">{x.title}</span>{late > 0 && <span className="block">{t('outcome.late', { n: late })}</span>}</span>
            </button>
          );
        })}
        {(all ? shares : shares.slice(0, SHOWN)).map((x) => (
          <Card key={x.id} share={x} day={day} today={today} task={byId.get(x.id)!} goal={goalTitle(x.id)} color={color(x.id)} more={!x.pinned && before.has(x.id)} timing={timing} onPut={onPut} onSelect={onSelect} />
        ))}
        {!all && shares.length > SHOWN && (
          <button type="button" onClick={() => setAll(true)} className="rounded px-1.5 py-0.5 text-caption text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]">
            {t('ahead.more', { n: shares.length - SHOWN })}
          </button>
        )}
      </div>
    </div>
  );
}

function Card({ share, day, today, task, goal, color, more, timing, onPut, onSelect }: {
  color?: string;
  timing: Timing;
  share: DayShare;
  /** Already on the day before: the same task going on, said in a line. */
  more?: boolean;
  day: number;
  today: number;
  task: Task;
  goal?: string;
  onPut: (id: string, day: number | null) => void;
  onSelect: (id: string) => void;
}) {
  const t = useT();
  const name = useDayName();
  // A task that takes several days is on each of them: the id says which.
  const { setNodeRef, listeners, isDragging } = useDraggable({ id: `ahead:${day}:${task.id}`, data: { taskId: task.id } });
  return (
    <div
      ref={setNodeRef}
      {...listeners}
      data-ahead-card={task.id}
      className={clsx('group relative cursor-grab rounded-md bg-[var(--color-bg-elev)] px-1.5 py-1 transition-colors hover:bg-[var(--color-bg-hover)]', isDragging && 'opacity-40')}
    >
      <button type="button" onClick={() => onSelect(task.id)} className="block w-full text-left" {...tip(task.title)}>
        <span className={clsx('text-label [overflow-wrap:anywhere]', more ? 'line-clamp-1 text-[var(--color-fg-dim)]' : 'line-clamp-2')}>{more ? t('ahead.goesOn', { x: task.title }) : task.title}</span>
        {goal && !more && <span className="flex min-w-0 items-center gap-1.5 text-caption text-[var(--color-fg-dim)]"><GoalMark color={color} /><span className="truncate">{goal}</span></span>}
        {share.wanted !== undefined && <span className="block text-caption text-[var(--color-doing)]">{t('ahead.waits', { d: name(share.wanted) })}</span>}
      </button>
      <div className="flex flex-wrap items-center">
        {/* In front, where it stands in one line down the column whatever follows it. */}
        <span className="-ml-1.5 mr-0.5 empty:hidden"><TimerCell taskId={task.id} isActive={timing.activeId === task.id} onStart={timing.onStart} onStop={timing.onStop} /></span>
        <span className="whitespace-nowrap text-caption tabular-nums text-[var(--color-fg-dim)]">{spoken(t, share.min)}</span>
        <span className="ml-auto flex items-center">
          {share.pinned && <Pin size={ICON.sm} className="text-[var(--color-accent)]" aria-label={t('ahead.pinned')} {...tip(t('ahead.pinned'))} />}
          <MoveTo taskId={task.id} from={day} today={today} pinned={!!share.pinned || share.wanted !== undefined} onPut={onPut} small />
        </span>
      </div>
    </div>
  );
}

/** Dragging, without dragging. */
export function MoveTo({ taskId, from, today, pinned, onPut, small }: { taskId: string; from: number; today: number; pinned?: boolean; onPut: (id: string, day: number | null) => void; small?: true }) {
  const t = useT();
  const name = useDayName();
  const [open, setOpen] = useState(false);
  const at = useRef<HTMLButtonElement | null>(null);
  const choose = (day: number | null) => {
    setOpen(false);
    onPut(taskId, day);
  };
  const row = 'flex w-full whitespace-nowrap rounded-md px-3 py-1.5 text-left text-label tabular-nums hover:bg-[var(--color-bg-hover)]';
  return (
    <>
      <button
        ref={at}
        type="button"
        aria-label={t('ahead.move')}
        aria-expanded={open}
        {...tip(t('ahead.move'))}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={() => setOpen((v) => !v)}
        className={clsx(
          'flex items-center justify-center rounded-md text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]',
          small ? 'h-6 w-6 opacity-0 focus-visible:opacity-100 group-hover:opacity-100 aria-expanded:opacity-100' : 'h-7 w-7',
        )}
      >
        <CalendarClock size={small ? ICON.sm : ICON.md} />
      </button>
      {open && (
        <Popover anchor={at.current} align="end" onClose={() => setOpen(false)} className="p-1" role="menu" data-move-to>
          {[0, 1, 2, 3, 4, 5, 6].map((i) => today + i * DAY_MS).filter((d) => d !== from).map((d) => (
            <button key={d} role="menuitem" type="button" className={row} onClick={() => choose(d)}>{d === today ? t('ahead.toToday') : name(d, true)}</button>
          ))}
          {pinned && <button role="menuitem" type="button" className={clsx(row, 'text-[var(--color-fg-dim)]')} onClick={() => choose(null)}>{t('ahead.release')}</button>}
        </Popover>
      )}
    </>
  );
}
