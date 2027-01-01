import { useEffect, useRef, useState } from 'react';
import { Check, Circle, CircleCheck, CircleHelp, ImageUp, ListPlus, MessageSquareText, Newspaper, NotebookPen, Plus, Rss, Trash2, Undo2, UserCircle2 } from 'lucide-react';
import clsx from 'clsx';
import { store } from '@/db';
import type { Task, TimeBlock, ViewKey } from '@/types/domain';
import { FACES, NAME_MAX, type AssistantLook } from '@/types/prefs';
import { useAppPrefs } from '@/hooks/useAppPrefs';
import { addNote, closeNote, dropNote, editNote, loadNotebook, reopenNote, useNotebook, type NotebookEntry } from '@/lib/agent/notebook';
import { loadSources } from '@/lib/agent/sources';
import { dropAim, dropTrial, loadSelf, takeUp, useSelf } from '@/lib/agent/self';
import { loadCraft, strike, useHabits } from '@/lib/agent/craft';
import { planDayOf } from '@/lib/today';
import { DateTimePicker } from '@/components/ui/DateTimePicker';
import { tip } from '@/components/ui/tip';
import { translate, useT } from '@/lib/i18n';
import { ICON } from '@/lib/iconSize';
import { theDraft, theMessages, theRun, useChats } from '@/lib/agent/chats';
import { orderViews } from '@/lib/modules';
import { FaceOf, useAssistantName, type Mood } from '../chat/Avatar';
import { HowItWorks } from '../chat/HowItWorks';
import { ChatMark, NewsDot } from '../marks';
import { Attention } from './BlueprintPage';
import { Changes } from './Blueprint';
import { Brief } from './Brief';
import { Places } from './Places';
import { Sources } from './Sources';
import { Told } from './Told';
import { Day, TaskLink, act, button, dim, head } from './parts';

/** `look` is reached through its portrait, the rest are listed. */
const LISTED = ['talk', 'brief', 'notes', 'you', 'sources', 'how'] as const;
export type Section = (typeof LISTED)[number] | 'look';
const ICONS = { talk: MessageSquareText, brief: Newspaper, notes: NotebookPen, you: UserCircle2, sources: Rss, how: CircleHelp };
const field =
  'field-sizing-content block w-full min-w-0 resize-none bg-transparent text-body outline-none placeholder:text-[var(--color-fg-dim)]';
/**
 * The assistant's own page (docs/ai-agent.md 6.1): it is there, one can see it
 * is ready to listen, and it asks to be told; beside it everything of its own,
 * the conversation first. What the two of them make of it is on the other tabs.
 */
export function AssistantPage({ section, onSection, chat, profile, tasks, blocks, views, onView, onSelectTask, onChange, onDiscuss }: {
  section: Section;
  onSection: (s: Section) => void;
  /** The conversation. */
  chat: React.ReactNode;
  /** What it knows of the user. */
  profile: React.ReactNode;
  tasks: Task[];
  /** The user's own pages, in their order. */
  views: readonly ViewKey[];
  onView: (v: ViewKey) => void;
  blocks: TimeBlock[];
  onSelectTask?: (id: string) => void;
  onChange: () => Promise<void> | void;
  /** Hand a piece of news to the conversation, as a quotation. */
  onDiscuss: (quote: string) => void;
}) {
  const t = useT();
  const { prefs } = useAppPrefs();
  const name = useAssistantName();
  useEffect(() => {
    void loadNotebook();
    void loadSources();
    void loadSelf();
    void loadCraft();
  }, []);
  return (
    <div data-assistant-page className="@container h-full">
      <div className="flex h-full min-h-0 flex-col @3xl:flex-row">
        <aside className="flex shrink-0 flex-col border-b border-[var(--color-border)] bg-[var(--color-bg-elev)] @3xl:w-64 @3xl:overflow-y-auto @3xl:border-b-0 @3xl:border-r">
          <Presence name={name} onLook={() => onSection('look')} looking={section === 'look'} />
          <div role="tablist" aria-label={name} data-layout-viewport className="flex gap-0.5 overflow-x-auto px-2 pb-2 [scrollbar-width:none] @3xl:flex-col @3xl:overflow-visible @3xl:px-3 @3xl:pb-4">
            {LISTED.map((k) => {
              const Icon = ICONS[k];
              return (
                <button
                  key={k}
                  type="button"
                  role="tab"
                  data-assistant-tab={k}
                  aria-selected={section === k}
                  onClick={() => onSection(k)}
                  className={clsx(
                    'flex h-9 shrink-0 items-center gap-2.5 whitespace-nowrap rounded-lg px-2.5 text-body transition-colors',
                    section === k ? 'bg-[var(--color-accent)]/12 text-[var(--color-fg)]' : 'text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]',
                    k === 'how' && '@3xl:mt-3',
                  )}
                >
                  <Icon size={ICON.lg} className="shrink-0" />
                  <span>{t(`assistant.tab.${k}`)}</span>
                  {k === 'talk' && section !== k && <ChatMark />}
                  {k === 'brief' && section !== k && <NewsDot />}
                </button>
              );
            })}
          </div>
        </aside>
        <div className="min-h-0 min-w-0 flex-1" role="tabpanel">
          {section === 'talk' ? chat : (
            <div className="@container h-full overflow-y-auto">
              <div className="mx-auto w-full max-w-[46rem] px-4 pb-10 pt-6 @2xl:px-6">
                {section === 'brief' ? <Brief tasks={tasks} onSelectTask={onSelectTask} onDiscuss={onDiscuss} onSources={() => onSection('sources')} />
                  : section === 'notes' ? <div className="space-y-9">
                    {/* For whoever has the blueprint switched off, this is where it is asked and told. */}
                    {!views.includes('desk') && <><Attention tasks={tasks} blocks={blocks} onSelectTask={onSelectTask} onChange={onChange} /><Changes tasks={tasks} onSelectTask={onSelectTask} onChange={onChange} /></>}
                    <Told tasks={tasks} onSelectTask={onSelectTask} onTalk={() => onSection('talk')} onProfile={() => onSection('you')} />
                    <Notes tasks={tasks} onSelectTask={onSelectTask} onChange={onChange} /><Habits /><Places /><Self /></div>
                  : section === 'you' ? profile
                  : section === 'sources' ? <Sources tasks={tasks} onSelectTask={onSelectTask} />
                  : section === 'how' ? <HowItWorks views={orderViews(views, prefs.sidebarOrder)} onView={onView} full />
                  : <Looks />}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** Things worth telling it, one a day; the first until it has been told a little. */
const INVITES = 8;
const FEW = 12;
/** It, as one would find it: attending to whoever is speaking, thinking while
 *  it answers, and otherwise asking to be told. */
function Presence({ name, onLook, looking }: { name: string; onLook: () => void; looking: boolean }) {
  const t = useT();
  const { prefs } = useAppPrefs();
  useChats();
  const mood: Mood = theRun() ? 'thinking' : theDraft().text.trim() ? 'listening' : 'calm';
  const n = theMessages().length < FEW ? 0 : planDayOf(Date.now(), prefs.dayStartHour) / 86_400_000;
  return (
    <div data-presence={mood} className="flex items-center gap-3 px-4 pb-2 pt-3 @3xl:flex-col @3xl:items-stretch @3xl:px-5 @3xl:pb-5 @3xl:pt-6 [@media(max-height:680px)]:@3xl:pt-3 [@media(max-height:680px)]:@3xl:pb-3">
      <button type="button" data-assistant-look aria-pressed={looking} onClick={onLook} {...tip(t('assistant.tab.look'))} aria-label={t('assistant.tab.look')} className="shrink-0 rounded-full @3xl:self-center">
        <span className="block @3xl:hidden"><FaceOf look={prefs.assistant} size="3rem" mood={mood} /></span>
        <span className="hidden @3xl:block"><FaceOf look={prefs.assistant} size="clamp(3.5rem, 18vh - 2rem, 7.5rem)" mood={mood} /></span>
      </button>
      <h2 className="look-title hidden truncate text-center text-heading @3xl:block">{name}</h2>
      <p data-invite aria-live="polite" className="relative min-w-0 flex-1 rounded-xl bg-[var(--color-bg-hover)] px-3.5 py-2.5 text-body leading-relaxed [overflow-wrap:anywhere] @3xl:grid @3xl:min-h-24 @3xl:flex-none @3xl:content-center">
        {/* The corner that makes it something said, not something printed. */}
        <span aria-hidden className="absolute -left-1 top-1/2 h-2.5 w-2.5 -translate-y-1/2 rotate-45 bg-[var(--color-bg-hover)] @3xl:-top-1 @3xl:left-1/2 @3xl:-translate-x-1/2 @3xl:translate-y-0" />
        {t(mood === 'calm' ? `assistant.invite.${Math.floor(n) % INVITES}` : `assistant.mood.${mood}`)}
      </p>
    </div>
  );
}

// ── How it has learned to work for the user ──────────────────────────────
function Habits() {
  const t = useT();
  const habits = useHabits();
  return (
    <section data-habits>
      <h3 className={head}>{t('craft.title')}</h3>
      <p className={clsx(dim, 'mt-1')}>{t(habits.length ? 'craft.hint' : 'craft.none')}</p>
      {habits.length > 0 && (
        <ul className="mt-3 divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
          {habits.map((h) => (
            <li key={h.id} className="flex items-start gap-1 py-2">
              <div className="min-w-0 flex-1 py-1 [overflow-wrap:anywhere]">
                <p className="text-body">{h.text}</p>
                {h.from && <p className={dim}>{t('craft.from', { x: h.from })}</p>}
              </div>
              <button type="button" className={act} onClick={() => void strike(h.id)} {...tip(t('craft.strike'))}><Trash2 size={ICON.md} /></button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ── What it is after, and what it has done about it ───────────────────────
const LOG_PAGE = 5;
function Self() {
  const t = useT();
  const { aims, log, passed, trials } = useSelf();
  const watching = trials.filter((x) => !x.stoodAt);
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
      {watching.length > 0 && (
        <section data-trials>
          <h3 className={head}>{t('self.trials')}</h3>
          <p className={clsx(dim, 'mt-1')}>{t('self.trials.hint')}</p>
          <ul className="mt-3 divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
            {watching.map((x) => (
              <li key={x.topic} className={line}>
                <div className="min-w-0 flex-1 py-1 [overflow-wrap:anywhere]">
                  <p className="text-body font-medium">{x.topic}<span className={clsx(dim, 'ml-2 font-normal')}><Day at={x.since} /></span></p>
                  <p className="text-label">{x.what}</p>
                </div>
                <button type="button" className={act} onClick={() => void dropTrial(x.topic)} {...tip(t('common.delete'))}><Trash2 size={ICON.md} /></button>
              </li>
            ))}
          </ul>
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
