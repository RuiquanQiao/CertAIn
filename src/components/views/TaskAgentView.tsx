import { providers } from '@/lib/ai/api';
import { openAssistant } from '@/lib/openAssistant';
import { openSettings } from '@/lib/openSettings';
import { DEMO } from '@/demo/demo';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AppWindow, ArrowDown, Check, Copy, Maximize2, Minimize2, MoreHorizontal, PanelLeft, PanelRight, Quote, Trash2, Volume2, ChevronDown, PanelRightClose, PanelLeftClose } from 'lucide-react';
import type { ChatPanelPrefs } from '@/types/prefs';
import { isSameDay } from 'date-fns';
import clsx from 'clsx';
import type { NoteChoice } from '@/lib/ai/provider';
import { NoteAnswers } from '../chat/NoteAnswers';
import type { Task, ViewKey } from '@/types/domain';
import type { TaskTreeIndex } from '@/lib/taskTree';
import { aiProvider } from '@/lib/ai';
import { claudeSignIn, claudeState, useAiSource } from '@/lib/ai/source';
import {
  chatsReady, choose, clearChat, emptyDraft, firstNew, patchMessage, resend, retry, send, setDraft, stopReply, theDraft, theMessages, theRun, useChats,
  watchChat, withReferences,
} from '@/lib/agent/chats';
import { prettyBytes, readPickedFile } from '@/lib/agent/attachments';
import { applyChangeSetWithUndo, topLevelCreated, undoChangeSet, type ChangeOp } from '@/lib/agent/changeset';
import { canSpeak, setSpeaksReplies, useSpeaksReplies } from '@/lib/speech';
import { useAppPrefs } from '@/hooks/useAppPrefs';
import { useT } from '@/lib/i18n';
import { findPassage, markPassage } from '@/lib/passage';
import { ClaudeAccess } from '../ClaudeAccess';
import { leftOut } from '@/lib/agent/approval';
import { TrustOffer } from '../chat/ApprovalModes';
import { ChangeSetReview } from '../agent/ChangeSetReview';
import { ChatOutline, OutlineButton, useOutline } from '../chat/ChatOutline';
import { Matters } from '../chat/Matters';
import { ChatSearch } from '../chat/ChatSearch';
import { HowItWorks } from '../chat/HowItWorks';
import { Avatar, useAssistantName } from '../chat/Avatar';
import { INVITED } from '../chat/commands';
import { Composer } from '../chat/Composer';
import { LiveReply, Message, NewLine, When, type MessageActions } from '../chat/Message';
import { Lightbox } from '../chat/Attached';
import { ContextMenu } from '@/components/ui/ContextMenu';
import { useConfirm } from '@/components/ui/ConfirmProvider';
import { tip } from '@/components/ui/tip';
import { ICON } from '@/lib/iconSize';

/** How many of the newest messages are drawn; scrolling to the top draws more. */
const STARTERS = ['tooMuch', 'putOff', 'behind', 'tired'] as const;
const startRow =
  'flex items-start gap-3 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-[var(--color-bg-hover)]';
const PAGE = 40;
const PAUSE = 10 * 60_000;
/** This close to the end counts as reading along. */
const NEAR_END = 60;

/**
 * The assistant's page: one conversation, drawn from lib/agent/chats.ts, which
 * also writes the replies. Shown beside the workspace (ChatColumn), over the
 * whole window, or in a window of its own (AgentFloatingDock); nothing here is
 * lost when it closes. Design: docs/ai-agent.md 6.2.
 */
export function TaskAgentView({
  tasks,
  index,
  onChange,
  onSelectTask,
  place,
  onPlace,
  onHide,
  onShowInGraph,
  onShowTasks,
  onOpenAssistant,
  views,
  reservedRight = 0,
}: {
  tasks: Task[];
  index: TaskTreeIndex;
  onChange: () => Promise<void> | void;
  /** Open a task's detail panel. */
  onSelectTask?: (taskId: string) => void;
  /** Where it is now; `cover` = over the workspace of a narrow window, which
   *  leaves no choice of place. */
  place: Exclude<ChatPanelPrefs['place'], 'page'> | 'full' | 'cover';
  /** `page`: from now on; `full` and `beside`: for this time. */
  onPlace: (p: ChatPanelPrefs['place'] | 'full' | 'beside') => void;
  onHide: () => void;
  /** Review the pending proposal on the relation graph (ghost nodes). */
  onShowInGraph?: () => void;
  /** Open one of the user's views on the given tasks (docs/ai-agent.md X5). */
  onShowTasks?: (view: ViewKey, ids: string[]) => void;
  /** Open the assistant's page, which the conversation is part of. Not given
   *  when it is there already. */
  onOpenAssistant?: () => void;
  /** The user's modules — which views the hand-over can offer. */
  views?: readonly ViewKey[];
  /** Width of the task panel lying over the right side; the chat moves over
   *  for it while enough room is left. */
  reservedRight?: number;
}) {
  const t = useT();
  const confirm = useConfirm();
  const { prefs, update } = useAppPrefs();
  const aiSource = useAiSource();
  const available = aiProvider.isAvailable();
  const name = useAssistantName();
  const speaking = useSpeaksReplies();
  useChats();
  useEffect(watchChat, []);

  const messages = theMessages();
  const run = theRun();
  const ready = chatsReady();
  const onboarding = !prefs.onboarded;
  const [notice, setNotice] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  /** Gone to: from the search, marked for a moment; from the contents, with the
   *  words meant, for as long as that entry is the one selected. */
  const [sought, setSought] = useState<{ at: number; said?: string; stays?: true } | null>(null);
  /** The words could not be made out: the whole message is marked. */
  const [whole, setWhole] = useState(false);
  const [image, setImage] = useState<string | null>(null);
  const [more, setMore] = useState<{ x: number; y: number } | null>(null);
  const [count, setCount] = useState(PAGE);
  const [dragOver, setDragOver] = useState(false);
  const closeImage = useCallback(() => setImage(null), []);
  const empty = ready && !messages.length && !run;

  // ── Scrolling ───────────────────────────────────────────────────────────
  // It follows new text only while the end is in view; whoever scrolled up to
  // read is left there.
  const scroller = useRef<HTMLDivElement | null>(null);
  const content = useRef<HTMLDivElement | null>(null);
  const follow = useRef(true);
  const [away, setAway] = useState(false);
  const blank = useRef(empty);
  blank.current = empty;
  const toEnd = useCallback((smooth?: boolean) => {
    const el = scroller.current;
    if (!el) return;
    follow.current = true;
    setAway(false);
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'instant' });
  }, []);
  // An empty chat is read from its heading down.
  useLayoutEffect(() => {
    if (!empty) return toEnd();
    follow.current = false;
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [ready, empty, toEnd]);
  useEffect(() => {
    const el = scroller.current;
    const box = content.current;
    if (!el || !box) return;
    const watch = new ResizeObserver(() => {
      if (follow.current) el.scrollTop = el.scrollHeight;
      else if (!blank.current) setAway(el.scrollHeight - el.scrollTop - el.clientHeight > NEAR_END);
    });
    watch.observe(box);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const first = Math.max(0, messages.length - count);
  const keep = useRef<number | null>(null);
  const lastTop = useRef(0);
  const onScroll = () => {
    const el = scroller.current!;
    outline.onScroll();
    const left = el.scrollHeight - el.scrollTop - el.clientHeight;
    // Text arriving below also moves the end away; only the reader's own
    // scrolling up lets go of it.
    if (left <= NEAR_END) follow.current = true;
    else if (el.scrollTop < lastTop.current) follow.current = false;
    lastTop.current = el.scrollTop;
    setAway(!follow.current && !blank.current);
    if (el.scrollTop < 80 && first > 0 && !follow.current && keep.current === null) {
      keep.current = el.scrollHeight - el.scrollTop;
      setCount((n) => n + PAGE);
    }
  };
  // Earlier messages came in above: stay on the ones being read.
  useLayoutEffect(() => {
    if (keep.current === null || !scroller.current) return;
    scroller.current.scrollTop = scroller.current.scrollHeight - keep.current;
    keep.current = null;
  }, [count]);

  const seek = (at: number, said?: string, stays?: true) => {
    const idx = messages.findIndex((m) => m.at === at);
    if (idx < 0) return;
    follow.current = false;
    setCount((n) => Math.max(n, messages.length - idx + 5));
    setSought({ at, said, stays });
  };
  useLayoutEffect(() => {
    if (!sought) return;
    follow.current = false;
    const box = scroller.current;
    const el = content.current?.querySelector(`[data-at="${sought.at}"]`);
    if (!box || !el) return;
    const range = sought.said ? [...el.querySelectorAll('[data-chat-text]')].reduce<Range | null>((r, x) => r ?? findPassage(x, sought.said!), null) ?? findPassage(el, sought.said) : null;
    setWhole(!range);
    markPassage(range);
    const r = (range ?? el).getBoundingClientRect();
    const view = box.getBoundingClientRect();
    // A long one is read from its beginning.
    box.scrollTop += r.top - view.top - (r.height > view.height * 0.6 ? 16 : (view.height - r.height) / 2);
    const timer = sought.stays ? undefined : setTimeout(() => setSought(null), 2400);
    return () => {
      clearTimeout(timer);
      markPassage(null);
    };
  }, [sought]);
  const unseek = useCallback(() => setSought((x) => (x?.stays ? null : x)), []);

  // ── Selected text ───────────────────────────────────────────────────────
  const [picked, setPicked] = useState<{ text: string; x: number; y: number } | null>(null);
  const readSelection = useCallback(() => {
    const sel = window.getSelection();
    const text = sel?.toString().trim() ?? '';
    const inside = (n: Node | null | undefined) =>
      !!n && !!content.current?.contains(n) && !!(n instanceof Element ? n : n.parentElement)?.closest('[data-chat-text]');
    if (!sel || !text || !inside(sel.anchorNode) || !inside(sel.focusNode)) return setPicked(null);
    const r = sel.getRangeAt(0).getBoundingClientRect();
    const top = Math.max(r.top, scroller.current?.getBoundingClientRect().top ?? 0);
    setPicked({ text, x: Math.min(Math.max(r.left + r.width / 2, 90), window.innerWidth - 90), y: Math.max(top, 48) });
  }, []);
  useEffect(() => {
    const up = () => setTimeout(readSelection, 0);
    const change = () => {
      if (window.getSelection()?.isCollapsed) setPicked(null);
    };
    const gone = () => setPicked(null);
    const el = scroller.current;
    document.addEventListener('pointerup', up);
    document.addEventListener('keyup', up);
    document.addEventListener('selectionchange', change);
    el?.addEventListener('scroll', gone);
    return () => {
      document.removeEventListener('pointerup', up);
      document.removeEventListener('keyup', up);
      document.removeEventListener('selectionchange', change);
      el?.removeEventListener('scroll', gone);
    };
  }, [readSelection]);
  const root = useRef<HTMLDivElement | null>(null);
  const outline = useOutline({ root, scroller, content, messages, on: prefs.chat.outline && !empty, onPick: (p) => seek(p.at, p.said, true), onLeave: unseek });
  const focusInput = () => root.current?.querySelector<HTMLElement>('[data-chat-input]')?.focus();
  const endSelection = () => {
    window.getSelection()?.removeAllRanges();
    setPicked(null);
  };

  // ── Files ───────────────────────────────────────────────────────────────
  const addFiles = async (files: File[]) => {
    if (!files.length || !available) return;
    setNotice(null);
    const read = await Promise.all(files.map(readPickedFile));
    const d = theDraft();
    setDraft({
      images: [...d.images, ...read.flatMap((r) => (r.kind === 'image' ? [r.dataUrl] : []))],
      attachments: [...d.attachments, ...read.flatMap((r) => (r.kind === 'attachment' ? [r.attachment] : []))],
    });
    const bad = read.flatMap((r) =>
      r.kind === 'too-large'
        ? [t('agent.attach.tooLarge', { name: r.name, cap: prettyBytes(r.cap) })]
        : r.kind === 'image' || r.kind === 'attachment'
          ? []
          : [t('agent.attach.readError', { name: r.name, msg: r.message })],
    );
    if (bad.length) setNotice(bad.join('\n'));
  };

  // ── Proposals ───────────────────────────────────────────────────────────
  const guarded = async (work: () => Promise<void>) => {
    setApplying(true);
    setNotice(null);
    try {
      await work();
    } catch (e) {
      setNotice(`${t('agent.applyFailed')}: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setApplying(false);
    }
  };
  // By identity, not position: the conversation may have moved on meanwhile.
  const mark = (at: number | undefined, patch: Parameters<typeof patchMessage>[1]) => {
    const i = theMessages().findIndex((m) => m.role === 'assistant' && m.at === at);
    if (i >= 0) patchMessage(i, patch);
  };
  const accept = (at: number | undefined, ops: ChangeOp[]) =>
    guarded(async () => {
      const { idMap, undo } = await applyChangeSetWithUndo(ops);
      const createdIds = topLevelCreated(ops, idMap);
      const left = leftOut(theMessages().find((m) => m.at === at)?.ops ?? ops, ops, tasks);
      mark(at, { opsStatus: 'accepted', ...(left.length ? { left } : {}), ...(createdIds.length ? { createdIds } : {}), ...(undo.length ? { undo } : {}) });
      await onChange();
    });
  const answer = (at: number, c: NoteChoice) => guarded(() => choose(at, c));
  const takeBack = (at: number | undefined, undo: NonNullable<(typeof messages)[number]['undo']>) =>
    guarded(async () => {
      await undoChangeSet(undo);
      mark(at, { opsStatus: 'undone', undo: undefined, createdIds: undefined });
      await onChange();
    });

  // ── What a message can do ───────────────────────────────────────────────
  /** Going back drops messages: ask when it is more than the one reply. */
  const mayDrop = async (from: number) => {
    const gone = theMessages().slice(from);
    const applied = gone.some((m) => m.undo?.length);
    if (gone.length <= 1 && !applied) return true;
    return confirm({
      title: t('chat.rewind.title'),
      message: t('chat.rewind.body', { n: gone.length }) + (applied ? `\n${t('chat.rewind.applied')}` : ''),
      confirmLabel: t('chat.rewind.ok'),
      danger: true,
    });
  };
  const live = useRef<MessageActions>(null!);
  live.current = {
    edit: async (idx, text) => {
      if (!(await mayDrop(idx + 1))) return false;
      toEnd();
      resend(idx, text.trim());
      return true;
    },
    retry: () => {
      const from = theMessages().map((m) => m.role).lastIndexOf('user') + 1;
      void mayDrop(from).then((ok) => ok && retry());
    },
    openImage: setImage,
    openTask: (taskId) => onSelectTask?.(taskId),
  };
  // One object for good, so messages are not drawn again for it.
  const [act] = useState<MessageActions>(() => ({
    edit: (i, x) => live.current.edit(i, x),
    retry: () => live.current.retry(),
    openImage: (s) => live.current.openImage(s),
    openTask: (x) => live.current.openTask(x),
  }));

  const clear = async () => {
    if (await confirm({ title: t('chat.clear'), message: t('chat.clear.body'), confirmLabel: t('chat.clear.ok'), danger: true })) await clearChat();
  };
  const copyAll = () =>
    navigator.clipboard.writeText(
      messages
        .filter((m) => m.content || m.quotes?.length)
        .map((m) => `**${m.role === 'user' ? t('chat.you') : name}**\n\n${m.role === 'user' ? withReferences({ ...m, mentions: undefined }).content : m.content}`)
        .join('\n\n---\n\n'),
    );
  const say = (text: string) => {
    toEnd();
    send({ ...emptyDraft(), text });
  };

  /** Without a service there is nobody to send it to: it waits in the box. */
  const start = (text: string) => {
    if (available) return say(text);
    setDraft({ text });
    focusInput();
  };

  const shown = useMemo(() => messages.slice(first), [messages, first]);
  const lastIdx = messages.length - 1;
  const replies = !run && messages[lastIdx]?.role === 'assistant' ? messages[lastIdx]!.replies ?? [] : [];
  const bar =
    'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]';

  return (
    <div
      ref={root}
      data-chat
      className="@container relative flex h-full flex-col"
      style={{ marginRight: `min(${reservedRight}px, max(0px, 100% - 20rem))` }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.defaultPrevented || !run) return;
        e.preventDefault();
        stopReply();
      }}
      onDragOver={(e) => {
        if (!available || !e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false);
      }}
      onDrop={(e) => {
        setDragOver(false);
        if (!available || !e.dataTransfer.files.length) return;
        e.preventDefault();
        void addFiles([...e.dataTransfer.files]);
      }}
    >
      <header className="flex h-12 shrink-0 items-center gap-1 border-b border-[var(--color-border)] px-2.5">
        <div className="flex min-w-0 flex-1">
          {!onOpenAssistant ? <h2 className="self-center truncate pl-2 text-body font-medium">{t('assistant.tab.talk')}</h2> : <button
            type="button"
            data-assistant-open
            onClick={onOpenAssistant}
            {...tip(t('assistant.open'))}
            className="flex h-9 min-w-0 items-center gap-2 rounded-lg pl-1 pr-2 transition-colors hover:bg-[var(--color-bg-hover)]"
          >
            <Avatar size="1.75rem" />
            <span className="min-w-0 truncate text-body font-medium">{name}</span>
          </button>}
          {run && <span data-chat-typing className="min-w-0 self-center truncate pl-1 text-label text-[var(--color-fg-dim)]">{t('chat.typing')}</span>}
        </div>
        {!empty && <OutlineButton outline={outline} shown={prefs.chat.outline} onShown={(v) => update({ chat: { outline: v } })} className={bar} />}
        <ChatSearch className={bar} onPick={(at) => seek(at)} />
        <button
          type="button"
          className={bar}
          aria-haspopup="menu"
          {...tip(t('chat.more'))}
          data-chat-menu
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setMore({ x: r.left, y: r.bottom + 4 });
          }}
        >
          <MoreHorizontal size={ICON.lg} />
        </button>
        {place !== 'cover' && (
          <button
            type="button"
            className={bar}
            {...tip(t(place !== 'full' ? 'chat.place.full' : prefs.chat.place === 'page' ? 'chat.place.beside' : 'chat.place.restore'))}
            onClick={() => onPlace(place !== 'full' ? 'full' : prefs.chat.place === 'page' ? 'beside' : prefs.chat.place)}
          >
            {place === 'full' ? prefs.chat.place === 'page' ? <PanelLeft size={ICON.lg} /> : <Minimize2 size={ICON.lg} /> : <Maximize2 size={ICON.lg} />}
          </button>
        )}
        {place !== 'full' && (
          <button type="button" data-chat-hide className={bar} {...tip(t('chat.panel.hide'))} onClick={onHide}>
            {place === 'float' ? <ChevronDown size={ICON.lg} /> : place === 'right' ? <PanelRightClose size={ICON.lg} /> : <PanelLeftClose size={ICON.lg} />}
          </button>
        )}
      </header>

      <div className="relative min-h-0 flex-1">
        {outline.beside && <ChatOutline outline={outline} />}
        <Matters
          show={outline.shown}
          tasks={tasks}
          onClose={() => outline.show(null)}
          onSelectTask={onSelectTask}
          onProfile={() => openAssistant('you')}
          onWays={() => openAssistant('ways')}
          onDiscuss={(q) => (setDraft({ quotes: [...theDraft().quotes, q] }), focusInput())}
        />
        <div ref={scroller} onScroll={onScroll} className="h-full overflow-y-auto [overflow-anchor:none]">
          <div ref={content} style={outline.inset} className="mx-auto flex min-h-full w-full max-w-[46rem] flex-col gap-5 px-4 pb-6 pt-6 @2xl:px-6">
            {empty && (
              // An invitation to talk, not a question to answer (docs/users.md §3).
              <div className="my-auto" data-chat-welcome>
                {onOpenAssistant && <span className="mb-4 block"><Avatar size="3.5rem" /></span>}
                <h1 className="look-title text-title">{t('agent.welcome.title')}</h1>
                <p className="mt-2 text-body leading-relaxed text-[var(--color-fg-dim)]">{t('agent.welcome.body')}</p>
                <div className="mt-7"><HowItWorks views={views ?? []} /></div>
                {(available || !DEMO) && (
                  <>
                    <div className="mt-6 text-label text-[var(--color-fg-dim)]">{t(onboarding ? 'agent.welcome.starters' : 'chat.offers')}</div>
                    <div className="-mx-2.5 mt-1 grid grid-cols-1 gap-x-3 @lg:grid-cols-2">
                      {onboarding
                        ? STARTERS.map((k) => (
                            <button key={k} type="button" className={startRow} onClick={() => start(t(`agent.welcome.starter.${k}`))}>
                              <span className="text-body">{t(`agent.welcome.starter.${k}`)}</span>
                            </button>
                          ))
                        : INVITED.map((c) => (
                            <button
                              key={c.id}
                              type="button"
                              className={startRow}
                              onClick={() => {
                                if (c.ask) return start(t(c.ask));
                                setDraft(c.global ? { global: true } : { text: t(c.fill!) });
                                focusInput();
                              }}
                            >
                              <c.icon size={ICON.md} className="mt-0.5 shrink-0 text-[var(--color-accent)]" />
                              <span className="min-w-0">
                                <span className="block text-body font-medium">{t(c.label)}</span>
                                <span className="mt-0.5 block text-label text-[var(--color-fg-dim)]">{t(c.hint)}</span>
                              </span>
                            </button>
                          ))}
                    </div>
                  </>
                )}
              </div>
            )}

            {shown.map((m, i) => {
              const idx = first + i;
              const prev = shown[i - 1];
              const day = m.at !== undefined && (!prev?.at || !isSameDay(prev.at, m.at));
              const isNew = m.at !== undefined && m.at === firstNew();
              const paused = m.at !== undefined && (day || m.at - (prev?.at ?? 0) > PAUSE);
              // Its face beside the first of a row, not beside every one.
              const face = m.role === 'assistant' && (prev?.role !== 'assistant' || paused || isNew);
              return (
                <div key={m.at ?? `i${idx}`} data-at={m.at} className={clsx('flex flex-col gap-5', m.at !== undefined && m.at === sought?.at && whole && (sought.stays ? 'chat-meant' : 'chat-sought'))}>
                  {paused && <When at={m.at!} day={day} />}
                  {isNew && <NewLine />}
                  <Message m={m} idx={idx} last={idx === lastIdx} running={!!run} face={face} act={act}>
                    {!!m.ops?.length && (
                      <ChangeSetReview
                        ops={m.ops}
                        tasks={tasks}
                        index={index}
                        applied={m.opsStatus ?? null}
                        autoApplied={m.autoApplied}
                        busy={applying}
                        onApply={(ops) => void accept(m.at, ops)}
                        onReject={() => mark(m.at, { opsStatus: 'rejected' })}
                        onUndo={m.opsStatus === 'accepted' && m.undo?.length ? () => void takeBack(m.at, m.undo!) : undefined}
                        onSelectTask={onSelectTask}
                        onShowInGraph={views?.includes('graph') ? onShowInGraph : undefined}
                        createdIds={m.createdIds}
                        views={views}
                        onShowTasks={onShowTasks}
                      />
                    )}
                    {idx === lastIdx && m.opsStatus === 'accepted' && !m.autoApplied && <TrustOffer tasks={tasks} />}
                    {m.key && <NoteAnswers m={m} busy={applying} onPick={(c) => void answer(m.at!, c)} />}
                    {idx === lastIdx && replies.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {replies.map((r) => (
                          <button
                            key={r}
                            type="button"
                            onClick={() => say(r)}
                            className="rounded-xl border border-[var(--color-accent)]/45 px-3 py-1.5 text-left text-body transition-colors hover:bg-[var(--color-accent)]/10"
                          >
                            {r}
                          </button>
                        ))}
                      </div>
                    )}
                  </Message>
                </div>
              );
            })}

            {run && <LiveReply run={run} face={shown.at(-1)?.role !== 'assistant'} />}
          </div>
        </div>
        {away && (
          <button
            type="button"
            onClick={() => toEnd(true)}
            className="absolute bottom-3 right-4 flex h-8 w-8 items-center justify-center rounded-full border border-[var(--color-border)] bg-[var(--color-bg-elev)] text-[var(--color-fg-dim)] shadow-md hover:text-[var(--color-fg)]"
            {...tip(t('chat.toEnd'))}
          >
            <ArrowDown size={ICON.lg} />
          </button>
        )}
      </div>

      <div style={outline.inset} className="mx-auto w-full max-w-[46rem] shrink-0 px-3 pb-3 pt-2 @2xl:px-4 @2xl:pb-4">
        {/* Outside the part that scrolls: always whole, whatever is above it. */}
        {!available && <Unavailable source={aiSource} />}
        <Composer
          available={available && ready}
          onUnavailable={!available && !DEMO ? toService : undefined}
          blockedText={aiSource === 'api' && providers().length ? 'ai.model.noneShort' : undefined}
          tasks={tasks}
          index={index}
          notice={notice}
          onFiles={(f) => void addFiles(f)}
          onImage={setImage}
          onSent={toEnd}
        />
      </div>
      

      {dragOver && (
        <div className="pointer-events-none absolute inset-2 z-30 flex items-center justify-center rounded-2xl border-2 border-dashed border-[var(--color-accent)] bg-[var(--color-bg)]/85 text-heading font-medium">
          {t('chat.drop')}
        </div>
      )}
      {picked &&
        createPortal(
          <div
            data-chat-selection
            style={{ left: picked.x, top: picked.y - 8 }}
            className="fixed z-[65] flex -translate-x-1/2 -translate-y-full items-center rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-elev)] p-1 text-label shadow-xl"
            onPointerDown={(e) => e.preventDefault()}
            onMouseDown={(e) => e.preventDefault()}
          >
            <button
              type="button"
              className="flex items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-1 hover:bg-[var(--color-bg-hover)]"
              onClick={() => {
                setDraft({ quotes: [...theDraft().quotes, picked.text] });
                endSelection();
                focusInput();
              }}
            >
              <Quote size={ICON.md} />{t('chat.quote')}
            </button>
            <button
              type="button"
              className="flex items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-1 hover:bg-[var(--color-bg-hover)]"
              onClick={() => void navigator.clipboard.writeText(picked.text).then(endSelection)}
            >
              <Copy size={ICON.md} />{t('chat.copy')}
            </button>
          </div>,
          document.body,
        )}
      {more && (
        <ContextMenu
          x={more.x}
          y={more.y}
          onClose={() => setMore(null)}
          entries={[
            ...(canSpeak() ? [{ key: 'speak', label: t('chat.autoSpeak'), icon: speaking ? Check : Volume2, hint: t(speaking ? 'chat.on' : 'chat.off'), onSelect: () => setSpeaksReplies(!speaking) }] : []),
            { key: 'copy', label: t('chat.copyAll'), icon: Copy, disabled: !messages.length, onSelect: () => void copyAll() },
            ...(place === 'cover' ? [] : [
              { key: 'p', separator: true as const },
              ...([['page', Maximize2], ['left', PanelLeft], ['right', PanelRight], ['float', AppWindow]] as const).map(([at, icon]) => ({
                key: at, label: t(`chat.place.${at}`), icon: prefs.chat.place === at ? Check : icon, onSelect: () => onPlace(at),
              })),
            ]),
            { key: 's', separator: true as const },
            { key: 'clear', label: t('chat.clear'), icon: Trash2, danger: true, disabled: !messages.length, onSelect: () => void clear() },
          ]}
        />
      )}
      {image && <Lightbox src={image} onClose={closeImage} />}
    </div>
  );
}

/** Sent with nobody to answer: to the button that signs in, where there is one. */
function toService() {
  const signIn = document.querySelector<HTMLElement>('[data-chat-unavailable] [data-claude-sign-in]');
  if (signIn) signIn.focus();
  else if (!claudeSignIn().id) openSettings('ai');
}

/** No service to answer: what is missing, and the way to it. */
function Unavailable({ source }: { source: ReturnType<typeof useAiSource> }) {
  const t = useT();
  const frame = 'mb-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] px-3.5 py-3 text-label text-[var(--color-fg-dim)]';
  // With Claude Code installed and nothing else set up, signing in is the short way.
  if (!DEMO && (source === 'claude' || (claudeState() === 'loggedOut' && !providers().length)))
    return <div data-chat-unavailable className={frame}><ClaudeAccess offerApi /></div>;
  return (
    <div data-chat-unavailable className={frame}>
      {DEMO ? t('agent.notConfigured') : t(providers().length ? 'ai.model.none' : 'agent.notConfigured')}
      {!DEMO && (
        <button type="button" onClick={() => openSettings('ai')} className="mt-1.5 block font-medium text-[var(--color-accent)] hover:underline">
          {t('agent.connect')}
        </button>
      )}
    </div>
  );
}
