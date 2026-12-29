import type { TaskStatus } from '@/types/domain';
import { useTaskStatuses } from '@/hooks/useTaskStatuses';

export function StatusBadge({ status }: { status: TaskStatus }) {
  const { byId } = useTaskStatuses();
  // Deleted/unknown status → neutral dim dot rather than an empty gap.
  const color = byId(status)?.color ?? 'var(--color-fg-dim)';
  return (
    <span
      className="inline-block h-2 w-2 shrink-0 rounded-full"
      style={{ background: color }}
      aria-label={status}
    />
  );
}
