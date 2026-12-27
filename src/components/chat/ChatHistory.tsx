import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Pencil, Search, SquarePen, Trash2 } from 'lucide-react';
import { format, isSameDay, isSameYear } from 'date-fns';
import clsx from 'clsx';
import { activeChat, chatList, loadAllChats, messagesOf, newChat, openChat, renameChat, runOf, type ChatInfo } from '@/lib/agent/chats';
import { Popover } from '@/components/ui/Popover';
import { tip } from '@/components/ui/tip';
import { useDateFmt, useT } from '@/lib/i18n';

export const useChatTitle = () => {
  const t = useT();
  return (c: ChatInfo) => c.title || c.lead || t('chat.untitled');
};

/** The words around the first place `q` occurs in a conversation. */
export function findIn(texts: string[], q: string): string | null {
  for (const text of texts) {
    const i = text.toLowerCase().indexOf(q);
    if (i < 0) continue;
    const from = Math.max(0, i - 16);
    return `${from ? '…' : ''}${text.slice(from, i + q.length + 48).replace(/\s+/g, ' ')}`;
  }
  return null;
}

/** The open conversation's name; pressing it lists all of them. */
export function ChatHistory({ onDelete }: { onDelete: (c: ChatInfo) => void }) {
  const t = useT();
  const { locale } = useDateFmt();
  const titleOf = useChatTitle();
  const btn = useRef<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [at, setAt] = useState(0);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const rows = useRef<HTMLDivElement | null>(null);
  const active = activeChat();
  const others = chatList().some((c) => c.id !== active.id && c.unread);

  const show = () => {
    setQuery('');
    setAt(0);
    setEditing(null);
    setOpen(true);
    void loadAllChats();
  };
  const q = query.trim().toLowerCase();
  const chats = chatList();
  const found = useMemo(
    () =>
      [...chats]
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .flatMap((c) => {
          if (!q) return [{ c, hit: null as string | null }];
          const hit = findIn(messagesOf(c.id).map((m) => m.content), q);
          if (titleOf(c).toLowerCase().includes(q)) return [{ c, hit: null }];
          return hit !== null ? [{ c, hit }] : [];
        }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [chats, q, open],
  );
  useEffect(() => {
    rows.current?.children[at]?.scrollIntoView({ block: 'nearest' });
  }, [at]);
  const pick = (c: ChatInfo) => {
    void openChat(c.id);
    setOpen(false);
  };
  const when = (ms: number) =>
    !ms ? '' : format(ms, isSameDay(ms, Date.now()) ? 'HH:mm' : t(isSameYear(ms, Date.now()) ? 'chat.fmt.day' : 'chat.fmt.year'), { locale });
  const icon = 'rounded-md p-1.5 text-[var(--color-fg-dim)] hover:bg-[var(--color-border)] hover:text-[var(--color-fg)]';

  return (
    <>
      <button
        ref={btn}
        type="button"
        data-chat-title
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => (open ? setOpen(false) : show())}
        className={clsx(
          'flex h-8 min-w-0 items-center gap-1.5 rounded-lg px-2 text-body font-medium transition-colors hover:bg-[var(--color-bg-hover)]',
          open && 'bg-[var(--color-bg-hover)]',
        )}
      >
        <span className="truncate">{titleOf(active)}</span>
        {others && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--color-accent)]" />}
        <ChevronDown size={14} className="shrink-0 text-[var(--color-fg-dim)]" />
      </button>
      {open && (
        <Popover
          anchor={btn.current}
          onClose={() => setOpen(false)}
          role="dialog"
          aria-label={t('chat.history')}
          className="max-h-[min(30rem,80vh)] w-[min(24rem,calc(100vw-16px))] overflow-hidden"
        >
          <div className="flex shrink-0 items-center gap-2 border-b border-[var(--color-border)] px-3 py-2">
            <Search size={14} className="shrink-0 text-[var(--color-fg-dim)]" />
            <input
              autoFocus
              value={query}
              aria-label={t('chat.search')}
              placeholder={t('chat.search')}
              onChange={(e) => {
                setQuery(e.target.value);
                setAt(0);
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                  e.preventDefault();
                  setAt((i) => Math.max(0, Math.min(found.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1))));
                } else if (e.key === 'Enter' && found[at]) {
                  e.preventDefault();
                  pick(found[at]!.c);
                }
              }}
              className="min-w-0 flex-1 bg-transparent text-body outline-none placeholder:text-[var(--color-fg-dim)]"
            />
            <button
              type="button"
              className={icon}
              {...tip(t('chat.new'))}
              onClick={() => {
                newChat();
                setOpen(false);
              }}
            >
              <SquarePen size={14} />
            </button>
          </div>
          <div ref={rows} className="min-h-0 flex-1 overflow-y-auto p-1.5">
            {found.map(({ c, hit }, i) => (
              <div
                key={c.id}
                data-chat-row
                onPointerMove={() => setAt(i)}
                className={clsx('group flex items-center gap-1 rounded-lg pr-1', i === at && 'bg-[var(--color-bg-hover)]')}
              >
                {editing?.id === c.id ? (
                  <input
                    autoFocus
                    value={editing.text}
                    aria-label={t('chat.rename')}
                    onFocus={(e) => e.target.select()}
                    onChange={(e) => setEditing({ id: c.id, text: e.target.value })}
                    onBlur={() => setEditing(null)}
                    onKeyDown={(e) => {
                      if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
                      renameChat(c.id, editing.text);
                      setEditing(null);
                    }}
                    className="m-1 min-w-0 flex-1 rounded-md border border-[var(--color-accent)] bg-[var(--color-bg)] px-1.5 py-1 text-body outline-none"
                  />
                ) : (
                  <>
                    <button type="button" onClick={() => pick(c)} className="min-w-0 flex-1 px-2.5 py-2 text-left">
                      <span className="flex items-center gap-2">
                        {(c.unread || runOf(c.id)) && (
                          <span
                            {...tip(t(runOf(c.id) ? 'chat.running' : 'chat.unread'))}
                            className={clsx(
                              'h-1.5 w-1.5 shrink-0 rounded-full',
                              runOf(c.id) ? 'ring-1 ring-[var(--color-accent)]' : 'bg-[var(--color-accent)]',
                            )}
                          />
                        )}
                        <span className={clsx('min-w-0 flex-1 truncate text-body', c.id === active.id && 'font-medium text-[var(--color-accent)]')}>
                          {titleOf(c)}
                        </span>
                        <span className={clsx('shrink-0 text-caption tabular-nums text-[var(--color-fg-dim)]', i === at && 'hidden')}>{when(c.updatedAt)}</span>
                      </span>
                      {hit && <span className="mt-0.5 block truncate text-label text-[var(--color-fg-dim)]">{hit}</span>}
                    </button>
                    {i === at && (
                      <>
                        <button type="button" className={icon} {...tip(t('chat.rename'))} onClick={() => setEditing({ id: c.id, text: titleOf(c) })}>
                          <Pencil size={13} />
                        </button>
                        <button
                          type="button"
                          className={icon}
                          {...tip(t('chat.delete'))}
                          onClick={() => {
                            setOpen(false);
                            onDelete(c);
                          }}
                        >
                          <Trash2 size={13} />
                        </button>
                      </>
                    )}
                  </>
                )}
              </div>
            ))}
            {!found.length && <div className="px-3 py-6 text-center text-label text-[var(--color-fg-dim)]">{t('chat.search.none')}</div>}
          </div>
        </Popover>
      )}
    </>
  );
}
