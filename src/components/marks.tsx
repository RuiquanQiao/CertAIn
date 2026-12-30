import { Dot } from '@/components/ui/Dot';
import { tip } from '@/components/ui/tip';
import { useChatActivity } from '@/lib/agent/chats';
import { useUnlooked } from '@/lib/agent/sources';
import { useT } from '@/lib/i18n';

/** News on the assistant's page that has not been looked at: a dot, not a
 *  number to be worked off. */
export function NewsDot() {
  const t = useT();
  const n = useUnlooked();
  return n ? <span data-desk-news={n} role="img" aria-label={t('assistant.news.unlooked', { n })} className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--color-accent-fill)]" /> : null;
}

/** How many messages are waiting to be read. */
function NewsCount({ n }: { n: number }) {
  const t = useT();
  return (
    <span
      data-chat-news={n}
      aria-label={t('chat.news', { n })}
      className="flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-[var(--color-accent-fill)] px-1 text-micro font-medium leading-none tabular-nums text-[var(--color-on-accent)]"
    >
      {n > 99 ? '99+' : n}
    </span>
  );
}

/** A reply is being written, or is there to read. */
export function ChatMark() {
  const t = useT();
  const state = useChatActivity();
  if (!state) return null;
  if (state !== 'running') return <NewsCount n={state} />;
  return (
    <span
      data-chat-mark={state}
      {...tip(t('chat.running'))}
      className="flex shrink-0"
    >
      <Dot color="transparent" ring="var(--color-accent)" size="0.375rem" />
    </span>
  );
}
