import { useEffect, useMemo, useRef, useState } from 'react';
import {
  addMonths,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isSameDay,
  isSameMonth,
  isToday,
  startOfMonth,
  startOfWeek,
  subMonths,
} from 'date-fns';
import { Calendar as CalendarIcon, ChevronLeft, ChevronRight, X } from 'lucide-react';
import clsx from 'clsx';
import { useDateFmt, useT } from '@/lib/i18n';
import { useAppPrefs } from '@/hooks/useAppPrefs';
import { rotateWeekdays } from '@/lib/weekStart';
import { tip } from './tip';
import { DropPanel } from '@/components/ui/DropPanel';
import { ICON } from '@/lib/iconSize';

export function DateTimePicker({
  value,
  onChange,
  placeholder,
  endValue,
  size = 'sm',
  showTime = true,
  allowClear = true,
}: {
  /** Unix ms timestamp, or undefined when unset. */
  value: number | undefined;
  onChange: (next: number | undefined) => void | Promise<void>;
  placeholder?: string;
  /** Optional derived end time (e.g. start + estimate) — shown next to start in the trigger label. */
  endValue?: number | undefined;
  size?: 'sm' | 'md';
  /** Date-only mode when false: hide the time stepper, drop the HH:mm from the
   *  trigger label, and commit at local midnight. Defaults to true so existing
   *  callers are unchanged. */
  showTime?: boolean;
  /** Whether the value can be cleared to undefined (trigger X + footer button).
   *  Defaults to true; pass false when the field is required (e.g. day-focus). */
  allowClear?: boolean;
}) {
  const t = useT();
  const { fmt } = useDateFmt();
  const { prefs } = useAppPrefs();
  const weekStartsOn = prefs.weekStartsOn;
  // Header labels are stored Sunday-first in i18n (matches date-fns' 0..6
  // indexing); rotate them so column 0 corresponds to the user's chosen
  // start day. The grid below uses the same rotation via `startOfWeek`.
  const weekdays = rotateWeekdays(t('datepicker.weekdays').split(','), weekStartsOn);
  const resolvedPlaceholder = placeholder ?? t('common.setTime');
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const [month, setMonth] = useState<Date>(() => (value ? new Date(value) : new Date()));

  // Keep the working time-of-day in local state while the popover is open
  const initialHour = value !== undefined ? new Date(value).getHours() : 9;
  const initialMin = value !== undefined ? new Date(value).getMinutes() : 0;
  const [hour, setHour] = useState(initialHour);
  const [minute, setMinute] = useState(initialMin);

  useEffect(() => {
    if (open) {
      if (value !== undefined) {
        setMonth(new Date(value));
        setHour(new Date(value).getHours());
        setMinute(new Date(value).getMinutes());
      } else {
        setMonth(new Date());
        setHour(9);
        setMinute(0);
      }
    }
  }, [open, value]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault(); // this menu only, not the panel around it
      setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const days = useMemo(() => {
    const start = startOfWeek(startOfMonth(month), { weekStartsOn });
    const end = endOfWeek(endOfMonth(month), { weekStartsOn });
    return eachDayOfInterval({ start, end });
  }, [month, weekStartsOn]);

  const commit = async (date: Date) => {
    const next = new Date(date);
    next.setHours(showTime ? hour : 0, showTime ? minute : 0, 0, 0);
    await onChange(next.getTime());
    setOpen(false);
  };

  const commitToday = async () => {
    const next = new Date();
    next.setHours(showTime ? hour : 0, showTime ? minute : 0, 0, 0);
    await onChange(next.getTime());
    setOpen(false);
  };

  const clear = async () => {
    await onChange(undefined);
    setOpen(false);
  };

  // Live update when user edits hour/minute fields directly
  const updateTime = async (h: number, m: number) => {
    setHour(h);
    setMinute(m);
    if (value !== undefined) {
      const d = new Date(value);
      d.setHours(h, m, 0, 0);
      await onChange(d.getTime());
    }
  };

  const triggerLabel =
    value === undefined
      ? resolvedPlaceholder
      : !showTime
        ? format(value, 'yyyy/MM/dd')
        : sameDayMs(value, endValue)
          ? `${format(value, 'M/d HH:mm')} → ${format(endValue!, 'HH:mm')}`
          : endValue
            ? `${format(value, 'M/d HH:mm')} → ${format(endValue, 'M/d HH:mm')}`
            : format(value, 'M/d HH:mm');

  return (
    <div ref={rootRef} className="relative inline-block w-full" data-stop-row-click>
      <button
        onClick={(e) => {
          e.stopPropagation();
          setOpen((o) => !o);
        }}
        className={clsx(
          'group inline-flex w-full items-center gap-1.5 border text-left transition-colors hover:bg-[var(--color-bg-hover)]',
          open && 'bg-[var(--color-bg-hover)]',
          size === 'sm'
            ? ['rounded-md px-1.5 py-0.5 text-label hover:border-[var(--color-border)]', open ? 'border-[var(--color-border)]' : 'border-transparent']
            : 'min-h-[1.875rem] rounded border-transparent px-2 text-body tabular-nums',
          value === undefined ? 'text-[var(--color-fg-dim)]/75' : 'text-[var(--color-fg)]',
        )}
      >
        {size === 'sm' && <CalendarIcon size={ICON.sm} className="text-[var(--color-fg-dim)] shrink-0" />}
        <span className="truncate flex-1">{triggerLabel}</span>
        {allowClear && value !== undefined && (
          <span
            role="button"
            tabIndex={0}
            onClick={(e) => {
              e.stopPropagation();
              void clear();
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                e.stopPropagation();
                void clear();
              }
            }}
            className="hit text-[var(--color-fg-dim)] hover:text-[var(--color-blocked)] opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
            {...tip(t('datepicker.clearTime'))}
          >
            <X size={size === 'sm' ? ICON.sm : ICON.md} />
          </span>
        )}
      </button>
      {open && (
        <DropPanel
          className="w-72 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-elev)] shadow-xl p-3"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Month header */}
          <div className="flex items-center justify-between mb-2">
            <button
              onClick={() => setMonth(subMonths(month, 1))}
              aria-label={t('common.earlier')}
              className="p-1 rounded hover:bg-[var(--color-bg-hover)] text-[var(--color-fg-dim)]"
            >
              <ChevronLeft size={ICON.md} />
            </button>
            <div className="text-body font-medium">{fmt(month, 'yearMonth')}</div>
            <button
              onClick={() => setMonth(addMonths(month, 1))}
              aria-label={t('common.later')}
              className="p-1 rounded hover:bg-[var(--color-bg-hover)] text-[var(--color-fg-dim)]"
            >
              <ChevronRight size={ICON.md} />
            </button>
          </div>
          {/* Weekday header */}
          <div className="grid grid-cols-7 gap-0.5 mb-1">
            {weekdays.map((w) => (
              <div
                key={w}
                className="text-center text-micro text-[var(--color-fg-dim)] py-0.5"
              >
                {w}
              </div>
            ))}
          </div>
          {/* Date grid */}
          <div className="grid grid-cols-7 gap-0.5">
            {days.map((d) => {
              const inMonth = isSameMonth(d, month);
              const today = isToday(d);
              const selected = value !== undefined && isSameDay(d, value);
              return (
                <button
                  key={d.toISOString()}
                  onClick={() => commit(d)}
                  className={clsx(
                    'h-7 rounded-md text-label transition-colors',
                    selected
                      ? 'bg-[var(--color-accent-fill)] text-[var(--color-on-accent)] font-semibold'
                      : today
                        ? 'border border-[var(--color-accent)]/60 text-[var(--color-fg)] hover:bg-[var(--color-bg-hover)]'
                        : inMonth
                          ? 'text-[var(--color-fg)] hover:bg-[var(--color-bg-hover)]'
                          : 'text-[var(--color-fg-dim)]/40 hover:bg-[var(--color-bg-hover)]',
                  )}
                >
                  {format(d, 'd')}
                </button>
              );
            })}
          </div>
          {/* Footer: time stepper (only when showTime), then Today / Clear.
           *  In date-only mode the row collapses to just the action buttons. */}
          <div className="mt-3 flex items-center gap-2">
            {showTime && (
              <>
                <span className="text-label text-[var(--color-fg-dim)]">{t('datepicker.time')}</span>
                <div className="flex items-center gap-1 rounded-md border border-[var(--color-border)] bg-[var(--color-bg)] px-2 py-1">
                  <NumStepper
                    value={hour}
                    min={0}
                    max={23}
                    onChange={(n) => updateTime(n, minute)}
                    width={20}
                  />
                  <span className="text-[var(--color-fg-dim)]">:</span>
                  <NumStepper
                    value={minute}
                    min={0}
                    max={59}
                    step={5}
                    onChange={(n) => updateTime(hour, n)}
                    width={20}
                  />
                </div>
              </>
            )}
            <button
              onClick={commitToday}
              className="ml-auto text-label px-2 py-1 rounded-md hover:bg-[var(--color-bg-hover)] text-[var(--color-fg-dim)] hover:text-[var(--color-fg)]"
            >
              {t('common.today')}
            </button>
            {allowClear && (
              <button
                onClick={clear}
                className="text-label px-2 py-1 rounded-md hover:bg-[var(--color-bg-hover)] text-[var(--color-fg-dim)] hover:text-[var(--color-blocked)]"
              >
                {t('common.clear')}
              </button>
            )}
          </div>
        </DropPanel>
      )}
    </div>
  );
}

function NumStepper({
  value,
  min,
  max,
  step = 1,
  onChange,
  width,
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (next: number) => void | Promise<void>;
  width: number;
}) {
  return (
    <input
      type="text"
      inputMode="numeric"
      value={String(value).padStart(2, '0')}
      onChange={(e) => {
        const raw = e.target.value.replace(/\D/g, '');
        if (!raw) return;
        const n = Math.max(min, Math.min(max, parseInt(raw, 10)));
        if (Number.isFinite(n)) void onChange(n);
      }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          void onChange(Math.min(max, value + step));
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          void onChange(Math.max(min, value - step));
        }
      }}
      onWheel={(e) => {
        if (document.activeElement !== e.currentTarget) return;
        e.preventDefault();
        const dir = e.deltaY < 0 ? 1 : -1;
        void onChange(Math.max(min, Math.min(max, value + dir * step)));
      }}
      className="bg-transparent outline-none text-body text-center tabular-nums"
      style={{ width }}
    />
  );
}

function sameDayMs(a: number | undefined, b: number | undefined): boolean {
  if (a === undefined || b === undefined) return false;
  return isSameDay(a, b);
}
