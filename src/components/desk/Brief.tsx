import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, EyeOff, Loader2, MessageSquareText, RefreshCw } from 'lucide-react';
import clsx from 'clsx';
import { useAppPrefs } from '@/hooks/useAppPrefs';
import { briefNow } from '@/hooks/useStandingBy';
import { aiProvider } from '@/lib/ai';
import { lookedAtNews, seeLess, useEditions, useLess, useReceived, useSources, useUnlooked, type Story } from '@/lib/agent/sources';
import { useWorldState } from '@/lib/standing';
import { planDayOf } from '@/lib/today';
import { openExternal } from '@/lib/openExternal';
import { tip } from '@/components/ui/tip';
import { useT } from '@/lib/i18n';
import { ICON } from '@/lib/iconSize';
import type { Task } from '@/types/domain';
import { Day, act, button, dim, head, useDayText } from './parts';

const PAGE = 30;
/** From the page itself; left out when it does not load or is only an emblem. */
function Picture({ src, from, big }: { src: string; from: string; big: boolean }) {
  const t = useT();
  const [gone, setGone] = useState(false);
  if (gone) return null;
  return (
    <img
      src={src} alt={t('brief.picture', { from })} loading="lazy" referrerPolicy="no-referrer" data-picture
      onError={() => setGone(true)}
      onLoad={(x) => x.currentTarget.naturalWidth < 240 && setGone(true)}
      className={clsx('rounded-lg bg-[var(--color-bg-elev)] object-cover', big ? 'mb-3 aspect-[2/1] w-full' : 'float-right mb-2 ml-4 aspect-[3/2] w-2/5 max-w-[11rem]')}
    />
  );
}

/**
 * The brief of the day (docs/ai-agent.md 2.17), laid out as the assistant wrote
 * it: a sentence on a quiet day, an article with its picture on a day that will
 * be remembered. Only the pile it was made from is folded away.
 */
const SETTLING_MS = 90_000;
export function Brief({ tasks, onSelectTask, onDiscuss, onSources }: { tasks: Task[]; onSelectTask?: (id: string) => void; onDiscuss: (quote: string) => void; onSources: () => void }) {
  const t = useT();
  const text = useDayText();
  const { prefs } = useAppPrefs();
  const all = useEditions();
  // One that went unread is taken up in a later one.
  const editions = all.filter((x) => !x.folded);
  const received = useReceived();
  const sources = useSources();
  const less = useLess();
  const unlooked = useUnlooked() > 0;
  const { reading } = useWorldState();
  const [back, setBack] = useState(0);
  const [shown, setShown] = useState(0);
  const [failed, setFailed] = useState(false);
  const e = editions[Math.min(back, editions.length - 1)];
  // Seen by being on the screen: this only runs while the page is.
  // One left unread from another day gives way to today's, which is on its way.
  const [settling, setSettling] = useState(performance.now() < SETTLING_MS);
  useEffect(() => {
    if (!settling) return;
    const id = setTimeout(() => setSettling(false), SETTLING_MS);
    return () => clearTimeout(id);
  }, [settling]);
  const onItsWay = back === 0 && !!e && unlooked && e.day < planDayOf(Date.now(), prefs.dayStartHour) && prefs.worldWatch > 0 && aiProvider.isAvailable() && (reading || settling);
  useEffect(() => {
    if (onItsWay) return;
    const look = () => document.visibilityState !== 'hidden' && document.hasFocus() && void lookedAtNews();
    look();
    window.addEventListener('focus', look);
    return () => window.removeEventListener('focus', look);
  }, [all, onItsWay]);
  const told = e?.stories.filter((s) => s.size !== 'line') ?? [];
  const byTopic = new Map<string, Story[]>();
  for (const s of e?.stories ?? []) if (s.size === 'line') byTopic.set(s.topic ?? '', [...(byTopic.get(s.topic ?? '') ?? []), s]);
  const topics = [...byTopic];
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
      {onItsWay && <p className={dim}>{t('brief.writing')}</p>}
      {e && !onItsWay && (
        <>
          {e.headline && <h4 data-headline className="mt-2 text-title font-semibold leading-snug [overflow-wrap:anywhere]">{e.headline}</h4>}
          <p data-overview className="mt-1.5 text-prose [overflow-wrap:anywhere]">{e.overview || t('brief.nothing')}</p>
          {told.map((s) => (
            <article key={s.refs[0]!.url + s.title} data-story={s.size} className="mt-5 flow-root border-t border-[var(--color-border)] pt-4 [overflow-wrap:anywhere]">
              {s.picture && <Picture {...s.picture} big={s.size === 'lead'} />}
              <h5 className={clsx('font-medium leading-snug', s.size === 'lead' ? 'text-heading' : 'text-prose')}>{s.title}</h5>
              {s.text.split('\n\n').map((p, i) => <p key={i} className={clsx('mt-2', s.size === 'lead' ? 'text-prose' : 'text-body')}>{p}</p>)}
              <div className={clsx(dim, 'mt-2 flex flex-wrap items-center gap-x-3')}>
                {s.refs.map((r) => (
                  <button key={r.url} type="button" className={link} onClick={() => void openExternal(r.url)} {...tip(r.title ?? r.url)}>{t(r.minutes ? 'brief.original' : 'brief.original.plain', { from: r.from, m: r.minutes ?? 0 })}</button>
                ))}
                {s.task && tasks.some((x) => x.id === s.task) && <button type="button" className={clsx(link, 'max-w-full truncate')} onClick={() => onSelectTask?.(s.task!)}>{tasks.find((x) => x.id === s.task)!.title}</button>}
                <button type="button" className={act} onClick={() => onDiscuss(`${s.title}（${s.refs.map((r) => `${r.from}，${r.url}`).join('；')}）`)} {...tip(t('assistant.news.discuss'))}><MessageSquareText size={ICON.md} /></button>
              </div>
            </article>
          ))}
          {topics.length > 0 && (
            <div className="mt-5 divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
              {topics.map(([topic, lines]) => (
                <div key={topic} data-know className="flex items-start gap-3 py-3">
                  <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                    {topic && <p className={dim}>{topic}</p>}
                    <ul className="mt-0.5 space-y-1.5 text-body">
                      {lines.map((l, i) => (
                        <li key={i}>
                          {l.text}{' '}
                          <span className="text-label">{l.refs.map((r, n) => <span key={r.url}>{n > 0 && t('desk.comma')}<button type="button" className={link} onClick={() => void openExternal(r.url)}>{r.from}</button></span>)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                  {topic && <button type="button" data-less className={act} disabled={less.includes(topic)} onClick={() => void seeLess(topic)} {...tip(t(less.includes(topic) ? 'brief.less.done' : 'brief.less'))}><EyeOff size={ICON.md} /></button>}
                </div>
              ))}
            </div>
          )}
          <div className={clsx(dim, 'mt-3 flex flex-wrap items-center gap-x-3 gap-y-2')}>
            <span>{t('brief.total', { n: e.total, k: Math.max(0, e.total - new Set(e.stories.flatMap((x) => x.refs.map((r) => r.url))).size) })}</span>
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
