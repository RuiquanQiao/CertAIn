import type { Task, TimeBlock } from '@/types/domain';
import { STATUS_DOING, STATUS_DONE, STATUS_ONHOLD, isOutOfPlay } from '@/types/domain';
import type { TaskTreeIndex } from '@/lib/taskTree';
import { planDayOf } from '@/lib/today';

/**
 * One small question at a good moment (docs/ai-agent.md 2.12): right after the
 * user has finished something or put in a good stretch, how is that small
 * thing that was waiting? Never on opening the app, never after an absence,
 * never while a timer runs; one a day, and the same thing not twice a week.
 */
const MIN = 60_000;
const DAY = 86_400_000;
/** How long the moment lasts. */
export const MOMENT_MS = 30 * MIN;
const STRETCH_MIN = 45;
const QUIET_DAYS = 3;
const AGAIN_DAYS = 7;
const SMALL_MIN = 60;

export interface CheckInState {
  /** The one shown today, and when; `answered` once it was dealt with. */
  last?: { taskId: string; at: number; answered?: boolean };
  asked: Record<string, number>;
}
export const NO_CHECK_IN: CheckInState = { asked: {} };

export interface CheckIn {
  task: Task;
  /** What was just finished; undefined after a stretch of work. */
  after?: Task;
  /** Chosen just now, not yet noted as shown. */
  fresh: boolean;
}

export function checkIn(o: { tasks: Task[]; index: TaskTreeIndex; blocks: TimeBlock[]; state: CheckInState; now: number; startHour: number }): CheckIn | undefined {
  const { now, state } = o;
  if (o.blocks.some((b) => b.endedAt === undefined)) return undefined;
  const recent = (ms: number | undefined) => ms !== undefined && ms <= now && now - ms <= MOMENT_MS;
  const after = o.tasks.filter((t) => t.status === STATUS_DONE && recent(t.completedAt)).sort((a, b) => b.completedAt! - a.completedAt!)[0];
  if (!after && !o.blocks.some((b) => recent(b.endedAt) && b.endedAt! - b.startedAt >= STRETCH_MIN * MIN)) return undefined;
  const open = (t: Task) => !isOutOfPlay(t);
  const { last } = state;
  if (last && planDayOf(last.at, o.startHour) === planDayOf(now, o.startHour)) {
    const task = o.tasks.find((t) => t.id === last.taskId);
    return task && open(task) && !last.answered && now - last.at <= MOMENT_MS ? { task, after, fresh: false } : undefined;
  }
  const task = o.tasks
    .filter((t) => open(t) && !(o.index.childrenOf.get(t.id) ?? []).length
      && (t.status === STATUS_ONHOLD || (t.status === STATUS_DOING && t.estimateMinutes !== undefined && t.estimateMinutes <= SMALL_MIN))
      && now - t.updatedAt >= QUIET_DAYS * DAY && now - (state.asked[t.id] ?? 0) >= AGAIN_DAYS * DAY)
    .sort((a, b) => (a.deadline ?? Infinity) - (b.deadline ?? Infinity) || a.updatedAt - b.updatedAt)[0];
  return task && { task, after, fresh: true };
}

export const shown = (s: CheckInState, taskId: string, now: number): CheckInState => ({ last: { taskId, at: now }, asked: { ...s.asked, [taskId]: now } });
export const answered = (s: CheckInState): CheckInState => (s.last ? { ...s, last: { ...s.last, answered: true } } : s);
