import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUp, Globe2, Paperclip, Pencil, Square, SquareSlash, X } from 'lucide-react';
import clsx from 'clsx';
import {
  draftIsEmpty, emptyDraft, send, setDraft, stopReply, theDraft, theMessages, theQueue, theRun, unqueue,
} from '@/lib/agent/chats';
import { apiPick, shortName } from '@/lib/ai/api';
import { useAiSource } from '@/lib/ai/source';
import type { TaskTreeIndex } from '@/lib/taskTree';
import type { Task } from '@/types/domain';
import { useWork } from '@/lib/agent/work';
import { MicButton, VoiceLine, useVoice } from '@/hooks/useVoice';
import { place } from '@/lib/voice';
import { tip } from '@/components/ui/tip';
import { useT } from '@/lib/i18n';
import { CHAT_COMMANDS, offered, type ChatCommand } from './commands';
import { FileChips, Pictures } from './Attached';
import { AiMenus } from './AiMenus';
import { ICON } from '@/lib/iconSize';

/** What is being typed at the caret that a menu can complete: `/…` as the
 *  whole message, or `@…` after a space. */
export function completing(text: string, caret: number): { kind: '/' | '@'; from: number; q: string } | null {
  if (/^\/\S*$/.test(text)) return { kind: '/', from: 0, q: text.slice(1).toLowerCase() };
  const m = /(?:^|\s|[，。、；：（])@([^\s@]{0,30})$/.exec(text.slice(0, caret));
  return m ? { kind: '@', from: caret - m[1]!.length - 1, q: m[1]!.toLowerCase() } : null;
}
/** What Claude Code is doing meanwhile; the conversation goes on. */
function WorkLines() {
  const t = useT();
  const work = useWork();
  const now = useMinute();
  if (!work.length) return null;
  return (
    <div data-chat-work className="mb-2 space-y-1">
      {work.map((w) => (
        <div key={w.job.at} className="flex items-center gap-2 rounded-xl border border-[var(--color-border)] py-1 pl-3 pr-1 text-label">
          <span className="shrink-0 text-[var(--color-fg-dim)]">{t(w.waiting ? 'work.waiting' : 'work.running')}</span>
          <span className="min-w-0 flex-1 truncate">{w.job.ask}</span>
          {!w.waiting && <span className="shrink-0 tabular-nums text-[var(--color-fg-dim)]">{t('work.minutes', { n: Math.max(0, Math.floor((now - w.job.at) / 60_000)) })}</span>}
          <button type="button" className="rounded-md p-1.5 text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]" {...tip(t('work.stop'))} onClick={w.stop}>
            <Square size={ICON.md} fill="currentColor" />
          </button>
        </div>
      ))}
    </div>
  );
}
const MAX_TASKS = 8;
/** Quiet for this long, the last subject is over and another may begin. */
const REST_MS = 10 * 60_000;
function useMinute(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);
  return now;
}

export function Composer({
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
  const draft = theDraft();
  const run = theRun();
  const queue = theQueue();
  const ta = useRef<HTMLTextAreaElement | null>(null);
  const file = useRef<HTMLInputElement | null>(null);
  const [caret, setCaret] = useState(0);
  const [at, setAt] = useState(0);
  /** The text whose menu was closed with Esc. */
  const [dismissed, setDismissed] = useState<string | null>(null);
  /** The commands opened with the button, over whatever is typed already. */
  const [showAll, setShowAll] = useState(false);

  // What the assistant can be asked stays in sight after the first message too:
  // whenever nothing is going on, not in the middle of an exchange.
  const minute = useMinute();
  const last = theMessages().at(-1);
  const resting = available && !run && draftIsEmpty(draft) && !queue.length && !showAll && !!last && minute - (last.at ?? 0) > REST_MS;

  const writable = available || !!onUnavailable;
  const setText = (text: string) => setDraft({ text });
  const focusEnd = (ifFree = false) =>
    requestAnimationFrame(() => {
      const el = ta.current;
      // Looked at now, not a frame earlier: a view opening beside the chat may
      // have put the focus in a field of its own in between.
      if (!el || (ifFree && document.activeElement && document.activeElement !== document.body)) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
      setCaret(el.value.length);
    });
  // Ready to type in on opening, unless the user is busy somewhere else.
  useEffect(() => void focusEnd(true), []);

  // Just signed in: back to what was being written.
  const could = useRef(available);
  useEffect(() => {
    if (available && !could.current) focusEnd(true);
    could.current = available;
  }, [available]);

  // Voice: what is heard is added to what was there.
  const written = useRef(draft.text);
  written.current = draft.text;
  const mic = useVoice({
    onText: (said, was) => {
      const next = place(written.current, said, was);
      if (next !== null) setText((written.current = next));
    },
  });

  const submit = () => {
    // What is being said is read before it is sent.
    if (mic.listening) return mic.stop();
    if (mic.working || draftIsEmpty(draft)) return;
    if (!available) return onUnavailable?.();
    send(draft);
    setDraft(emptyDraft());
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
      send({ ...emptyDraft(), text: t(c.ask) });
      setText(kept);
      onSent();
    } else {
      setDraft({ text: [kept, c.fill ? t(c.fill) : ''].filter(Boolean).join('\n\n'), ...(c.global ? { global: !draft.global } : {}) });
    }
    focusEnd();
  };

  const typed = completing(draft.text, caret);
  const now = showAll ? { kind: '/' as const, from: 0, q: '' } : typed;
  const menu = useMemo(() => {
    if (!now || (!showAll && dismissed === draft.text)) return [];
    if (now.kind === '/')
      return CHAT_COMMANDS.filter((c) => `${t(c.label)} ${c.id} ${t(c.hint)}`.toLowerCase().includes(now.q)).map((c) => ({
        key: c.id, group: c.talk ? 'talk' : 'routine', icon: c.icon, title: t(c.label), note: t(c.hint), pick: () => runCommand(c),
      }));
    const hits: Task[] = [];
    // Tasks still being worked on first, titles that start with it before the rest.
    const score = (x: Task) =>
      (x.archivedAt !== undefined || x.status === 'done' || x.status === 'dropped' ? 2 : 0) + (x.title.toLowerCase().startsWith(now.q) ? 0 : 1);
    for (const x of tasks) if (x.title.trim() && x.title.toLowerCase().includes(now.q)) hits.push(x);
    hits.sort((a, b) => score(a) - score(b) || b.updatedAt - a.updatedAt);
    return hits.slice(0, MAX_TASKS).map((x) => ({
      key: x.id,
      group: '',
      icon: null,
      title: x.title,
      note: tasks.find((p) => p.id === index.parentOf.get(x.id))?.title ?? '',
      pick: () => {
        const text = `${draft.text.slice(0, now.from)}@${x.title} ${draft.text.slice(caret)}`;
        setDraft({ text, mentions: [...draft.mentions.filter((m) => m.id !== x.id), { id: x.id, title: x.title }] });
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
    menuBox.current?.querySelectorAll('[role=option]')[picked]?.scrollIntoView({ block: 'nearest' });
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
      const mine = theMessages().filter((m) => m.role === 'user' && m.content).at(-1);
      if (!mine) return;
      e.preventDefault();
      setText(mine.content);
      focusEnd();
    }
  };

  const openAll = () => {
    setShowAll((v) => !v);
    setAt(0);
    focusEnd();
  };
  const offer =
    'flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-[var(--color-border)] px-3 text-label transition-colors hover:bg-[var(--color-bg-hover)]';
  const btn =
    'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)] disabled:pointer-events-none disabled:opacity-40';
  const extras = draft.quotes.length + draft.images.length + draft.attachments.length > 0;
  const apiModel = useAiSource() === 'api' ? apiPick() : null;
  const blind = draft.images.length > 0 && apiModel?.model.images === false;
  const problem = notice ?? (blind ? t('ai.noImages', { m: shortName(apiModel) }) : null);

  return (
    <div className="relative">
      {menu.length > 0 && (
        <div
          ref={menuBox}
          role="listbox"
          aria-label={t(now!.kind === '/' ? 'chat.commands' : 'chat.mention')}
          className="absolute inset-x-0 bottom-full z-20 mb-2 max-h-[min(31rem,60vh)] overflow-y-auto rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-elev)] p-1.5 shadow-xl"
        >
          {menu.map((x, i) => (<Fragment key={x.key}>
            {x.group && x.group !== menu[i - 1]?.group && <div className="px-2.5 pb-1 pt-2 text-caption text-[var(--color-fg-dim)]">{t(`chat.group.${x.group}`)}</div>}
            <button
              type="button"
              role="option"
              aria-selected={i === picked}
              onPointerMove={() => setAt(i)}
              onPointerDown={(e) => e.preventDefault()}
              onClick={x.pick}
              className={clsx('flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left', i === picked && 'bg-[var(--color-bg-hover)]')}
            >
              {x.icon && <x.icon size={ICON.sm} className="shrink-0 text-[var(--color-fg-dim)]" />}
              <span className={clsx('truncate text-body', x.icon ? 'shrink-0' : 'min-w-0')}>{x.title}</span>
              <span className="min-w-0 flex-1 truncate text-label text-[var(--color-fg-dim)]">{x.note}</span>
            </button>
          </Fragment>))}
        </div>
      )}

      {resting && (
        <div data-chat-offers role="group" aria-label={t('chat.offers')} className="mb-2 flex items-center gap-1.5">
          {offered(minute).map((c, i) => (
            <button key={c.id} type="button" data-offer={c.id} onClick={() => runCommand(c)} className={clsx(offer, i === 2 && 'hidden @lg:flex')} {...tip(t(c.hint))} aria-label={t(c.label)}>
              <c.icon size={ICON.md} className="shrink-0 text-[var(--color-accent)]" />
              {t(c.label)}
            </button>
          ))}
          <button type="button" data-offers-all onPointerDown={(e) => e.preventDefault()} onClick={openAll} className={clsx(offer, 'border-transparent text-[var(--color-fg-dim)]')} {...tip(t('chat.offers.all.tip'))} aria-label={t('chat.offers.all')}>
            {t('chat.offers.all')}
          </button>
        </div>
      )}
      <WorkLines />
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
                  const d = unqueue(i);
                  if (!d) return;
                  setDraft({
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
                <Pencil size={ICON.md} />
              </button>
              <button
                type="button"
                className="rounded-md p-1.5 text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
                {...tip(t('chat.queued.remove'))}
                onClick={() => unqueue(i)}
              >
                <X size={ICON.md} />
              </button>
            </div>
          ))}
        </div>
      )}
      <VoiceLine voice={mic} className="mb-2 px-1 text-label" />
      {problem && <div role="alert" className="mb-2 px-1 text-label text-[var(--color-blocked-text)]">{problem}</div>}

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
                  className="shrink-0 rounded p-1.5 hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
                  {...tip(t('chat.quote.remove'))}
                  onClick={() => setDraft({ quotes: draft.quotes.filter((_, j) => j !== i) })}
                >
                  <X size={ICON.sm} />
                </button>
              </div>
            ))}
            {(draft.images.length > 0 || draft.attachments.length > 0) && (
              <div className="flex flex-wrap items-center gap-2">
                <Pictures images={draft.images} onOpen={onImage} onRemove={(i) => setDraft({ images: draft.images.filter((_, j) => j !== i) })} />
                <FileChips files={draft.attachments} onRemove={(i) => setDraft({ attachments: draft.attachments.filter((_, j) => j !== i) })} />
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
          placeholder={t(writable ? (theMessages().length ? 'chat.placeholder' : 'chat.placeholder.first') : blockedText ?? 'agent.placeholderDisabled')}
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
        <div data-composer-bar className="group/bar flex items-center gap-0.5 p-2 pt-1">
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
            <Paperclip size={ICON.lg} />
          </button>
          <button
            type="button"
            className={btn}
            disabled={!available}
            {...tip(t('chat.commands.tip'))}
            onPointerDown={(e) => e.preventDefault()}
            aria-expanded={showAll}
            onClick={openAll}
          >
            <SquareSlash size={ICON.lg} />
          </button>
          {mic.supported && <MicButton voice={mic} className={btn} disabled={!available} />}
          {draft.global && (
            <button
              type="button"
              onClick={() => setDraft({ global: undefined })}
              className="ml-1 flex h-7 min-w-0 items-center gap-1.5 rounded-full bg-[var(--color-accent)]/15 px-2.5 text-label text-[var(--color-accent)]"
              {...tip(t('chat.global.off'))}
            >
              <Globe2 size={ICON.md} className="shrink-0" />
              <span className="truncate">{t('agent.reflect.globalChip')}</span>
              <X size={ICON.sm} className="shrink-0" />
            </button>
          )}
          <span className="min-w-1 flex-1" />
          <AiMenus />
          {run && draftIsEmpty(draft) ? (
            <button
              type="button"
              onClick={() => stopReply()}
              className="ml-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--color-fg)] text-[var(--color-bg)] hover:opacity-85"
              {...tip(t('chat.stop.tip'))}
            >
              <Square size={ICON.sm} fill="currentColor" />
            </button>
          ) : (
            <button
              type="button"
              onClick={submit}
              disabled={!writable || draftIsEmpty(draft)}
              className="ml-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--color-accent-fill)] text-[var(--color-on-accent)] transition-opacity hover:opacity-90 disabled:opacity-35"
              {...tip(t(run ? 'chat.queue.tip' : 'agent.send'))}
            >
              <ArrowUp size={ICON.xl} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
