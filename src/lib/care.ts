import { useSyncExternalStore } from 'react';
import { store } from '@/db';
import type { DelayRecord, Task, TimeBlock } from '@/types/domain';
import { isOutOfPlay } from '@/types/domain';
import type { TaskTreeIndex } from '@/lib/taskTree';
import { dateLocked } from '@/lib/lockedDates';
import { suppressDeadlineEvents } from '@/lib/deadlineEvents';
import type { AIProvider } from '@/lib/ai/provider';
import { outlook } from '@/lib/blueprint';
import { localDateString } from '@/lib/calendarDays';
import type { AppPrefs } from '@/types/prefs';
import { featuresOf } from '@/lib/modules';
import { fillPatch, fillTasks, toFill } from '@/lib/agent/autofill';
import { getRules } from '@/lib/agent/rules';
import { dayCapacity, dueAt, planBroken, planDates, type PlanMove } from '@/lib/replan';
import { NO_CHECK_IN, answered, shown, type CheckInState } from '@/lib/checkIn';
import { NO_CHANGE, findHabits, habitNote, type Habit, type ChangeState, type HabitInput, type HabitKey } from '@/lib/habits';

/**
 * What the app looks after by itself: missing details of new tasks, planned
 * dates after a day that went differently, and the one change the user is
 * trying this week (docs/ai-agent.md 3.2 and 3.5). Shown on the Today page;
 * nothing here opens by itself.
 */

const CHANGE_KEY = 'certain.change.v1';
const PLAN_KEY = 'certain.replan.v1';
const CHECK_IN_KEY = 'certain.checkIn.v1';

export interface PlanNotice {
  at: number;
  moves: PlanMove[];
}
interface CareState {
  change: ChangeState;
  plan?: PlanNotice;
  /** Undefined until read: nothing is asked before it is known what was asked. */
  checkIn?: CheckInState;
  delays: DelayRecord[];
}
let state: CareState = { change: NO_CHANGE, delays: [] };
const listeners = new Set<() => void>();
const set = (patch: Partial<CareState>) => {
  state = { ...state, ...patch };
  for (const l of listeners) l();
};
export const careState = () => state;
export const useCare = (): CareState =>
  useSyncExternalStore((l) => (listeners.add(l), () => void listeners.delete(l)), careState);

export async function loadCare(): Promise<void> {
  const [change, plan, delays, asked] = await Promise.all([store.getKV<ChangeState>(CHANGE_KEY), store.getKV<PlanNotice>(PLAN_KEY), store.listAllDelays(), store.getKV<CheckInState>(CHECK_IN_KEY)]);
  set({ change: change && Array.isArray(change.past) ? { ...NO_CHANGE, ...change } : NO_CHANGE, plan: plan ?? undefined, delays, checkIn: asked?.asked ? asked : NO_CHECK_IN });
}
export async function saveChange(change: ChangeState): Promise<void> {
  set({ change });
  await store.setKV(CHANGE_KEY, change);
}
export const declineChange = (habit: HabitKey): Promise<void> =>
  saveChange({ ...state.change, declined: { ...state.change.declined, [habit]: Date.now() } });
async function saveCheckIn(checkIn: CheckInState): Promise<void> {
  set({ checkIn });
  await store.setKV(CHECK_IN_KEY, checkIn);
}
export const checkInShown = (taskId: string) => saveCheckIn(shown(state.checkIn ?? NO_CHECK_IN, taskId, Date.now()));
export const checkInAnswered = () => saveCheckIn(answered(state.checkIn ?? NO_CHECK_IN));
async function savePlan(plan: PlanNotice | undefined): Promise<void> {
  set({ plan });
  await store.setKV(PLAN_KEY, plan);
}

/** Put the dates back where they were. They stay there: fixed from now on. */
export async function undoPlan(): Promise<void> {
  for (const m of state.plan?.moves ?? []) {
    const t = await store.getTask(m.taskId);
    // Changed by hand since: that stands.
    if (t?.auto?.deadline && t.deadline === m.to) await store.updateTask(t.id, { deadline: m.from });
  }
  await savePlan(undefined);
}

export interface CareInput {
  tasks: Task[];
  index: TaskTreeIndex;
  blocks: TimeBlock[];
  prefs: AppPrefs;
  memory: string;
  now: number;
}
const spentIn = (blocks: TimeBlock[]) => {
  const m = new Map<string, number>();
  for (const b of blocks) if (b.endedAt && b.endedAt > b.startedAt) m.set(b.taskId, (m.get(b.taskId) ?? 0) + (b.endedAt - b.startedAt) / 60_000);
  return (id: string) => m.get(id) ?? 0;
};
const planFor = (o: CareInput, fresh?: ReadonlyMap<string, boolean>) =>
  planDates({
    tasks: o.tasks, index: o.index, now: o.now, startHour: o.prefs.dayStartHour, fresh, spentMin: spentIn(o.blocks),
    perDayMin: dayCapacity(o.blocks, o.now, o.prefs.stackTuning.dailyHours, o.prefs.dayStartHour),
    unsizedMin: o.prefs.stackTuning.fallbackEstimateMin,
  });

/** Fill in one batch of tasks. Returns how many were written. */
export async function fillMissing(o: CareInput, provider: AIProvider, signal?: AbortSignal): Promise<number> {
  const fill = toFill(o.tasks, o.index);
  if (!fill.length) return 0;
  const answers = new Map((await fillTasks({ ...o, rules: getRules(), provider, fill, signal })).map((f) => [f.id, f] as const));
  if (signal?.aborted) return 0;
  const fresh = new Map<string, boolean>();
  const now = new Map<string, Task>();
  for (const { id, title } of fill) {
    // The user may have written in it, renamed or deleted it meanwhile.
    const t = await store.getTask(id);
    if (!t || t.title !== title) continue;
    const f = answers.get(id) ?? { id, soon: false, someday: true };
    const patch = fillPatch(t, f, o.now);
    const next = await store.updateTask(id, patch);
    if (patch.estimateMinutes) await store.recordEstimate({ taskId: id, estimateMinutes: patch.estimateMinutes, source: 'ai' });
    now.set(id, next);
    // A date from outside that is not known is not made up either.
    if (next.deadline === undefined && !dateLocked(next) && !f.someday && !isOutOfPlay(next)) fresh.set(id, f.soon);
  }
  if (fresh.size) {
    // Dates for the new ones. Work already planned keeps its place.
    const tasks = o.tasks.map((t) => now.get(t.id) ?? t);
    await store.movePlanned(planFor({ ...o, tasks }, fresh).moves);
  }
  return now.size;
}

/** A task with steps under it ends with the last of them. It gets that day where
 *  it has none, once: a date the user has taken away stays away. From then on it
 *  keeps up with its steps. */
export async function dateContainers(o: CareInput): Promise<number> {
  const byId = new Map(o.tasks.map((t) => [t.id, t] as const));
  let n = 0;
  const last = (id: string, seen = new Set<string>()): number | undefined => {
    let max: number | undefined;
    for (const c of o.index.childrenOf.get(id) ?? []) {
      const t = byId.get(c);
      if (seen.has(c) || !t || isOutOfPlay(t)) continue;
      seen.add(c);
      for (const d of [t.deadline, last(c, seen)]) if (d !== undefined) max = Math.max(max ?? 0, d);
    }
    return max;
  };
  for (const t of o.tasks) {
    if (isOutOfPlay(t) || dateLocked(t) || !(o.index.childrenOf.get(t.id) ?? []).length) continue;
    // Its stages are set out one or two at a time: the last of them is not its end.
    if (o.index.staged?.has(t.id)) continue;
    const own = t.deadline === undefined ? !t.auto?.parts : !!t.auto?.parts && !!t.auto.deadline;
    const to = own ? last(t.id) : undefined;
    if (to === undefined || (t.deadline ?? 0) >= to) continue;
    await suppressDeadlineEvents(() => store.updateTask(t.id, { deadline: to, auto: { ...t.auto, deadline: true, parts: true } }));
    n++;
  }
  return n;
}

/** Fixed dates the work does not fit before. */
export const lateFixed = (o: CareInput) => planFor(o).late.filter((l) => {
  const t = o.tasks.find((x) => x.id === l.taskId);
  return t?.deadline !== undefined && (!t.auto?.deadline || dateLocked(t));
});

/** A planned day has gone by, or (`now`) something turned out longer: lay the
 *  planned dates out again. */
export async function replan(o: CareInput, now = false): Promise<number> {
  if (!now && !planBroken(o.tasks, o.now, o.prefs.dayStartHour)) return 0;
  const planned = planFor(o).moves;
  if (!planned.length) return 0;
  // Told first: closed halfway, no date has changed without a word.
  await savePlan({ at: o.now, moves: planned });
  const moved = await store.movePlanned(planned);
  const moves = planned.filter((m) => moved.has(m.taskId));
  await savePlan(moves.length ? { at: o.now, moves } : undefined);
  return moves.length;
}

const habitInput = (o: CareInput): HabitInput => ({
  tasks: o.tasks, index: o.index, blocks: o.blocks, delays: state.delays, features: featuresOf(o.prefs).size, now: o.now, startHour: o.prefs.dayStartHour,
});

/** What the records say about how someone works, for the diary to be checked against. */
export async function habitsNow(o: Omit<CareInput, 'memory'>): Promise<Habit[]> {
  set({ delays: await store.listAllDelays() });
  return findHabits(habitInput({ ...o, memory: '' }));
}

/** For the assistant, each turn: habits, the running change, dates that do not hold. */
export async function careNote(o: CareInput): Promise<string> {
  set({ delays: await store.listAllDelays() });
  const byId = new Map(o.tasks.map((t) => [t.id, t] as const));
  const late = planFor(o).late.slice(0, 5);
  const plan = outlook({ tasks: o.tasks, index: o.index, blocks: o.blocks, now: o.now, startHour: o.prefs.dayStartHour, dailyHours: o.prefs.stackTuning.dailyHours, unsizedMin: o.prefs.stackTuning.fallbackEstimateMin });
  const on = (day: number) => localDateString(dueAt(day));
  return [
    habitNote(habitInput(o), state.change),
    late.length
      ? `=== 固定期限排不下（app 按他最近每天的实际用时计算）===\n${late.map((l) => `- 「${byId.get(l.taskId)?.title}」：还差约 ${Math.round(l.shortMin / 6) / 10} 小时`).join('\n')}\n他问起安排时说明，并给出减少内容、与对方商量期限、或挪开其他事三种办法。`
      : '',
    plan.goals.length
      ? `=== 各目标的走向（app 按每天约 ${Math.round(plan.perDayMin / 6) / 10} 小时推算，他在「今天」页看到的也是这些） ===\n${plan.goals.slice(0, 15).map((g) => `- 「${g.title}」：预计 ${on(g.end)} 完成${g.due !== undefined ? `，期限 ${on(g.due)}` : ''}，还需约 ${Math.round(g.leftMin / 6) / 10} 小时${g.unsized ? `，${g.unsized} 项未估时` : ''}`).join('\n')}${plan.unknown.length ? `\n尚无法预计（未估时）：${plan.unknown.slice(0, 10).map((x) => `「${x.title}」`).join('、')}` : ''}`
      : '',
  ].filter(Boolean).join('\n\n');
}
