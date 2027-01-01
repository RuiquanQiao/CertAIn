import { useEffect, useMemo, useRef, useState } from 'react';
import { format } from 'date-fns';
import { CalendarClock, ChartLine, ChevronLeft, ChevronRight, EyeOff, FlaskConical, Loader2, MessageSquareText, Newspaper, PackagePlus, Quote, RefreshCw, Scale, ShieldAlert, Trash2, Wrench, type LucideIcon } from 'lucide-react';
import clsx from 'clsx';
import { useAppPrefs } from '@/hooks/useAppPrefs';
import { briefNow } from '@/hooks/useStandingBy';
import { aiProvider } from '@/lib/ai';
import { lookedAtNews, markStories, seeLess, storyKey, useEditions, useLess, useReceived, useSources, useUnlooked, type Story } from '@/lib/agent/sources';
import { kindBySource, type Kind } from '@/lib/agent/kinds';
import { dropTrial, useSelf } from '@/lib/agent/self';
import { useWorldState } from '@/lib/standing';
import { planDayOf } from '@/lib/today';
import { openExternal } from '@/lib/openExternal';
import { tip } from '@/components/ui/tip';
import { useT } from '@/lib/i18n';
import { ICON } from '@/lib/iconSize';
import type { Task } from '@/types/domain';
import { Lineage } from './Lineage';
import { Day, act, button, dim, head, useDayText } from './parts';

const PAGE = 30;
const KIND_ICON: Record<Kind, LucideIcon> = {
  chance: CalendarClock, risk: ShieldAlert, rule: Scale, release: PackagePlus, method: Wrench, research: FlaskConical, market: ChartLine, view: Quote, news: Newspaper,
};
/** What sort of thing it is, before its title. */
function KindMark({ kind, size }: { kind: Kind; size: number }) {
  const t = useT();
  const Icon = KIND_ICON[kind];
  return <span data-kind={kind} role="img" className="mt-[0.2em] flex shrink-0 text-[var(--color-accent)]" {...tip(t(`brief.kind.${kind}`))}><Icon size={size} /></span>;
}

/**
 * The brief of the day (docs/ai-agent.md 5.2), laid out as the assistant wrote
 * it: a sentence on a quiet day, an article on a day that will be remembered.
 * Every title says by its icon what sort of thing it is. Only the pile it was made from is folded away.
 */
const SETTLING_MS = 90_000;
const SEEN_MS = 1200;
export function Brief({ tasks, onSelectTask, onDiscuss, onSources }: { tasks: Task[]; onSelectTask?: (id: string) => void; onDiscuss: (quote: string) => void; onSources: () => void }) {
  const t = useT();
  const text = useDayText();
  const { prefs } = useAppPrefs();
  const all = useEditions();
  // One that went unread is taken up in a later one.
  const editions = all.filter((x) => !x.folded);
  const received = useReceived();
  const sources = useSources();
  const byName = useMemo(() => new Map(sources.map((x) => [x.name, x.tags])), [sources]);
  /** Written before kinds were: by what its source usually brings. */
  const kindOf = (s: Story): Kind => s.kind ?? kindBySource(byName.get(s.refs[0]!.from));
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
  // What was already seen when this visit began steps back behind the rest.
  const came = useRef(Date.now());
  const [reopened, setReopened] = useState(false);
  const shownStories = e?.stories.filter((s) => !s.folded) ?? [];
  const allTold = shownStories.filter((s) => s.size !== 'line');
  const before = allTold.filter((s) => s.seenAt && s.seenAt < came.current);
  const back0 = before.length > 0 && before.length < allTold.length;
  const told = back0 && !reopened ? allTold.filter((s) => !before.includes(s)) : allTold;
  const stood = useSelf().trials.filter((x) => x.stoodAt).sort((a, b) => b.stoodAt! - a.stoodAt!);
  const [allStood, setAllStood] = useState(false);
  // Each matter counts as seen once it has been on the screen for a moment.
  const body = useRef<HTMLElement | null>(null);
  const day = e?.day;
  useEffect(() => {
    if (day === undefined || onItsWay || !body.current) return;
    const timers = new Map<Element, number>();
    const io = new IntersectionObserver((list) => {
      for (const x of list) {
        window.clearTimeout(timers.get(x.target));
        if (x.isIntersecting) timers.set(x.target, window.setTimeout(() => {
          if (document.visibilityState === 'hidden' || !document.hasFocus()) return;
          void markStories(day, new Set([(x.target as HTMLElement).dataset.key!]), 'seenAt');
        }, SEEN_MS));
      }
    }, { threshold: 0.2 });
    for (const el of body.current.querySelectorAll('[data-key]')) io.observe(el);
    return () => {
      io.disconnect();
      for (const id of timers.values()) window.clearTimeout(id);
    };
  }, [day, onItsWay, told.length, e?.at]);
  const goInto = (s: Story) => day !== undefined && void markStories(day, new Set([storyKey(s)]), 'openedAt');
  const byTopic = new Map<string, Story[]>();
  for (const s of shownStories) if (s.size === 'line') byTopic.set(s.topic ?? '', [...(byTopic.get(s.topic ?? '') ?? []), s]);
  const topics = [...byTopic];
  const pile = e ? received.filter((r) => r.foundAt <= e.at && r.foundAt > (editions[editions.indexOf(e) + 1]?.at ?? 0)).sort((a, b) => (b.at ?? b.foundAt) - (a.at ?? a.foundAt)) : [];
  const again = () => {
    setFailed(false);
    setBack(0);
    void briefNow().catch(() => setFailed(true));
  };
  const link = 'text-left text-[var(--color-accent)] hover:underline';
  return (
    <section data-brief ref={body}>
      <div className="flex h-8 items-center gap-1">
        <h3 className={clsx(head, 'mr-auto')}>{t('brief.title')}{e && <span className={clsx(dim, 'ml-2 font-normal')}>{back === 0 ? t('brief.asOf', { x: `${text(e.day)} ${format(e.at, 'HH:mm')}` }) : text(e.day)}</span>}</h3>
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
          {e.headline && (
            <h4 data-headline className="mt-2 flex items-start gap-2 text-title font-semibold leading-snug">
              {e.stories[0] && <KindMark kind={kindOf(e.stories[0])} size={ICON.xl} />}<span className="min-w-0 [overflow-wrap:anywhere]">{e.headline}</span>
            </h4>
          )}
          <p data-overview className="mt-1.5 text-prose [overflow-wrap:anywhere]">{e.overview || t('brief.nothing')}</p>
          {told.map((s) => (
            <article key={s.refs[0]!.url + s.title} data-story={s.size} data-key={storyKey(s)} className="mt-5 border-t border-[var(--color-border)] pt-4 [overflow-wrap:anywhere]">
              <h5 className={clsx('flex items-start gap-2 font-medium leading-snug', s.size === 'lead' ? 'text-heading' : 'text-prose')}><KindMark kind={kindOf(s)} size={ICON.lg} /><span className="min-w-0">{s.title}</span></h5>
              {s.text.split('\n\n').map((p, i) => <p key={i} className={clsx('mt-2', s.size === 'lead' ? 'text-prose' : 'text-body')}>{p}</p>)}
              <div className={clsx(dim, 'mt-2 flex flex-wrap items-center gap-x-3')}>
                <span>{t(`brief.kind.${kindOf(s)}`)}</span>
                {s.refs.map((r) => (
                  <button key={r.url} type="button" className={link} onClick={() => { goInto(s); void openExternal(r.url); }} {...tip(r.title ?? r.url)}>{t(r.minutes ? 'brief.original' : 'brief.original.plain', { from: r.from, m: r.minutes ?? 0 })}</button>
                ))}
                {s.task && tasks.some((x) => x.id === s.task) && <button type="button" className={clsx(link, 'max-w-full truncate')} onClick={() => onSelectTask?.(s.task!)}>{tasks.find((x) => x.id === s.task)!.title}</button>}
                <button type="button" className={act} onClick={() => { goInto(s); onDiscuss(`${s.title}（${s.refs.map((r) => `${r.from}，${r.url}`).join('；')}）`); }} {...tip(t('assistant.news.discuss'))}><MessageSquareText size={ICON.md} /></button>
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
                        <li key={i} data-key={storyKey(l)} className="flex items-start gap-2">
                          <KindMark kind={kindOf(l)} size={ICON.md} />
                          <span className="min-w-0">{l.text}{' '}
                          <span className="text-label">{l.refs.map((r, n) => <span key={r.url}>{n > 0 && t('desk.comma')}<button type="button" className={link} onClick={() => { goInto(l); void openExternal(r.url); }}>{r.from}</button></span>)}</span></span>
                        </li>
                      ))}
                    </ul>
                  </div>
                  {topic && <button type="button" data-less className={act} disabled={less.includes(topic)} onClick={() => void seeLess(topic)} {...tip(t(less.includes(topic) ? 'brief.less.done' : 'brief.less'))}><EyeOff size={ICON.md} /></button>}
                </div>
              ))}
            </div>
          )}
          {back0 && <button type="button" data-seen aria-expanded={reopened} className={clsx(button, 'mt-4')} onClick={() => setReopened((v) => !v)}>{t(reopened ? 'brief.seen.hide' : 'brief.seen', { n: before.length })}</button>}
          <div className={clsx(dim, 'mt-3 flex flex-wrap items-center gap-x-3 gap-y-2')}>
            <span>{t('brief.total', { n: e.total, k: Math.max(0, e.total - new Set(e.stories.flatMap((x) => x.refs.map((r) => r.url))).size) })}</span>
            <button type="button" className={link} onClick={onSources}>{t('assistant.news.sources', { n: sources.length })}</button>
            {pile.length > 0 && <button type="button" data-all-news aria-expanded={shown > 0} className={link} onClick={() => setShown((n) => (n ? 0 : PAGE))}>{t(shown ? 'assistant.news.hideAll' : 'brief.pile')}</button>}
          </div>
          {shown > 0 && (
            <ul className="mt-2 divide-y divide-[var(--color-border)]">
              {pile.slice(0, shown).map((r) => (
                <li key={r.id} data-received className="flex items-start gap-2 py-2 [overflow-wrap:anywhere]">
                  <KindMark kind={kindBySource(byName.get(r.from))} size={ICON.md} />
                  <div className="min-w-0 flex-1">
                  <button type="button" onClick={() => void openExternal(r.url)} className="text-left text-label hover:underline">{r.title}</button>
                  <div className={clsx(dim, 'flex flex-wrap gap-x-3')}><span>{r.from}</span><Day at={r.at ?? r.foundAt} /></div>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {shown > 0 && pile.length > shown && <button type="button" className={clsx(button, 'mt-2')} onClick={() => setShown((n) => n + PAGE)}>{t('assistant.news.more')}</button>}
        </>
      )}
      <Lineage onDiscuss={onDiscuss} />
      {stood.length > 0 && (
        <section data-stood className="mt-9">
          <h3 className={head}>{t('brief.stood')}</h3>
          <p className={clsx(dim, 'mt-1')}>{t('brief.stood.hint')}</p>
          <ul className="mt-3 divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
            {(allStood ? stood : stood.slice(0, 5)).map((x) => (
              <li key={x.topic} className="flex items-start gap-1 py-2">
                <div className="min-w-0 flex-1 py-1 [overflow-wrap:anywhere]">
                  <p className="text-body font-medium">{x.topic}<span className={clsx(dim, 'ml-2 font-normal')}>{t('brief.stood.since', { n: Math.round((x.stoodAt! - x.since) / 86_400_000) })}</span></p>
                  <p className="text-body">{x.what}</p>
                </div>
                <button type="button" className={act} onClick={() => void dropTrial(x.topic)} {...tip(t('common.delete'))}><Trash2 size={ICON.md} /></button>
              </li>
            ))}
          </ul>
          {stood.length > 5 && !allStood && <button type="button" className={clsx(button, 'mt-2')} onClick={() => setAllStood(true)}>{t('assistant.news.more')}</button>}
        </section>
      )}
    </section>
  );
}
