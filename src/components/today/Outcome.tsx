import { useMemo } from 'react';
import clsx from 'clsx';
import { ArrowRight } from 'lucide-react';
import { outlook, roomToSpare, type BlueprintInput, type Outlook } from '@/lib/blueprint';
import { useT } from '@/lib/i18n';
import { ICON } from '@/lib/iconSize';
import { dim, head, useDayText } from '../desk/parts';

const SHOWN = 4;

/** Both futures, side by side: the day each goal gets done if today's work is
 *  done, and if nothing is. What today works towards first, then whatever has
 *  the least room (docs/views/today.md D2). */
export function Outcome({ input, plan, today, onSelect, onOpenPlan }: {
  input: BlueprintInput;
  plan: Outlook;
  /** The goals today's tasks belong to. */
  today: ReadonlySet<string>;
  onSelect: (id: string) => void;
  onOpenPlan?: () => void;
}) {
  const t = useT();
  const text = useDayText();
  const { idle, room } = useMemo(() => ({ idle: new Map(outlook({ ...input, idleDays: 1 }).goals.map((g) => [g.id, g.end])), room: roomToSpare(input) }), [input]);
  const rows = useMemo(() => {
    const rank = (id: string) => room.get(id) ?? Infinity;
    return plan.goals
      .filter((g) => today.has(g.id) || rank(g.id) <= 7)
      .sort((a, b) => Number(rank(b.id) <= 0) - Number(rank(a.id) <= 0) || Number(today.has(b.id)) - Number(today.has(a.id)) || (rank(a.id) === rank(b.id) ? 0 : rank(a.id) - rank(b.id)) || a.end - b.end)
      .slice(0, SHOWN);
  }, [plan, today, room]);
  if (!rows.length) return null;
  return (
    <section data-outcome>
      <h2 className={head}>{t('outcome.title')}</h2>
      <ul className="mt-2 divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
        {rows.map((g) => {
          const spare = room.get(g.id);
          const then = idle.get(g.id) ?? g.end;
          return (
            <li key={g.id} data-outcome-goal={g.id} className="py-3">
              <button type="button" onClick={() => onSelect(g.id)} className="block max-w-full text-left text-body font-medium [overflow-wrap:anywhere] hover:underline">{g.title}</button>
              <dl className="mt-1 grid grid-cols-[6rem_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-label">
                <dt className="text-[var(--color-fg-dim)]">{t('outcome.do')}</dt>
                <dd className="tabular-nums">{t('outcome.end', { d: text(g.end) })}</dd>
                <dt className="text-[var(--color-fg-dim)]">{t('outcome.dont')}</dt>
                <dd className="tabular-nums">{then > g.end ? t('outcome.end', { d: text(then) }) : t('outcome.same')}</dd>
                {g.due !== undefined && (
                  <>
                    <dt className="text-[var(--color-fg-dim)]">{t('outcome.due', { d: text(g.due) })}</dt>
                    <dd className={clsx('tabular-nums', spare !== undefined && spare <= 0 && 'text-[var(--color-blocked-text)]')}>
                      {spare === undefined ? '' : spare < 0 ? t('outcome.late', { n: Math.round((g.end - g.due) / 86_400_000) }) : spare === 0 ? t('outcome.none') : spare >= 60 ? t('outcome.plenty') : t('outcome.spare', { n: spare })}
                    </dd>
                  </>
                )}
              </dl>
            </li>
          );
        })}
      </ul>
      {onOpenPlan && (
        <button type="button" onClick={onOpenPlan} className={clsx(dim, 'mt-2 inline-flex items-center gap-1 hover:text-[var(--color-fg)]')}>
          {t('outcome.all')}<ArrowRight size={ICON.sm} />
        </button>
      )}
    </section>
  );
}
