import type { TaskScope } from '@/lib/taskScope';
import { useT } from '@/lib/i18n';

/** Says so whenever the planning views are not showing the usual thing:
 *  archived tasks are on screen, or everything is archived and the view is
 *  empty for that reason. Otherwise it is not there at all, so someone who
 *  never archives never meets the idea (V6). */
export function ScopeBar({
  scope,
  counts,
  onChange,
}: {
  scope: TaskScope;
  counts: Record<TaskScope, number>;
  onChange: (s: TaskScope) => void;
}) {
  const t = useT();
  const archive = scope === 'archive';
  if (!archive && !(counts.current === 0 && counts.archive > 0)) return null;
  return (
    <div
      role="status"
      data-scope-bar
      className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-[var(--color-border)] bg-[var(--color-bg-elev)] px-4 py-1.5 text-label text-[var(--color-fg-dim)]"
    >
      <span>{t(archive ? 'scope.viewing' : 'scope.allArchived', { n: counts.archive })}</span>
      <button
        onClick={() => onChange(archive ? 'current' : 'archive')}
        className="rounded-md px-2 py-0.5 font-medium text-[var(--color-accent)] transition-colors hover:bg-[var(--color-bg-hover)]"
      >
        {t(archive ? 'scope.back' : 'scope.show')}
      </button>
    </div>
  );
}
