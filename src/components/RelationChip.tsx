import clsx from 'clsx';
import { X } from 'lucide-react';
import type { Task } from '@/types/domain';
import { useT } from '@/lib/i18n';
import { StatusBadge } from './StatusBadge';
import { tip } from '@/components/ui/tip';
import { ICON } from '@/lib/iconSize';

export function RelationChip({
  task,
  variant = 'cell',
  onSelect,
  onUnlink,
}: {
  task: Task;
  variant?: 'cell' | 'property';
  onSelect?: (id: string) => void;
  onUnlink?: () => void;
}) {
  const t = useT();
  if (variant === 'property') {
    return (
      <span
        className={clsx(
          'group/chip flex min-h-[1.875rem] w-full min-w-0 items-center gap-2 rounded border border-transparent px-2 text-body transition-colors hover:bg-[var(--color-bg-hover)]',
          task.status === 'done' && 'text-[var(--color-fg-dim)]',
        )}
      >
        <StatusBadge status={task.status} />
        <button
          onClick={() => onSelect?.(task.id)}
          className="min-w-0 truncate text-left underline decoration-[var(--color-border)] underline-offset-4 hover:decoration-current"
        >
          {task.title}
        </button>
        {onUnlink && (
          <button
            onClick={onUnlink}
            className="ml-auto hidden shrink-0 rounded p-1 hit text-[var(--color-fg-dim)] hover:text-[var(--color-blocked)] group-focus-within/chip:block group-hover/chip:block"
            {...tip(t('relation.unlink'))}
          >
            <X size={ICON.md} />
          </button>
        )}
      </span>
    );
  }
  return (
    <span
      className={clsx(
        'group/chip inline-flex items-center gap-1 max-w-full pl-1.5 pr-1 py-0.5 rounded',
        'bg-[var(--color-bg)] border border-[var(--color-border)]',
        'text-label hover:border-[var(--color-accent)]/60',
        task.status === 'done' && 'opacity-60',
      )}
    >
      <StatusBadge status={task.status} />
      <button
        onClick={(e) => {
          e.stopPropagation();
          onSelect?.(task.id);
        }}
        className="truncate max-w-[140px] hover:text-[var(--color-accent)]"
        {...tip(task.title)}
      >
        {task.title}
      </button>
      {onUnlink && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            onUnlink();
          }}
          className="hit text-[var(--color-fg-dim)] hover:text-[var(--color-blocked)] opacity-0 group-hover/chip:opacity-100 transition-opacity"
          {...tip(t('relation.unlink'))}
        >
          <X size={ICON.sm} />
        </button>
      )}
    </span>
  );
}
