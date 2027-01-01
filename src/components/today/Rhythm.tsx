import { useState } from 'react';
import { Settings2 } from 'lucide-react';
import clsx from 'clsx';
import { useAppPrefs } from '@/hooks/useAppPrefs';
import { useNow } from '@/hooks/useNow';
import { DEFAULT_PACE_SEGMENTS, pacePlanTotals, paceSegmentLabel } from '@/lib/dailySchedule';
import { localMinuteOfDay } from '@/lib/calendarDays';
import { minutesToHHMM } from '@/lib/schedule';
import { startOfDay } from 'date-fns';
import { spoken } from '@/lib/standing';
import { featureOn } from '@/lib/modules';
import { useT } from '@/lib/i18n';
import { ICON } from '@/lib/iconSize';
import { PacePlanEditorModal } from '../analytics/PacePlanEditor';
import { tip } from '../ui/tip';
import { button, dim, head } from '../desk/parts';

const clock = (min: number) => (min >= 1440 ? '24:00' : minutesToHHMM(min));

/** The user's usual day. Theirs to edit; the assistant reads it and fills it in
 *  from what it is told (docs/views/today.md D7). Not shown while it is only
 *  the seed nobody chose. */
export function Rhythm() {
  const t = useT();
  const { prefs, update } = useAppPrefs();
  const [editing, setEditing] = useState(false);
  const now = useNow(60_000);
  const segments = prefs.paceSegments;
  const seed = JSON.stringify(segments) === JSON.stringify(DEFAULT_PACE_SEGMENTS);
  if (!segments.length || (seed && !featureOn(prefs, 'pace'))) return null;
  const { wakeMin, sleepMin, workTargetMin } = pacePlanTotals(segments);
  const at = localMinuteOfDay(now, startOfDay(now).getTime());
  const len = Math.max(1, sleepMin - wakeMin);
  const inside = at >= wakeMin && at <= sleepMin;
  return (
    <section data-rhythm className="mt-10">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className={head}>{t('rhythm.title')}</h2>
        <p className={dim}>{t('rhythm.note', { d: spoken(t, workTargetMin) })}</p>
        <button type="button" className={clsx(button, 'ml-auto self-center')} onClick={() => setEditing(true)}><Settings2 size={ICON.md} />{t('rhythm.edit')}</button>
      </div>
      <div className="relative mt-3 hidden @2xl:block">
        <div className="relative h-12 overflow-hidden rounded-md bg-[var(--color-bg-hover)]/50">
          {segments.map((s) => {
            const label = paceSegmentLabel(s, t) || t('schedule.unnamed');
            return (
              <div
                key={s.id}
                {...tip(`${clock(s.startMin)} – ${clock(s.endMin)} ${label}`)}
                className={clsx('absolute inset-y-0 flex min-w-0 flex-col justify-center overflow-hidden border-r-2 border-[var(--color-bg)] px-2', s.kind === 'desk' ? 'bg-[var(--color-accent)]/18' : 'text-[var(--color-fg-dim)]')}
                style={{ left: `${((s.startMin - wakeMin) / len) * 100}%`, width: `${((s.endMin - s.startMin) / len) * 100}%` }}
              >
                {(s.endMin - s.startMin) / len > 0.07 && (
                  <>
                    <span className="truncate text-label">{label}</span>
                    {(s.endMin - s.startMin) / len > 0.13 && <span className="truncate text-caption tabular-nums text-[var(--color-fg-dim)]">{clock(s.startMin)} – {clock(s.endMin)}</span>}
                  </>
                )}
              </div>
            );
          })}
        </div>
        {inside && <i aria-hidden className="absolute -inset-y-1 w-0.5 rounded bg-[var(--color-accent)]" style={{ left: `${((at - wakeMin) / len) * 100}%` }} />}
      </div>
      <ul className="mt-2 divide-y divide-[var(--color-border)] border-y border-[var(--color-border)] @2xl:hidden">
        {segments.map((s) => (
          <li key={s.id} className={clsx('flex gap-3 px-1 py-1.5 text-label', s.kind !== 'desk' && 'text-[var(--color-fg-dim)]', at >= s.startMin && at < s.endMin && 'bg-[var(--color-accent)]/10')}>
            <span className="min-w-28 shrink-0 whitespace-nowrap tabular-nums">{clock(s.startMin)} – {clock(s.endMin)}</span>
            <span className="min-w-0 truncate">{paceSegmentLabel(s, t) || t('schedule.unnamed')}</span>
          </li>
        ))}
      </ul>
      {editing && <PacePlanEditorModal segments={segments} onClose={() => setEditing(false)} onChange={(next) => update({ paceSegments: next })} />}
    </section>
  );
}
