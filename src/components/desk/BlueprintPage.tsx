import { useEffect, useMemo, useState } from 'react';
import clsx from 'clsx';
import { isTerminalStatus, type Task, type TimeBlock } from '@/types/domain';
import { useAppPrefs } from '@/hooks/useAppPrefs';
import { answerDate, answerOverrun, leaveOverrun, outlookOf, spoken, useStanding } from '@/lib/standing';
import { moreChoices, overruns } from '@/lib/overrun';
import { localDateString } from '@/lib/calendarDays';
import type { TaskTreeIndex } from '@/lib/taskTree';
import { planDayOf } from '@/lib/today';
import { useT } from '@/lib/i18n';
import { Blueprint, Changes } from './Blueprint';
import { TaskLink, button, dim, head } from './parts';

/**
 * The user's plan as it stands (docs/ai-agent.md 3.4): where every goal is
 * heading, the one question about it the assistant cannot settle, and what
 * changed with what came of it. Nothing here is a second list of things to do,
 * and nothing of the assistant's own: that is on its page.
 */
export function BlueprintPage({ tasks, index, blocks, onSelectTask, onChange, onAsk }: {
  tasks: Task[];
  index: TaskTreeIndex;
  blocks: TimeBlock[];
  onSelectTask?: (id: string) => void;
  onChange: () => Promise<void> | void;
  /** Put words into the conversation's box, for the user to send. */
  onAsk: (text: string) => void;
}) {
  const { prefs } = useAppPrefs();
  const [today, setToday] = useState(() => planDayOf(Date.now(), prefs.dayStartHour));
  useEffect(() => {
    const id = setInterval(() => setToday(planDayOf(Date.now(), prefs.dayStartHour)), 60_000);
    return () => clearInterval(id);
  }, [prefs.dayStartHour]);
  const plan = useMemo(
    () => outlookOf({ tasks, index, blocks, now: Date.now(), prefs }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `today`: another day, another outlook
    [tasks, index, blocks, prefs, today],
  );
  return (
    <div data-blueprint-page className="@container h-full min-h-0 overflow-y-auto">
      <div className="mx-auto w-full max-w-[68rem] space-y-9 px-4 pb-10 pt-6 @2xl:px-6">
        <Blueprint plan={plan} titleOf={(id) => tasks.find((x) => x.id === id)?.title ?? ''} onSelectTask={onSelectTask} onAsk={onAsk} />
        <Attention tasks={tasks} blocks={blocks} onSelectTask={onSelectTask} onChange={onChange} />
        {tasks.length > 0 && <div className="max-w-[46rem]"><Changes tasks={tasks} onSelectTask={onSelectTask} onChange={onChange} /></div>}
      </div>
    </div>
  );
}

// ── What only the user can say ────────────────────────────────────────────
/** Fixed dates that do not fit, and one question at a time: whatever the
 *  assistant can settle itself never gets here. */
export function Attention({ tasks, blocks, onSelectTask, onChange }: { tasks: Task[]; blocks: TimeBlock[]; onSelectTask?: (id: string) => void; onChange: () => Promise<void> | void }) {
  const t = useT();
  const s = useStanding();
  if (!s) return null;
  const over = overruns(tasks, blocks, Date.now()).filter(({ task: x }) => s.asked[x.id] === x.estimateMinutes && s.quiet[x.id] !== x.estimateMinutes);
  const unsure = tasks.filter((x) => x.deadline !== undefined && !x.auto?.deadline && !isTerminalStatus(x.status) && x.archivedAt === undefined && s.dates[x.id]?.whose === 'unsure' && s.dates[x.id]!.due === x.deadline);
  const late = tasks.filter((x) => x.deadline !== undefined && s.short[x.id] !== undefined && x.deadline === s.late[x.id] && !isTerminalStatus(x.status));
  const asking = over.length + unsure.length;
  if (!asking && !late.length) return null;
  const then = (work: Promise<unknown>) => void work.then(() => onChange());
  const row = 'py-3 [overflow-wrap:anywhere]';
  const first = over[0];
  const date = first ? undefined : unsure[0];
  return (
    <section data-attention>
      <h3 className={head}>{t(asking ? 'attention.ask' : 'attention.late.title')}</h3>
      <ul className="mt-2 divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
        {first && (
          <li data-matter="over" className={row}>
            <TaskLink big id={first.task.id} tasks={tasks} onSelectTask={onSelectTask} />
            <p className="text-label">{t('attention.over', { spent: spoken(t, first.spentMin), est: spoken(t, first.task.estimateMinutes!) })}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {moreChoices(first.task.estimateMinutes!).map((m) => (
                <button key={m} type="button" className={button} onClick={() => then(answerOverrun(first.task, first.spentMin, m))}>{t('desk.over.more', { d: spoken(t, m) })}</button>
              ))}
              <button type="button" className={button} onClick={() => then(answerOverrun(first.task, first.spentMin, null))}>{t('desk.over.done')}</button>
              <button type="button" className={button} onClick={() => void leaveOverrun(first.task)}>{t('attention.leave')}</button>
            </div>
          </li>
        )}
        {date && (
          <li data-matter="date" className={row}>
            <TaskLink big id={date.id} tasks={tasks} onSelectTask={onSelectTask} />
            <p className="text-label">{t('attention.date', { date: localDateString(date.deadline!) })}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" className={button} onClick={() => then(answerDate(date, 'own'))}>{t('attention.date.own')}</button>
              <button type="button" className={button} onClick={() => then(answerDate(date, 'outside'))}>{t('attention.date.outside')}</button>
            </div>
          </li>
        )}
        {late.map((x) => (
          <li key={x.id} data-matter="late" className={row}>
            <TaskLink big id={x.id} tasks={tasks} onSelectTask={onSelectTask} />
            <p className="text-label">{t('attention.late', { date: localDateString(x.deadline!), short: spoken(t, s.short[x.id]!) })}</p>
          </li>
        ))}
      </ul>
      {asking > 1 && <p className={clsx(dim, 'mt-1')}>{t('attention.more', { n: asking - 1 })}</p>}
    </section>
  );
}

