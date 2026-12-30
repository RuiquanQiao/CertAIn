import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, Circle, CircleCheck, ExternalLink, FileUp, ImageUp, ListPlus, Loader2, MessageSquareText, Plus, Trash2, X } from 'lucide-react';
import { format, isSameYear } from 'date-fns';
import clsx from 'clsx';
import { store } from '@/db';
import { isTerminalStatus, type Task, type TimeBlock } from '@/types/domain';
import { FACES, NAME_MAX, type AssistantLook } from '@/types/prefs';
import { useAppPrefs } from '@/hooks/useAppPrefs';
import { addNote, closeNote, dropNote, editNote, loadNotebook, reopenNote, useNotebook, type NotebookEntry } from '@/lib/agent/notebook';
import { follow, followAll, loadSources, lookedAtNews, putAway, unfollow, useReceived, useSources, type Source } from '@/lib/agent/sources';
import { FIELDS, SHELF, type Shelved } from '@/lib/agent/shelf';
import { answerOverrun, forgetCorrected, leaveOverrun, spoken, undoCorrected, useStanding } from '@/lib/standing';
import { moreChoices, overruns } from '@/lib/overrun';
import { localDateString } from '@/lib/calendarDays';
import { DateTimePicker } from '@/components/ui/DateTimePicker';
import { openExternal } from '@/lib/openExternal';
import { tip } from '@/components/ui/tip';
import { translate, useDateFmt, useT } from '@/lib/i18n';
import { ICON } from '@/lib/iconSize';
import { FaceOf, useAssistantName } from '../chat/Avatar';

const TABS = ['notes', 'sources', 'look'] as const;
type Tab = (typeof TABS)[number];
const act =
  'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]';
const field =
  'field-sizing-content block w-full min-w-0 resize-none bg-transparent text-body outline-none placeholder:text-[var(--color-fg-dim)]';
const button =
  'inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--color-border)] px-3 text-label transition-colors hover:bg-[var(--color-bg-hover)] disabled:opacity-40';
const dim = 'text-label text-[var(--color-fg-dim)]';
const head = 'look-title text-heading';

/**
 * The assistant's page (docs/ai-agent.md 2.15): what it thinks deserves the
 * user's attention, news from outside, its own notebook, its sources and its
 * looks. It is a page to look at, not a second list of things to do: nothing
 * here can be ticked off except the assistant's own notes. A tab of the
 * workspace; `onBack` = shown in place of the conversation, for whoever has
 * that tab switched off.
 */
export function AssistantPage({ tasks, blocks, onBack, onSelectTask, onChange, onDiscuss }: {
  tasks: Task[];
  blocks: TimeBlock[];
  onBack?: () => void;
  onSelectTask?: (id: string) => void;
  onChange: () => Promise<void> | void;
  /** Hand a piece of news to the conversation, as a quotation. */
  onDiscuss: (quote: string) => void;
}) {
  const t = useT();
  const { prefs } = useAppPrefs();
  const name = useAssistantName();
  const [tab, setTab] = useState<Tab>('notes');
  useEffect(() => {
    void loadNotebook();
    void loadSources();
  }, []);
  return (
    <div
      data-assistant-page
      className="@container flex h-full min-h-0 flex-1 flex-col"
      onKeyDown={(e) => {
        if (!onBack || e.key !== 'Escape' || e.defaultPrevented) return;
        e.preventDefault();
        onBack();
      }}
    >
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[68rem] px-4 pb-10 pt-3 @2xl:px-6">
          {onBack && (
            <button type="button" autoFocus data-assistant-back className={clsx(act, '-ml-1.5')} onClick={onBack} {...tip(t('assistant.back'))}>
              <ArrowLeft size={ICON.lg} />
            </button>
          )}
          <div className={clsx('flex items-center gap-4', onBack ? 'mt-1' : 'mt-3')}>
            <FaceOf look={prefs.assistant} size="4rem" />
            <div className="min-w-0">
              <h2 className="look-title truncate text-title">{name}</h2>
              <p className={dim}>{t('assistant.about')}</p>
            </div>
          </div>
          <div role="tablist" className="mt-5 flex flex-wrap gap-1 border-b border-[var(--color-border)] pb-2">
            {TABS.map((k) => (
              <button key={k} type="button" role="tab" data-assistant-tab={k} aria-selected={tab === k} data-on={tab === k || undefined} className="ws-tab" onClick={() => setTab(k)}>
                {t(`assistant.tab.${k}`)}
              </button>
            ))}
          </div>
          <div role="tabpanel" className="mt-5">
            {tab === 'notes' ? (
              <div className="grid grid-cols-1 gap-x-10 gap-y-8 @4xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
                <div className="min-w-0 space-y-8">
                  <Attention tasks={tasks} blocks={blocks} onSelectTask={onSelectTask} onChange={onChange} />
                  <News tasks={tasks} onSelectTask={onSelectTask} onDiscuss={onDiscuss} onSources={() => setTab('sources')} />
                </div>
                <section className="min-w-0">
                  <h3 className={head}>{t('assistant.notes.title')}</h3>
                  <Notes tasks={tasks} onSelectTask={onSelectTask} onChange={onChange} />
                </section>
              </div>
            ) : <div className="max-w-[46rem]">{tab === 'sources' ? <Sources tasks={tasks} onSelectTask={onSelectTask} /> : <Looks />}</div>}
          </div>
        </div>
      </div>
    </div>
  );
}

// ── What deserves attention ───────────────────────────────────────────────
/** Read off the tasks: settled there, or here through the same tasks. */
function Attention({ tasks, blocks, onSelectTask, onChange }: { tasks: Task[]; blocks: TimeBlock[]; onSelectTask?: (id: string) => void; onChange: () => Promise<void> | void }) {
  const t = useT();
  const s = useStanding();
  const byId = new Map(tasks.map((x) => [x.id, x] as const));
  const over = !s ? [] : overruns(tasks, blocks, Date.now()).filter(({ task: x }) => s.asked[x.id] === x.estimateMinutes && s.quiet[x.id] !== x.estimateMinutes);
  const late = !s ? [] : Object.entries(s.short).flatMap(([id, min]) => {
    const task = byId.get(id);
    return task?.deadline && task.deadline === s.late[id] && !isTerminalStatus(task.status) ? [{ task, min }] : [];
  });
  const corrected = !s ? [] : s.corrected.filter((c) => byId.get(c.taskId)?.estimateMinutes === c.to && !isTerminalStatus(byId.get(c.taskId)!.status));
  const row = 'py-3 [overflow-wrap:anywhere]';
  const then = (work: Promise<unknown>) => void work.then(() => onChange());
  return (
    <section data-attention>
      <h3 className={head}>{t('assistant.attention.title')}</h3>
      <p className={dim}>{t(over.length + late.length + corrected.length ? 'assistant.attention.hint' : 'assistant.attention.none')}</p>
      {over.length + late.length + corrected.length > 0 && (
        <ul className="mt-3 divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
          {late.map(({ task, min }) => (
            <li key={task.id} data-matter="late" className={row}>
              <TaskLink big id={task.id} tasks={tasks} onSelectTask={onSelectTask} />
              <p className="text-label">{t('assistant.attention.late', { date: localDateString(task.deadline!), short: spoken(t, min) })}</p>
            </li>
          ))}
          {over.map(({ task, spentMin }) => (
            <li key={task.id} data-matter="over" className={row}>
              <TaskLink big id={task.id} tasks={tasks} onSelectTask={onSelectTask} />
              <p className="text-label">{t('assistant.attention.over', { spent: spoken(t, spentMin), est: spoken(t, task.estimateMinutes!) })}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {moreChoices(task.estimateMinutes!).map((m) => (
                  <button key={m} type="button" className={button} onClick={() => then(answerOverrun(task, spentMin, m))}>{t('desk.over.more', { d: spoken(t, m) })}</button>
                ))}
                <button type="button" className={button} onClick={() => then(answerOverrun(task, spentMin, null))}>{t('desk.over.done')}</button>
                <button type="button" className={button} onClick={() => void leaveOverrun(task)}>{t('assistant.attention.leave')}</button>
              </div>
            </li>
          ))}
          {corrected.map((c) => (
            <li key={c.at + c.taskId} data-matter="corrected" className={row}>
              <TaskLink big id={c.taskId} tasks={tasks} onSelectTask={onSelectTask} />
              <p className="text-label">
                {t('assistant.attention.corrected', { from: spoken(t, c.from), to: spoken(t, c.to), why: c.why.replace(/[。.]+$/, '') })}
                {c.moved > 0 && t('assistant.attention.moved', { n: c.moved })}
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" className={button} onClick={() => then(undoCorrected(c))}>{t('assistant.attention.undo')}</button>
                <button type="button" className={button} onClick={() => void forgetCorrected(c)}>{t('assistant.attention.fine')}</button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ── News from outside ─────────────────────────────────────────────────────
const PAGE = 30;
function News({ tasks, onSelectTask, onDiscuss, onSources }: { tasks: Task[]; onSelectTask?: (id: string) => void; onDiscuss: (quote: string) => void; onSources: () => void }) {
  const t = useT();
  const { prefs } = useAppPrefs();
  const all = useReceived();
  const sources = useSources();
  const [shown, setShown] = useState(0);
  // Seen by being on the screen: this only runs while the page is.
  useEffect(() => void lookedAtNews(), [all]);
  const newest = [...all].sort((a, b) => b.foundAt - a.foundAt || (b.at ?? 0) - (a.at ?? 0));
  const told = newest.filter((r) => r.verdict && !r.away);
  const asked = Math.max(0, ...sources.map((s) => s.okAt ?? 0));
  return (
    <section data-news>
      <h3 className={head}>{t('assistant.news.title')}</h3>
      <p className={dim}>
        {!prefs.worldWatch ? t('assistant.sources.off') : !sources.length ? t('assistant.news.choosing') : (
          <>
            {t(told.length ? 'assistant.news.some' : 'assistant.news.none')}{' '}
            <button type="button" className="text-[var(--color-accent)] hover:underline" onClick={onSources}>{t('assistant.news.sources', { n: sources.length })}</button>
            {asked > 0 && <>{t('assistant.news.asked')}<Day at={asked} time /></>}
          </>
        )}
      </p>
      {told.length > 0 && (
        <ul className="mt-3 divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
          {told.map((r) => (
            <li key={r.id} data-told className="flex items-start gap-1 py-3">
              <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                <button type="button" onClick={() => void openExternal(r.url)} className="text-left text-body font-medium hover:underline">{r.verdict!.what}</button>
                <p className="mt-0.5 text-label">{r.verdict!.effect}</p>
                <div className={clsx(dim, 'mt-1 flex min-w-0 flex-wrap gap-x-3')}>
                  <span>{r.from}</span><Day at={r.at ?? r.foundAt} />
                  {r.verdict!.goal && <TaskLink id={r.verdict!.goal} tasks={tasks} onSelectTask={onSelectTask} />}
                </div>
              </div>
              <button type="button" className={act} onClick={() => onDiscuss(`${r.verdict!.what}（${r.from}，${localDateString(r.at ?? r.foundAt)}，${r.url}）`)} {...tip(t('assistant.news.discuss'))}>
                <MessageSquareText size={ICON.md} />
              </button>
              <button type="button" className={act} onClick={() => void putAway(r.id)} {...tip(t('assistant.news.away'))}>
                <X size={ICON.md} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {all.length > 0 && (
        <button type="button" data-all-news aria-expanded={shown > 0} className={clsx(button, 'mt-4')} onClick={() => setShown((n) => (n ? 0 : PAGE))}>
          {t(shown ? 'assistant.news.hideAll' : 'assistant.news.showAll', { n: all.length })}
        </button>
      )}
      {shown > 0 && (
        <>
          <ul className="mt-3 divide-y divide-[var(--color-border)]">
            {newest.slice(0, shown).map((r) => (
              <li key={r.id} data-received className="py-2 [overflow-wrap:anywhere]">
                <button type="button" onClick={() => void openExternal(r.url)} className="text-left text-body hover:underline">{r.title}</button>
                <div className={clsx(dim, 'flex flex-wrap gap-x-3')}><span>{r.from}</span><Day at={r.at ?? r.foundAt} /></div>
              </li>
            ))}
          </ul>
          {newest.length > shown && <button type="button" className={clsx(button, 'mt-2')} onClick={() => setShown((n) => n + PAGE)}>{t('assistant.news.more')}</button>}
        </>
      )}
    </section>
  );
}

function TaskLink({ id, tasks, onSelectTask, big }: { big?: true; id: string; tasks: Task[]; onSelectTask?: (id: string) => void }) {
  const task = tasks.find((x) => x.id === id);
  if (!task) return null;
  return (
    <button type="button" onClick={() => onSelectTask?.(id)} className={clsx('min-w-0 max-w-full truncate text-left hover:underline', big ? 'block text-body font-medium' : 'text-label text-[var(--color-accent)]')}>
      {task.title}
    </button>
  );
}

// ── Its notebook ──────────────────────────────────────────────────────────
function Notes({ tasks, onSelectTask, onChange }: { tasks: Task[]; onSelectTask?: (id: string) => void; onChange: () => Promise<void> | void }) {
  const t = useT();
  const all = useNotebook();
  const [draft, setDraft] = useState('');
  const [showDone, setShowDone] = useState(false);
  const open = all.filter((e) => !e.doneAt).sort((a, b) => (a.due ?? Infinity) - (b.due ?? Infinity) || b.createdAt - a.createdAt);
  const done = all.filter((e) => e.doneAt).sort((a, b) => b.doneAt! - a.doneAt!);
  const add = () => {
    if (draft.trim()) void addNote({ text: draft });
    setDraft('');
  };
  const toTask = async (e: NotebookEntry) => {
    const task = await store.createTask({ title: e.text, status: 'todo' });
    await closeNote(e.id, t('assistant.notes.became'));
    await onChange();
    onSelectTask?.(task.id);
  };
  return (
    <>
      <p className={dim}>{t('assistant.notes.hint')}</p>
      <ul className="mt-3 divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
        {open.map((e) => (
          <li key={e.id} data-note className="flex items-start gap-1 py-2">
            <button type="button" className={act} onClick={() => void closeNote(e.id)} {...tip(t('assistant.notes.done'))}>
              <Circle size={ICON.lg} />
            </button>
            <div className="min-w-0 flex-1 py-1.5">
              <textarea
                rows={1}
                key={e.text}
                defaultValue={e.text}
                aria-label={t('assistant.notes.text')}
                className={field}
                onBlur={(x) => x.target.value.trim() !== e.text && void editNote(e.id, { text: x.target.value })}
                onKeyDown={(x) => {
                  if (x.key !== 'Enter' || x.nativeEvent.isComposing) return;
                  x.preventDefault();
                  x.currentTarget.blur();
                }}
              />
              <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                <span className="-ml-1.5 inline-flex"><DateTimePicker value={e.due} placeholder={t('assistant.notes.remind')} onChange={(due) => void editNote(e.id, { due: due ?? null })} /></span>
                {e.everyDays && <span className={dim}>{t('assistant.notes.every', { n: e.everyDays })}</span>}
                {e.taskId && <TaskLink id={e.taskId} tasks={tasks} onSelectTask={onSelectTask} />}
              </div>
            </div>
            <button type="button" className={act} onClick={() => void toTask(e)} {...tip(t('assistant.notes.toTask'))}>
              <ListPlus size={ICON.md} />
            </button>
            <button type="button" className={act} onClick={() => void dropNote(e.id)} {...tip(t('common.delete'))}>
              <Trash2 size={ICON.md} />
            </button>
          </li>
        ))}
        <li className="flex items-start gap-1 py-2">
          <button type="button" className={act} onMouseDown={(x) => x.preventDefault()} onClick={add} {...tip(t('assistant.notes.add'))}>
            <Plus size={ICON.lg} />
          </button>
          <textarea
            rows={1}
            value={draft}
            data-note-new
            aria-label={t('assistant.notes.add')}
            placeholder={t('assistant.notes.placeholder')}
            className={clsx(field, 'flex-1 py-1.5')}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={add}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
              e.preventDefault();
              add();
            }}
          />
        </li>
      </ul>
      {done.length > 0 && (
        <>
          <button type="button" aria-expanded={showDone} onClick={() => setShowDone((v) => !v)} className={clsx(button, 'mt-5')}>
            {t(showDone ? 'assistant.notes.hideDone' : 'assistant.notes.showDone', { n: done.length })}
          </button>
          {showDone && (
            <ul className="mt-2 divide-y divide-[var(--color-border)]">
              {done.slice(0, 100).map((e) => (
                <li key={e.id} className="flex items-start gap-1 py-1.5">
                  <button type="button" className={clsx(act, 'text-[var(--color-accent)]')} onClick={() => void reopenNote(e.id)} {...tip(t('assistant.notes.reopen'))}>
                    <CircleCheck size={ICON.lg} />
                  </button>
                  <div className="min-w-0 flex-1 py-1.5 [overflow-wrap:anywhere]">
                    <div className="text-body">{e.text}</div>
                    <div className={dim}><Day at={e.doneAt!} />{e.result && t('assistant.notes.result', { x: e.result })}</div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </>
  );
}

function Day({ at, time }: { at: number; time?: true }) {
  const t = useT();
  const { locale } = useDateFmt();
  return <span className="tabular-nums">{format(at, t(isSameYear(at, Date.now()) ? 'chat.fmt.day' : 'chat.fmt.year'), { locale })}{time && ` ${format(at, 'HH:mm')}`}</span>;
}

// ── What it keeps an eye on ───────────────────────────────────────────────
function Sources({ tasks, onSelectTask }: { tasks: Task[]; onSelectTask?: (id: string) => void }) {
  const t = useT();
  const all = useSources();
  const { prefs } = useAppPrefs();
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
      {all.length === 0
        ? <p className={clsx(dim, 'mt-6')}>{t('assistant.sources.none')}</p>
        : (
          <ul className="mt-4 divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
            {[...all].sort((a, b) => b.told - a.told || (b.newestAt ?? b.addedAt) - (a.newestAt ?? a.addedAt)).map((s) => <SourceRow key={s.id} s={s} tasks={tasks} onSelectTask={onSelectTask} />)}
          </ul>
        )}
      {shelf.length > 0 && (
        <section data-shelf className="mt-8">
          <h3 className={head}>{t('assistant.shelf.title')}</h3>
          <p className={dim}>{t('assistant.shelf.hint')}</p>
          {FIELDS.filter((f) => shelf.some((x) => x.field === f)).map((f) => (
            <div key={f} className="mt-5">
              <h4 className="text-label font-medium">{t(`assistant.shelf.${f}`)}</h4>
              <ul className="mt-1 divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
                {shelf.filter((x) => x.field === f).map((x) => (
                  <li key={x.url} data-shelved className="flex items-center gap-2 py-2">
                    <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                      <button type="button" onClick={() => void openExternal(x.home ?? x.url)} className="text-left text-body hover:underline">{x.name}</button>
                      <p className={dim}>{x.why[prefs.language === 'en' ? 'en' : 'zh']}</p>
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

function SourceRow({ s, tasks, onSelectTask }: { s: Source; tasks: Task[]; onSelectTask?: (id: string) => void }) {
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
        {s.goals.length > 0 && <div className="flex min-w-0 flex-wrap gap-x-3">{s.goals.map((id) => <TaskLink key={id} id={id} tasks={tasks} onSelectTask={onSelectTask} />)}</div>}
      </div>
      <button type="button" className={act} onClick={() => void unfollow(s.id)} {...tip(t('assistant.sources.remove'))}>
        <Trash2 size={ICON.md} />
      </button>
    </li>
  );
}

// ── How it looks ──────────────────────────────────────────────────────────
/** A picture of the user's own, cut square and made small. */
async function smallPicture(f: File): Promise<string> {
  const img = await createImageBitmap(f);
  const side = Math.min(img.width, img.height);
  const c = document.createElement('canvas');
  c.width = c.height = 160;
  const g = c.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 160, 160);
  return c.toDataURL('image/webp', 0.86);
}
function Looks() {
  const t = useT();
  const { prefs, update } = useAppPrefs();
  const { assistant } = prefs;
  const file = useRef<HTMLInputElement | null>(null);
  const [bad, setBad] = useState(false);
  const own = assistant.face.startsWith('data:');
  const set = (p: Partial<AssistantLook>) => update({ assistant: { ...assistant, ...p } });
  const ring = (on: boolean) => clsx('relative rounded-full outline-2 outline-offset-2 transition-[outline-color]', on ? 'outline-[var(--color-accent)]' : 'outline-transparent hover:outline-[var(--color-border)]');
  const tick = <span className="absolute -bottom-0.5 -right-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-[var(--color-accent-fill)] text-[var(--color-on-accent)]"><Check size={ICON.xs} /></span>;
  return (
    <>
      <label className="block">
        <span className="text-body font-medium">{t('assistant.look.name')}</span>
        <input
          key={assistant.name}
          defaultValue={assistant.name}
          maxLength={NAME_MAX}
          data-assistant-name
          placeholder={translate('assistant.name', prefs.language)}
          onBlur={(e) => e.target.value.trim() !== assistant.name && set({ name: e.target.value.trim() })}
          onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && e.currentTarget.blur()}
          className="mt-2 block h-9 w-full max-w-64 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-3 text-body outline-none placeholder:text-[var(--color-fg-dim)] focus:border-[var(--color-accent)]"
        />
      </label>
      <div id="assistant-face" className="mt-6 text-body font-medium">{t('assistant.look.face')}</div>
      <div role="radiogroup" aria-labelledby="assistant-face" className="mt-3 flex flex-wrap gap-4">
        {FACES.map((f, i) => (
          <button key={f} type="button" role="radio" aria-checked={assistant.face === f} aria-label={t('assistant.look.face.n', { n: i + 1 })} data-face={f} className={ring(assistant.face === f)} onClick={() => set({ face: f })}>
            <FaceOf look={{ name: '', face: f }} size="4rem" />{assistant.face === f && tick}
          </button>
        ))}
        {own && <span role="radio" aria-checked className={ring(true)}><FaceOf look={assistant} size="4rem" />{tick}</span>}
      </div>
      <button type="button" className={clsx(button, 'mt-4')} onClick={() => file.current?.click()}>
        <ImageUp size={ICON.md} />{t('assistant.look.upload')}
      </button>
      {bad && <p role="alert" className="mt-2 text-label text-[var(--color-blocked-text)]">{t('assistant.look.bad')}</p>}
      <input ref={file} type="file" accept="image/*" className="hidden" onChange={(e) => {
        const f = e.target.files?.[0];
        e.target.value = '';
        setBad(false);
        if (f) smallPicture(f).then((face) => set({ face: face as AssistantLook['face'] }), () => setBad(true));
      }} />
    </>
  );
}
