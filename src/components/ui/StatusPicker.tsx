import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import clsx from 'clsx';
import type { TaskStatus } from '@/types/domain';
import { useTaskStatuses } from '@/hooks/useTaskStatuses';
import { DropPanel } from '@/components/ui/DropPanel';

export function StatusPicker({
  value,
  onChange,
  size = 'sm',
}: {
  value: TaskStatus;
  onChange: (next: TaskStatus) => void | Promise<void>;
  size?: 'sm' | 'md';
}) {
  const { options, byId } = useTaskStatuses();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // Fallback guards against a deleted/stale status id so it degrades to a
  // neutral dim label instead of crashing.
  const cur = byId(value);
  const curColor = cur?.color ?? 'var(--color-fg-dim)';
  const curLabel = cur?.label || value;

  return (
    <div ref={rootRef} className="relative inline-block" data-stop-row-click>
      <button
        onClick={(e) => {
          e.stopPropagation();
          setOpen((o) => !o);
        }}
        className={clsx(
          'inline-flex items-center gap-1.5 rounded-md border border-transparent transition-all',
          'hover:bg-[var(--color-bg-hover)] hover:border-[var(--color-border)]',
          open && 'bg-[var(--color-bg-hover)] border-[var(--color-border)]',
          size === 'sm' ? 'px-1.5 py-0.5 text-label' : 'px-2 py-1 text-body',
        )}
      >
        <span
          className="h-1.5 w-1.5 rounded-full shrink-0"
          style={{ background: curColor }}
        />
        <span>{curLabel}</span>
        <ChevronDown size={11} className="text-[var(--color-fg-dim)]" />
      </button>
      {open && (
        <DropPanel
          className="w-32 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-elev)] shadow-xl p-1"
          onClick={(e) => e.stopPropagation()}
        >
          {options.map((s) => {
            const isCurrent = s.id === value;
            return (
              <button
                key={s.id}
                onClick={async () => {
                  setOpen(false);
                  if (s.id !== value) await onChange(s.id);
                }}
                className={clsx(
                  'flex w-full items-center gap-2 px-2 py-1.5 rounded-md text-body transition-colors',
                  'hover:bg-[var(--color-bg-hover)]',
                  isCurrent && 'bg-[var(--color-bg-hover)]/70',
                )}
              >
                <span className="h-2 w-2 rounded-full shrink-0" style={{ background: s.color }} />
                <span className="flex-1 text-left truncate">{s.label}</span>
                {isCurrent && <Check size={13} className="text-[var(--color-accent)] shrink-0" />}
              </button>
            );
          })}
        </DropPanel>
      )}
    </div>
  );
}
