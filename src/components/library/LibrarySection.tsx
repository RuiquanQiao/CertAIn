import { useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import { BookOpen, Check, ChevronDown, FileDown, FileInput, FolderInput, FolderOpen, MoreHorizontal, Pencil, Plus, Sheet } from 'lucide-react';
import { revealItemInDir } from '@tauri-apps/plugin-opener';
import { useT } from '@/lib/i18n';
import { localDateString } from '@/lib/calendarDays';
import { LibraryError, MANIFEST } from '@/lib/library/format';
import { freeFolder, folderName, hasFolders, joinPath, libraryParent } from '@/lib/library/native';
import {
  TimerRunningError, createLibrary, exportLibraryFile, importLibraryFile, openLibraryFolder, renameLibrary, switchLibrary,
} from '@/lib/library/manage';
import { exportTables } from '@/lib/library/tables';
import { activeLibrary, readRegistry, type LibraryEntry } from '@/lib/library/registry';
import { setFolder, useSyncStatus } from '@/lib/library/sync';
import { ContextMenu, type ContextMenuEntry } from '@/components/ui/ContextMenu';
import { tip } from '@/components/ui/tip';
import { FolderPicker } from './FolderPicker';
import { commitsDaily, libraryRepo, setCommitsDaily, type LibraryRepo } from '@/lib/library/git';
import { Switch } from '../ui/Switch';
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

/** Under the button that opened it. */
const below = (e: React.MouseEvent<HTMLElement>) => {
  const r = e.currentTarget.getBoundingClientRect();
  return { x: r.left, y: r.bottom + 4 };
};

/** The open library's history in git, when its folder lies in a repository. */
function GitRow() {
  const t = useT();
  const status = useSyncStatus();
  const [repo, setRepo] = useState<LibraryRepo | null>(null);
  const [on, setOn] = useState(false);
  useEffect(() => {
    void libraryRepo().then((r) => {
      setRepo(r);
      setOn(!!r && commitsDaily(r));
    });
  }, [status.state]);
  if (!repo) return null;
  return (
    <div data-library-git className="flex pt-2 items-center justify-between gap-6">
      <div className="min-w-0">
        <div className="text-body font-medium">{t('library.git')}</div>
        <p className="mt-0.5 text-label text-[var(--color-fg-dim)]">{t('library.git.hint')}</p>
        <p className="mt-0.5 text-caption text-[var(--color-fg-dim)]">
          {repo.last ? t('library.git.last', { d: localDateString(repo.last * 1000) }) : t('library.git.never')}
          {repo.ahead && ` · ${t('library.git.owed')}`}
        </p>
      </div>
      <Switch
        on={on}
        label={t('library.git')}
        onChange={(v) => {
          setCommitsDaily(v);
          setOn(v);
        }}
      />
    </div>
  );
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
  /** The open menu: a library's own, or the one for adding a library. */
  const [menu, setMenu] = useState<{ x: number; y: number; of: LibraryEntry | 'add' } | null>(null);
  const nameRef = useRef<HTMLInputElement | null>(null);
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
  /** Everything done now and then with one library. What needs its content in
   *  the app (renaming, moving, exporting) is offered for the one in use. */
  const libraryMenu = (l: LibraryEntry): ContextMenuEntry[] => {
    const inFolder = folders && l.dir !== undefined;
    const reveal = { key: 'reveal', label: t('library.reveal'), icon: FolderOpen, onSelect: () => void run(() => revealItemInDir(joinPath(l.dir!, MANIFEST))) };
    if (l.id !== lib.id) return inFolder ? [reveal] : [];
    const file = `${folderName(nameOf(l.name))}-`;
    return [
      { key: 'rename', label: t('library.rename'), icon: Pencil, onSelect: () => { nameRef.current?.focus(); nameRef.current?.select(); } },
      ...(inFolder ? [reveal, { key: 'move', label: t('library.move'), icon: FolderInput, onSelect: () => setPicking('move') }] : []),
      { key: 's', separator: true },
      {
        key: 'export', label: t('library.export'), icon: FileDown,
        onSelect: () => void run(async () => download(`${file}${localDateString()}.certain`, await exportLibraryFile(), 'application/json')),
      },
      {
        key: 'tables', label: t('library.exportTables'), icon: Sheet,
        onSelect: () => void run(async () => {
          for (const f of await exportTables(t)) download(`${file}${f.name}.csv`, f.csv, 'text/csv');
        }),
      },
    ];
  };

  return (
    <div data-library-section className="space-y-3">
      <p className="text-label leading-snug text-[var(--color-fg-dim)]">{t('library.holds')}</p>
      <ul className="divide-y divide-[var(--color-border)] rounded-md border border-[var(--color-border)]" data-library-list>
        {readRegistry().list.map((l) => {
          const open = l.id === lib.id;
          return (
            <li key={l.id} aria-current={open || undefined} className={clsx('py-2.5 pl-3 pr-2', open && 'bg-[var(--color-bg-hover)]')}>
              <div className="flex items-center gap-2">
                <BookOpen size={ICON.md} className={clsx('shrink-0', open ? 'text-[var(--color-accent)]' : 'text-[var(--color-fg-dim)]')} />
                <div className="min-w-0 flex-1 space-y-0.5">
                  {open ? (
                    <input
                      ref={nameRef}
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
                    <span className="flex items-center gap-1 text-label font-medium" data-library-in-use>
                      <Check size={ICON.sm} className="text-[var(--color-accent)]" />
                      {t('library.inUse')}
                    </span>
                    {folders && l.dir && (
                      <span className="text-caption text-[var(--color-fg-dim)]" data-library-state={status.state}>
                        {t(`library.state.${status.state}`)}
                      </span>
                    )}
                  </div>
                )}
                {!open && (
                  <button className={button} disabled={busy} onClick={() => void run(() => switchLibrary(l.id))}>
                    {t('library.open')}
                  </button>
                )}
                {(open || (folders && l.dir)) && (
                  <button
                    aria-haspopup="menu"
                    data-library-more
                    onClick={(e) => setMenu({ ...below(e), of: l })}
                    className="shrink-0 rounded-md p-1.5 text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-border)] hover:text-[var(--color-fg)]"
                    {...tip(t('library.more'))}
                  >
                    <MoreHorizontal size={ICON.lg} />
                  </button>
                )}
              </div>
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
          <button className={clsx(button, 'inline-flex items-center gap-1.5')} disabled={busy} onClick={() => setCreating(true)}>
            <Plus size={ICON.sm} />
            {t('library.create')}
          </button>
          <button
            className={clsx(button, 'inline-flex items-center gap-1.5')}
            disabled={busy}
            aria-haspopup={folders ? 'menu' : undefined}
            onClick={(e) => (folders ? setMenu({ ...below(e), of: 'add' }) : fileRef.current?.click())}
          >
            {t(folders ? 'library.add' : 'library.import')}
            {folders && <ChevronDown size={ICON.sm} />}
          </button>
        </div>
      )}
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
      {note && <p role="alert" className="break-words text-label text-[var(--color-fg)]" data-library-note>{note}</p>}

      <GitRow />

      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          entries={
            menu.of === 'add'
              ? [
                  { key: 'folder', label: t('library.openFolder'), icon: FolderOpen, onSelect: () => setPicking('open') },
                  { key: 'file', label: t('library.import'), icon: FileInput, onSelect: () => fileRef.current?.click() },
                ]
              : libraryMenu(menu.of)
          }
        />
      )}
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
