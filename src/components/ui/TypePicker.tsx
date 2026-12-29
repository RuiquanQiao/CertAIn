import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import clsx from 'clsx';
import type { TaskType } from '@/types/domain';
import { useT } from '@/lib/i18n';
import { useTaskTypes } from '@/hooks/useTaskTypes';
import { DropPanel } from '@/components/ui/DropPanel';
import { OptionTag } from '@/components/ui/OptionTag';

/** Small inline picker for Task.type. Options are user-editable (see the
 *  Type column header menu in TaskTableView). Click the current row to unset. */
export function TypePicker({
  value,
  onChange,
  size = 'sm',
}: {
  value: TaskType | undefined;
  onChange: (next: TaskType | undefined) => void | Promise<void>;
  size?: 'sm' | 'md';
}) {
  const t = useT();
  const { options, byId } = useTaskTypes();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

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

  const cur = byId(value);

  return (
    <div ref={rootRef} className={clsx('relative', size === 'sm' ? 'inline-block' : 'w-full')} data-stop-row-click>
      <button
        onClick={(e) => {
          e.stopPropagation();
          setOpen((o) => !o);
        }}
        className={clsx(
          'inline-flex items-center gap-1.5 border transition-colors hover:bg-[var(--color-bg-hover)]',
          open && 'bg-[var(--color-bg-hover)]',
          size === 'sm'
            ? ['rounded-md px-1.5 py-0.5 text-label hover:border-[var(--color-border)]', open ? 'border-[var(--color-border)]' : 'border-transparent']
            : 'min-h-[1.875rem] w-full rounded border-transparent px-2 text-left text-body',
        )}
      >
        {size === 'md' ? (
          cur ? (
            <OptionTag color={cur.color} label={cur.label || t('type.unset')} />
          ) : (
            <span className="text-[var(--color-fg-dim)]/75">{t('detail.empty')}</span>
          )
        ) : cur ? (
          <>
            <span
              className="h-1.5 w-1.5 rounded-full shrink-0"
              style={{ background: cur.color }}
            />
            <span style={{ color: cur.color }}>{cur.label || t('type.unset')}</span>
          </>
        ) : (
          <span className="text-[var(--color-fg-dim)]">{t('type.unset')}</span>
        )}
        {size === 'sm' && <ChevronDown size={11} className="text-[var(--color-fg-dim)]" />}
      </button>
      {open && (
        <DropPanel
          className="min-w-[8rem] rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-elev)] shadow-xl p-1"
          onClick={(e) => e.stopPropagation()}
        >
          {options.length === 0 && (
            <div className="px-2 py-1.5 text-label text-[var(--color-fg-dim)]">
              {t('type.unset')}
            </div>
          )}
          {options.map((s) => {
            const isCurrent = s.id === value;
            return (
              <button
                key={s.id}
                onClick={async () => {
                  setOpen(false);
                  // Clicking the current value clears it (toggle).
                  await onChange(isCurrent ? undefined : s.id);
                }}
                className={clsx(
                  'flex w-full items-center gap-2 px-2 py-1.5 rounded-md text-body transition-colors',
                  'hover:bg-[var(--color-bg-hover)]',
                  isCurrent && 'bg-[var(--color-bg-hover)]/70',
                )}
              >
                <span className="h-2 w-2 rounded-full" style={{ background: s.color }} />
                <span className="flex-1 text-left truncate" style={{ color: s.color }}>
                  {s.label}
                </span>
                {isCurrent && <Check size={13} className="text-[var(--color-accent)]" />}
              </button>
            );
          })}
        </DropPanel>
      )}
    </div>
  );
}
