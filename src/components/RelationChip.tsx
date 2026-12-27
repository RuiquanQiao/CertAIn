import clsx from 'clsx';
import { X } from 'lucide-react';
import type { Task } from '@/types/domain';
import { useT } from '@/lib/i18n';
import { StatusBadge } from './StatusBadge';
import { tip } from '@/components/ui/tip';

export function RelationChip({
  task,
  onSelect,
  onUnlink,
}: {
  task: Task;
  onSelect?: (id: string) => void;
  onUnlink?: () => void;
}) {
  const t = useT();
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
          className="text-[var(--color-fg-dim)] hover:text-[var(--color-blocked)] opacity-0 group-hover/chip:opacity-100 transition-opacity"
          {...tip(t('relation.unlink'))}
        >
          <X size={11} />
        </button>
      )}
    </span>
  );
}
