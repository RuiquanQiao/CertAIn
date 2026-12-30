import clsx from 'clsx';
import { format, isSameYear } from 'date-fns';
import { useDateFmt, useT } from '@/lib/i18n';
import { fromDayKey } from '@/lib/calendarDays';
import type { Task } from '@/types/domain';

export const act =
  'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)] disabled:opacity-40 disabled:hover:bg-transparent';
export const button =
  'inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--color-border)] px-3 text-label transition-colors hover:bg-[var(--color-bg-hover)] disabled:opacity-40';
export const dim = 'text-label text-[var(--color-fg-dim)]';
export const head = 'look-title text-heading';

export function Day({ at, time }: { at: number; time?: true }) {
  const t = useT();
  const { locale } = useDateFmt();
  return <span className="tabular-nums">{format(at, t(isSameYear(at, Date.now()) ? 'chat.fmt.day' : 'chat.fmt.year'), { locale })}{time && ` ${format(at, 'HH:mm')}`}</span>;
}
/** The year is only written where it could be mistaken. */
const NEAR = 180 * 86_400_000;
/** The same for a calendar day key. */
export function useDayText(): (day: number) => string {
  const t = useT();
  const { locale } = useDateFmt();
  return (day) => {
    const at = fromDayKey(day);
    return format(at, t(Math.abs(at - Date.now()) < NEAR ? 'chat.fmt.day' : 'chat.fmt.year'), { locale });
  };
}

export function TaskLink({ id, tasks, onSelectTask, big }: { big?: true; id: string; tasks: Task[]; onSelectTask?: (id: string) => void }) {
  const task = tasks.find((x) => x.id === id);
  if (!task) return null;
  return (
    <button type="button" onClick={() => onSelectTask?.(id)} className={clsx('min-w-0 max-w-full truncate text-left hover:underline', big ? 'block text-body font-medium' : 'text-label text-[var(--color-accent)]')}>
      {task.title}
    </button>
  );
}
