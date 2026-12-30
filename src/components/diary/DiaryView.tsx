import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Copy, Lock, LockOpen, Mic, MicOff, Pencil, Plus, Settings2, Trash2 } from 'lucide-react';
import clsx from 'clsx';
import type { Task, TimeBlock } from '@/types/domain';
import { STATUS_TODO } from '@/types/domain';
import type { TaskTreeIndex } from '@/lib/taskTree';
import { store } from '@/db';
import { aiProvider, currentAi } from '@/lib/ai';
import { aiErrorText } from '@/lib/ai/errors';
import { useAiSource } from '@/lib/ai/source';
import { habitsNow } from '@/lib/care';
import { chosen, makeChronicle, recordFacts, unread, type Happening, type Insight } from '@/lib/diary/chronicle';
import {
  addEntry, editEntry, keepDraft, lockDiary, readDraft, removeEntry, saveChronicle, sealEntry, startDiary, unlockBySystem, useDiary,
  type DiaryEntry,
} from '@/lib/diary/diary';
import { PresenceError } from '@/lib/diary/presence';
import { useAppPrefs } from '@/hooks/useAppPrefs';
import { speechErrorText, useSpeechRecognition } from '@/hooks/useSpeechRecognition';
import { useT } from '@/lib/i18n';
import { ICON } from '@/lib/iconSize';
import { useConfirm } from '../ui/ConfirmProvider';
import { ContextMenu, type ContextMenuEntry } from '../ui/ContextMenu';
import { tip } from '../ui/tip';
import { DiarySettings } from './DiarySettings';
import { ICON_BTN, OUTLINE, PRIMARY, QUIET } from './parts';
import { ProtectDialog, UnlockDialog, UnlockForm } from './Unlock';

/** The diary (docs/ai-agent.md 2.13): write, and read what the AI made of it. */
type Tab = 'write' | 'chronicle' | 'insight';
const TABS: Tab[] = ['write', 'chronicle', 'insight'];
/** Runs something that needs the key: asks for a password to be set the first
 *  time, or for the diary to be unlocked, and only then. */
const NeedsKey = createContext<(then: () => void | Promise<void>) => void>(() => {});

interface Records {
  tasks: Task[];
  index: TaskTreeIndex;
  blocks: TimeBlock[];
  onChange: () => Promise<void> | void;
}

type Asking = { kind: 'protect' | 'unlock'; whole?: boolean; then: () => void | Promise<void> };

export function DiaryView(records: Records) {
  const t = useT();
  const d = useDiary();
  const [tab, setTab] = useState<Tab>('write');
  const [settings, setSettings] = useState(false);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [note, setNote] = useState('');
  useEffect(() => {
    void startDiary();
  }, []);
  const needsKey = (then: Asking['then']) => {
    setNote('');
    if (d.unlocked) return void then();
    if (!d.hasLock) return setAsking({ kind: 'protect', then });
    if (d.method !== 'system') return setAsking({ kind: 'unlock', then });
    // One press, one look or touch; the password only when that does not do.
    void unlockBySystem(t('diary.presence.reason')).then(then, (e: unknown) => {
      if (!(e instanceof PresenceError && e.code === 'cancelled')) setAsking({ kind: 'unlock', then });
    });
  };
  const done = async (note = '') => {
    const { then } = asking!;
    setAsking(null);
    setNote(note);
    await then();
  };

  if (d.phase === 'loading') return null;
  return (
    <NeedsKey.Provider value={needsKey}>
      <div className="h-full overflow-y-auto" data-diary={d.phase}>
        <div className="mx-auto w-full max-w-[720px] px-6 pb-16 pt-8">
          {d.phase === 'locked' ? (
            <div className="mx-auto mt-16 flex w-full max-w-[320px] flex-col gap-4">
              <h2 className="look-title flex items-center gap-2 text-heading">
                <Lock size={ICON.xl} className="text-[var(--color-fg-dim)]" />
                {t('diary.locked')}
              </h2>
              <UnlockForm key={d.method} />
            </div>
          ) : (
            <>
              <div className="mb-6 flex items-center gap-1 border-b border-[var(--color-border)]" role="tablist">
                {TABS.map((k) => (
                  <button
                    key={k}
                    role="tab"
                    aria-selected={tab === k}
                    onClick={() => setTab(k)}
                    className={clsx(
                      '-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-body',
                      tab === k ? 'border-[var(--color-accent)] text-[var(--color-fg)]' : 'border-transparent text-[var(--color-fg-dim)] hover:text-[var(--color-fg)]',
                    )}
                  >
                    {t(`diary.tab.${k}`)}
                  </button>
                ))}
                <span className="flex-1" />
                {d.hasLock && d.unlocked && d.method !== 'auto' && (
                  <button {...tip(t('diary.lock'))} onClick={() => void lockDiary()} className={ICON_BTN}>
                    <Lock size={ICON.lg} />
                  </button>
                )}
                {!d.unlocked && d.closed.length > 0 && (
                  <button {...tip(t('diary.unlock'))} onClick={() => needsKey(() => {})} className={ICON_BTN}>
                    <LockOpen size={ICON.lg} />
                  </button>
                )}
                <button {...tip(t('diary.settings'))} onClick={() => (d.hasLock ? needsKey(() => setSettings(true)) : setSettings(true))} className={ICON_BTN}>
                  <Settings2 size={ICON.lg} />
                </button>
              </div>
              {note && <p role="status" className="mb-4 text-label">{note}</p>}
              {d.unreadable > 0 && <p className="mb-4 text-body text-[var(--color-blocked)]">{t('diary.unreadable', { n: d.unreadable })}</p>}
              <div hidden={tab !== 'write'}>
                <Write />
              </div>
              {tab !== 'write' && <Made tab={tab} {...records} />}
            </>
          )}
        </div>
        {settings && d.phase === 'open' && (d.unlocked || !d.hasLock) && (
          <DiarySettings
            onClose={() => setSettings(false)}
            onProtect={() => {
              setSettings(false);
              setAsking({ kind: 'protect', whole: true, then: () => {} });
            }}
          />
        )}
        {asking?.kind === 'protect' && <ProtectDialog whole={!!asking.whole} onDone={({ note }) => void done(note)} onClose={() => setAsking(null)} />}
        {asking?.kind === 'unlock' && <UnlockDialog onDone={() => void done()} onClose={() => setAsking(null)} />}
      </div>
    </NeedsKey.Provider>
  );
}

function useDates() {
  const { prefs } = useAppPrefs();
  return useMemo(() => {
    const locale = prefs.language === 'en' ? 'en-AU' : 'zh-CN';
    const day = new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' });
    const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hour12: false });
    const both = new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
    return { day: (x: number) => day.format(x), time: (x: number) => time.format(x), both: (x: number) => both.format(x) };
  }, [prefs.language]);
}

/** Grows with what is in it. */
function useAutoHeight(text: string) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [text]);
  return ref;
}

function Write() {
  const t = useT();
  const needsKey = useContext(NeedsKey);
  const { entries, closed, all, unlocked } = useDiary();
  const dates = useDates();
  const { prefs } = useAppPrefs();
  const [text, setText] = useState('');
  const [locked, setLocked] = useState(false);
  const box = useAutoHeight(text);
  const heardOnto = useRef('');
  const mic = useSpeechRecognition({
    lang: prefs.language === 'en' ? 'en-US' : 'zh-CN',
    onTranscript: (heard) => change(heardOnto.current ? `${heardOnto.current}\n${heard}` : heard),
  });
  const change = (s: string, seal = locked) => {
    setText(s);
    keepDraft(s, seal);
  };
  // What is half written survives the app being closed. A sealed one appears
  // when the diary is unlocked, and goes when it is locked.
  const now = useRef({ text, locked });
  now.current = { text, locked };
  useEffect(() => {
    if (!unlocked && now.current.locked) {
      setText('');
      setLocked(false);
    }
    void readDraft().then((d) => {
      if (!d.text || (now.current.text && !(now.current.locked && !unlocked))) return;
      setText(d.text);
      setLocked(d.locked);
    });
  }, [unlocked]);
  const save = async () => {
    if (!text.trim()) return;
    if (mic.listening) mic.stop();
    await addEntry(text, locked && !all);
    change('');
    box.current?.focus();
  };
  const days = useMemo(() => {
    const out: { day: string; list: (DiaryEntry | { id: string; at?: number })[] }[] = [];
    for (const e of [...entries, ...closed].sort((a, b) => (b.at ?? 0) - (a.at ?? 0))) {
      const day = e.at === undefined ? '' : dates.day(e.at);
      if (out.at(-1)?.day === day) out.at(-1)!.list.push(e);
      else out.push({ day, list: [e] });
    }
    return out;
  }, [entries, closed, dates]);
  return (
    <>
      <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-elev)] p-3 focus-within:border-[var(--color-accent)]">
        <textarea
          ref={box}
          rows={4}
          value={text}
          onChange={(e) => change(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void save();
            }
          }}
          aria-label={t('diary.placeholder')}
          placeholder={t('diary.placeholder')}
          className="max-h-[50vh] min-h-24 w-full resize-none bg-transparent px-1 text-prose outline-none placeholder:text-[var(--color-fg-dim)]"
        />
        <div className="flex items-center justify-end gap-2">
          {mic.error && <span className="mr-auto text-label text-[var(--color-fg-dim)]">{speechErrorText(mic.error, t)}</span>}
          {!all && (
            <button
              type="button"
              aria-pressed={locked}
              {...tip(t('diary.compose.lock'))}
              onClick={() => {
                const to = (on: boolean) => (setLocked(on), keepDraft(now.current.text, on), box.current?.focus());
                if (locked) to(false);
                else needsKey(() => to(true));
              }}
              className={clsx(ICON_BTN, locked && 'bg-[var(--color-accent)]/10 text-[var(--color-accent)]')}
            >
              {locked ? <Lock size={ICON.lg} /> : <LockOpen size={ICON.lg} />}
            </button>
          )}
          {mic.supported && (
            <button
              type="button"
              aria-pressed={mic.listening}
              aria-label={t(mic.listening ? 'agent.voice.stop' : 'agent.voice.start')}
              {...tip(t(mic.listening ? 'agent.voice.stop' : 'agent.voice.start'))}
              onClick={() => {
                if (mic.listening) return mic.stop();
                heardOnto.current = text;
                mic.start();
              }}
              className={clsx(ICON_BTN, mic.listening && 'text-[var(--color-accent)]')}
            >
              {mic.listening ? <MicOff size={ICON.lg} /> : <Mic size={ICON.lg} />}
            </button>
          )}
          <button type="button" disabled={!text.trim()} {...tip(t('diary.save.tip'))} aria-label={t('diary.save')} onClick={() => void save()} className={PRIMARY}>
            {t('diary.save')}
          </button>
        </div>
      </div>
      {!days.length && <p className="mt-8 text-center text-body text-[var(--color-fg-dim)]">{t('diary.empty')}</p>}
      {days.map(({ day, list }) => (
        <section key={day} className="mt-8">
          <h3 className="mb-1 text-label text-[var(--color-fg-dim)]">{day}</h3>
          {list.map((e) => (
            'text' in e ? <Entry key={e.id} e={e} /> : <Closed key={e.id} at={e.at} />
          ))}
        </section>
      ))}
    </>
  );
}

function Closed({ at }: { at?: number }) {
  const t = useT();
  const dates = useDates();
  const needsKey = useContext(NeedsKey);
  return (
    <article className="flex items-center gap-3 border-b border-[var(--color-border)] py-3" data-diary-closed>
      <div className="min-w-0 flex-1">
        {at !== undefined && <div className="flex h-7 items-center text-label tabular-nums text-[var(--color-fg-dim)]">{dates.time(at)}</div>}
        <p className="flex items-center gap-2 text-prose text-[var(--color-fg-dim)]">
          <Lock size={ICON.md} className="shrink-0" />
          {t('diary.entry.closed')}
        </p>
      </div>
      <button className={OUTLINE} onClick={() => needsKey(() => {})}>
        {t('diary.unlock')}
      </button>
    </article>
  );
}

function Entry({ e }: { e: DiaryEntry }) {
  const t = useT();
  const needsKey = useContext(NeedsKey);
  const { all } = useDiary();
  const [menu, setMenu] = useState<{ x: number; y: number; picked: string } | null>(null);
  const dates = useDates();
  const confirm = useConfirm();
  const [text, setText] = useState<string | null>(null);
  const box = useAutoHeight(text ?? '');
  const edit = () => setText(e.text);
  const seal = () => needsKey(() => sealEntry(e.id, !e.locked));
  const remove = async () => {
    if (await confirm({ message: t('diary.delete.q'), confirmLabel: t('common.delete'), danger: true })) await removeEntry(e.id);
  };
  const LockIcon = e.locked ? LockOpen : Lock;
  const sealLabel = t(e.locked ? 'diary.entry.unlock' : 'diary.entry.lock');
  const entries: ContextMenuEntry[] = [
    { key: 'edit', label: t('diary.edit'), icon: Pencil, onSelect: edit },
    { key: 'copy', label: t('diary.copy'), icon: Copy, onSelect: () => void navigator.clipboard.writeText(menu?.picked || e.text) },
    ...(all ? [] : [{ key: 'seal', label: sealLabel, icon: LockIcon, onSelect: seal }]),
    { key: 'line', separator: true },
    { key: 'delete', label: t('common.delete'), icon: Trash2, danger: true, onSelect: () => void remove() },
  ];
  return (
    <article
      className="group border-b border-[var(--color-border)] py-3"
      data-diary-entry
      onContextMenu={(ev) => {
        if (text !== null) return;
        ev.preventDefault();
        setMenu({ x: ev.clientX, y: ev.clientY, picked: window.getSelection()?.toString() ?? '' });
      }}
    >
      {menu && <ContextMenu x={menu.x} y={menu.y} entries={entries} onClose={() => setMenu(null)} />}
      <div className="flex h-7 items-center gap-2 text-label tabular-nums text-[var(--color-fg-dim)]">
        <span>{dates.time(e.at)}</span>
        {e.locked && !all && (
          <span className="flex items-center gap-1">
            <Lock size={ICON.sm} />
            {t('diary.entry.locked')}
          </span>
        )}
        {e.editedAt && <span className="truncate">{t('diary.edited', { when: dates.both(e.editedAt) })}</span>}
        {text === null && (
          <span className="ml-auto flex opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
            {!all && (
              <button {...tip(sealLabel)} onClick={seal} className={ICON_BTN}>
                <LockIcon size={ICON.md} />
              </button>
            )}
            <button {...tip(t('diary.edit'))} onClick={edit} className={ICON_BTN}>
              <Pencil size={ICON.md} />
            </button>
            <button {...tip(t('common.delete'))} onClick={() => void remove()} className={ICON_BTN}>
              <Trash2 size={ICON.md} />
            </button>
          </span>
        )}
      </div>
      {text === null ? (
        <p className="whitespace-pre-wrap text-prose [overflow-wrap:anywhere]">{e.text}</p>
      ) : (
        <div>
          <textarea
            ref={box}
            autoFocus
            value={text}
            aria-label={t('diary.edit')}
            onChange={(ev) => setText(ev.target.value)}
            onKeyDown={(ev) => ev.key === 'Escape' && setText(null)}
            className="w-full resize-none rounded-md border border-[var(--color-accent)] bg-[var(--color-bg-elev)] px-2 py-1.5 text-prose outline-none"
          />
          <div className="mt-1 flex justify-end gap-2">
            <button className={QUIET} onClick={() => setText(null)}>
              {t('common.cancel')}
            </button>
            <button className={PRIMARY} disabled={!text.trim()} onClick={() => void editEntry(e.id, text).then(() => setText(null))}>
              {t('common.save')}
            </button>
          </div>
        </div>
      )}
    </article>
  );
}

// Outlives the tab being switched: the answer is saved wherever the user is.
let making = false;

function Made({ tab, tasks, index, blocks, onChange }: { tab: 'chronicle' | 'insight' } & Records) {
  const t = useT();
  const dates = useDates();
  const { prefs } = useAppPrefs();
  useAiSource();
  const needsKey = useContext(NeedsKey);
  const { entries, closed, chronicle, chronicleClosed } = useDiary();
  const [busy, setBusy] = useState(making);
  const [error, setError] = useState('');
  const byId = useMemo(() => new Map(entries.map((e) => [e.id, e] as const)), [entries]);
  const fresh = unread(entries, chronicle);
  const readable = useMemo(() => chosen(entries).length, [entries]);
  const make = async () => {
    if (making) return;
    making = true;
    setBusy(true);
    setError('');
    try {
      const now = Date.now();
      const habits = await habitsNow({ tasks, index, blocks, prefs, now });
      await saveChronicle(await makeChronicle(currentAi(), entries, recordFacts(tasks, habits, now), now));
    } catch (e) {
      setError(aiErrorText(t, e));
    } finally {
      making = false;
      setBusy(false);
    }
  };
  const list = chronicle?.[tab === 'chronicle' ? 'timeline' : 'insights'] ?? [];
  const canAsk = aiProvider.isAvailable();
  if (chronicleClosed)
    return (
      <div className="mt-8 flex flex-col items-center gap-3 text-center text-body text-[var(--color-fg-dim)]">
        {t('diary.chronicle.closed')}
        <button className={OUTLINE} onClick={() => needsKey(() => {})}>
          {t('diary.unlock')}
        </button>
      </div>
    );
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
        <p className="min-w-0 flex-1 basis-[280px] text-label text-[var(--color-fg-dim)]">
          {chronicle
            ? `${t('diary.make.from', { when: dates.both(chronicle.at) })}${fresh ? t('diary.make.unread', { n: fresh }) : ''}`
            : canAsk
              ? t('diary.make.about', { model: aiProvider.describe() })
              : t('diary.make.noAi')}
          {closed.length > 0 && ` ${t('diary.make.closed', { n: closed.length })}`}
          {readable < entries.length && ` ${t('diary.make.partly', { n: readable })}`}
        </p>
        <button className={PRIMARY} disabled={busy || !canAsk || !entries.length} onClick={() => void make()} {...tip(chronicle ? t('diary.make.about', { model: aiProvider.describe() }) : undefined)} aria-label={undefined}>
          {t(busy ? 'diary.making' : chronicle ? 'diary.remake' : 'diary.make')}
        </button>
      </div>
      {error && <p role="alert" className="mb-4 text-body text-[var(--color-blocked)] [overflow-wrap:anywhere]">{t('diary.make.failed', { e: error })}</p>}
      {chronicle && !list.length && <p className="mt-8 text-center text-body text-[var(--color-fg-dim)]">{t(tab === 'chronicle' ? 'diary.timeline.none' : 'diary.insight.none')}</p>}
      {tab === 'chronicle'
        ? (list as Happening[]).map((h, i) => <TimelineRow key={i} h={h} sources={h.entries.flatMap((id) => byId.get(id) ?? [])} />)
        : (list as Insight[]).map((x, i) => <InsightCard key={`${chronicle!.at}-${i}`} x={x} sources={x.entries.flatMap((id) => byId.get(id) ?? [])} onChange={onChange} />)}
    </>
  );
}

function Sources({ sources }: { sources: DiaryEntry[] }) {
  const t = useT();
  const dates = useDates();
  const [open, setOpen] = useState(false);
  if (!sources.length) return null;
  const Arrow = open ? ChevronDown : ChevronRight;
  return (
    <div className="mt-1">
      <button aria-expanded={open} onClick={() => setOpen(!open)} className="-ml-1 flex h-7 items-center gap-1 rounded-md px-1 text-label text-[var(--color-fg-dim)] hover:text-[var(--color-fg)]">
        <Arrow size={ICON.sm} />
        {t('diary.sources', { n: sources.length })}
      </button>
      {open &&
        sources.map((e) => (
          <blockquote key={e.id} className="mt-1 border-l-2 border-[var(--color-border)] pl-3">
            <div className="text-caption tabular-nums text-[var(--color-fg-dim)]">{dates.both(e.at)}</div>
            <p className="whitespace-pre-wrap text-body [overflow-wrap:anywhere]">{e.text}</p>
          </blockquote>
        ))}
    </div>
  );
}

function TimelineRow({ h, sources }: { h: Happening; sources: DiaryEntry[] }) {
  const t = useT();
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-x-5 border-b border-[var(--color-border)] py-3 sm:grid-cols-[150px_minmax(0,1fr)]" data-happening>
      <div className="text-label text-[var(--color-fg-dim)] [overflow-wrap:anywhere]">
        {h.when}
        {!h.sure && h.start && <span {...tip(h.basis ? t('diary.basis', { b: h.basis }) : undefined)} className="ml-1.5 whitespace-nowrap rounded bg-[var(--color-bg-hover)] px-1 text-caption">{t('diary.unsure')}</span>}
      </div>
      <div>
        <div className="text-body font-medium [overflow-wrap:anywhere]">{h.title}</div>
        {h.what && <p className="mt-0.5 text-body [overflow-wrap:anywhere]">{h.what}</p>}
        <Sources sources={sources} />
      </div>
    </div>
  );
}

function InsightCard({ x, sources, onChange }: { x: Insight; sources: DiaryEntry[]; onChange: () => Promise<void> | void }) {
  const t = useT();
  const [added, setAdded] = useState(false);
  return (
    <section className="mb-4 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-elev)] px-4 py-3" data-insight>
      <h3 className="look-title text-heading [overflow-wrap:anywhere]">{x.title}</h3>
      <p className="mt-1 text-prose [overflow-wrap:anywhere]">{x.seen}</p>
      {x.records && (
        <div className="mt-3">
          <div className="text-label text-[var(--color-fg-dim)]">{t('diary.records')}</div>
          <p className="text-body [overflow-wrap:anywhere]">{x.records}</p>
        </div>
      )}
      <div className="mt-3 flex items-end gap-3">
        <div className="min-w-0 flex-1">
          <div className="text-label text-[var(--color-fg-dim)]">{t('diary.step')}</div>
          <p className="text-body font-medium [overflow-wrap:anywhere]">{x.step}</p>
        </div>
        <button
          disabled={added}
          className={clsx(OUTLINE, 'flex shrink-0 items-center gap-1')}
          onClick={async () => {
            setAdded(true);
            await store.createTask({ title: x.step, status: STATUS_TODO });
            await onChange();
          }}
        >
          {!added && <Plus size={ICON.md} />}
          {t(added ? 'diary.step.added' : 'diary.step.add')}
        </button>
      </div>
      <Sources sources={sources} />
    </section>
  );
}
