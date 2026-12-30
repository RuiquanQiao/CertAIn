import { useRef, useState } from 'react';
import { CalendarPlus } from 'lucide-react';
import type { Task } from '@/types/domain';
import { CALENDARS, calendarUrl } from '@/lib/calendarLink';
import { ICON } from '@/lib/iconSize';
import { useT } from '@/lib/i18n';
import { openExternal } from '@/lib/openExternal';
import { Popover } from './ui/Popover';
import { tip } from './ui/tip';

/** Beside a task's date: puts it on the calendar the user already looks at. */
export function AddToCalendar({ task }: { task: Task }) {
  const t = useT();
  const at = useRef<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        ref={at}
        onClick={() => setOpen((v) => !v)}
        aria-label={t('calendar.add')}
        aria-haspopup="menu"
        aria-expanded={open}
        {...tip(t('calendar.add'))}
        className="inline-flex h-[1.875rem] w-[1.875rem] shrink-0 items-center justify-center rounded text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
      >
        <CalendarPlus size={ICON.lg} />
      </button>
      {open && (
        <Popover anchor={at.current} align="end" onClose={() => setOpen(false)} role="menu" aria-label={t('calendar.add')} className="w-64 p-1">
          {CALENDARS.map((c) => (
            <button
              key={c}
              role="menuitem"
              autoFocus={c === CALENDARS[0]}
              onClick={() => {
                setOpen(false);
                void openExternal(calendarUrl(c, task)!);
              }}
              className="rounded-lg px-3 py-2 text-left text-body outline-none hover:bg-[var(--color-bg-hover)] focus-visible:bg-[var(--color-bg-hover)]"
            >
              {t(`calendar.${c}`)}
            </button>
          ))}
          <p className="px-3 pb-2 pt-1 text-caption text-[var(--color-fg-dim)]">{t('calendar.note')}</p>
        </Popover>
      )}
    </>
  );
}
