import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Check, Circle, CircleCheck, ExternalLink, FileUp, ImageUp, ListPlus, Loader2, Plus, Trash2, Undo2, X } from 'lucide-react';
import clsx from 'clsx';
import { store } from '@/db';
import { isTerminalStatus, type Task, type TimeBlock } from '@/types/domain';
import { FACES, NAME_MAX, type AssistantLook } from '@/types/prefs';
import { useAppPrefs } from '@/hooks/useAppPrefs';
import { addNote, closeNote, dropNote, editNote, loadNotebook, reopenNote, useNotebook, type NotebookEntry } from '@/lib/agent/notebook';
import { follow, followAll, loadSources, seeAgain, unfollow, useLess, useSources, type Source } from '@/lib/agent/sources';
import { dropAim, loadSelf, takeUp, useSelf } from '@/lib/agent/self';
import { FIELDS, SHELF, type Shelved } from '@/lib/agent/shelf';
import { answerDate, answerOverrun, leaveOverrun, outlookOf, spoken, useStanding } from '@/lib/standing';
import { moreChoices, overruns } from '@/lib/overrun';
import { localDateString } from '@/lib/calendarDays';
import type { TaskTreeIndex } from '@/lib/taskTree';
import { planDayOf } from '@/lib/today';
import { DateTimePicker } from '@/components/ui/DateTimePicker';
import { openExternal } from '@/lib/openExternal';
import { tip } from '@/components/ui/tip';
import { translate, useT } from '@/lib/i18n';
import { ICON } from '@/lib/iconSize';
import { FaceOf, useAssistantName } from '../chat/Avatar';
import { Blueprint, Changes } from './Blueprint';
import { Brief } from './Brief';
import { Day, act, button, dim, head } from './parts';

const TABS = ['overview', 'notes', 'sources', 'look'] as const;
type Tab = (typeof TABS)[number];
const field =
  'field-sizing-content block w-full min-w-0 resize-none bg-transparent text-body outline-none placeholder:text-[var(--color-fg-dim)]';
/**
 * The blueprint, and what the assistant looks after beside it (docs/ai-agent.md
 * 2.15, 2.16): where every goal is heading, the one question it cannot settle
 * itself, the brief of the day, and what changed with what came of it; on
 * further tabs its notebook, its sources and its looks. Nothing here is a
 * second list of things to do. A tab of the workspace; `onBack` = shown in
 * place of the conversation, for whoever has that tab switched off.
 */
export function AssistantPage({ tasks, index, blocks, onBack, onSelectTask, onChange, onDiscuss, onAsk }: {
  tasks: Task[];
  index: TaskTreeIndex;
  blocks: TimeBlock[];
  onBack?: () => void;
  onSelectTask?: (id: string) => void;
  onChange: () => Promise<void> | void;
  /** Hand a piece of news to the conversation, as a quotation. */
  onDiscuss: (quote: string) => void;
  /** Put words into the conversation's box, for the user to send. */
  onAsk: (text: string) => void;
}) {
  const t = useT();
  const { prefs } = useAppPrefs();
  const name = useAssistantName();
  const [tab, setTab] = useState<Tab>('overview');
  const [today, setToday] = useState(() => planDayOf(Date.now(), prefs.dayStartHour));
  useEffect(() => {
    const id = setInterval(() => setToday(planDayOf(Date.now(), prefs.dayStartHour)), 60_000);
    return () => clearInterval(id);
  }, [prefs.dayStartHour]);
  const plan = useMemo(
    () => outlookOf({ tasks, index, blocks, now: Date.now(), prefs, memory: '' }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `today`: another day, another outlook
    [tasks, index, blocks, prefs, today],
  );
  useEffect(() => {
    void loadNotebook();
    void loadSources();
    void loadSelf();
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
          {/* Beside the conversation the assistant is there already. */}
          {onBack && (
            <>
              <button type="button" autoFocus data-assistant-back className={clsx(act, '-ml-1.5')} onClick={onBack} {...tip(t('assistant.back'))}>
                <ArrowLeft size={ICON.lg} />
              </button>
              <div className="mb-3 mt-1 flex items-center gap-3">
                <FaceOf look={prefs.assistant} size="2.5rem" />
                <div className="min-w-0">
                  <h2 className="truncate text-heading font-medium">{name}</h2>
                  <p className={dim}>{t('assistant.about')}</p>
                </div>
              </div>
            </>
          )}
          <div role="tablist" className="flex flex-wrap gap-1 border-b border-[var(--color-border)] pb-2">
            {TABS.map((k) => (
              <button key={k} type="button" role="tab" data-assistant-tab={k} aria-selected={tab === k} data-on={tab === k || undefined} className="ws-tab" onClick={() => setTab(k)}>
                {t(`assistant.tab.${k}`)}
              </button>
            ))}
          </div>
          <div role="tabpanel" className="mt-5">
            {tab === 'overview' ? (
              <div className="space-y-9">
                <Blueprint plan={plan} onSelectTask={onSelectTask} onAsk={onAsk} />
                <Attention tasks={tasks} blocks={blocks} onSelectTask={onSelectTask} onChange={onChange} />
                <div className="grid grid-cols-1 gap-x-12 gap-y-9 @4xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
                  <div className="min-w-0"><Brief tasks={tasks} onSelectTask={onSelectTask} onDiscuss={onDiscuss} onSources={() => setTab('sources')} /></div>
                  <div className="min-w-0"><Changes tasks={tasks} onSelectTask={onSelectTask} onChange={onChange} /></div>
                </div>
              </div>
            ) : <div className="max-w-[46rem]">{tab === 'notes' ? <div className="space-y-9"><Self /><Notes tasks={tasks} onSelectTask={onSelectTask} onChange={onChange} /></div> : tab === 'sources' ? <Sources tasks={tasks} onSelectTask={onSelectTask} /> : <Looks />}</div>}
          </div>
        </div>
      </div>
    </div>
  );
}

// ── What only the user can say ────────────────────────────────────────────
/** Fixed dates that do not fit, and one question at a time: whatever the
 *  assistant can settle itself never gets here. */
function Attention({ tasks, blocks, onSelectTask, onChange }: { tasks: Task[]; blocks: TimeBlock[]; onSelectTask?: (id: string) => void; onChange: () => Promise<void> | void }) {
  const t = useT();
  const s = useStanding();
  if (!s) return null;
  const over = overruns(tasks, blocks, Date.now()).filter(({ task: x }) => s.asked[x.id] === x.estimateMinutes && s.quiet[x.id] !== x.estimateMinutes);
  const unsure = tasks.filter((x) => x.deadline !== undefined && !x.auto?.deadline && !isTerminalStatus(x.status) && x.archivedAt === undefined && s.dates[x.id]?.whose === 'unsure' && s.dates[x.id]!.due === x.deadline);
  const late = tasks.filter((x) => x.deadline !== undefined && s.short[x.id] !== undefined && x.deadline === s.late[x.id] && !isTerminalStatus(x.status));
  const asking = over.length + unsure.length;
  if (!asking && !late.length) return null;
  const then = (work: Promise<unknown>) => void work.then(() => onChange());
  const row = 'py-3 [overflow-wrap:anywhere]';
  const first = over[0];
  const date = first ? undefined : unsure[0];
  return (
    <section data-attention>
      <h3 className={head}>{t(asking ? 'attention.ask' : 'attention.late.title')}</h3>
      <ul className="mt-2 divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
        {first && (
          <li data-matter="over" className={row}>
            <TaskLink big id={first.task.id} tasks={tasks} onSelectTask={onSelectTask} />
            <p className="text-label">{t('attention.over', { spent: spoken(t, first.spentMin), est: spoken(t, first.task.estimateMinutes!) })}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {moreChoices(first.task.estimateMinutes!).map((m) => (
                <button key={m} type="button" className={button} onClick={() => then(answerOverrun(first.task, first.spentMin, m))}>{t('desk.over.more', { d: spoken(t, m) })}</button>
              ))}
              <button type="button" className={button} onClick={() => then(answerOverrun(first.task, first.spentMin, null))}>{t('desk.over.done')}</button>
              <button type="button" className={button} onClick={() => void leaveOverrun(first.task)}>{t('attention.leave')}</button>
            </div>
          </li>
        )}
        {date && (
          <li data-matter="date" className={row}>
            <TaskLink big id={date.id} tasks={tasks} onSelectTask={onSelectTask} />
            <p className="text-label">{t('attention.date', { date: localDateString(date.deadline!) })}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" className={button} onClick={() => then(answerDate(date, 'own'))}>{t('attention.date.own')}</button>
              <button type="button" className={button} onClick={() => then(answerDate(date, 'outside'))}>{t('attention.date.outside')}</button>
            </div>
          </li>
        )}
        {late.map((x) => (
          <li key={x.id} data-matter="late" className={row}>
            <TaskLink big id={x.id} tasks={tasks} onSelectTask={onSelectTask} />
            <p className="text-label">{t('attention.late', { date: localDateString(x.deadline!), short: spoken(t, s.short[x.id]!) })}</p>
          </li>
        ))}
      </ul>
      {asking > 1 && <p className={clsx(dim, 'mt-1')}>{t('attention.more', { n: asking - 1 })}</p>}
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

// ── What it is after, and what it has done about it ───────────────────────
const LOG_PAGE = 5;
function Self() {
  const t = useT();
  const { aims, log, passed } = useSelf();
  const [shown, setShown] = useState(LOG_PAGE);
  const line = 'flex items-start gap-1 py-2';
  return (
    <>
      <section data-aims>
        <h3 className={head}>{t('self.aims')}</h3>
        <p className={clsx(dim, 'mt-1')}>{t('self.aims.hint')}</p>
        {aims.length > 0 ? (
          <ul className="mt-3 divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
            {aims.map((a) => (
              <li key={a} className={line}>
                <p className="min-w-0 flex-1 py-1 text-body [overflow-wrap:anywhere]">{a}</p>
                <button type="button" className={act} onClick={() => void dropAim(a)} {...tip(t('common.delete'))}><Trash2 size={ICON.md} /></button>
              </li>
            ))}
          </ul>
        ) : <p className={clsx(dim, 'mt-3')}>{t('self.aims.none')}</p>}
      </section>
      {log.length > 0 && (
        <section data-work-log>
          <h3 className={head}>{t('self.log')}</h3>
          <ol className="mt-3 divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
            {log.slice(0, shown).map((w) => (
              <li key={w.day} className="py-3 [overflow-wrap:anywhere]">
                <p className={dim}><Day at={w.at} time /></p>
                <p className="mt-0.5 text-body">{w.did}</p>
                {w.looked.length > 0 && <ul className="mt-1 text-label text-[var(--color-fg-dim)]">{w.looked.map((x) => <li key={x}>{t('self.log.looked', { x })}</li>)}</ul>}
                {w.next && <p className="mt-1 text-label text-[var(--color-fg-dim)]">{t('self.log.next', { x: w.next })}</p>}
              </li>
            ))}
          </ol>
          {log.length > shown && <button type="button" className={clsx(button, 'mt-2')} onClick={() => setShown((n) => n + 10)}>{t('self.log.more')}</button>}
        </section>
      )}
      {passed.length > 0 && (
        <section data-passed>
          <h3 className={head}>{t('self.passed')}</h3>
          <p className={clsx(dim, 'mt-1')}>{t('self.passed.hint')}</p>
          <ul className="mt-3 divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
            {passed.map((x) => (
              <li key={x.topic} className={line}>
                <div className="min-w-0 flex-1 py-1 [overflow-wrap:anywhere]">
                  <p className="text-body font-medium">{x.topic}</p>
                  <p className="text-label">{x.why}</p>
                  {x.back && <p className="text-label text-[var(--color-fg-dim)]">{t('self.passed.back', { x: x.back })}</p>}
                </div>
                <button type="button" className={act} onClick={() => void takeUp(x.topic)} {...tip(t('self.passed.undo'))}><Undo2 size={ICON.md} /></button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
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
    <section>
      <h3 className={head}>{t('self.notes')}</h3>
      <p className={clsx(dim, 'mt-1')}>{t('assistant.notes.hint')}</p>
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
    </section>
  );
}

// ── What it keeps an eye on ───────────────────────────────────────────────
function Sources({ tasks, onSelectTask }: { tasks: Task[]; onSelectTask?: (id: string) => void }) {
  const t = useT();
  const all = useSources();
  const less = useLess();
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
