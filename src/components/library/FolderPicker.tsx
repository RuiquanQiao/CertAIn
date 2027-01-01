import { useEffect, useState } from 'react';
import { ArrowUp, BookOpen, FileText, Folder } from 'lucide-react';
import { browseFolder, type FolderList } from '@/lib/library/native';
import { canLink } from '@/lib/agent/linked';
import { useT } from '@/lib/i18n';
import { tip } from '@/components/ui/tip';
import { Modal } from '@/components/ui/Modal';
import { ICON } from '@/lib/iconSize';

const btn =
  'whitespace-nowrap rounded-md px-3 py-1.5 text-label font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40';

/** The app's own chooser. `library` picks a folder that holds a library;
 *  `place` picks where one should be put; `file` picks a document, `folder` any folder. */
export function FolderPicker({
  mode,
  start,
  onPick,
  onClose,
}: {
  mode: 'library' | 'place' | 'file' | 'folder';
  start: string;
  onPick: (dir: string) => void;
  onClose: () => void;
}) {
  const t = useT();
  const [list, setList] = useState<FolderList | null>(null);
  const [typed, setTyped] = useState(start);
  const [failed, setFailed] = useState(false);
  const go = async (path: string) => {
    try {
      const l = await browseFolder(path);
      setList(l);
      setTyped(l.path);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  };
  useEffect(() => {
    // The suggested folder may not exist yet: walk up to the first that does.
    void (async () => {
      let p = start;
      for (let i = 0; i < 40; i++) {
        try {
          const l = await browseFolder(p);
          setList(l);
          setTyped(l.path);
          return;
        } catch {
          p = p.replace(/[\\/][^\\/]*[\\/]?$/, '');
          if (/^[A-Za-z]:$/.test(p)) p += '\\';
          if (!/[\\/]/.test(p)) p = '';
        }
      }
    })();
  }, [start]);

  const [file, setFile] = useState('');
  useEffect(() => setFile(''), [list]);
  const ok = mode === 'file' ? !!file : mode === 'folder' ? !!list && canLink(list.path) : !!list?.path && (mode !== 'library' || list.library);
  return (
    <Modal open title={t(mode === 'file' ? 'linked.pick' : mode === 'folder' ? 'linked.pick.folder' : mode === 'library' ? 'library.pick.open' : 'library.pick.place')} onClose={onClose} widthClass="w-[520px]">
      <div className="flex flex-col gap-2 p-4" data-folder-picker>
        <div className="flex gap-1.5">
          <button
            onClick={() => list?.parent != null && void go(list.parent)}
            disabled={list?.parent == null}
            aria-label={t('library.pick.up')}
            {...tip(t('library.pick.up'))}
            className="flex w-8 shrink-0 items-center justify-center rounded-md border border-[var(--color-border)] text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] disabled:opacity-40"
          >
            <ArrowUp size={ICON.md} />
          </button>
          <input
            value={typed}
            spellCheck={false}
            aria-label={t('library.pick.path')}
            placeholder={t('library.pick.path')}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void go(typed.trim())}
            className="min-w-0 flex-1 rounded-md border border-[var(--color-border)] bg-[var(--color-bg)] px-2.5 py-1.5 text-label outline-none focus:border-[var(--color-accent)]"
          />
        </div>
        {failed && <div className="text-label text-[var(--color-danger,#ef4444)]">{t('library.pick.unreadable')}</div>}
        <div className="h-64 overflow-y-auto rounded-md border border-[var(--color-border)] p-1">
          {list?.folders.map((f) => (
            <button
              key={f.path}
              onClick={() => void go(f.path)}
              className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-label transition-colors hover:bg-[var(--color-bg-hover)]"
            >
              {f.library ? (
                <BookOpen size={ICON.md} className="shrink-0 text-[var(--color-accent)]" />
              ) : (
                <Folder size={ICON.md} className="shrink-0 text-[var(--color-fg-dim)]" />
              )}
              <span className="min-w-0 flex-1 truncate">{f.name}</span>
              {f.library && <span className="shrink-0 text-[var(--color-accent)]">{t('library.title')}</span>}
            </button>
          ))}
          {mode === 'file' && list?.files.map((f) => (
            <button
              key={f.path}
              data-file
              aria-pressed={file === f.path}
              onClick={() => setFile(f.path)}
              onDoubleClick={() => onPick(f.path)}
              className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-label transition-colors ${file === f.path ? 'bg-[var(--color-accent)]/15' : 'hover:bg-[var(--color-bg-hover)]'}`}
            >
              <FileText size={ICON.md} className="shrink-0 text-[var(--color-fg-dim)]" />
              <span className="min-w-0 flex-1 truncate">{f.name}</span>
            </button>
          ))}
          {list && list.folders.length === 0 && (mode !== 'file' || !list.files.length) && (
            <div className="px-2 py-6 text-center text-label text-[var(--color-fg-dim)]">{t(mode === 'file' ? 'linked.pick.none' : 'library.pick.none')}</div>
          )}
        </div>
        <div className="flex items-center justify-end gap-2 pt-1">
          {mode === 'file' && <span className="mr-auto min-w-0 text-label text-[var(--color-fg-dim)]">{t('linked.pick.kinds')}</span>}
          {mode === 'library' && list?.path && !list.library && (
            <span className="mr-auto text-label text-[var(--color-fg-dim)]">{t('library.pick.notLibrary')}</span>
          )}
          <button onClick={onClose} className={`${btn} text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)]`}>
            {t('common.cancel')}
          </button>
          <button
            disabled={!ok}
            onClick={() => onPick(mode === 'file' ? file : list!.path)}
            className={`${btn} bg-[var(--color-accent-fill)] text-[var(--color-on-accent)] hover:opacity-90`}
          >
            {t(mode === 'file' ? 'linked.add' : mode === 'folder' ? 'linked.pick.allow' : mode === 'library' ? 'library.open' : 'library.pick.use')}
          </button>
        </div>
      </div>
    </Modal>
  );
}
