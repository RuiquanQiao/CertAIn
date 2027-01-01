import { useEffect, useState } from 'react';
import { Check, ExternalLink, Eye, Gavel, Globe, Headphones, MessageSquareText, Newspaper, Play, Plus, X, type LucideIcon } from 'lucide-react';
import clsx from 'clsx';
import { attend, callOff, loadAgenda, taskOf, useAgenda, type Engagement, type EngagementKind } from '@/lib/agent/agenda';
import { useAppPrefs } from '@/hooks/useAppPrefs';
import { featureOn } from '@/lib/modules';
import { openExternal } from '@/lib/openExternal';
import { useT } from '@/lib/i18n';
import { ICON } from '@/lib/iconSize';
import { tip } from '../ui/tip';
import { act, dim } from '../desk/parts';
import type { Timing } from './StartTimer';

const ICONS: Record<EngagementKind, LucideIcon> = { visit: Globe, meeting: Headphones, report: Newspaper, inspect: Eye, decide: Gavel };

/** The day's engagements; none while the feature is off. */
export function useEngagements(day: number): Engagement[] {
  const { prefs } = useAppPrefs();
  const agenda = useAgenda();
  const on = featureOn(prefs, 'preside');
  useEffect(() => void (on && loadAgenda()), [on]);
  return on && agenda.day === day ? agenda.items : [];
}

/** What a task has on today: each engagement is a step of it, with a question to
 *  settle (docs/views/today.md D8). */
export function Steps({ items, onConclude }: { items: Engagement[]; onConclude?: (text: string) => void }) {
  const t = useT();
  if (!items.length) return null;
  return (
    <ul className="mt-2.5 divide-y divide-[var(--color-border)] border-t border-[var(--color-border)]">
      {items.map((x) => {
        const Icon = ICONS[x.kind];
        return (
          <li key={x.id} data-engagement={x.kind} className="flex items-start gap-2.5 pb-1.5 pt-2.5">
            <button
              type="button" role="checkbox" aria-checked={!!x.doneAt} aria-label={x.title} onClick={() => void attend(x.id, !x.doneAt)}
              className={clsx('mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border transition-colors', x.doneAt ? 'border-[var(--color-done)] bg-[var(--color-done)] text-white' : 'border-[var(--color-fg-dim)]/60 hover:border-[var(--color-accent)]')}
            >
              {x.doneAt && <Check size={ICON.sm} strokeWidth={3} />}
            </button>
            <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
              <p className={clsx('flex items-start gap-1.5 text-body font-medium', x.doneAt && 'text-[var(--color-fg-dim)]')}>
                <Icon size={ICON.md} className="mt-[0.2em] shrink-0 text-[var(--color-accent)]" />
                <span className="min-w-0">{x.title}</span>
              </p>
              <p className="mt-0.5 text-label">{x.question}</p>
              <div className={clsx(dim, 'mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5')}>
                <span className="whitespace-nowrap">{t(`preside.${x.kind}`)}</span>
                <span className="whitespace-nowrap tabular-nums">{t('preside.minutes', { m: x.minutes })}</span>
                {x.url && (
                  <button type="button" className="inline-flex items-center gap-1 text-left text-[var(--color-accent)] hover:underline" onClick={() => void openExternal(x.url!)} {...tip(x.url)}>
                    {x.from || new URL(x.url).hostname}<ExternalLink size={ICON.sm} className="shrink-0" />
                  </button>
                )}
              </div>
            </div>
            <div className="flex shrink-0 items-center">
            {onConclude && <button type="button" className={act} onClick={() => onConclude(t('preside.say', { x: x.title, q: x.question }))} {...tip(t('preside.conclude'))}><MessageSquareText size={ICON.md} /></button>}
            <button type="button" className={act} onClick={() => void callOff(x.id)} {...tip(t('preside.callOff'))}><X size={ICON.md} /></button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** Engagements whose task is not made yet, by that task. */
export function byStage(items: Engagement[]): Array<{ title: string; doneWhen: string; items: Engagement[] }> {
  const out = new Map<string, { title: string; doneWhen: string; items: Engagement[] }>();
  for (const x of items) {
    const s = x.stage ?? { title: x.title, doneWhen: x.question };
    const at = out.get(s.title);
    if (at) at.items.push(x);
    else out.set(s.title, { title: s.title, doneWhen: s.doneWhen, items: [x] });
  }
  return [...out.values()];
}

/** A task proposed for the day's engagements. Starting on it makes it. */
export function Proposed({ title, doneWhen, items, timing, onMade, onConclude }: { title: string; doneWhen: string; items: Engagement[]; timing: Timing; onMade: () => Promise<void> | void; onConclude?: (text: string) => void }) {
  const t = useT();
  const timer = useAppPrefs().prefs.extras.includes('timer');
  const [busy, setBusy] = useState(false);
  const make = async () => {
    setBusy(true);
    try {
      const id = await taskOf(items[0]!.id);
      await onMade();
      if (id && timer) await timing.onStart(id);
    } finally {
      setBusy(false);
    }
  };
  const Icon = timer ? Play : Plus;
  return (
    <div data-proposed className="rounded-lg border border-dashed border-[var(--color-border)] px-4 py-3">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1 basis-56 [overflow-wrap:anywhere]">
          <p className="text-heading font-medium">{title}</p>
          <p className="mt-0.5 text-body">{t('today.doneWhenIs', { v: doneWhen })}</p>
          <p className="mt-1 text-caption text-[var(--color-fg-dim)]">{t('preside.proposed')}</p>
        </div>
        <button type="button" disabled={busy} onClick={() => void make()} className="ml-auto inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--color-accent)]/50 px-3 text-label font-medium text-[var(--color-accent)] transition-colors hover:bg-[var(--color-accent)]/12 disabled:opacity-40">
          <Icon size={ICON.sm} {...(timer ? { fill: 'currentColor' } : {})} />
          {t(timer ? 'today.start' : 'preside.make')}
        </button>
      </div>
      <Steps items={items} onConclude={onConclude} />
    </div>
  );
}
