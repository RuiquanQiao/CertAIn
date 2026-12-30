import { useEffect, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { format, isSameYear } from 'date-fns';
import clsx from 'clsx';
import { findSaid } from '@/lib/agent/chats';
import { Popover } from '@/components/ui/Popover';
import { tip } from '@/components/ui/tip';
import { useDateFmt, useT } from '@/lib/i18n';
import { ICON } from '@/lib/iconSize';
import { useAssistantName } from './Avatar';

/** Finds what was said at any time, and goes there. */
export function ChatSearch({ className, onPick }: { className: string; onPick: (at: number) => void }) {
  const t = useT();
  const { locale } = useDateFmt();
  const name = useAssistantName();
  const btn = useRef<HTMLButtonElement | null>(null);
  const rows = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [at, setAt] = useState(0);
  const found = useMemo(() => (open ? findSaid(query).filter((x) => x.m.at !== undefined) : []), [open, query]);
  useEffect(() => {
    rows.current?.children[at]?.scrollIntoView({ block: 'nearest' });
  }, [at]);
  const pick = (ms: number) => {
    setOpen(false);
    onPick(ms);
  };
  return (
    <>
      <button
        ref={btn}
        type="button"
        data-chat-search
        aria-haspopup="dialog"
        aria-expanded={open}
        className={className}
        {...tip(t('chat.search'))}
        onClick={() => {
          setQuery('');
          setAt(0);
          setOpen((v) => !v);
        }}
      >
        <Search size={ICON.lg} />
      </button>
      {open && (
        <Popover
          anchor={btn.current}
          align="end"
          onClose={() => setOpen(false)}
          role="dialog"
          aria-label={t('chat.search')}
          className="max-h-[min(30rem,80vh)] w-[min(24rem,calc(100vw-16px))] overflow-hidden"
        >
          <div className="flex shrink-0 items-center gap-2 border-b border-[var(--color-border)] px-3 py-2.5">
            <Search size={ICON.md} className="shrink-0 text-[var(--color-fg-dim)]" />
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
                  pick(found[at]!.m.at!);
                }
              }}
              className="min-w-0 flex-1 bg-transparent text-body outline-none placeholder:text-[var(--color-fg-dim)]"
            />
          </div>
          {query.trim() && (
            <div ref={rows} className="min-h-0 flex-1 overflow-y-auto p-1.5">
              {found.map(({ m, hit }, i) => (
                <button
                  key={m.at}
                  type="button"
                  data-chat-found
                  onPointerMove={() => setAt(i)}
                  onClick={() => pick(m.at!)}
                  className={clsx('block w-full rounded-lg px-2.5 py-2 text-left', i === at && 'bg-[var(--color-bg-hover)]')}
                >
                  <span className="flex items-baseline justify-between gap-2 text-caption text-[var(--color-fg-dim)]">
                    <span className="min-w-0 truncate">{m.role === 'user' ? t('chat.me') : name}</span>
                    <span className="shrink-0 tabular-nums">{format(m.at!, t(isSameYear(m.at!, Date.now()) ? 'chat.fmt.dayTime' : 'chat.fmt.year'), { locale })}</span>
                  </span>
                  <span className="mt-0.5 line-clamp-2 text-body [overflow-wrap:anywhere]">{hit}</span>
                </button>
              ))}
              {!found.length && <div className="px-3 py-6 text-center text-label text-[var(--color-fg-dim)]">{t('chat.search.none')}</div>}
            </div>
          )}
        </Popover>
      )}
    </>
  );
}
