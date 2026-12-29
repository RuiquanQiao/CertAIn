import { useSyncExternalStore } from 'react';
import { store } from '@/db';
import type { DelayRecord, Task, TimeBlock } from '@/types/domain';
import { isOutOfPlay } from '@/types/domain';
import type { TaskTreeIndex } from '@/lib/taskTree';
import type { AIProvider } from '@/lib/ai/provider';
import type { AppPrefs } from '@/types/prefs';
import { featuresOf } from '@/lib/modules';
import { fillPatch, fillTasks, toFill } from '@/lib/agent/autofill';
import { getRules } from '@/lib/agent/rules';
import { dayCapacity, planBroken, planDates, type PlanMove } from '@/lib/replan';
import { NO_CHANGE, habitNote, type ChangeState, type HabitInput, type HabitKey } from '@/lib/habits';

/**
 * What the app looks after by itself: missing details of new tasks, planned
 * dates after a day that went differently, and the one change the user is
 * trying this week (docs/ai-agent.md 2.9 and 2.10). Shown on the Today page;
 * nothing here opens by itself.
 */

const CHANGE_KEY = 'certain.change.v1';
const PLAN_KEY = 'certain.replan.v1';

export interface PlanNotice {
  at: number;
  moves: PlanMove[];
}
interface CareState {
  change: ChangeState;
  plan?: PlanNotice;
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
  const [change, plan, delays] = await Promise.all([store.getKV<ChangeState>(CHANGE_KEY), store.getKV<PlanNotice>(PLAN_KEY), store.listAllDelays()]);
  set({ change: change && Array.isArray(change.past) ? { ...NO_CHANGE, ...change } : NO_CHANGE, plan: plan ?? undefined, delays });
}
export async function saveChange(change: ChangeState): Promise<void> {
  set({ change });
  await store.setKV(CHANGE_KEY, change);
}
export const declineChange = (habit: HabitKey): Promise<void> =>
  saveChange({ ...state.change, declined: { ...state.change.declined, [habit]: Date.now() } });
async function savePlan(plan: PlanNotice | undefined): Promise<void> {
  set({ plan });
  await store.setKV(PLAN_KEY, plan);
}
export const dismissPlan = () => savePlan(undefined);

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
    if (next.deadline === undefined && !f.someday && !isOutOfPlay(next)) fresh.set(id, f.soon);
  }
  if (fresh.size) {
    // Dates for the new ones. Work already planned keeps its place.
    const tasks = o.tasks.map((t) => now.get(t.id) ?? t);
    await applyMoves(planFor({ ...o, tasks }, fresh).moves, tasks);
  }
  return now.size;
}

async function applyMoves(moves: PlanMove[], tasks: Task[]): Promise<PlanMove[]> {
  const byId = new Map(tasks.map((t) => [t.id, t] as const));
  const done: PlanMove[] = [];
  for (const m of moves) {
    const t = await store.getTask(m.taskId);
    // Given a date by hand in the meantime: that one stands.
    if (!t || t.deadline !== byId.get(m.taskId)?.deadline || (t.deadline !== undefined && !t.auto?.deadline)) continue;
    await store.updateTask(m.taskId, { deadline: m.to, auto: { ...t.auto, deadline: true } });
    done.push(m);
  }
  return done;
}

/** A planned day has gone by: lay the planned dates out again. */
export async function replan(o: CareInput): Promise<number> {
  if (!planBroken(o.tasks, o.now, o.prefs.dayStartHour)) return 0;
  const planned = planFor(o).moves;
  if (!planned.length) return 0;
  // Told first: closed halfway, no date has changed without a word.
  await savePlan({ at: o.now, moves: planned });
  const moves = await applyMoves(planned, o.tasks);
  await savePlan(moves.length ? { at: o.now, moves } : undefined);
  return moves.length;
}

const habitInput = (o: CareInput): HabitInput => ({
  tasks: o.tasks, index: o.index, blocks: o.blocks, delays: state.delays, features: featuresOf(o.prefs).size, now: o.now, startHour: o.prefs.dayStartHour,
});

/** For the assistant, each turn: habits, the running change, dates that do not hold. */
export async function careNote(o: CareInput): Promise<string> {
  set({ delays: await store.listAllDelays() });
  const byId = new Map(o.tasks.map((t) => [t.id, t] as const));
  const late = planFor(o).late.slice(0, 5);
  return [
    habitNote(habitInput(o), state.change),
    late.length
      ? `=== 固定期限排不下（app 按他最近每天的实际用时计算）===\n${late.map((l) => `- 「${byId.get(l.taskId)?.title}」：还差约 ${Math.round(l.shortMin / 6) / 10} 小时`).join('\n')}\n他问起安排时说明，并给出减少内容、与对方商量期限、或挪开其他事三种办法。`
      : '',
  ].filter(Boolean).join('\n\n');
}
