import { useState } from 'react';
import { X } from 'lucide-react';
import { linkFolder, useFolderOf } from '@/lib/goalFolders';
import { FolderPicker } from '@/components/library/FolderPicker';
import { tip } from '@/components/ui/tip';
import { useT } from '@/lib/i18n';
import { ICON } from '@/lib/iconSize';

/** The folder a goal's work is in, for the assistant to see how it is going. */
export function GoalFolder({ taskId }: { taskId: string }) {
  const t = useT();
  const dir = useFolderOf(taskId);
  const [picking, setPicking] = useState(false);
  return (
    <>
      <button
        type="button"
        data-goal-folder
        onClick={() => setPicking(true)}
        {...tip(t('folder.tip'))}
        className="min-h-[1.875rem] min-w-0 flex-1 rounded px-2 py-1 text-left [overflow-wrap:anywhere] hover:bg-[var(--color-bg-hover)]"
      >
        {dir ?? <span className="text-[var(--color-fg-dim)]/75">{t('detail.empty')}</span>}
      </button>
      {dir && (
        <button
          type="button"
          onClick={() => linkFolder(taskId, undefined)}
          {...tip(t('folder.unlink'))}
          className="flex h-[1.875rem] w-[1.875rem] shrink-0 items-center justify-center rounded text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
        >
          <X size={ICON.sm} />
        </button>
      )}
      {picking && (
        <FolderPicker
          mode="work"
          start={dir ?? ''}
          onClose={() => setPicking(false)}
          onPick={(d) => {
            linkFolder(taskId, d);
            setPicking(false);
          }}
        />
      )}
    </>
  );
}
