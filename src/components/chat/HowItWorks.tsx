import clsx from 'clsx';
import type { ViewKey } from '@/types/domain';
import { featureInfo } from '@/lib/modules';
import { useT } from '@/lib/i18n';
import { useAppPrefs } from '@/hooks/useAppPrefs';
import { ICON } from '@/lib/iconSize';
import { FEATURE_ICONS } from '../featureIcons';
import { useAssistantName } from './Avatar';

/**
 * How the application is meant to be used (docs/users.md §3): one says it, the
 * assistant makes something of it, and the pages above show what. `full`, on a
 * page of its own, says what each of those pages shows.
 */
export function HowItWorks({ views, onView, full }: { views: readonly ViewKey[]; onView?: (v: ViewKey) => void; full?: boolean }) {
  const t = useT();
  const lang = useAppPrefs().prefs.language;
  const name = useAssistantName();
  const pages = views.filter((v) => v !== 'agent');
  return (
    <section data-how>
      {full && <h2 className="look-title mb-5 text-title">{t('how.title')}</h2>}
      <ol className={clsx('grid grid-cols-1 gap-x-6 gap-y-4', !full && '@xl:grid-cols-3')}>
        {(['say', 'sort', 'see'] as const).map((k, i) => (
          <li key={k} className="flex gap-3">
            <span aria-hidden className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--color-accent)]/12 text-label font-medium tabular-nums text-[var(--color-accent)]">{i + 1}</span>
            <div className="min-w-0">
              <h3 className="text-body font-medium leading-6">{t(`how.${k}`, { name })}</h3>
              <p className={clsx('mt-0.5 leading-relaxed text-[var(--color-fg-dim)]', full ? 'text-body' : 'text-label')}>{t(`how.${k}.body`)}</p>
            </div>
          </li>
        ))}
      </ol>
      {full && (
        <ul className="mt-5 divide-y divide-[var(--color-border)] border-y border-[var(--color-border)] @lg:ml-9">
          {pages.map((v) => {
            const Icon = FEATURE_ICONS[v];
            return (
              <li key={v}>
                <button type="button" data-how-view={v} onClick={() => onView?.(v)} className="flex w-full gap-3 px-2 py-3 text-left transition-colors hover:bg-[var(--color-bg-hover)]">
                  <Icon size={ICON.lg} className="mt-0.5 shrink-0 text-[var(--color-accent)]" />
                  <span className="min-w-0">
                    <span className="block text-body font-medium">{t(featureInfo(v).labelKey)}</span>
                    <span className="mt-0.5 block text-label text-[var(--color-fg-dim)]">{featureInfo(v).pitch[lang]}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
