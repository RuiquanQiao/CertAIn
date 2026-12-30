import type { Task, TimeBlock } from '@/types/domain';
import { STATUS_ONHOLD, isOutOfPlay } from '@/types/domain';

/** Work that has taken longer than it was given (docs/ai-agent.md 2.14). */
export interface Overrun {
  task: Task;
  spentMin: number;
}
/** A few minutes over is not news. */
const slack = (estimate: number) => Math.max(5, estimate * 0.1);

export function overruns(tasks: Task[], blocks: TimeBlock[], now: number): Overrun[] {
  const spent = new Map<string, number>();
  for (const b of blocks) {
    // The running one counts too: that is when it is worth knowing.
    const end = b.endedAt ?? now;
    if (end > b.startedAt) spent.set(b.taskId, (spent.get(b.taskId) ?? 0) + (end - b.startedAt) / 60_000);
  }
  return tasks.flatMap((task) => {
    const est = task.estimateMinutes ?? 0;
    const spentMin = spent.get(task.id) ?? 0;
    if (est <= 0 || isOutOfPlay(task) || task.status === STATUS_ONHOLD || spentMin < est + slack(est)) return [];
    return [{ task, spentMin }];
  });
}

/** The estimate to judge someone's estimating by: the one made beforehand, not
 *  the one corrected once the work had already run over. */
export const firstEstimate = (t: Task): number | undefined => t.estimateWas ?? t.estimateMinutes;

/** Up to a number people would say. */
export const roundUp = (min: number): number => {
  const step = min < 60 ? 5 : min < 240 ? 15 : 30;
  return Math.ceil(min / step) * step;
};
/** What to offer when nobody but the user can tell what is left. */
export function moreChoices(estimate: number): number[] {
  const base = Math.max(30, estimate);
  return [...new Set([0.25, 0.5, 1].map((f) => roundUp(Math.max(15, base * f))))];
}
