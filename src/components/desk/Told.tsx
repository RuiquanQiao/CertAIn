import { useEffect, useMemo, useState } from 'react';
import { Trash2 } from 'lucide-react';
import clsx from 'clsx';
import type { Task } from '@/types/domain';
import { theMessages, useChats } from '@/lib/agent/chats';
import { loadHeard, standingOf, unhear, useHeard } from '@/lib/agent/heard';
import { useNotebook } from '@/lib/agent/notebook';
import { useT } from '@/lib/i18n';
import { ICON } from '@/lib/iconSize';
import { tip } from '../ui/tip';
import { Day, TaskLink, act, button, dim, head } from './parts';

const PAGE = 8;
/** Everything the user said that calls for something, and where it went
 *  (docs/ai-agent.md 4.6): one look tells whether anything was missed. */
export function Told({ tasks, onSelectTask, onTalk, onProfile }: { tasks: Task[]; onSelectTask?: (id: string) => void; onTalk: () => void; onProfile: () => void }) {
  const t = useT();
  const all = useHeard();
  const notes = useNotebook();
  useChats();
  const messages = theMessages();
  const [shown, setShown] = useState(PAGE);
  useEffect(() => void loadHeard().catch(() => {}), []);
  const o = useMemo(() => ({ tasks: new Set(tasks.map((x) => x.id)), notes: new Set(notes.map((x) => x.id)), messages }), [tasks, notes, messages]);
  const go = 'text-left text-label text-[var(--color-accent)] hover:underline';
  return (
    <section data-heard>
      <h3 className={head}>{t('heard.title')}</h3>
      <p className={clsx(dim, 'mt-1')}>{t('heard.hint')}</p>
      {all.length === 0 ? <p className={clsx(dim, 'mt-3')}>{t('heard.none')}</p> : (
        <ul className="mt-3 divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
          {all.slice(0, shown).map((x) => {
            const at = standingOf(x, o);
            return (
              <li key={x.id} data-heard-to={at.kind} className="flex items-start gap-1 py-2">
                <div className="min-w-0 flex-1 py-1 [overflow-wrap:anywhere]">
                  <p className="text-body">{x.text}</p>
                  <p className={dim}><Day at={x.at} /> “{x.said}”</p>
                  <div className="mt-0.5 flex min-w-0 items-baseline text-label">
                    {at.kind === 'task' ? <><span className="shrink-0 whitespace-pre text-[var(--color-fg-dim)]">{t('heard.to.task')}</span><TaskLink id={at.id} tasks={tasks} onSelectTask={onSelectTask} /></>
                      : at.kind === 'waiting' ? <button type="button" className={go} onClick={onTalk}>{t('heard.to.waiting')}</button>
                        : at.kind === 'known' ? <button type="button" className={go} onClick={onProfile}>{t('heard.to.known')}</button>
                          : <span className="text-[var(--color-fg-dim)]">{t(`heard.to.${at.kind}`)}</span>}
                  </div>
                </div>
                <button type="button" className={act} onClick={() => void unhear(x.id)} {...tip(t('common.delete'))}><Trash2 size={ICON.md} /></button>
              </li>
            );
          })}
        </ul>
      )}
      {all.length > shown && <button type="button" className={clsx(button, 'mt-2')} onClick={() => setShown((n) => n + 20)}>{t('heard.more', { n: all.length - shown })}</button>}
    </section>
  );
}
