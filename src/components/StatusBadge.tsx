import type { TaskStatus } from '@/types/domain';
import { useTaskStatuses } from '@/hooks/useTaskStatuses';
import { Dot } from '@/components/ui/Dot';

/** A task's state. `size` in `em` grows with the title it stands beside. */
export function StatusBadge({ status, size }: { status: TaskStatus; size?: string }) {
  const { byId } = useTaskStatuses();
  // Deleted/unknown status → neutral dim dot rather than an empty gap.
  return <Dot color={byId(status)?.color ?? 'var(--color-fg-dim)'} size={size} label={status} />;
}
