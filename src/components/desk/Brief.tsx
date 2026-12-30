import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, EyeOff, Loader2, MessageSquareText, RefreshCw } from 'lucide-react';
import clsx from 'clsx';
import { useAppPrefs } from '@/hooks/useAppPrefs';
import { briefNow } from '@/hooks/useStandingBy';
import { aiProvider } from '@/lib/ai';
import { lookedAtNews, seeLess, useEditions, useLess, useReceived, useSources } from '@/lib/agent/sources';
import { localDateString } from '@/lib/calendarDays';
import { useWorldState } from '@/lib/standing';
import { openExternal } from '@/lib/openExternal';
import { tip } from '@/components/ui/tip';
import { useT } from '@/lib/i18n';
import { ICON } from '@/lib/iconSize';
import type { Task } from '@/types/domain';
import { Day, act, button, dim, head, useDayText } from './parts';

const PAGE = 30;
/**
 * The brief of the day (docs/ai-agent.md 2.14): the conclusion, then what to
 * read first with what it says, then what is good to know in a line. All of it
 * is on the page; only the pile it was made from is folded away.
 */
export function Brief({ tasks, onSelectTask, onDiscuss, onSources }: { tasks: Task[]; onSelectTask?: (id: string) => void; onDiscuss: (quote: string) => void; onSources: () => void }) {
  const t = useT();
  const text = useDayText();
  const { prefs } = useAppPrefs();
  const editions = useEditions();
  const received = useReceived();
  const sources = useSources();
  const less = useLess();
  const { reading } = useWorldState();
  const [back, setBack] = useState(0);
  const [shown, setShown] = useState(0);
  const [failed, setFailed] = useState(false);
  const e = editions[Math.min(back, editions.length - 1)];
  // Seen by being on the screen: this only runs while the page is.
  useEffect(() => void lookedAtNews(), [editions]);
  const minutes = e?.read.reduce((n, r) => n + (r.minutes ?? 0), 0) ?? 0;
  const pile = e ? received.filter((r) => r.foundAt <= e.at && r.foundAt > (editions[editions.indexOf(e) + 1]?.at ?? 0)).sort((a, b) => (b.at ?? b.foundAt) - (a.at ?? a.foundAt)) : [];
  const again = () => {
    setFailed(false);
    setBack(0);
    void briefNow().catch(() => setFailed(true));
  };
  const link = 'text-left text-[var(--color-accent)] hover:underline';
  return (
    <section data-brief>
      <div className="flex h-8 items-center gap-1">
        <h3 className={clsx(head, 'mr-auto')}>{t('brief.title')}{e && <span className={clsx(dim, 'ml-2 font-normal')}>{text(e.day)}</span>}</h3>
        {editions.length > 1 && (
          <>
            <button type="button" className={act} disabled={back >= editions.length - 1} onClick={() => setBack(back + 1)} {...tip(t('brief.earlier'))}><ChevronLeft size={ICON.lg} /></button>
            <button type="button" className={act} disabled={back === 0} onClick={() => setBack(back - 1)} {...tip(t('brief.later'))}><ChevronRight size={ICON.lg} /></button>
          </>
        )}
        {prefs.worldWatch > 0 && sources.length > 0 && aiProvider.isAvailable() && (
          <button type="button" data-brief-now className={act} disabled={reading} onClick={again} {...tip(t('brief.again'))}>
            {reading ? <Loader2 size={ICON.md} className="animate-spin" /> : <RefreshCw size={ICON.md} />}
          </button>
        )}
      </div>
      {failed && <p className={dim} role="alert">{t('brief.failed')}</p>}
      {!e && <p className={dim}>{t(!prefs.worldWatch ? 'assistant.sources.off' : !sources.length ? 'assistant.news.choosing' : reading ? 'brief.writing' : 'brief.none')}</p>}
      {e && (
        <>
          <p data-overview className="mt-1 text-prose [overflow-wrap:anywhere]">{e.overview || t('brief.nothing')}</p>
          {e.read.length > 0 && (
            <>
              <h4 className="mt-5 text-label font-medium">{t(minutes ? 'brief.read' : 'brief.read.plain', { n: e.read.length, m: minutes })}</h4>
              <ol className="mt-1 divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
                {e.read.map((r, i) => (
                  <li key={r.id} data-read className="flex items-start gap-3 py-3">
                    <span className="w-4 shrink-0 text-heading tabular-nums text-[var(--color-accent)]">{i + 1}</span>
                    <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                      <p className="text-body font-medium">{r.headline}</p>
                      <ul className="mt-1 list-disc space-y-1 pl-4 text-body marker:text-[var(--color-fg-dim)]">
                        {r.points.map((p, n) => <li key={n}>{p}</li>)}
                      </ul>
                      {r.why && <p className="mt-2 text-label text-[var(--color-fg-dim)]">{t('brief.why')}{r.why}</p>}
                      <div className={clsx(dim, 'mt-1.5 flex flex-wrap items-center gap-x-3')}>
                        <button type="button" className={link} onClick={() => void openExternal(r.url)} {...tip(r.title)}>{t(r.minutes ? 'brief.original' : 'brief.original.plain', { from: r.from, m: r.minutes ?? 0 })}</button>
                        <Day at={r.at} />
                        {r.task && tasks.some((x) => x.id === r.task) && <button type="button" className={clsx(link, 'max-w-full truncate')} onClick={() => onSelectTask?.(r.task!)}>{tasks.find((x) => x.id === r.task)!.title}</button>}
                      </div>
                    </div>
                    <button type="button" className={act} onClick={() => onDiscuss(`${r.headline}（${r.from}，${localDateString(r.at)}，${r.url}）`)} {...tip(t('assistant.news.discuss'))}><MessageSquareText size={ICON.md} /></button>
                  </li>
                ))}
              </ol>
            </>
          )}
          {e.know.length > 0 && (
            <>
              <h4 className="mt-5 text-label font-medium">{t('brief.know')}</h4>
              <div className="mt-1 divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
                {e.know.map((k) => (
                  <div key={k.topic} data-know className="flex items-start gap-3 py-3">
                    <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                      <p className={dim}>{k.topic}</p>
                      <ul className="mt-0.5 space-y-1.5 text-body">
                        {k.lines.map((l, i) => (
                          <li key={i}>
                            {l.text}{' '}
                            <span className="text-label">{l.refs.map((r, n) => <span key={r.url}>{n > 0 && t('desk.comma')}<button type="button" className={link} onClick={() => void openExternal(r.url)}>{r.from}</button></span>)}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                    <button type="button" data-less className={act} disabled={less.includes(k.topic)} onClick={() => void seeLess(k.topic)} {...tip(t(less.includes(k.topic) ? 'brief.less.done' : 'brief.less'))}><EyeOff size={ICON.md} /></button>
                  </div>
                ))}
              </div>
            </>
          )}
          <div className={clsx(dim, 'mt-3 flex flex-wrap items-center gap-x-3 gap-y-2')}>
            <span>{t('brief.total', { n: e.total, k: Math.max(0, e.total - e.read.length - e.know.reduce((n, k) => n + k.lines.reduce((m, l) => m + l.refs.length, 0), 0)) })}</span>
            <button type="button" className={link} onClick={onSources}>{t('assistant.news.sources', { n: sources.length })}</button>
            {pile.length > 0 && <button type="button" data-all-news aria-expanded={shown > 0} className={link} onClick={() => setShown((n) => (n ? 0 : PAGE))}>{t(shown ? 'assistant.news.hideAll' : 'brief.pile')}</button>}
          </div>
          {shown > 0 && (
            <ul className="mt-2 divide-y divide-[var(--color-border)]">
              {pile.slice(0, shown).map((r) => (
                <li key={r.id} data-received className="py-2 [overflow-wrap:anywhere]">
                  <button type="button" onClick={() => void openExternal(r.url)} className="text-left text-label hover:underline">{r.title}</button>
                  <div className={clsx(dim, 'flex flex-wrap gap-x-3')}><span>{r.from}</span><Day at={r.at ?? r.foundAt} /></div>
                </li>
              ))}
            </ul>
          )}
          {shown > 0 && pile.length > shown && <button type="button" className={clsx(button, 'mt-2')} onClick={() => setShown((n) => n + PAGE)}>{t('assistant.news.more')}</button>}
        </>
      )}
    </section>
  );
}
