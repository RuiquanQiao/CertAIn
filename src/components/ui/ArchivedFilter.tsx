import { Archive } from 'lucide-react';
import clsx from 'clsx';
import { useT } from '@/lib/i18n';
import { ICON } from '@/lib/iconSize';

/** The archive row of a filter panel. Like every other chip there: on = show
 *  only these. */
export function ArchivedFilter({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  const t = useT();
  return (
    <>
      <div className="px-3 pb-1 pt-2 text-micro text-[var(--color-fg-dim)]">
        {t('scope.filter')}
      </div>
      <div className="px-3 pb-1">
        <button
          data-filter-archived
          aria-pressed={on}
          onClick={onToggle}
          className={clsx(
            'flex items-center gap-1 rounded-full border px-2 py-0.5 text-label transition-colors',
            on
              ? 'border-[var(--color-accent)] bg-[var(--color-accent)]/10 text-[var(--color-fg)]'
              : 'border-[var(--color-border)] text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)]',
          )}
        >
          <Archive size={ICON.sm} />
          {t('archive.state')}
        </button>
      </div>
    </>
  );
}
