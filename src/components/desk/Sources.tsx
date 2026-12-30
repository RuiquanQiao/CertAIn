import { useRef, useState, type ReactNode } from 'react';
import { ExternalLink, FileUp, Loader2, Plus, Trash2, X } from 'lucide-react';
import clsx from 'clsx';
import type { Task } from '@/types/domain';
import { useAppPrefs } from '@/hooks/useAppPrefs';
import { follow, followAll, seeAgain, unfollow, useLess, useSources, type Source } from '@/lib/agent/sources';
import { JUDGED, SIDES, UNSORTED, grouped, valueOf, type Judged, type Side, type Tags as TagsOf } from '@/lib/agent/facets';
import { SHELF, type Shelved } from '@/lib/agent/shelf';
import { openExternal } from '@/lib/openExternal';
import { Select } from '@/components/ui/Select';
import { tip } from '@/components/ui/tip';
import { useT } from '@/lib/i18n';
import { ICON } from '@/lib/iconSize';
import { Day, TaskLink, act, button, dim, head } from './parts';

type TKey = Parameters<ReturnType<typeof useT>>[0];

/**
 * What the assistant keeps an eye on (docs/ai-agent.md 2.14). The same list can
 * be put in order by any one side of it, and narrowed by any of the others: a
 * press on a word shows whatever else it holds for.
 */
export function Sources({ tasks, onSelectTask }: { tasks: Task[]; onSelectTask?: (id: string) => void }) {
  const t = useT();
  const all = useSources();
  const less = useLess();
  const { prefs, update } = useAppPrefs();
  const by = prefs.sourcesBy;
  // What is only known once followed cannot sort what is not.
  const shelfBy: Judged = by in JUDGED ? (by as Judged) : 'field';
  const [only, setOnly] = useState<ReadonlyMap<Side, string>>(new Map());
  const press = (side: Side, v: string) => setOnly((m) => {
    const n = new Map(m);
    if (n.get(side) === v) n.delete(side);
    else n.set(side, v);
    return n;
  });
  const fits = (s: Source) => [...only].every(([side, v]) => valueOf(s, side) === v);
  const say = (side: Side, v: string) => (v === UNSORTED ? t(side === 'goal' ? 'facet.goal.none' : 'facet.unsorted') : side === 'goal' ? (tasks.find((x) => x.id === v)?.title ?? t('blueprint.gone')) : t(`facet.${side}.${v}` as TKey));
  const file = useRef<HTMLInputElement | null>(null);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const add = async () => {
    if (!url.trim() || busy) return;
    setBusy(t('assistant.sources.adding'));
    setNote(null);
    const r = await follow({ url: url.trim(), by: 'user' }).catch(() => ({ failed: 'unreadable' as const }));
    setBusy(null);
    if ('failed' in r) return setNote(t(`assistant.sources.${r.failed === 'address' ? 'badAddress' : r.failed}`));
    setUrl('');
    setNote(t(r.already ? 'assistant.sources.already' : r.source.feed ? 'assistant.sources.byFeed' : r.source.log ? 'assistant.sources.byLog' : 'assistant.sources.byPage', { x: r.source.name }));
  };
  const load = async (f: File | undefined) => {
    if (!f) return;
    setNote(null);
    const say = (n: number, of: number) => setBusy(t('assistant.sources.importing', { n, of }));
    say(0, 0);
    const r = await followAll(await f.text(), say).finally(() => setBusy(null));
    if (!r.added && !r.already && !r.failed.length) return setNote(t('assistant.sources.noOpml'));
    setNote([
      t('assistant.sources.imported', { n: r.added }),
      r.already ? t('assistant.sources.importedAlready', { n: r.already }) : '',
      r.failed.length ? t('assistant.sources.importedFailed', { x: r.failed.join(t('desk.comma')) }) : '',
    ].filter(Boolean).join(' '));
  };
  // Switched on from the shelf; off again with the bin of its row above.
  const [taking, setTaking] = useState<string[]>([]);
  const shelf = SHELF.filter((x) => !all.some((s) => s.feed === x.url || s.url === x.url || s.url === x.home));
  const take = async (x: Shelved) => {
    setTaking((l) => [...l, x.url]);
    setNote(null);
    const r = await follow({ url: x.url, home: x.home, name: x.name, why: x.why[prefs.language === 'en' ? 'en' : 'zh'], by: 'user' }).catch(() => ({ failed: 'unreadable' as const }));
    setTaking((l) => l.filter((u) => u !== x.url));
    if ('failed' in r) setNote(t('assistant.sources.importedFailed', { x: x.name }));
  };
  return (
    <>
      <p className={dim}>{t(prefs.worldWatch ? 'assistant.sources.hint' : 'assistant.sources.off')}</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <input
          value={url}
          data-source-new
          spellCheck={false}
          disabled={!!busy}
          aria-label={t('assistant.sources.address')}
          placeholder={t('assistant.sources.address')}
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && void add()}
          className="h-8 min-w-40 flex-1 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-3 text-body outline-none placeholder:text-[var(--color-fg-dim)] focus:border-[var(--color-accent)]"
        />
        <button type="button" className={button} disabled={!url.trim() || !!busy} onClick={() => void add()}>{t('assistant.sources.add')}</button>
        <button type="button" className={button} disabled={!!busy} onClick={() => file.current?.click()} {...tip(t('assistant.sources.import.tip'))}>
          <FileUp size={ICON.md} />{t('assistant.sources.import')}
        </button>
        <input ref={file} type="file" accept=".opml,.xml" className="hidden" onChange={(e) => {
          void load(e.target.files?.[0]);
          e.target.value = '';
        }} />
      </div>
      {(busy || note) && (
        <p role="status" className={clsx(dim, 'mt-2 flex items-start gap-1.5 [overflow-wrap:anywhere]')}>
          {busy && <Loader2 size={ICON.md} className="mt-0.5 shrink-0 animate-spin" />}{busy ?? note}
        </p>
      )}
      {all.length > 0 && (
        <div className="mt-5 flex flex-wrap items-center gap-2">
          <span className={dim}>{t('facet.group')}</span>
          <Select fit className="h-8" value={by} onChange={(sourcesBy) => update({ sourcesBy })} options={SIDES.map((x) => ({ value: x, label: t(`facet.${x}`) }))} />
          {[...only].map(([side, v]) => (
            <button key={side} type="button" data-only className={clsx(button, 'border-[var(--color-accent)]')} onClick={() => press(side, v)} {...tip(t('facet.clear'))}>
              {t('facet.is', { side: t(`facet.${side}`), value: say(side, v) })}<X size={ICON.sm} />
            </button>
          ))}
        </div>
      )}
      {all.length === 0
        ? <p className={clsx(dim, 'mt-6')}>{t('assistant.sources.none')}</p>
        : grouped(all.filter(fits), (s) => valueOf(s, by), by).map(([v, list]) => (
          <section key={v} data-source-group={v} className="mt-5">
            <h3 className="text-label font-medium">{say(by, v)}<span className={clsx(dim, 'ml-2 font-normal tabular-nums')}>{list.length}</span></h3>
            <ul className="mt-1 divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
              {list.sort((a, b) => b.told - a.told || (b.newestAt ?? b.addedAt) - (a.newestAt ?? a.addedAt)).map((s) => (
                <SourceRow key={s.id} s={s} tasks={tasks} onSelectTask={onSelectTask}><Tags of={s.tags} but={by} only={only} onPress={press} /></SourceRow>
              ))}
            </ul>
          </section>
        ))}
      {all.length > 0 && only.size > 0 && !all.some(fits) && <p className={clsx(dim, 'mt-5')}>{t('facet.nothing')}</p>}
      {less.length > 0 && (
        <section data-less-list className="mt-8">
          <h3 className={head}>{t('brief.less.title')}</h3>
          <ul className="mt-2 flex flex-wrap gap-2">
            {less.map((x) => (
              <li key={x} className="flex min-w-0 items-center rounded-lg border border-[var(--color-border)] pl-3 text-label [overflow-wrap:anywhere]">
                {x}<button type="button" className={act} onClick={() => void seeAgain(x)} {...tip(t('brief.less.undo'))}><X size={ICON.md} /></button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {shelf.length > 0 && (
        <section data-shelf className="mt-8">
          <h3 className={head}>{t('assistant.shelf.title')}</h3>
          <p className={dim}>{t('assistant.shelf.hint')}</p>
          {grouped(shelf.filter((x) => [...only].every(([side, v]) => !(side in JUDGED) || x.tags[side as Judged] === v)), (x) => x.tags[shelfBy], shelfBy).map(([v, list]) => (
            <div key={v} className="mt-5">
              <h4 className="text-label font-medium">{say(shelfBy, v)}</h4>
              <ul className="mt-1 divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
                {list.map((x) => (
                  <li key={x.url} data-shelved className="flex items-start gap-2 py-2.5">
                    <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                      <button type="button" onClick={() => void openExternal(x.home ?? x.url)} className="text-left text-body hover:underline">{x.name}</button>
                      <p className={dim}>{x.why[prefs.language === 'en' ? 'en' : 'zh']}</p>
                      <Tags of={x.tags} but={shelfBy} only={only} onPress={press} />
                    </div>
                    <button type="button" className={act} disabled={taking.includes(x.url)} onClick={() => void take(x)} {...tip(t('assistant.shelf.add'))}>
                      {taking.includes(x.url) ? <Loader2 size={ICON.md} className="animate-spin" /> : <Plus size={ICON.lg} />}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      )}
    </>
  );
}

/** What it is like, each word a way to the others like it. */
function Tags({ of, but, only, onPress }: { of: TagsOf | undefined; but: Side; only: ReadonlyMap<Side, string>; onPress: (side: Side, v: string) => void }) {
  const t = useT();
  const sides = (Object.keys(JUDGED) as Judged[]).filter((k) => k !== but && of?.[k]);
  if (!sides.length) return null;
  return (
    <div data-tags className="mt-1.5 flex flex-wrap gap-1">
      {sides.map((k) => (
        <button key={k} type="button" aria-pressed={only.get(k) === of![k]} onClick={() => onPress(k, of![k]!)} {...tip(t('facet.press', { side: t(`facet.${k}`) }))} aria-label={t(`facet.${k}.${of![k]}` as TKey)}
          className={clsx('rounded-md bg-[var(--color-bg-elev)] px-1.5 py-0.5 text-caption hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]', only.get(k) === of![k] ? 'text-[var(--color-accent)]' : 'text-[var(--color-fg-dim)]')}>
          {t(`facet.${k}.${of![k]}` as TKey)}
        </button>
      ))}
    </div>
  );
}

function SourceRow({ s, tasks, onSelectTask, children }: { children: ReactNode; s: Source; tasks: Task[]; onSelectTask?: (id: string) => void }) {
  const t = useT();
  return (
    <li data-source className="flex items-start gap-1 py-2.5">
      <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <button type="button" onClick={() => void openExternal(s.url)} className="inline-flex max-w-full items-center gap-1.5 text-left text-body font-medium hover:underline">
          <span className="min-w-0 truncate">{s.name}</span><ExternalLink size={ICON.sm} className="shrink-0 text-[var(--color-fg-dim)]" />
        </button>
        {s.why && <p className="text-label">{s.why}</p>}
        <p className={dim}>
          {(s.failed ?? 0) >= 4
            ? <span className="text-[var(--color-blocked-text)]">{t('assistant.sources.broken')}</span>
            : <>{t(s.feed ? 'assistant.sources.way.feed' : s.log ? 'assistant.sources.way.log' : 'assistant.sources.way.page')}{s.came ? t('assistant.sources.count', { came: s.came, told: s.told }) : t('assistant.sources.quiet')}{s.newestAt && <>{t('assistant.sources.newest')}<Day at={s.newestAt} /></>}</>}
        </p>
        {children}
        {s.goals.length > 0 && <div className="flex min-w-0 flex-wrap gap-x-3">{s.goals.map((id) => <TaskLink key={id} id={id} tasks={tasks} onSelectTask={onSelectTask} />)}</div>}
      </div>
      <button type="button" className={act} onClick={() => void unfollow(s.id)} {...tip(t('assistant.sources.remove'))}>
        <Trash2 size={ICON.md} />
      </button>
    </li>
  );
}
