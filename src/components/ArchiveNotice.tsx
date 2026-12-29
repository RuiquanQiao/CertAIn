import { useEffect } from 'react';
import { Undo2, X } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { tip } from '@/components/ui/tip';
import { ICON } from '@/lib/iconSize';

export interface ArchiveAction {
  ids: string[];
  archived: boolean;
  /** Distinguishes two actions in a row, so the timer restarts. */
  at: number;
}

/** What just left (or came back to) the plate, with the way back. */
export function ArchiveNotice({
  action,
  onUndo,
  onClose,
}: {
  action: ArchiveAction;
  onUndo: () => void;
  onClose: () => void;
}) {
  const t = useT();
  useEffect(() => {
    const id = window.setTimeout(onClose, 8000);
    return () => window.clearTimeout(id);
  }, [action.at, onClose]);
  return (
    <div
      role="status"
      data-archive-notice
      className="pointer-events-auto flex items-center gap-3 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-elev)] py-2 pl-3.5 pr-2 text-body shadow-2xl"
    >
      <span className="whitespace-nowrap">
        {t(action.archived ? 'archive.archivedN' : 'archive.restoredN', { n: action.ids.length })}
      </span>
      <button
        onClick={onUndo}
        className="flex items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-1 text-[var(--color-accent)] transition-colors hover:bg-[var(--color-bg-hover)]"
      >
        <Undo2 size={ICON.md} />
        {t('archive.undo')}
      </button>
      <button
        onClick={onClose}
        aria-label={t('archive.close')}
        {...tip(t('archive.close'))}
        className="rounded p-1.5 text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
      >
        <X size={ICON.md} />
      </button>
    </div>
  );
}
