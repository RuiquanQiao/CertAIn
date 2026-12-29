import { TriangleAlert } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { resolveConflict, saveNow, useSyncStatus } from '@/lib/library/sync';
import { ICON } from '@/lib/iconSize';

/** Shown only when the library's folder could not be brought up to date. */
export function LibraryNotice() {
  const t = useT();
  const s = useSyncStatus();
  if (s.state !== 'conflict' && s.state !== 'error') return null;
  const b =
    'rounded-md border border-[var(--color-border)] px-2.5 py-1 font-medium transition-colors hover:bg-[var(--color-bg-hover)]';
  return (
    <div
      role="alert"
      data-library-notice={s.state}
      className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[var(--color-border)] bg-[var(--color-bg-elev)] px-4 py-2 text-label"
    >
      <TriangleAlert size={ICON.md} className="shrink-0 text-[#f59e0b]" />
      <span className="min-w-0 flex-1 basis-64 break-words">
        {s.state === 'conflict' ? t('library.conflict') : t('library.saveFailed', { e: s.detail ?? '' })}
      </span>
      {s.state === 'conflict' ? (
        <>
          <button className={b} onClick={() => void resolveConflict('app')}>{t('library.conflict.app')}</button>
          <button className={b} onClick={() => void resolveConflict('folder')}>{t('library.conflict.folder')}</button>
        </>
      ) : (
        <button className={b} onClick={() => void saveNow()}>{t('library.retry')}</button>
      )}
    </div>
  );
}
