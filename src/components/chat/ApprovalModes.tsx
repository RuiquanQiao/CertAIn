import { useMemo } from 'react';
import { Check, ShieldCheck, Zap } from 'lucide-react';
import clsx from 'clsx';
import { useAppPrefs } from '@/hooks/useAppPrefs';
import { decisions, trusted, type Approval } from '@/lib/agent/approval';
import { theMessages, useChats } from '@/lib/agent/chats';
import type { Task } from '@/types/domain';
import { useT } from '@/lib/i18n';
import { ICON } from '@/lib/iconSize';
import { Choice } from '@/components/AiConfig';

export const APPROVAL_ICONS = { ask: ShieldCheck, auto: Zap } as const;
const dim = 'text-[var(--color-fg-dim)]';

/** Whether what the assistant proposes waits for the user (docs/ai-agent.md 6.3). */
export function ApprovalModes({ onPicked }: { onPicked?: () => void }) {
  const t = useT();
  const { prefs, update } = useAppPrefs();
  useChats();
  const messages = theMessages();
  const counts = useMemo(() => {
    const list = decisions(messages, []).slice(0, 20);
    const n = (o: string) => list.filter((d) => d.outcome === o).length;
    return { n: list.length, whole: n('whole'), part: n('part'), no: n('rejected') + n('undone') };
  }, [messages]);
  return (
    <div>
      <Choice
        label={t('approval')}
        value={prefs.approval}
        groups={[{ id: 'all', options: (['ask', 'auto'] as const).map((v) => ({ value: v, label: t(`approval.${v}`) })) }]}
        onPick={(v) => update({ approval: v as Approval, approvalOffered: true })}
        onCommit={onPicked}
        className="flex flex-col"
        item={(o, on) => {
          const Icon = APPROVAL_ICONS[o.value as Approval];
          return {
            className: clsx('flex w-full items-start gap-2.5 rounded-md px-2 py-2 text-left hover:bg-[var(--color-bg-hover)]', on && 'bg-[var(--color-accent)]/10'),
            children: (
              <>
                <Icon size={ICON.lg} className={clsx('mt-0.5 shrink-0', on ? 'text-[var(--color-accent)]' : dim)} />
                <span className="min-w-0 flex-1">
                  <span className="block text-body font-medium">{o.label}</span>
                  <span className={`mt-0.5 block text-label leading-snug ${dim}`}>{t(`approval.${o.value}.hint`)}</span>
                </span>
                <Check size={ICON.md} className={clsx('mt-1 shrink-0 text-[var(--color-accent)]', !on && 'invisible')} />
              </>
            ),
          };
        }}
      />
      <div className={`mt-1 space-y-1 border-t border-[var(--color-border)] px-2 pb-1 pt-2 text-caption leading-snug ${dim}`}>
        <p>{t('approval.always')}</p>
        {counts.n > 0 && <p data-approval-record>{t('approval.record', counts)}</p>}
      </div>
    </div>
  );
}

/** After a run of proposals accepted as they stood: that it may go ahead by
 *  itself from now on. Said once, where the last one was accepted. */
export function TrustOffer({ tasks }: { tasks: Task[] }) {
  const t = useT();
  const { prefs, update } = useAppPrefs();
  const messages = theMessages();
  const due = useMemo(() => trusted(decisions(messages, tasks)), [messages, tasks]);
  if (!due || prefs.approval !== 'ask' || prefs.approvalOffered) return null;
  const btn = 'rounded-lg border px-3 py-1.5 text-label transition-colors';
  return (
    <div data-trust-offer className="rounded-xl border border-[var(--color-border)] px-3.5 py-3">
      <p className="text-body">{t('approval.offer')}</p>
      <div className="mt-2.5 flex flex-wrap gap-2">
        <button type="button" className={clsx(btn, 'border-[var(--color-accent)]/45 hover:bg-[var(--color-accent)]/10')} onClick={() => update({ approval: 'auto', approvalOffered: true })}>{t('approval.offer.yes')}</button>
        <button type="button" className={clsx(btn, `border-[var(--color-border)] ${dim} hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]`)} onClick={() => update({ approvalOffered: true })}>{t('approval.offer.no')}</button>
      </div>
    </div>
  );
}
