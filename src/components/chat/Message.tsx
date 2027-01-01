import { memo, useState } from 'react';
import { AlertCircle, ListTree, Pencil, RotateCcw, Volume2 } from 'lucide-react';
import clsx from 'clsx';
import { format, isSameDay } from 'date-fns';
import { tokensBreakdown, type ChatMessage, type ChatStep } from '@/lib/ai/provider';
import type { Run } from '@/lib/agent/chats';
import { bubbles, finished } from '@/lib/agent/bubbles';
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

function Steps({ steps }: { steps: ChatStep[] }) {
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
  /** The first of a row: the assistant's face stands beside it. */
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
    (!last || running) && '-mb-4',
    'opacity-0 focus-within:opacity-100 group-hover:opacity-100',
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
        {m.via !== undefined && <span data-via className="text-caption text-[var(--color-fg-dim)]">{t(m.via ? 'chat.via' : 'chat.via.other', { x: m.via })}</span>}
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
    <Beside role="assistant" face={face}>
      {bubbles(m.content).map((text, i) => <Bubble key={i} first={i === 0 && face}><ChatMarkdown content={text} /></Bubble>)}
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
      {showSteps && !!m.steps?.length && <div className="mt-1"><Steps steps={m.steps} /></div>}
      <div className={bar}>
        {time}
        {m.content && <CopyButton text={m.content} className={tool} />}
        {m.content && canSpeak() && (
          <button type="button" className={tool} {...tip(t('chat.speak'))} onClick={() => toggleSpeak(m.content)}>
            <Volume2 size={ICON.md} />
          </button>
        )}
        {!!m.steps?.length && (
          <button type="button" data-steps className={tool} aria-expanded={showSteps} {...tip(`${t('chat.steps', { n: m.steps.length })}${m.ms !== undefined ? t('chat.stepsSpent', { d: spent(m.ms) }) : ''}`)} onClick={() => setShowSteps((v) => !v)}>
            <ListTree size={ICON.md} />
          </button>
        )}
        {last && !running && !m.error && !m.key && (
          <button type="button" className={tool} {...tip(t('chat.regenerate'))} onClick={act.retry}>
            <RotateCcw size={ICON.md} />
          </button>
        )}
      </div>
    </Beside>
  );
});

/** What the assistant sends stands beside its face, on its side. */
function Beside({ role, face, children }: { role: 'assistant' | 'live'; face?: boolean; children: React.ReactNode }) {
  const name = useAssistantName();
  return (
    <div data-message={role} aria-busy={role === 'live' || undefined} className="group flex min-w-0 items-start gap-2">
      <div className="w-8 shrink-0">
        {face && <span data-speaker role="img" aria-label={name}><Avatar size="2rem" /></span>}
      </div>
      <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5">{children}</div>
    </div>
  );
}
const Bubble = ({ first, children }: { first?: boolean; children: React.ReactNode }) => (
  <div data-chat-text data-bubble className={clsx('max-w-full rounded-2xl bg-[var(--color-fg)]/6 px-3.5 py-2 @2xl:max-w-[88%]', first && 'rounded-tl-md')}>{children}</div>
);

/** A message on its way: that it is being written, and what is being looked up
 *  for it. A long one is shown as far as it is finished. */
export function LiveReply({ run, face }: { run: Run; face?: boolean }) {
  const t = useT();
  const step = run.steps.at(-1);
  const known = step?.tool ? t(`chat.tool.${step.tool}`) : '';
  const doing = run.text || !step?.tool ? '' : `${known.startsWith('chat.tool.') ? step.tool : known}${step.about ? `${t('chat.stepAbout')}${step.about}` : ''}`;
  return (
    <Beside role="live" face={face}>
      {finished(run.text).map((text, i) => <Bubble key={i} first={i === 0 && face}><ChatMarkdown content={text} /></Bubble>)}
      <div role="status" className="flex max-w-full items-center gap-2.5">
        <span data-typing className="chat-typing" aria-label={t('chat.typing')}><i /><i /><i /></span>
        {doing && <span className="min-w-0 truncate text-label text-[var(--color-fg-dim)]">{doing}</span>}
      </div>
    </Beside>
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

/** When what follows was said: at the start of a day, and after a pause. */
export function When({ at, day }: { at: number; day: boolean }) {
  const t = useT();
  const { locale } = useDateFmt();
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  return (
    <div data-when className="flex justify-center gap-1.5 text-caption tabular-nums text-[var(--color-fg-dim)]">
      {day && <span>{isSameDay(at, Date.now()) ? t('chat.today') : isSameDay(at, yesterday) ? t('chat.yesterday') : format(at, t('chat.fmt.divider'), { locale })}</span>}
      <span>{format(at, 'HH:mm')}</span>
    </div>
  );
}
