import { memo, useEffect, useState } from 'react';
import { AlertCircle, ChevronRight, Loader2, Pencil, RotateCcw, Volume2 } from 'lucide-react';
import clsx from 'clsx';
import { format, isSameDay } from 'date-fns';
import { tokensBreakdown, type ChatMessage, type ChatStep } from '@/lib/ai/provider';
import type { Run } from '@/lib/agent/chats';
import { canSpeak, toggleSpeak } from '@/lib/speech';
import { tip } from '@/components/ui/tip';
import { useDateFmt, useT } from '@/lib/i18n';
import { ChatMarkdown, CopyButton } from './ChatMarkdown';
import { FileChips, Pictures } from './Attached';
import { Avatar, useAssistantName } from './Avatar';
import { ICON } from '@/lib/iconSize';

/** "38 秒" / "2 分 5 秒". */
export function useSpent() {
  const t = useT();
  return (ms: number) => {
    const s = Math.max(0, Math.round(ms / 1000));
    return s < 60 ? t('chat.sec', { s }) : t('chat.minSec', { m: Math.floor(s / 60), s: s % 60 });
  };
}

function Steps({ steps, live }: { steps: ChatStep[]; live?: boolean }) {
  const t = useT();
  const name = (tool: string) => {
    const key = `chat.tool.${tool}`;
    const known = t(key);
    return known === key ? tool : known;
  };
  return (
    <ol className="space-y-1.5 border-l border-[var(--color-border)] pl-3.5 text-label text-[var(--color-fg-dim)]">
      {steps.map((s, i) => (
        <li key={i} className="flex min-w-0 items-baseline gap-2">
          {s.say !== undefined ? (
            <span className="min-w-0 whitespace-pre-wrap break-words text-[var(--color-fg)]">{s.say}</span>
          ) : (
            <>
              <span className="shrink-0">{name(s.tool!)}</span>
              {s.about && <span className="min-w-0 truncate opacity-75">{s.about}</span>}
              {live && i === steps.length - 1 && <Loader2 size={ICON.sm} className="shrink-0 animate-spin self-center" />}
            </>
          )}
        </li>
      ))}
    </ol>
  );
}

const tool =
  'rounded-md p-1.5 text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]';

export interface MessageActions {
  edit: (idx: number, text: string) => Promise<boolean>;
  retry: () => void;
  openImage: (src: string) => void;
  openTask: (id: string) => void;
}

/** The user's words, with the tasks they pointed at as links. */
function Words({ m, onTask }: { m: ChatMessage; onTask: (id: string) => void }) {
  let parts: Array<string | React.JSX.Element> = [m.content];
  for (const x of m.mentions ?? []) {
    parts = parts.flatMap((p, k) =>
      typeof p !== 'string'
        ? [p]
        : p.split(`@${x.title}`).flatMap((seg, i) =>
            i === 0
              ? [seg]
              : [
                  <button key={`${x.id}-${k}-${i}`} type="button" onClick={() => onTask(x.id)} className="text-left font-medium text-[var(--color-accent)] hover:underline">
                    @{x.title}
                  </button>,
                  seg,
                ],
          ),
    );
  }
  return <>{parts}</>;
}

/** One message with everything that can be done to it. */
export const Message = memo(function Message({
  m,
  idx,
  last,
  running,
  face,
  act,
  children,
}: {
  m: ChatMessage;
  idx: number;
  last: boolean;
  /** A reply is being written here: the conversation cannot be rewound. */
  running: boolean;
  /** Headed by who is speaking, and when. */
  face?: boolean;
  act: MessageActions;
  children?: React.ReactNode;
}) {
  const t = useT();
  const { locale } = useDateFmt();
  const spent = useSpent();
  const [editing, setEditing] = useState<string | null>(null);
  const [showSteps, setShowSteps] = useState(false);
  const mine = m.role === 'user';

  const details = [
    m.at !== undefined && format(m.at, t('chat.fmt.full'), { locale }),
    m.model && t('chat.meta.model', { m: m.model }),
    m.ms !== undefined && t('chat.meta.spent', { d: spent(m.ms) }),
    m.tokens && `${t('chat.meta.tokens')} ${tokensBreakdown(t, m.tokens)}`,
  ].filter(Boolean).join('\n');
  const time = m.at !== undefined && (
    <span tabIndex={0} className="px-1.5 text-caption tabular-nums text-[var(--color-fg-dim)]" {...tip(details)}>
      {format(m.at, 'HH:mm')}
    </span>
  );
  const bar = clsx(
    'flex h-7 items-center transition-opacity',
    // Its room is part of the gap to the next message.
    !last && '-mb-4',
    !(last && !mine) && 'opacity-0 focus-within:opacity-100 group-hover:opacity-100',
  );

  if (mine)
    return (
      <div data-message="user" className="group flex flex-col items-end gap-1">
        {!!m.images?.length && (
          <div className="flex max-w-[85%] flex-wrap justify-end gap-1.5"><Pictures images={m.images} onOpen={act.openImage} /></div>
        )}
        {!!m.attachments?.length && (
          <div className="flex max-w-[85%] flex-wrap justify-end gap-1.5"><FileChips files={m.attachments} /></div>
        )}
        {editing !== null ? (
          <div className="w-full rounded-2xl border border-[var(--color-accent)] bg-[var(--color-bg-elev)] p-3">
            <textarea
              autoFocus
              value={editing}
              aria-label={t('chat.edit')}
              onFocus={(e) => e.target.setSelectionRange(e.target.value.length, e.target.value.length)}
              onChange={(e) => setEditing(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  setEditing(null);
                } else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && editing.trim()) {
                  e.preventDefault();
                  void act.edit(idx, editing).then((ok) => ok && setEditing(null));
                }
              }}
              className="block max-h-72 w-full resize-none bg-transparent text-prose outline-none [field-sizing:content]"
            />
            <div className="mt-2 flex justify-end gap-2 text-label">
              <button type="button" onClick={() => setEditing(null)} className="h-8 rounded-lg px-3 text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]">
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={!editing.trim()}
                onClick={() => void act.edit(idx, editing).then((ok) => ok && setEditing(null))}
                className="h-8 rounded-lg bg-[var(--color-accent-fill)] px-3 text-[var(--color-on-accent)] hover:opacity-90 disabled:opacity-40"
              >
                {t('agent.send')}
              </button>
            </div>
          </div>
        ) : (
          <>
            {(m.content || m.quotes?.length) && (
              <div data-chat-text className="max-w-[85%] whitespace-pre-wrap rounded-2xl bg-[var(--color-accent)]/12 px-4 py-2.5 text-prose [overflow-wrap:anywhere]">
                {m.quotes?.map((q, i) => (
                  <div key={i} className="mb-2 line-clamp-4 border-l-2 border-[var(--color-accent)]/50 pl-2.5 text-body text-[var(--color-fg-dim)]">{q}</div>
                ))}
                <Words m={m} onTask={act.openTask} />
              </div>
            )}
            <div className={bar}>
              {time}
              {m.content && <CopyButton text={m.content} className={tool} />}
              {!running && (
                <button type="button" className={tool} {...tip(t('chat.edit'))} onClick={() => setEditing(m.content)}>
                  <Pencil size={ICON.md} />
                </button>
              )}
            </div>
          </>
        )}
      </div>
    );

  return (
    <div data-message="assistant" className="group flex min-w-0 flex-col gap-2">
      {face && <Speaker>{time}</Speaker>}
      {!!m.steps?.length && (
        <div>
          <button
            type="button"
            aria-expanded={showSteps}
            onClick={() => setShowSteps((v) => !v)}
            className="-ml-1 flex items-center gap-1 rounded-md px-1 py-0.5 text-label text-[var(--color-fg-dim)] hover:text-[var(--color-fg)]"
          >
            <ChevronRight size={ICON.md} className={clsx('transition-transform', showSteps && 'rotate-90')} />
            {t('chat.steps', { n: m.steps.length })}
            {m.ms !== undefined && t('chat.stepsSpent', { d: spent(m.ms) })}
          </button>
          {showSteps && <div className="ml-1.5 mt-1.5"><Steps steps={m.steps} /></div>}
        </div>
      )}
      {m.content && <div data-chat-text><ChatMarkdown content={m.content} /></div>}
      {m.stopped && <div className="text-label text-[var(--color-fg-dim)]">{t('chat.stopped')}</div>}
      {m.error && (
        <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-[var(--color-blocked)]/40 bg-[var(--color-blocked)]/8 px-3.5 py-2.5 text-body">
          <AlertCircle size={ICON.lg} className="mt-0.5 shrink-0 text-[var(--color-blocked)]" />
          <span data-chat-text className="min-w-0 flex-1 [overflow-wrap:anywhere]">{m.error}</span>
          {last && !running && (
            <button type="button" onClick={act.retry} className="-my-0.5 shrink-0 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-2.5 py-1 text-label hover:bg-[var(--color-bg-hover)]">
              {t('chat.retry')}
            </button>
          )}
        </div>
      )}
      {children}
      <div className={clsx(bar, '-ml-1.5')}>
        {m.content && <CopyButton text={m.content} className={tool} />}
        {m.content && canSpeak() && (
          <button type="button" className={tool} {...tip(t('chat.speak'))} onClick={() => toggleSpeak(m.content)}>
            <Volume2 size={ICON.md} />
          </button>
        )}
        {last && !running && !m.error && !m.key && (
          <button type="button" className={tool} {...tip(t('chat.regenerate'))} onClick={act.retry}>
            <RotateCcw size={ICON.md} />
          </button>
        )}
        {!face && time}
      </div>
    </div>
  );
});

/** The reply being written: what it has done, what it has said so far. */
export function LiveReply({ run }: { run: Run }) {
  const t = useT();
  const spent = useSpent();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <div data-message="live" aria-busy="true" className="flex min-w-0 flex-col gap-2.5">
      {run.steps.length > 0 && <Steps steps={run.steps} live={!run.text} />}
      {run.text ? (
        <div data-chat-text><ChatMarkdown content={run.text} /></div>
      ) : (
        <div className="flex items-center gap-2 text-label tabular-nums text-[var(--color-fg-dim)]">
          <Loader2 size={ICON.md} className="animate-spin" />
          {t(run.steps.length ? 'chat.working' : 'chat.thinking', { d: spent(now - run.startedAt) })}
        </div>
      )}
    </div>
  );
}

/** Who is speaking, and since when. */
export function Speaker({ children }: { children?: React.ReactNode }) {
  const name = useAssistantName();
  return (
    <div data-speaker className="flex items-center gap-2">
      <Avatar size="1.75rem" />
      <span className="min-w-0 truncate text-label font-medium">{name}</span>
      {children && <span className="-ml-1.5 flex shrink-0">{children}</span>}
    </div>
  );
}

/** Above the first message that came in while the user was away. */
export function NewLine() {
  const t = useT();
  return (
    <div data-new-line className="flex items-center gap-3 text-caption text-[var(--color-accent)]">
      <span className="h-px flex-1 bg-[var(--color-accent)]/40" />
      <span className="whitespace-nowrap">{t('chat.newFrom')}</span>
      <span className="h-px flex-1 bg-[var(--color-accent)]/40" />
    </div>
  );
}

/** The line between messages of different days. */
export function DayLine({ at }: { at: number }) {
  const t = useT();
  const { locale } = useDateFmt();
  const now = Date.now();
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const label = isSameDay(at, now)
    ? t('chat.today')
    : isSameDay(at, yesterday)
      ? t('chat.yesterday')
      : format(at, t('chat.fmt.divider'), { locale });
  return (
    <div className="flex items-center gap-3 text-caption text-[var(--color-fg-dim)]">
      <span className="h-px flex-1 bg-[var(--color-border)]" />
      <span className="whitespace-nowrap">{label}</span>
      <span className="h-px flex-1 bg-[var(--color-border)]" />
    </div>
  );
}
