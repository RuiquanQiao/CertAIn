import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, ChevronRight, CircleDot, MessageSquareText, Trash2 } from 'lucide-react';
import clsx from 'clsx';
import { isTerminalStatus, type Task } from '@/types/domain';
import { theMessages, useChats } from '@/lib/agent/chats';
import { loadHeard, standingOf, unhear, useHeard, type Heard, type Standing } from '@/lib/agent/heard';
import { useNotebook } from '@/lib/agent/notebook';
import { loadTopics, useTopics, type Topic } from '@/lib/agent/topics';
import { useT } from '@/lib/i18n';
import { ICON } from '@/lib/iconSize';
import { tip } from '../ui/tip';
import { Modal } from '../ui/Modal';
import { Day, TaskLink, act, button, dim } from '../desk/parts';

const PAGE = 6;
interface Matter {
  topic?: Topic;
  items: { x: Heard; at: Standing }[];
  /** Last spoken of. */
  last: number;
}
/** All of them, or the one of this id. */
export type Shown = 'all' | (string & {});
/**
 * What the user has told it (docs/ai-agent.md 4.6), by matter: how each is
 * understood, what came of it, and behind that every single thing said, in his
 * own words. One look tells whether he was understood; opening one tells
 * whether anything was missed. Opened from the contents of the conversation,
 * which is where the matters are.
 */
export function Matters({ show, tasks, onClose, onSelectTask, onProfile, onWays, onDiscuss }: {
  show: Shown | null; tasks: Task[]; onClose: () => void; onSelectTask?: (id: string) => void; onProfile: () => void; onWays: () => void; onDiscuss: (quote: string) => void;
}) {
  const t = useT();
  const topics = useTopics();
  const one = show && show !== 'all' ? topics.find((x) => x.id === show) : undefined;
  const leave = (then?: () => void) => () => (onClose(), then?.());
  return (
    <Modal open={show === 'all' || !!one} title={one?.title ?? t('heard.title')} onClose={onClose} widthClass="w-[720px]">
      <div className="min-h-0 overflow-y-auto px-5 pb-6 pt-4">
        {(show === 'all' || one) && <Told only={one?.id} tasks={tasks} onSelectTask={onSelectTask && ((id) => (onClose(), onSelectTask(id)))} onTalk={leave()} onProfile={leave(onProfile)} onWays={leave(onWays)} onDiscuss={(q) => (onClose(), onDiscuss(q))} />}
      </div>
    </Modal>
  );
}
interface Ways { tasks: Task[]; onSelectTask?: (id: string) => void; onTalk: () => void; onProfile: () => void; onWays: () => void; onDiscuss: (quote: string) => void }
function Told({ only, ...ways }: Ways & { only?: string }) {
  const { tasks } = ways;
  const t = useT();
  const heard = useHeard();
  const topics = useTopics();
  const notes = useNotebook();
  useChats();
  const messages = theMessages();
  const [shown, setShown] = useState(PAGE);
  const [past, setPast] = useState(false);
  useEffect(() => {
    void loadHeard().catch(() => {});
    void loadTopics().catch(() => {});
  }, []);
  const { now, over, loose } = useMemo(() => {
    const o = { tasks: new Set(tasks.map((x) => x.id)), notes: new Set(notes.map((x) => x.id)), messages };
    const known = new Map(topics.map((x) => [x.id, x]));
    const by = new Map<string, Matter>();
    for (const x of topics) by.set(x.id, { topic: x, items: [], last: x.points.reduce((n, p) => Math.max(n, p.at), 0) });
    for (const x of heard) {
      const topic = x.topic ? known.get(x.topic) : undefined;
      const key = topic?.id ?? '';
      const m = by.get(key) ?? { topic, items: [], last: 0 };
      m.items.push({ x, at: standingOf(x, o) });
      m.last = Math.max(m.last, x.at);
      by.set(key, m);
    }
    const all = [...by.values()].sort((a, b) => b.last - a.last);
    return { now: all.filter((m) => m.topic && !m.topic.over), over: all.filter((m) => m.topic?.over), loose: by.get('') };
  }, [heard, topics, tasks, notes, messages]);
  const one = (m: Matter) => <MatterRow key={m.topic?.id ?? ''} m={m} topics={topics} alone={!!only} {...ways} />;
  if (only) {
    const m = [...now, ...over].find((x) => x.topic!.id === only);
    return <section data-heard>{m ? one(m) : <p className={dim}>{t('heard.none')}</p>}</section>;
  }
  return (
    <section data-heard>
      <p className={dim}>{t('heard.hint')}</p>
      {!now.length && !over.length && !loose ? <p className={clsx(dim, 'mt-3')}>{t('heard.none')}</p> : (
        <div className="mt-3 divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
          {now.slice(0, shown).map(one)}
          {shown >= now.length && loose && one(loose)}
        </div>
      )}
      {now.length > shown && <button type="button" className={clsx(button, 'mt-3')} onClick={() => setShown(now.length)}>{t('heard.more', { n: now.length - shown })}</button>}
      {over.length > 0 && (
        <div data-heard-over className="mt-3">
          <button type="button" aria-expanded={past} className={button} onClick={() => setPast((v) => !v)}>
            <ChevronRight size={ICON.md} className={clsx('transition-transform', past && 'rotate-90')} />{t('heard.over', { n: over.length })}
          </button>
          {past && <div className="mt-3 divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">{over.map(one)}</div>}
        </div>
      )}
    </section>
  );
}

function MatterRow({ m, topics, alone, tasks, onSelectTask, onTalk, onProfile, onWays, onDiscuss }: Ways & { m: Matter; topics: readonly Topic[]; /** Under a title that is its own. */ alone: boolean }) {
  const t = useT();
  const [open, setOpen] = useState(alone);
  const { topic, items } = m;
  const title = topic?.title ?? t('heard.loose');
  const instead = topic?.over?.by ? topics.find((x) => x.id === topic.over!.by) : undefined;
  const before = topic ? topics.filter((x) => x.over?.by === topic.id) : [];
  const waiting = items.filter((i) => i.at.kind === 'waiting').length;
  // What it has come to: each task once, the open ones first.
  const made = useMemo(() => {
    const ids = new Set(items.flatMap((i) => (i.at.kind === 'task' ? [i.at.id] : [])));
    return tasks.filter((x) => ids.has(x.id)).sort((a, b) => Number(isTerminalStatus(a.status)) - Number(isTerminalStatus(b.status)));
  }, [items, tasks]);
  const go = 'text-left text-label text-[var(--color-accent)] hover:underline';
  return (
    <article data-matter-of={topic?.id ?? ''} className={clsx(!alone && 'py-4', '[overflow-wrap:anywhere]')}>
      {!alone && <div className="flex items-baseline justify-between gap-4">
        <h4 className="min-w-0 text-prose font-medium">{title}</h4>
        {m.last > 0 && <span className={clsx(dim, 'shrink-0 whitespace-nowrap')}><Day at={m.last} /></span>}
      </div>}
      {topic?.over && (
        <p data-over className="mt-1 flex flex-wrap items-baseline gap-x-1.5 text-body">
          {instead ? <><ArrowRight size={ICON.md} className="shrink-0 self-center text-[var(--color-fg-dim)]" />{t('heard.turned', { x: instead.title })}</> : t('heard.ended')}
          {topic.over.why && <span className="text-[var(--color-fg-dim)]">{topic.over.why}</span>}
        </p>
      )}
      {before.length > 0 && <p data-before className="mt-1 text-body text-[var(--color-fg-dim)]">{t('heard.before', { x: before.map((x) => x.title).join(t('desk.comma')) })}</p>}
      {topic?.gist && <p data-gist className="mt-1.5 max-w-[42rem] text-body leading-relaxed">{topic.gist}</p>}
      {made.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
          {made.slice(0, 5).map((x) => (
            <li key={x.id} className="flex min-w-0 max-w-full items-center gap-1.5">
              <CircleDot size={ICON.sm} className={clsx('shrink-0', isTerminalStatus(x.status) ? 'text-[var(--color-done)]' : 'text-[var(--color-fg-dim)]')} />
              <TaskLink id={x.id} tasks={tasks} onSelectTask={onSelectTask} />
            </li>
          ))}
          {made.length > 5 && <li className={dim}>{t('blueprint.andMore', { n: made.length - 5 })}</li>}
        </ul>
      )}
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        {items.length > 0 && (
          <button type="button" data-heard-items aria-expanded={open} className={button} onClick={() => setOpen((v) => !v)}>
            <ChevronRight size={ICON.md} className={clsx('transition-transform', open && 'rotate-90')} />{t('heard.items', { n: items.length })}
          </button>
        )}
        {waiting > 0 && <button type="button" className={clsx(button, 'border-[var(--color-accent)]/50 text-[var(--color-accent)]')} onClick={onTalk}>{t('heard.waiting', { n: waiting })}</button>}
        {topic?.gist && <button type="button" data-correct className={button} onClick={() => onDiscuss(`${title}：${topic.gist}`)}><MessageSquareText size={ICON.md} />{t('heard.correct')}</button>}
      </div>
      {open && (
        <ul className="mt-3 space-y-3">
          {items.map(({ x, at }) => (
            <li key={x.id} data-heard-to={at.kind} className="flex items-start gap-1 rounded-lg bg-[var(--color-fg)]/4 py-2 pl-3.5 pr-1.5">
              <div className="min-w-0 flex-1 py-0.5">
                <p className="text-body">{x.text}</p>
                <p className="mt-0.5 text-body text-[var(--color-fg-dim)]">“{x.said}”</p>
                <div className="mt-1 flex min-w-0 items-baseline gap-x-3 text-label">
                  <span className="shrink-0 text-[var(--color-fg-dim)]"><Day at={x.at} /></span>
                  {at.kind === 'task' ? <span className="flex min-w-0 items-baseline"><span className="shrink-0 whitespace-pre text-[var(--color-fg-dim)]">{t('heard.to.task')}</span><TaskLink id={at.id} tasks={tasks} onSelectTask={onSelectTask} /></span>
                    : at.kind === 'waiting' ? <button type="button" className={go} onClick={onTalk}>{t('heard.to.waiting')}</button>
                      : at.kind === 'known' ? <button type="button" className={go} onClick={onProfile}>{t('heard.to.known')}</button>
                      : at.kind === 'way' ? <button type="button" className={go} onClick={onWays}>{t('heard.to.way')}</button>
                        : <span className="text-[var(--color-fg-dim)]">{t(`heard.to.${at.kind}`)}</span>}
                </div>
              </div>
              <button type="button" className={act} onClick={() => void unhear(x.id)} {...tip(t('common.delete'))}><Trash2 size={ICON.md} /></button>
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}
