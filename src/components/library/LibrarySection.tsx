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

/** Settings: the library in use, the others, and getting data in and out. */
export function LibrarySection() {
  const t = useT();
  const lib = activeLibrary();
  const others = readRegistry().list.filter((l) => l.id !== lib.id);
  const status = useSyncStatus();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [picking, setPicking] = useState<Picking>(null);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [newParent, setNewParent] = useState('');
  const [keepTypes, setKeepTypes] = useState(true);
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
      <div className="space-y-2 rounded-md border border-[var(--color-border)] p-3">
        <div className="flex items-center gap-2">
          <BookOpen size={ICON.md} className="shrink-0 text-[var(--color-accent)]" />
          <input
            defaultValue={nameOf(lib.name)}
            aria-label={t('library.name')}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            onBlur={(e) => {
              const v = e.target.value.trim();
              if (!v) e.target.value = nameOf(lib.name);
              else if (v !== nameOf(lib.name)) void run(() => renameLibrary(v));
            }}
            className="min-w-0 flex-1 rounded bg-transparent px-1 text-body font-medium outline-none hover:bg-[var(--color-bg-hover)] focus:bg-[var(--color-bg-hover)]"
          />
          {folders && lib.dir && (
            <span className="shrink-0 text-caption text-[var(--color-fg-dim)]" data-library-state={status.state}>
              {t(`library.state.${status.state}`)}
            </span>
          )}
        </div>
        {folders && lib.dir && (
          <>
            <div className="break-all text-caption leading-snug text-[var(--color-fg-dim)]" data-library-dir>{lib.dir}</div>
            <div className="flex flex-wrap gap-1.5">
              <button className={button} onClick={() => void run(() => revealItemInDir(joinPath(lib.dir!, MANIFEST)))}>
                {t('library.reveal')}
              </button>
              <button className={button} disabled={busy} onClick={() => setPicking('move')}>
                {t('library.move')}
              </button>
            </div>
          </>
        )}
      </div>

      {others.length > 0 && (
        <div className="space-y-1">
          <div className="text-caption text-[var(--color-fg-dim)]">{t('library.others')}</div>
          {others.map((l) => (
            <div key={l.id} className="flex items-center gap-2 rounded-md border border-[var(--color-border)] px-3 py-1.5">
              <div className="min-w-0 flex-1">
                <div className="truncate text-label">{nameOf(l.name)}</div>
                {l.dir && <div className="truncate text-caption text-[var(--color-fg-dim)]">{l.dir}</div>}
              </div>
              <button className={button} disabled={busy} onClick={() => void run(() => switchLibrary(l.id))}>
                {t('library.open')}
              </button>
            </div>
          ))}
        </div>
      )}

      {creating ? (
        <form
          data-library-create
          className="space-y-2 rounded-md border border-[var(--color-border)] p-3"
          onSubmit={(e) => {
            e.preventDefault();
            const name = newName.trim();
            if (!name) return;
            void run(async () =>
              createLibrary({ name, keepTypes, dir: folders ? await freeFolder(newParent, name) : undefined }),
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
            aria-checked={keepTypes}
            onClick={() => setKeepTypes((v) => !v)}
            className="flex items-center gap-1.5 text-label text-[var(--color-fg-dim)]"
          >
            <span
              className={clsx(
                'flex h-3.5 w-3.5 items-center justify-center rounded border',
                keepTypes ? 'border-[var(--color-accent-fill)] bg-[var(--color-accent-fill)] text-[var(--color-on-accent)]' : 'border-[var(--color-border)]',
              )}
            >
              {keepTypes && <Check size={ICON.xs} strokeWidth={3} />}
            </span>
            {t('library.keepTypes')}
          </button>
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
