import { useEffect, useState } from 'react';
import { Check, ChevronDown, Copy, FileText, Folder, FolderPlus, Link2, Loader2, Unlink } from 'lucide-react';
import clsx from 'clsx';
import { allowWork, link, loadLinked, noteWhat, reachable, unlink, useLinked, type Linked } from '@/lib/agent/linked';
import { inboxPath } from '@/lib/agent/inbox';
import { hasFolders, libraryHome } from '@/lib/library/native';
import { useT } from '@/lib/i18n';
import { ICON } from '@/lib/iconSize';
import { useWork } from '@/lib/agent/work';
import { Switch } from '../ui/Switch';
import { FolderPicker } from '../library/FolderPicker';
import { tip } from '../ui/tip';
import { Day, act, button, dim, head } from './parts';

/** Where the assistant may look on this computer, and everything it has read
 *  there (docs/ai-agent.md 4.5). */
export function Places() {
  const t = useT();
  const all = useLinked();
  const [pick, setPick] = useState<{ mode: 'file' | 'folder'; start: string } | null>(null);
  useEffect(() => void loadLinked().catch(() => {}), []);
  if (!hasFolders()) return null;
  const choose = async (mode: 'file' | 'folder') => setPick({ mode, start: all.length ? all.at(-1)!.path.replace(/[\\/][^\\/]*$/, '') : await libraryHome().catch(() => '') });
  return (
    <section data-linked>
      <h3 className={head}>{t('linked.title')}</h3>
      <p className={clsx(dim, 'mt-1')}>{t('linked.hint')}</p>
      {all.length > 0 && (
        <ul className="mt-3 divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
          {all.map((x) => <Row key={x.id} x={x} />)}
        </ul>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={button} onClick={() => void choose('folder')}><FolderPlus size={ICON.md} />{t('linked.addFolder')}</button>
        <button type="button" className={button} onClick={() => void choose('file')}><Link2 size={ICON.md} />{t('linked.add')}</button>
      </div>
      <Inbox />
      {pick && (
        <FolderPicker
          mode={pick.mode}
          start={pick.start}
          onClose={() => setPick(null)}
          onPick={(p) => {
            setPick(null);
            void link(p, pick.mode === 'folder' ? { folder: true } : {});
          }}
        />
      )}
    </section>
  );
}

function Row({ x }: { x: Linked }) {
  const t = useT();
  const [state, setState] = useState<'reading' | 'ok' | 'gone'>('reading');
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let on = true;
    reachable(x).then(() => on && setState('ok'), () => on && setState('gone'));
    return () => void (on = false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- what was read since does not change whether it is there
  }, [x.path]);
  const looks = x.looks ?? [];
  const jobs = x.jobs ?? [];
  const [openJobs, setOpenJobs] = useState(false);
  const working = useWork();
  const name = (what: string) => what || t(x.folder ? 'linked.look.top' : 'linked.look.file');
  const Icon = x.folder ? Folder : FileText;
  return (
    <li data-place={x.name} className="flex items-start gap-3 py-3">
      {state === 'reading' ? <Loader2 size={ICON.lg} className="mt-1 shrink-0 animate-spin text-[var(--color-fg-dim)]" /> : <Icon size={ICON.lg} className="mt-1 shrink-0 text-[var(--color-fg-dim)]" />}
      <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <div className="text-body font-medium">{x.name}</div>
        <div className={dim}>{x.path}</div>
        {state === 'gone' && <div role="alert" className="text-label text-[var(--color-blocked-text)]">{t('linked.gone')}</div>}
        <textarea
          rows={1}
          key={x.what}
          defaultValue={x.what}
          aria-label={t('linked.what')}
          placeholder={t('linked.what.placeholder')}
          className="field-sizing-content mt-1 block w-full min-w-0 resize-none bg-transparent text-body outline-none placeholder:text-[var(--color-fg-dim)]"
          onBlur={(e) => e.target.value.trim() !== (x.what ?? '') && void noteWhat(x.id, e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
            e.preventDefault();
            e.currentTarget.blur();
          }}
        />
        {x.how && <p className={clsx(dim, 'mt-1')}>{t('linked.how', { x: x.how })}</p>}
        {looks.length === 0 ? <p className={clsx(dim, 'mt-1')}>{t('linked.unseen')}</p> : (
          <>
            <p className={clsx(dim, 'mt-1')}>{t('linked.last')}<Day at={looks[0]!.at} time /> {name(looks[0]!.what)}</p>
            {looks.length > 1 && (
              <button type="button" data-looks aria-expanded={open} onClick={() => setOpen((v) => !v)} className="mt-1 inline-flex items-center gap-1 text-label text-[var(--color-fg-dim)] hover:text-[var(--color-fg)]">
                <ChevronDown size={ICON.md} className={clsx('transition-transform', !open && '-rotate-90')} />{t('linked.looks', { n: looks.length })}
              </button>
            )}
            {open && (
              <ul className="mt-1 max-h-64 space-y-1 overflow-y-auto text-label">
                {looks.map((l) => <li key={`${l.at}${l.what}`} className="flex gap-3"><span className="shrink-0 whitespace-nowrap text-[var(--color-fg-dim)]"><Day at={l.at} time /></span><span className="min-w-0">{name(l.what)}</span></li>)}
              </ul>
            )}
          </>
        )}
        {x.folder && (
          <div data-place-work className="mt-2 flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <div className="text-label">{t('linked.work')}</div>
              <p className={dim}>{t('linked.work.hint')}</p>
            </div>
            <Switch on={!!x.work} onChange={(v) => void allowWork(x.id, v)} label={t('linked.work')} />
          </div>
        )}
        {jobs.length > 0 && (
          <button type="button" data-jobs aria-expanded={openJobs} onClick={() => setOpenJobs((v) => !v)} className="mt-1 inline-flex items-center gap-1 text-label text-[var(--color-fg-dim)] hover:text-[var(--color-fg)]">
            <ChevronDown size={ICON.md} className={clsx('transition-transform', !openJobs && '-rotate-90')} />{t('linked.jobs', { n: jobs.length })}
          </button>
        )}
        {openJobs && (
          <ul className="mt-1 max-h-64 space-y-2 overflow-y-auto text-label">
            {jobs.map((j) => (
              <li key={j.at}>
                <div className="text-[var(--color-fg-dim)]"><Day at={j.at} time /> · {t(`work.state.${j.outcome ?? (working.some((w) => w.job.at === j.at) ? 'running' : 'stopped')}`)}</div>
                <div className="line-clamp-3">{j.ask}</div>
              </li>
            ))}
          </ul>
        )}
      </div>
      <button type="button" className={act} onClick={() => void unlink(x.id)} {...tip(t('linked.remove'))}><Unlink size={ICON.md} /></button>
    </li>
  );
}

/** How another tool hands something on (lib/agent/inbox.ts). */
function Inbox() {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const path = inboxPath();
  if (!path) return null;
  return (
    <div data-inbox className="mt-4">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="inline-flex items-center gap-1 text-label text-[var(--color-fg-dim)] hover:text-[var(--color-fg)]">
        <ChevronDown size={ICON.md} className={clsx('transition-transform', !open && '-rotate-90')} />{t('linked.inbox')}
      </button>
      {open && (
        <div className="mt-1 pl-5">
          <p className={dim}>{t('linked.inbox.hint')}</p>
          <div className="mt-2 flex items-start gap-1">
            <code className="min-w-0 flex-1 py-1.5 text-label [overflow-wrap:anywhere]">{path}</code>
            <button type="button" className={act} {...tip(t('linked.inbox.copy'))} onClick={() => void navigator.clipboard.writeText(path).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1500)))}>
              {copied ? <Check size={ICON.md} /> : <Copy size={ICON.md} />}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
