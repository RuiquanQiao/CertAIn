import { providers } from '@/lib/ai/api';
import { openSettings } from '@/lib/openSettings';
import { DEMO } from '@/demo/demo';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AppWindow, ArrowDown, Check, Copy, Maximize2, Minimize2, MoreHorizontal, PanelLeft, PanelRight, Quote, SquarePen, Trash2, Volume2, ChevronDown, Inbox, PanelRightClose, PanelLeftClose } from 'lucide-react';
import type { ChatPanelPrefs } from '@/types/prefs';
import { isSameDay } from 'date-fns';
import clsx from 'clsx';
import type { NoteChoice } from '@/lib/ai/provider';
import { linkFolder } from '@/lib/goalFolders';
import { FolderPicker } from '../library/FolderPicker';
import { NoteAnswers } from '../chat/NoteAnswers';
import type { Task, TaskRelation, ViewKey } from '@/types/domain';
import type { TaskTreeIndex } from '@/lib/taskTree';
import { aiProvider } from '@/lib/ai';
import { claudeSignIn, claudeState, useAiSource } from '@/lib/ai/source';
import {
  DESK, activeChat, chatsReady, choose, deleteChat, deskInfo, openChat, draftOf, emptyDraft, forkChat, messagesOf, newChat, patchMessage, resend,
  retry, runOf, send, setDraft, stopReply, useChats, watchChat, withReferences, type ChatInfo,
} from '@/lib/agent/chats';
import { prettyBytes, readPickedFile } from '@/lib/agent/attachments';
import { applyChangeSetWithUndo, topLevelCreated, undoChangeSet, type ChangeOp } from '@/lib/agent/changeset';
import { placeProposal, withPlacement } from '@/lib/agent/placement';
import { computeLeafHeights, graphMeasureFont } from '@/lib/graphSettle';
import { loadTitleHeightCache } from '@/lib/graphTitleHeightCache';
import { canSpeak, setSpeaksReplies, useSpeaksReplies } from '@/lib/speech';
import { useAppPrefs } from '@/hooks/useAppPrefs';
import { useT } from '@/lib/i18n';
import { ClaudeAccess } from '../ClaudeAccess';
import { ChangeSetReview } from '../agent/ChangeSetReview';
import { ChatHistory, NewsCount, useChatTitle } from '../chat/ChatHistory';
import { CHAT_COMMANDS } from '../chat/commands';
import { Composer } from '../chat/Composer';
import { DayLine, LiveReply, Message, type MessageActions } from '../chat/Message';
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
/** This close to the end counts as reading along. */
const NEAR_END = 60;

/**
 * The assistant's page: one conversation, drawn from lib/agent/chats.ts, which
 * also writes the replies. Shown beside the workspace (ChatColumn), over the
 * whole window, or in a window of its own (AgentFloatingDock); nothing here is
 * lost when it closes. Design: docs/ai-agent.md 4.4.
 */
export function TaskAgentView({
  tasks,
  relations,
  index,
  onChange,
  onSelectTask,
  place,
  onPlace,
  onHide,
  onShowInGraph,
  onShowTasks,
  views,
  reservedRight = 0,
}: {
  tasks: Task[];
  relations: TaskRelation[];
  index: TaskTreeIndex;
  onChange: () => Promise<void> | void;
  /** Open a task's detail panel. */
  onSelectTask?: (taskId: string) => void;
  /** Where it is now; `cover` = over the workspace of a narrow window, which
   *  leaves no choice of place. */
  place: ChatPanelPrefs['place'] | 'full' | 'cover';
  onPlace: (p: ChatPanelPrefs['place'] | 'full') => void;
  onHide: () => void;
  /** Review the pending proposal on the relation graph (ghost nodes). */
  onShowInGraph?: () => void;
  /** Open one of the user's views on the given tasks (docs/ai-agent.md X5). */
  onShowTasks?: (view: ViewKey, ids: string[]) => void;
  /** The user's modules — which views the hand-over can offer. */
  views?: readonly ViewKey[];
  /** Width of the task panel lying over the right side; the chat moves over
   *  for it while enough room is left. */
  reservedRight?: number;
}) {
  const t = useT();
  const confirm = useConfirm();
  const { prefs } = useAppPrefs();
  const aiSource = useAiSource();
  const available = aiProvider.isAvailable();
  const titleOf = useChatTitle();
  const speaking = useSpeaksReplies();
  useChats();
  useEffect(watchChat, []);

  const chat = activeChat();
  const id = chat.id;
  const desk = deskInfo();
  const messages = messagesOf(id);
  const run = runOf(id);
  const ready = chatsReady();
  const onboarding = !prefs.onboarded;
  const [notice, setNotice] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  const [folderFor, setFolderFor] = useState<{ at: number; choice: NoteChoice } | null>(null);
  const [image, setImage] = useState<string | null>(null);
  const [more, setMore] = useState<{ x: number; y: number } | null>(null);
  const [count, setCount] = useState(PAGE);
  const [dragOver, setDragOver] = useState(false);
  const closeImage = useCallback(() => setImage(null), []);
  useEffect(() => {
    setCount(PAGE);
    setNotice(null);
  }, [id]);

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
  }, [id, ready, empty, toEnd]);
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
    const d = draftOf(id);
    setDraft(id, {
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
  const mark = (at: number | undefined, patch: Parameters<typeof patchMessage>[2]) => {
    const i = messagesOf(id).findIndex((m) => m.role === 'assistant' && m.at === at);
    if (i >= 0) patchMessage(id, i, patch);
  };
  const accept = (at: number | undefined, ops: ChangeOp[]) =>
    guarded(async () => {
      // New tasks land where the graph's ghost preview showed them.
      const placed = withPlacement(
        ops,
        placeProposal(ops, tasks, relations, (arr) => computeLeafHeights(arr, graphMeasureFont()), loadTitleHeightCache()),
      );
      const { idMap, undo } = await applyChangeSetWithUndo(placed);
      const createdIds = topLevelCreated(placed, idMap);
      mark(at, { opsStatus: 'accepted', ...(createdIds.length ? { createdIds } : {}), ...(undo.length ? { undo } : {}) });
      await onChange();
    });
  const answer = async (at: number, c: NoteChoice) => {
    if (c.act === 'folder') return setFolderFor({ at, choice: c });
    await guarded(() => choose(at, c));
  };
  const takeBack = (at: number | undefined, undo: NonNullable<(typeof messages)[number]['undo']>) =>
    guarded(async () => {
      await undoChangeSet(undo);
      mark(at, { opsStatus: 'undone', undo: undefined, createdIds: undefined });
      await onChange();
    });

  // ── What a message can do ───────────────────────────────────────────────
  /** Going back drops messages: ask when it is more than the one reply. */
  const mayDrop = async (from: number) => {
    const gone = messagesOf(id).slice(from);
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
      resend(id, idx, text.trim());
      return true;
    },
    retry: () => {
      const from = messagesOf(id).map((m) => m.role).lastIndexOf('user') + 1;
      void mayDrop(from).then((ok) => ok && retry(id));
    },
    branch: (idx) => forkChat(id, idx),
    openImage: setImage,
    openTask: (taskId) => onSelectTask?.(taskId),
  };
  // One object for good, so messages are not drawn again for it.
  const [act] = useState<MessageActions>(() => ({
    edit: (i, x) => live.current.edit(i, x),
    retry: () => live.current.retry(),
    branch: (i) => live.current.branch(i),
    openImage: (s) => live.current.openImage(s),
    openTask: (x) => live.current.openTask(x),
  }));

  const remove = async (c: ChatInfo) => {
    if (messagesOf(c.id).length && !(await confirm({ title: t(c.id === DESK ? 'chat.desk.clear' : 'chat.delete'), message: t('chat.delete.body', { t: titleOf(c) }), confirmLabel: t('chat.delete.ok'), danger: true }))) return;
    await deleteChat(c.id);
  };
  const copyAll = () =>
    navigator.clipboard.writeText(
      messages
        .filter((m) => m.content || m.quotes?.length)
        .map((m) => `**${t(m.role === 'user' ? 'chat.you' : 'agent.title')}**\n\n${m.role === 'user' ? withReferences({ ...m, mentions: undefined }).content : m.content}`)
        .join('\n\n---\n\n'),
    );
  const say = (text: string) => {
    toEnd();
    send(id, { ...emptyDraft(), text });
  };

  /** Without a service there is nobody to send it to: it waits in the box. */
  const start = (text: string) => {
    if (available) return say(text);
    setDraft(id, { text });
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
        stopReply(id);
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
        <div className="flex min-w-0 flex-1"><ChatHistory onDelete={(c) => void remove(c)} /></div>
        {id !== DESK && (
          <button
            type="button"
            data-chat-desk
            className={clsx(bar, 'relative')}
            {...tip(t(desk.news ? 'chat.desk.open.news' : 'chat.desk.open', { n: desk.news ?? 0 }))}
            onClick={() => void openChat(DESK)}
          >
            <Inbox size={ICON.lg} />
            {!!desk.news && <span className="absolute -right-0.5 -top-0.5 flex"><NewsCount n={desk.news} /></span>}
          </button>
        )}
        <button type="button" className={bar} {...tip(t('chat.new'))} onClick={() => { newChat(); focusInput(); }}>
          <SquarePen size={ICON.lg} />
        </button>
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
            {...tip(t(place === 'full' ? 'chat.place.restore' : 'chat.place.full'))}
            onClick={() => onPlace(place === 'full' ? prefs.chat.place : 'full')}
          >
            {place === 'full' ? <Minimize2 size={ICON.lg} /> : <Maximize2 size={ICON.lg} />}
          </button>
        )}
        {place !== 'full' && (
          <button type="button" data-chat-hide className={bar} {...tip(t('chat.panel.hide'))} onClick={onHide}>
            {place === 'float' ? <ChevronDown size={ICON.lg} /> : place === 'right' ? <PanelRightClose size={ICON.lg} /> : <PanelLeftClose size={ICON.lg} />}
          </button>
        )}
      </header>

      <div className="relative min-h-0 flex-1">
        <div ref={scroller} onScroll={onScroll} className="h-full overflow-y-auto [overflow-anchor:none]">
          <div ref={content} className="mx-auto flex min-h-full w-full max-w-[46rem] flex-col gap-5 px-4 pb-6 pt-6 @2xl:px-6">
            {empty && (
              // An invitation to talk, not a question to answer (docs/users.md §3).
              <div className="my-auto" data-chat-welcome>
                <h1 className="look-title text-title">{t(id === DESK ? 'chat.desk' : 'agent.welcome.title')}</h1>
                <p className="mt-2 text-body leading-relaxed text-[var(--color-fg-dim)]">{t(id === DESK ? 'chat.desk.empty' : 'agent.welcome.body')}</p>
                {id !== DESK && (available || !DEMO) && (
                  <>
                    <div className="mt-6 text-label text-[var(--color-fg-dim)]">{t(onboarding ? 'agent.welcome.starters' : 'agent.welcome.commands')}</div>
                    <div className="-mx-2.5 mt-1 grid grid-cols-1 gap-x-3 @lg:grid-cols-2">
                      {onboarding
                        ? STARTERS.map((k) => (
                            <button key={k} type="button" className={startRow} onClick={() => start(t(`agent.welcome.starter.${k}`))}>
                              <span className="text-body">{t(`agent.welcome.starter.${k}`)}</span>
                            </button>
                          ))
                        : CHAT_COMMANDS.map((c) => (
                            <button
                              key={c.id}
                              type="button"
                              className={startRow}
                              onClick={() => {
                                if (c.ask) return start(t(c.ask));
                                setDraft(id, c.global ? { global: true } : { text: t(c.fill!) });
                                focusInput();
                              }}
                            >
                              <c.icon size={16} className="mt-0.5 shrink-0 text-[var(--color-accent)]" />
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
              return (
                <div key={`${id}-${m.at ?? idx}`} className="flex flex-col gap-5">
                  {m.at !== undefined && (!prev?.at || !isSameDay(prev.at, m.at)) && <DayLine at={m.at} />}
                  <Message m={m} idx={idx} last={idx === lastIdx} running={!!run} act={act}>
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

            {run && <LiveReply run={run} />}
          </div>
        </div>
        {away && (
          <button
            type="button"
            onClick={() => toEnd(true)}
            className="absolute bottom-3 left-1/2 flex h-8 w-8 -translate-x-1/2 items-center justify-center rounded-full border border-[var(--color-border)] bg-[var(--color-bg-elev)] text-[var(--color-fg-dim)] shadow-md hover:text-[var(--color-fg)]"
            {...tip(t('chat.toEnd'))}
          >
            <ArrowDown size={ICON.lg} />
          </button>
        )}
      </div>

      <div className="mx-auto w-full max-w-[46rem] shrink-0 px-3 pb-3 pt-2 @2xl:px-4 @2xl:pb-4">
        {/* Outside the part that scrolls: always whole, whatever is above it. */}
        {!available && <Unavailable source={aiSource} />}
        <Composer
          chatId={id}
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
                setDraft(id, { quotes: [...draftOf(id).quotes, picked.text] });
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
              ...([['left', PanelLeft], ['right', PanelRight], ['float', AppWindow]] as const).map(([at, icon]) => ({
                key: at, label: t(`chat.place.${at}`), icon: place === at ? Check : icon, onSelect: () => onPlace(at),
              })),
            ]),
            { key: 's', separator: true as const },
            { key: 'delete', label: t(id === DESK ? 'chat.desk.clear' : 'chat.delete'), icon: Trash2, danger: true, disabled: !messages.length, onSelect: () => void remove(chat) },
          ]}
        />
      )}
      {folderFor && (
        <FolderPicker
          mode="work"
          start=""
          onClose={() => setFolderFor(null)}
          onPick={(dir) => {
            linkFolder(folderFor.choice.taskId!, dir);
            void choose(folderFor.at, { ...folderFor.choice, label: dir });
            setFolderFor(null);
          }}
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
