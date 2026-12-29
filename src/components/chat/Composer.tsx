import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUp, Globe2, Mic, MicOff, Paperclip, Pencil, Square, SquareSlash, X } from 'lucide-react';
import clsx from 'clsx';
import {
  draftIsEmpty, draftOf, emptyDraft, messagesOf, queueOf, runOf, send, setDraft, stopReply, unqueue,
} from '@/lib/agent/chats';
import { apiPick, shortName } from '@/lib/ai/api';
import { useAiSource } from '@/lib/ai/source';
import type { TaskTreeIndex } from '@/lib/taskTree';
import type { Task } from '@/types/domain';
import { speechErrorText, useSpeechRecognition } from '@/hooks/useSpeechRecognition';
import { tip } from '@/components/ui/tip';
import { useT } from '@/lib/i18n';
import { CHAT_COMMANDS, type ChatCommand } from './commands';
import { FileChips, Pictures } from './Attached';
import { AiMenus } from './AiMenus';

/** What is being typed at the caret that a menu can complete: `/…` as the
 *  whole message, or `@…` after a space. */
export function completing(text: string, caret: number): { kind: '/' | '@'; from: number; q: string } | null {
  if (/^\/\S*$/.test(text)) return { kind: '/', from: 0, q: text.slice(1).toLowerCase() };
  const m = /(?:^|\s|[，。、；：（])@([^\s@]{0,30})$/.exec(text.slice(0, caret));
  return m ? { kind: '@', from: caret - m[1]!.length - 1, q: m[1]!.toLowerCase() } : null;
}
const MAX_TASKS = 8;

export function Composer({
  chatId,
  available,
  onUnavailable,
  blockedText,
  tasks,
  index,
  notice,
  onFiles,
  onImage,
  onSent,
}: {
  chatId: string;
  available: boolean;
  /** Set while nothing can answer: words are still taken, and sending them
   *  leads here (to choosing a service) with the words kept. */
  onUnavailable?: () => void;
  /** Why it cannot be used, where that is more than "not set up". */
  blockedText?: string;
  tasks: Task[];
  index: TaskTreeIndex;
  /** A problem to report above the field. */
  notice: string | null;
  onFiles: (files: File[]) => void;
  onImage: (src: string) => void;
  onSent: () => void;
}) {
  const t = useT();
  const draft = draftOf(chatId);
  const run = runOf(chatId);
  const queue = queueOf(chatId);
  const ta = useRef<HTMLTextAreaElement | null>(null);
  const file = useRef<HTMLInputElement | null>(null);
  const [caret, setCaret] = useState(0);
  const [at, setAt] = useState(0);
  /** The text whose menu was closed with Esc. */
  const [dismissed, setDismissed] = useState<string | null>(null);
  /** The commands opened with the button, over whatever is typed already. */
  const [showAll, setShowAll] = useState(false);

  const writable = available || !!onUnavailable;
  const setText = (text: string) => setDraft(chatId, { text });
  const focusEnd = () =>
    requestAnimationFrame(() => {
      const el = ta.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
      setCaret(el.value.length);
    });
  // Ready to type in on opening, unless the user is busy somewhere else.
  useEffect(() => {
    if (document.activeElement && document.activeElement !== document.body) return;
    focusEnd();
  }, [chatId]);

  // Just signed in: back to what was being written.
  const could = useRef(available);
  useEffect(() => {
    if (available && !could.current && (!document.activeElement || document.activeElement === document.body)) focusEnd();
    could.current = available;
  }, [available]);

  // Voice: what is heard is added to what was there.
  const before = useRef('');
  const mic = useSpeechRecognition({ onTranscript: (heard) => setText(before.current + heard) });
  const toggleMic = () => {
    if (mic.listening) return mic.stop();
    before.current = draft.text ? `${draft.text.trimEnd()} ` : '';
    mic.start();
  };

  const submit = () => {
    if (draftIsEmpty(draft)) return;
    if (!available) return onUnavailable?.();
    if (mic.listening) mic.stop();
    send(chatId, draft);
    setDraft(chatId, emptyDraft());
    onSent();
  };
  const runCommand = (c: ChatCommand) => {
    // What was typed before the button was pressed is not the command's to drop.
    const kept = showAll ? draft.text.trimEnd() : '';
    setShowAll(false);
    if (c.ask && !available) {
      setText([kept, t(c.ask)].filter(Boolean).join('\n\n'));
      onUnavailable?.();
    } else if (c.ask) {
      send(chatId, { ...emptyDraft(), text: t(c.ask) });
      setText(kept);
      onSent();
    } else {
      setDraft(chatId, { text: [kept, c.fill ? t(c.fill) : ''].filter(Boolean).join('\n\n'), ...(c.global ? { global: !draft.global } : {}) });
    }
    focusEnd();
  };

  const typed = completing(draft.text, caret);
  const now = showAll ? { kind: '/' as const, from: 0, q: '' } : typed;
  const menu = useMemo(() => {
    if (!now || (!showAll && dismissed === draft.text)) return [];
    if (now.kind === '/')
      return CHAT_COMMANDS.filter((c) => `${t(c.label)} ${c.id} ${t(c.hint)}`.toLowerCase().includes(now.q)).map((c) => ({
        key: c.id, icon: c.icon, title: t(c.label), note: t(c.hint), pick: () => runCommand(c),
      }));
    const hits: Task[] = [];
    // Tasks still being worked on first, titles that start with it before the rest.
    const score = (x: Task) =>
      (x.archivedAt !== undefined || x.status === 'done' || x.status === 'dropped' ? 2 : 0) + (x.title.toLowerCase().startsWith(now.q) ? 0 : 1);
    for (const x of tasks) if (x.title.trim() && x.title.toLowerCase().includes(now.q)) hits.push(x);
    hits.sort((a, b) => score(a) - score(b) || b.updatedAt - a.updatedAt);
    return hits.slice(0, MAX_TASKS).map((x) => ({
      key: x.id,
      icon: null,
      title: x.title,
      note: tasks.find((p) => p.id === index.parentOf.get(x.id))?.title ?? '',
      pick: () => {
        const text = `${draft.text.slice(0, now.from)}@${x.title} ${draft.text.slice(caret)}`;
        setDraft(chatId, { text, mentions: [...draft.mentions.filter((m) => m.id !== x.id), { id: x.id, title: x.title }] });
        const end = now.from + x.title.length + 2;
        requestAnimationFrame(() => {
          ta.current?.focus();
          ta.current?.setSelectionRange(end, end);
          setCaret(end);
        });
      },
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [now?.kind, now?.q, now?.from, showAll, dismissed, draft, tasks, index, t]);
  const picked = Math.min(at, menu.length - 1);
  const menuBox = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    menuBox.current?.children[picked]?.scrollIntoView({ block: 'nearest' });
  }, [picked]);

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter that picks a word in an input method is not "send".
    if (e.nativeEvent.isComposing) return;
    if (menu.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        return setAt((picked + (e.key === 'ArrowDown' ? 1 : -1) + menu.length) % menu.length);
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        setAt(0);
        return menu[picked]!.pick();
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setShowAll(false);
        return setDismissed(draft.text);
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submit();
    } else if (e.key === 'ArrowUp' && !draft.text) {
      const mine = messagesOf(chatId).filter((m) => m.role === 'user' && m.content).at(-1);
      if (!mine) return;
      e.preventDefault();
      setText(mine.content);
      focusEnd();
    }
  };

  const btn =
    'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)] disabled:pointer-events-none disabled:opacity-40';
  const extras = draft.quotes.length + draft.images.length + draft.attachments.length > 0;
  const apiModel = useAiSource() === 'api' ? apiPick() : null;
  const blind = draft.images.length > 0 && apiModel?.model.images === false;
  const problem = notice ?? (mic.error ? speechErrorText(mic.error, t) : blind ? t('ai.noImages', { m: shortName(apiModel) }) : null);

  return (
    <div className="relative">
      {menu.length > 0 && (
        <div
          ref={menuBox}
          role="listbox"
          aria-label={t(now!.kind === '/' ? 'chat.commands' : 'chat.mention')}
          className="absolute inset-x-0 bottom-full z-20 mb-2 max-h-72 overflow-y-auto rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-elev)] p-1.5 shadow-xl"
        >
          {menu.map((x, i) => (
            <button
              key={x.key}
              type="button"
              role="option"
              aria-selected={i === picked}
              onPointerMove={() => setAt(i)}
              onPointerDown={(e) => e.preventDefault()}
              onClick={x.pick}
              className={clsx('flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left', i === picked && 'bg-[var(--color-bg-hover)]')}
            >
              {x.icon && <x.icon size={15} className="shrink-0 text-[var(--color-fg-dim)]" />}
              <span className={clsx('truncate text-body', x.icon ? 'shrink-0' : 'min-w-0')}>{x.title}</span>
              <span className="min-w-0 flex-1 truncate text-label text-[var(--color-fg-dim)]">{x.note}</span>
            </button>
          ))}
        </div>
      )}

      {queue.length > 0 && (
        <div data-chat-queue className="mb-2 space-y-1">
          {queue.map((q, i) => (
            <div key={i} className="flex items-center gap-2 rounded-xl border border-dashed border-[var(--color-border)] py-1 pl-3 pr-1 text-label">
              <span className="shrink-0 text-[var(--color-fg-dim)]">{t('chat.queued')}</span>
              <span className="min-w-0 flex-1 truncate">{q.text || q.quotes[0] || q.attachments[0]?.name || t('chat.image')}</span>
              <button
                type="button"
                className="rounded-md p-1.5 text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
                {...tip(t('chat.queued.edit'))}
                onClick={() => {
                  const d = unqueue(chatId, i);
                  if (!d) return;
                  setDraft(chatId, {
                    ...d,
                    text: [d.text, draft.text].filter((x) => x.trim()).join('\n\n'),
                    images: [...d.images, ...draft.images],
                    attachments: [...d.attachments, ...draft.attachments],
                    quotes: [...d.quotes, ...draft.quotes],
                    mentions: [...d.mentions, ...draft.mentions],
                  });
                  focusEnd();
                }}
              >
                <Pencil size={13} />
              </button>
              <button
                type="button"
                className="rounded-md p-1.5 text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
                {...tip(t('chat.queued.remove'))}
                onClick={() => unqueue(chatId, i)}
              >
                <X size={13} />
              </button>
            </div>
          ))}
        </div>
      )}
      {problem && <div role="alert" className="mb-2 px-1 text-label text-[var(--color-blocked)]">{problem}</div>}

      <div
        data-chat-composer
        className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg-elev)] shadow-sm transition-colors focus-within:border-[var(--color-accent)]/60"
        onMouseDown={(e) => {
          // A press on the card's empty parts belongs to the text field.
          if (e.target !== e.currentTarget) return;
          e.preventDefault();
          ta.current?.focus();
        }}
      >
        {extras && (
          <div className="space-y-2 px-3 pt-3">
            {draft.quotes.map((q, i) => (
              <div key={i} className="flex items-start gap-2 text-label text-[var(--color-fg-dim)]">
                <span className="line-clamp-2 min-w-0 flex-1 whitespace-pre-wrap border-l-2 border-[var(--color-accent)]/50 pl-2.5 [overflow-wrap:anywhere]">{q}</span>
                <button
                  type="button"
                  className="shrink-0 rounded p-1 hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
                  {...tip(t('chat.quote.remove'))}
                  onClick={() => setDraft(chatId, { quotes: draft.quotes.filter((_, j) => j !== i) })}
                >
                  <X size={12} />
                </button>
              </div>
            ))}
            {(draft.images.length > 0 || draft.attachments.length > 0) && (
              <div className="flex flex-wrap items-center gap-2">
                <Pictures images={draft.images} onOpen={onImage} onRemove={(i) => setDraft(chatId, { images: draft.images.filter((_, j) => j !== i) })} />
                <FileChips files={draft.attachments} onRemove={(i) => setDraft(chatId, { attachments: draft.attachments.filter((_, j) => j !== i) })} />
              </div>
            )}
          </div>
        )}
        <textarea
          ref={ta}
          data-chat-input
          rows={1}
          value={draft.text}
          disabled={!writable}
          aria-label={t('chat.placeholder')}
          placeholder={t(writable ? (messagesOf(chatId).length ? 'chat.placeholder' : 'chat.placeholder.first') : blockedText ?? 'agent.placeholderDisabled')}
          onChange={(e) => {
            setText(e.target.value);
            setCaret(e.target.selectionStart);
            setAt(0);
            setDismissed(null);
            setShowAll(false);
          }}
          onBlur={() => setShowAll(false)}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          onKeyDown={onKeyDown}
          onPaste={(e) => {
            const files = [...e.clipboardData.files];
            if (!files.length) return;
            e.preventDefault();
            onFiles(files);
          }}
          className="block max-h-60 w-full resize-none overflow-y-auto bg-transparent px-4 pb-1 pt-3 text-prose outline-none [field-sizing:content] placeholder:text-[var(--color-fg-dim)] disabled:opacity-60"
        />
        <div className="flex flex-wrap items-center gap-0.5 p-2 pt-1">
          <input
            ref={file}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              onFiles([...(e.target.files ?? [])]);
              e.target.value = '';
            }}
          />
          <button type="button" className={btn} disabled={!available} onClick={() => file.current?.click()} {...tip(t('agent.attach'))}>
            <Paperclip size={16} />
          </button>
          <button
            type="button"
            className={btn}
            disabled={!available}
            {...tip(t('chat.commands.tip'))}
            onPointerDown={(e) => e.preventDefault()}
            aria-expanded={showAll}
            onClick={() => {
              setShowAll((v) => !v);
              setAt(0);
              focusEnd();
            }}
          >
            <SquareSlash size={16} />
          </button>
          {mic.supported && (
            <button
              type="button"
              className={clsx(btn, mic.listening && 'bg-[var(--color-blocked)]/12 text-[var(--color-blocked)]')}
              disabled={!available}
              aria-pressed={mic.listening}
              onClick={toggleMic}
              {...tip(t(mic.listening ? 'agent.voice.stop' : 'agent.voice.start'))}
            >
              {mic.listening ? <MicOff size={16} /> : <Mic size={16} />}
            </button>
          )}
          {draft.global && (
            <button
              type="button"
              onClick={() => setDraft(chatId, { global: undefined })}
              className="ml-1 flex h-7 min-w-0 items-center gap-1.5 rounded-full bg-[var(--color-accent)]/15 px-2.5 text-label text-[var(--color-accent)]"
              {...tip(t('chat.global.off'))}
            >
              <Globe2 size={13} className="shrink-0" />
              <span className="truncate">{t('agent.reflect.globalChip')}</span>
              <X size={12} className="shrink-0" />
            </button>
          )}
          {/* Whole on a line of its own where the column is too narrow for both. */}
          <div className="ml-auto flex min-w-0 max-w-full items-center gap-0.5">
          <AiMenus />
          {run && draftIsEmpty(draft) ? (
            <button
              type="button"
              onClick={() => stopReply(chatId)}
              className="ml-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--color-fg)] text-[var(--color-bg)] hover:opacity-85"
              {...tip(t('chat.stop.tip'))}
            >
              <Square size={12} fill="currentColor" />
            </button>
          ) : (
            <button
              type="button"
              onClick={submit}
              disabled={!writable || draftIsEmpty(draft)}
              className="ml-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--color-accent-fill)] text-[var(--color-on-accent)] transition-opacity hover:opacity-90 disabled:opacity-35"
              {...tip(t(run ? 'chat.queue.tip' : 'agent.send'))}
            >
              <ArrowUp size={17} />
            </button>
          )}
          </div>
        </div>
      </div>
    </div>
  );
}
