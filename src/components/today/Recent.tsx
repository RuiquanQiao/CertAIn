import { useMemo } from 'react';
import type { Task, TimeBlock } from '@/types/domain';
import { isOutOfPlay } from '@/types/domain';
import { useT } from '@/lib/i18n';
import { formatDurationMs } from '@/lib/duration';
import { planDayOf } from '@/lib/today';
import { useAppPrefs } from '@/hooks/useAppPrefs';
import { dim, head, useDayText } from '../desk/parts';
import { LiveDuration } from '../TimerDisplay';
import { StartTimer, type Timing } from './StartTimer';

const DAY_MS = 86_400_000;
const WITHIN = 14 * DAY_MS;
const SHOWN = 5;

/** What one was last at, to go on with: a task found again without looking for it. */
export function Recent({ tasks, blocks, day, except, spent, timing, onSelect }: {
  tasks: Task[];
  blocks: TimeBlock[];
  day: number;
  /** On the page already. */
  except: ReadonlySet<string>;
  /** Closed time, the parts' included. */
  spent: (id: string) => number;
  timing: Timing;
  onSelect: (id: string) => void;
}) {
  const t = useT();
  const text = useDayText();
  const { extras, dayStartHour } = useAppPrefs().prefs;
  const rows = useMemo(() => {
    const last = new Map<string, number>();
    for (const b of blocks) last.set(b.taskId, Math.max(last.get(b.taskId) ?? 0, b.endedAt ?? Infinity));
    return tasks
      .filter((x) => last.has(x.id) && x.archivedAt === undefined && !isOutOfPlay(x) && !except.has(x.id) && last.get(x.id)! > Date.now() - WITHIN)
      .map((x) => ({ task: x, at: last.get(x.id)! }))
      .sort((a, b) => b.at - a.at)
      .slice(0, SHOWN);
  }, [tasks, blocks, except]);
  if (!rows.length || (!extras.includes('timer') && timing.activeId === null)) return null;
  const when = (at: number) => {
    const d = planDayOf(at, dayStartHour);
    return d >= day ? t('ahead.toToday') : d >= day - DAY_MS ? t('recent.yesterday') : text(d);
  };
  return (
    <section data-recent>
      <h2 className={head}>{t('recent.title')}</h2>
      <ul className="mt-2 divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
        {rows.map(({ task, at }) => {
          const open = at === Infinity ? blocks.find((b) => b.taskId === task.id && b.endedAt === undefined) : undefined;
          return (
            <li key={task.id} data-recent-task={task.id} className="flex items-center gap-3 py-2">
              <div className="min-w-0 flex-1">
                <button type="button" onClick={() => onSelect(task.id)} className="block max-w-full text-left text-body [overflow-wrap:anywhere] hover:underline">{task.title}</button>
                <p className={dim}>
                  {open ? <LiveDuration baseMs={spent(task.id)} startedAt={open.startedAt} className="text-[var(--color-accent)]" /> : <span className="tabular-nums">{t('recent.last', { d: when(at), h: formatDurationMs(spent(task.id)) })}</span>}
                </p>
              </div>
              <StartTimer taskId={task.id} timing={timing} small name={task.title} />
            </li>
          );
        })}
      </ul>
    </section>
  );
}
