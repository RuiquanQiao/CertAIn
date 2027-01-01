import clsx from 'clsx';
import { isTerminalStatus, type Task, type TimeBlock } from '@/types/domain';
import { answerDate, answerOverrun, leaveOverrun, spoken, useStanding } from '@/lib/standing';
import { moreChoices, overruns } from '@/lib/overrun';
import { localDateString } from '@/lib/calendarDays';
import { useT } from '@/lib/i18n';
import { TaskLink, button, dim, head } from './parts';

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
