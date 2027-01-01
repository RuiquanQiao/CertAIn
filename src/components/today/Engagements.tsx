import { useEffect } from 'react';
import { Check, ExternalLink, Eye, Gavel, Globe, Headphones, MessageSquareText, Newspaper, X, type LucideIcon } from 'lucide-react';
import clsx from 'clsx';
import { attend, callOff, loadAgenda, useAgenda, type EngagementKind } from '@/lib/agent/agenda';
import { useAppPrefs } from '@/hooks/useAppPrefs';
import { featureOn } from '@/lib/modules';
import { openExternal } from '@/lib/openExternal';
import { useT } from '@/lib/i18n';
import { ICON } from '@/lib/iconSize';
import type { Task } from '@/types/domain';
import { tip } from '../ui/tip';
import { act, dim, head } from '../desk/parts';

const ICONS: Record<EngagementKind, LucideIcon> = { visit: Globe, meeting: Headphones, report: Newspaper, inspect: Eye, decide: Gavel };

/** The day's engagements (docs/views/today.md D8). Gone with the day. */
export function Engagements({ day, tasks, onSelect, onAskAgent }: { day: number; tasks: Task[]; onSelect: (id: string) => void; onAskAgent?: (text: string) => void }) {
  const t = useT();
  const { prefs } = useAppPrefs();
  const agenda = useAgenda();
  const on = featureOn(prefs, 'preside');
  useEffect(() => void (on && loadAgenda()), [on]);
  if (!on || agenda.day !== day || !agenda.items.length) return null;
  const link = 'inline-flex items-center gap-1 text-left text-[var(--color-accent)] hover:underline';
  return (
    <section data-engagements className="mt-7">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h2 className={head}>{t('feature.preside')}</h2>
        <p className={dim}>{t('preside.total', { n: agenda.items.length, m: agenda.items.reduce((n, x) => n + x.minutes, 0) })}</p>
      </div>
      <ul className="mt-2 divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
        {agenda.items.map((x) => {
          const Icon = ICONS[x.kind];
          const task = x.task && tasks.find((y) => y.id === x.task);
          return (
            <li key={x.id} data-engagement={x.kind} className="flex items-start gap-3 py-3">
              <button
                type="button" role="checkbox" aria-checked={!!x.doneAt} aria-label={x.title} onClick={() => void attend(x.id, !x.doneAt)}
                className={clsx('mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded border transition-colors', x.doneAt ? 'border-[var(--color-done)] bg-[var(--color-done)] text-white' : 'border-[var(--color-fg-dim)]/60 hover:border-[var(--color-accent)]')}
              >
                {x.doneAt && <Check size={ICON.md} strokeWidth={3} />}
              </button>
              <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                <p className={clsx('flex items-start gap-2 text-prose font-medium', x.doneAt && 'text-[var(--color-fg-dim)]')}>
                  <Icon size={ICON.lg} className="mt-[0.2em] shrink-0 text-[var(--color-accent)]" />
                  <span className="min-w-0">{x.title}</span>
                </p>
                <p className="mt-0.5 text-body">{x.question}</p>
                <div className={clsx(dim, 'mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5')}>
                  <span className="whitespace-nowrap">{t(`preside.${x.kind}`)}</span>
                  <span className="whitespace-nowrap tabular-nums">{t('preside.minutes', { m: x.minutes })}</span>
                  {x.url && <button type="button" className={link} onClick={() => void openExternal(x.url!)} {...tip(x.url)}>{x.from || new URL(x.url).hostname}<ExternalLink size={ICON.sm} className="shrink-0" /></button>}
                  {task && <button type="button" className={link} onClick={() => onSelect(task.id)}>{task.title}</button>}
                </div>
              </div>
              {onAskAgent && <button type="button" className={act} onClick={() => onAskAgent(t('preside.say', { x: x.title, q: x.question }))} {...tip(t('preside.conclude'))}><MessageSquareText size={ICON.md} /></button>}
              <button type="button" className={act} onClick={() => void callOff(x.id)} {...tip(t('preside.callOff'))}><X size={ICON.md} /></button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
