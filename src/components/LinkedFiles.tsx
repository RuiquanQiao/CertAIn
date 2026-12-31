import { useEffect, useState } from 'react';
import { FileText, Link2, Loader2, Unlink } from 'lucide-react';
import { link, loadLinked, readLinked, unlink, useLinked, type Linked } from '@/lib/agent/linked';
import { hasFolders, libraryHome } from '@/lib/library/native';
import { useT } from '@/lib/i18n';
import { ICON } from '@/lib/iconSize';
import { FolderPicker } from './library/FolderPicker';
import { act, button, dim } from './desk/parts';
import { tip } from './ui/tip';

/** Files other programs keep about the user, which the assistant may read. */
export function LinkedFiles() {
  const t = useT();
  const all = useLinked();
  const [start, setStart] = useState<string | null>(null);
  useEffect(() => void loadLinked().catch(() => {}), []);
  if (!hasFolders()) return null;
  const pick = async () => setStart(all.length ? all.at(-1)!.path.replace(/[\\/][^\\/]*$/, '') : await libraryHome().catch(() => ''));
  return (
    <div data-linked>
      <h2 className="text-heading font-medium">{t('linked.title')}</h2>
      <p className={`${dim} mt-1`}>{t('linked.hint')}</p>
      {all.length > 0 && (
        <ul className="mt-2 divide-y divide-[var(--color-border)] rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)]">
          {all.map((x) => <Row key={x.id} x={x} />)}
        </ul>
      )}
      <button type="button" className={`${button} mt-2`} onClick={() => void pick()}><Link2 size={ICON.md} />{t('linked.add')}</button>
      {start !== null && <FolderPicker mode="file" start={start} onClose={() => setStart(null)} onPick={(p) => { setStart(null); void link(p); }} />}
    </div>
  );
}

function Row({ x }: { x: Linked }) {
  const t = useT();
  const [state, setState] = useState<'reading' | 'ok' | 'gone'>('reading');
  useEffect(() => {
    let on = true;
    readLinked(x).then(() => on && setState('ok'), () => on && setState('gone'));
    return () => void (on = false);
  }, [x]);
  return (
    <li className="flex items-center gap-3 px-3 py-2">
      {state === 'reading' ? <Loader2 size={ICON.md} className="shrink-0 animate-spin text-[var(--color-fg-dim)]" /> : <FileText size={ICON.md} className="shrink-0 text-[var(--color-fg-dim)]" />}
      <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <div className="text-body">{x.name}</div>
        <div className={dim}>{state === 'gone' ? <span role="alert" className="text-[var(--color-blocked-text)]">{t('linked.gone')}</span> : x.path}</div>
      </div>
      <button type="button" className={act} onClick={() => void unlink(x.id)} {...tip(t('linked.remove'))}><Unlink size={ICON.md} /></button>
    </li>
  );
}
