import { useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import { BookOpen, Check, FolderOpen } from 'lucide-react';
import { revealItemInDir } from '@tauri-apps/plugin-opener';
import { useT } from '@/lib/i18n';
import { localDateString } from '@/lib/calendarDays';
import { LibraryError, MANIFEST } from '@/lib/library/format';
import { freeFolder, folderName, hasFolders, joinPath, libraryParent } from '@/lib/library/native';
import {
  TimerRunningError, createLibrary, exportLibraryFile, importLibraryFile, openLibraryFolder, renameLibrary, switchLibrary,
} from '@/lib/library/manage';
import { exportTables } from '@/lib/library/tables';
import { activeLibrary, readRegistry } from '@/lib/library/registry';
import { setFolder, useSyncStatus } from '@/lib/library/sync';
import { FolderPicker } from './FolderPicker';
import { ICON } from '@/lib/iconSize';

const button =
  'whitespace-nowrap rounded-md border border-[var(--color-border)] px-3 py-1.5 text-label text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)] disabled:opacity-40';
const field =
  'min-w-0 rounded-md border border-[var(--color-border)] bg-[var(--color-bg)] px-2.5 py-1.5 text-label outline-none focus:border-[var(--color-accent)]';

function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

type Picking = 'open' | 'move' | 'createIn' | null;

/** Settings: every library in one list, and getting data in and out. */
export function LibrarySection() {
  const t = useT();
  const lib = activeLibrary();
  const status = useSyncStatus();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [picking, setPicking] = useState<Picking>(null);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [newParent, setNewParent] = useState('');
  const [keepSettings, setKeepSettings] = useState(true);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const folders = hasFolders();
  useEffect(() => {
    if (folders) void libraryParent(lib.dir).then(setNewParent);
  }, [folders, lib.dir]);

  const run = async (fn: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    setNote(null);
    try {
      await fn();
      setNote(done ?? null);
    } catch (e) {
      setNote(
        e instanceof TimerRunningError
          ? t('library.err.timer')
          : e instanceof LibraryError
            ? t(`library.err.${e.code}`)
            : t('library.err.other', { e: e instanceof Error ? e.message : String(e) }),
      );
    } finally {
      setBusy(false);
    }
  };
  const nameOf = (n: string) => n || t('library.defaultName');

  return (
    <div data-library-section className="space-y-3">
      <p className="text-label leading-snug text-[var(--color-fg-dim)]">{t('library.holds')}</p>
      <ul className="divide-y divide-[var(--color-border)] rounded-md border border-[var(--color-border)]" data-library-list>
        {readRegistry().list.map((l) => {
          const open = l.id === lib.id;
          return (
            <li key={l.id} aria-current={open || undefined} className={clsx('space-y-2 p-3', open && 'bg-[var(--color-bg-hover)]')}>
              <div className="flex items-start gap-2">
                <BookOpen size={ICON.md} className={clsx('mt-1 shrink-0', open ? 'text-[var(--color-accent)]' : 'text-[var(--color-fg-dim)]')} />
                <div className="min-w-0 flex-1 space-y-0.5">
                  {open ? (
                    <input
                      defaultValue={nameOf(l.name)}
                      aria-label={t('library.name')}
                      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                      onBlur={(e) => {
                        const v = e.target.value.trim();
                        if (!v) e.target.value = nameOf(l.name);
                        else if (v !== nameOf(l.name)) void run(() => renameLibrary(v));
                      }}
                      className="-mx-1 w-[calc(100%+0.5rem)] rounded bg-transparent px-1 text-body font-medium outline-none hover:bg-[var(--color-bg)] focus:bg-[var(--color-bg)]"
                    />
                  ) : (
                    <div className="break-words text-body font-medium">{nameOf(l.name)}</div>
                  )}
                  {folders && l.dir && (
                    <div className="break-all text-caption leading-snug text-[var(--color-fg-dim)]" data-library-dir>{l.dir}</div>
                  )}
                </div>
                {open && (
                  <div className="flex shrink-0 flex-col items-end gap-0.5">
                    <span className="flex items-center gap-1 text-label font-medium text-[var(--color-accent)]" data-library-in-use>
                      <Check size={ICON.sm} />
                      {t('library.inUse')}
                    </span>
                    {folders && l.dir && (
                      <span className="text-caption text-[var(--color-fg-dim)]" data-library-state={status.state}>
                        {t(`library.state.${status.state}`)}
                      </span>
                    )}
                  </div>
                )}
              </div>
              {(!open || (folders && l.dir)) && (
                <div className="flex flex-wrap gap-1.5 pl-6">
                  {!open && (
                    <button className={button} disabled={busy} onClick={() => void run(() => switchLibrary(l.id))}>
                      {t('library.open')}
                    </button>
                  )}
                  {folders && l.dir && (
                    <button className={button} onClick={() => void run(() => revealItemInDir(joinPath(l.dir!, MANIFEST)))}>
                      {t('library.reveal')}
                    </button>
                  )}
                  {open && folders && l.dir && (
                    <button className={button} disabled={busy} onClick={() => setPicking('move')}>
                      {t('library.move')}
                    </button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {creating ? (
        <form
          data-library-create
          className="space-y-2 rounded-md border border-[var(--color-border)] p-3"
          onSubmit={(e) => {
            e.preventDefault();
            const name = newName.trim();
            if (!name) return;
            void run(async () =>
              createLibrary({ name, keepSettings, dir: folders ? await freeFolder(newParent, name) : undefined }),
            );
          }}
        >
          <input
            autoFocus
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder={t('library.name')}
            aria-label={t('library.name')}
            className={clsx(field, 'w-full')}
          />
          {folders && (
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1 break-all text-caption leading-snug text-[var(--color-fg-dim)]">
                {t('library.willBeAt', { p: joinPath(newParent, folderName(newName.trim() || t('library.name'))) })}
              </div>
              <button type="button" className={button} onClick={() => setPicking('createIn')}>
                {t('library.move')}
              </button>
            </div>
          )}
          <button
            type="button"
            role="checkbox"
            aria-checked={keepSettings}
            onClick={() => setKeepSettings((v) => !v)}
            className="flex items-center gap-1.5 text-label text-[var(--color-fg-dim)]"
          >
            <span
              className={clsx(
                'flex h-3.5 w-3.5 items-center justify-center rounded border',
                keepSettings ? 'border-[var(--color-accent-fill)] bg-[var(--color-accent-fill)] text-[var(--color-on-accent)]' : 'border-[var(--color-border)]',
              )}
            >
              {keepSettings && <Check size={ICON.xs} strokeWidth={3} />}
            </span>
            {t('library.keepSettings')}
          </button>
          <p className="pl-5 text-caption leading-snug text-[var(--color-fg-dim)]">{t('library.keepSettingsHint')}</p>
          <div className="flex gap-1.5">
            <button
              type="submit"
              disabled={busy || !newName.trim()}
              className="rounded-md bg-[var(--color-accent-fill)] px-3 py-1.5 text-label font-medium text-[var(--color-on-accent)] transition-opacity hover:opacity-90 disabled:opacity-40"
            >
              {t('library.createAndOpen')}
            </button>
            <button type="button" className={button} onClick={() => setCreating(false)}>
              {t('common.cancel')}
            </button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          <button className={button} disabled={busy} onClick={() => setCreating(true)}>{t('library.create')}</button>
          {folders && (
            <button className={button} disabled={busy} onClick={() => setPicking('open')}>
              <FolderOpen size={ICON.sm} className="mr-1 inline" />
              {t('library.openFolder')}
            </button>
          )}
        </div>
      )}

      <div className="space-y-1.5">
        <div className="flex flex-wrap gap-1.5">
          <button
            className={button}
            disabled={busy}
            onClick={() =>
              void run(async () =>
                download(`${folderName(nameOf(lib.name))}-${localDateString()}.certain`, await exportLibraryFile(), 'application/json'),
              )
            }
          >
            {t('library.export')}
          </button>
          <button className={button} disabled={busy} onClick={() => fileRef.current?.click()}>{t('library.import')}</button>
          <button
            className={button}
            disabled={busy}
            onClick={() =>
              void run(async () => {
                for (const f of await exportTables(t)) download(`${folderName(nameOf(lib.name))}-${f.name}.csv`, f.csv, 'text/csv');
              })
            }
          >
            {t('library.exportTables')}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".certain"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void run(async () => importLibraryFile(await f.text()));
            }}
          />
        </div>
        <p className="text-caption leading-snug text-[var(--color-fg-dim)]">{t('library.exportHint')}</p>
        {note && <p role="alert" className="break-words text-label text-[var(--color-fg)]" data-library-note>{note}</p>}
      </div>

      {picking && (
        <FolderPicker
          mode={picking === 'open' ? 'library' : 'place'}
          start={picking === 'move' ? lib.dir! : newParent}
          onClose={() => setPicking(null)}
          onPick={(dir) => {
            const what = picking;
            setPicking(null);
            if (what === 'createIn') setNewParent(dir);
            else if (what === 'open') void run(() => openLibraryFolder(dir));
            else void run(async () => setFolder(await freeFolder(dir, nameOf(lib.name))), t('library.moved'));
          }}
        />
      )}
    </div>
  );
}
