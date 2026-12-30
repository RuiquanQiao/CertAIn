import type { DelayRecord, Task, TimeBlock } from '@/types/domain';
import { STATUS_DOING, STATUS_DONE, isOutOfPlay } from '@/types/domain';
import type { TaskTreeIndex } from '@/lib/taskTree';
import { buildEstimationProfile, ratioQuantiles } from '@/lib/estimateStats';
import { dayResult, planDayOf } from '@/lib/today';

/**
 * What holds this person back, read off their own records (docs/users.md 5).
 * Code finds the facts and does the counting; the assistant decides whether to
 * speak, and says it. Habits, never character: a record shows what someone has
 * been doing, not who they are.
 */

const DAY_MS = 86_400_000;
export const WINDOW_DAYS = 21;
/** Nothing is said about habits before there are this many days on record. */
export const MIN_DAYS = 14;
/** Nor to someone who has only just come back from this long away. */
const AWAY_DAYS = 7;
const REST_AFTER_DECLINE_DAYS = 60;

export type HabitKey = 'delay' | 'tooBig' | 'tooMany' | 'planning' | 'hours' | 'tinkering' | 'underestimate' | 'noStop';
export const HABITS: Record<HabitKey, { name: string; change: string }> = {
  delay: { name: '同一任务多次延期', change: '问清是不想做、不会做，还是其实不必做；不必做就明确放弃，要做就只定下第一步' },
  tooBig: { name: '任务过大，难以完成', change: '每次只从大任务里切出今天能做完的一步，做完就勾掉' },
  tooMany: { name: '同时进行的任务过多', change: '只留两件在进行，其余放回待办；做完一件才开下一件' },
  planning: { name: '计划多，开始少', change: '这一周不再新建任务，每天从已有的里挑十五分钟能开始的一件' },
  hours: { name: '以时长衡量进展', change: '这一周只写「做到什么算完」，以做完为准，先不看时长' },
  tinkering: { name: '频繁调整工具设置', change: '这一周不加功能、不改结构，只留两个视图' },
  underestimate: { name: '估时偏低', change: '新任务直接按他自己的历史倍数放宽，一天少排一件' },
  noStop: { name: '完成当天任务后仍继续工作', change: '当天选定的事做完就结束，晚上不再开新任务' },
};

export interface Habit {
  key: HabitKey;
  /** What the records say, with the numbers. */
  fact: string;
  /** How far past the threshold it is; orders the list. */
  weight: number;
}
export interface HabitInput {
  tasks: Task[];
  index: TaskTreeIndex;
  blocks: TimeBlock[];
  delays: DelayRecord[];
  /** How many features are switched on. */
  features: number;
  now: number;
  startHour: number;
}

const minutes = (b: TimeBlock, from: number, to: number) =>
  Math.max(0, Math.min(b.endedAt ?? to, to) - Math.max(b.startedAt, from)) / 60_000;
const isLeaf = (t: Task, index: TaskTreeIndex) => !(index.childrenOf.get(t.id) ?? []).length;
const finishedIn = (tasks: Task[], index: TaskTreeIndex, from: number, to: number) =>
  tasks.filter((t) => t.status === STATUS_DONE && isLeaf(t, index) && t.completedAt !== undefined && t.completedAt >= from && t.completedAt < to);

/** Too early, or just back: not a moment to talk about habits. */
export function habitsReady(o: Pick<HabitInput, 'tasks' | 'blocks' | 'delays' | 'now' | 'startHour'>): 'ready' | 'new' | 'back' {
  const at = [...o.tasks.flatMap((t) => [t.createdAt, ...(t.completedAt ? [t.completedAt] : [])]), ...o.blocks.map((b) => b.startedAt), ...o.delays.map((d) => d.createdAt)];
  if (!at.length || o.now - Math.min(...at) < MIN_DAYS * DAY_MS) return 'new';
  const today = planDayOf(o.now, o.startHour);
  const days = [...new Set(at.map((x) => planDayOf(x, o.startHour)))].filter((d) => d < today);
  return !days.length || today - Math.max(...days) > AWAY_DAYS * DAY_MS ? 'back' : 'ready';
}

export function findHabits(o: HabitInput): Habit[] {
  const { tasks, index, blocks, now, startHour } = o;
  if (habitsReady(o) !== 'ready') return [];
  const from = now - WINDOW_DAYS * DAY_MS;
  const open = tasks.filter((t) => !isOutOfPlay(t));
  const leaves = open.filter((t) => isLeaf(t, index));
  const done = finishedIn(tasks, index, from, now);
  const recent = blocks.filter((b) => (b.endedAt ?? now) > from);
  const hours = recent.reduce((a, b) => a + minutes(b, from, now), 0) / 60;
  const spent = new Map<string, number>();
  const days = new Map<string, Set<number>>();
  for (const b of blocks) {
    spent.set(b.taskId, (spent.get(b.taskId) ?? 0) + minutes(b, 0, now));
    days.set(b.taskId, (days.get(b.taskId) ?? new Set()).add(planDayOf(b.startedAt, startHour)));
  }
  const names = (ts: Task[]) => ts.slice(0, 3).map((t) => `「${t.title}」`).join('、');
  const out: Habit[] = [];
  const found = (key: HabitKey, weight: number, fact: string) => out.push({ key, weight: Math.min(3, weight), fact });

  // Dates the app moved by itself leave no record, so these are the user's own.
  const moved = new Map<string, number>();
  for (const d of o.delays) if (d.newDeadline > d.previousDeadline) moved.set(d.taskId, (moved.get(d.taskId) ?? 0) + 1);
  const slipping = open.filter((t) => (moved.get(t.id) ?? 0) >= 3).sort((a, b) => moved.get(b.id)! - moved.get(a.id)!);
  if (slipping.length)
    found('delay', moved.get(slipping[0]!.id)! / 3 + (slipping.length - 1) / 2, `${names(slipping)}的截止日期已改过 ${slipping.slice(0, 3).map((t) => moved.get(t.id)).join('、')} 次，仍未完成。`);

  const big = leaves
    .filter((t) => (spent.get(t.id) ?? 0) >= 300 && days.get(t.id)!.size >= 5 && recent.some((b) => b.taskId === t.id))
    .sort((a, b) => spent.get(b.id)! - spent.get(a.id)!);
  if (big.length)
    found('tooBig', Math.min(3, spent.get(big[0]!.id)! / 600) + (big.length - 1) / 2, `${names(big)}分别分 ${big.slice(0, 3).map((t) => days.get(t.id)!.size).join('、')} 天做了 ${big.slice(0, 3).map((t) => `${Math.round(spent.get(t.id)! / 60)} 小时`).join('、')}，仍未完成，也没有拆出子任务。`);

  const doing = leaves.filter((t) => t.status === STATUS_DOING);
  if (doing.length >= 5 && done.length < doing.length)
    found('tooMany', doing.length / 5, `同时有 ${doing.length} 件在进行，最近三周完成 ${done.length} 件。`);

  const made = tasks.filter((t) => t.createdAt > from && isLeaf(t, index));
  const touched = made.filter((t) => t.status !== 'todo' || spent.has(t.id));
  if (made.length >= 8 && touched.length <= made.length * 0.3)
    found('planning', made.length / 8, `最近三周新建了 ${made.length} 件任务，动过的有 ${touched.length} 件。`);

  if (hours >= 15 && hours >= done.length * 8) {
    const vague = leaves.filter((t) => !t.doneWhen || t.auto?.doneWhen).length;
    found('hours', Math.min(3, hours / 8 / Math.max(1, done.length)), `最近三周记录了 ${Math.round(hours)} 小时，做完 ${done.length} 件${vague ? `；未完成的任务中有 ${vague} 件没有自己写明做到什么算完` : ''}。`);
  }

  if (o.features >= 11 && done.length <= 3)
    found('tinkering', o.features / 11, `开启了 ${o.features} 项功能，最近三周做完 ${done.length} 件。`);

  const ownMs = new Map([...spent].map(([k, v]) => [k, v * 60_000] as const));
  const q = ratioQuantiles(buildEstimationProfile({ allTasks: tasks, index, ownElapsedByTaskId: ownMs }).samples);
  if (q.sampleCount >= 5 && q.p50 >= 1.4)
    found('underestimate', q.p50 / 1.4, `最近 ${q.sampleCount} 件做完的任务，实际用时通常是估计的 ${q.p50.toFixed(1)} 倍。`);

  let nights = 0;
  for (let d = planDayOf(now, startHour) - WINDOW_DAYS * DAY_MS; d < planDayOf(now, startHour); d += DAY_MS) {
    const r = dayResult(tasks, d, startHour);
    if (!r.complete) continue;
    const end = Math.max(...r.picks.map((t) => t.completedAt ?? 0));
    const after = recent.filter((b) => planDayOf(b.startedAt, startHour) === d);
    const late = after.some((b) => { const e = new Date(b.endedAt ?? now); return e.getHours() >= 23 || e.getHours() < startHour; });
    if (late && after.reduce((a, b) => a + minutes(b, end, now), 0) >= 60) nights++;
  }
  if (nights >= 3) found('noStop', nights / 3, `最近三周有 ${nights} 天，选定的事做完后又做了一小时以上，直到深夜。`);

  return out.sort((a, b) => b.weight - a.weight);
}

// ── One change, for a week ───────────────────────────────────────────────────

export interface Change {
  habit: HabitKey;
  /** What to do differently, in one sentence. */
  action: string;
  startedAt: number;
  days: number;
  endedAt?: number;
  /** `keep`: it helped and stays; `drop`: it did not, or was called off. */
  outcome?: 'keep' | 'drop';
}
export interface ChangeState {
  current?: Change;
  past: Change[];
  /** When a habit's change was turned down. */
  declined: Partial<Record<HabitKey, number>>;
}
export const NO_CHANGE: ChangeState = { past: [], declined: {} };

export const startChange = (s: ChangeState, c: Change): ChangeState => ({
  ...s,
  past: s.current ? [...s.past, { ...s.current, endedAt: c.startedAt, outcome: 'drop' }] : s.past,
  current: c,
});
export const endChange = (s: ChangeState, outcome: 'keep' | 'drop', now: number): ChangeState =>
  s.current ? { ...s, current: undefined, past: [...s.past, { ...s.current, endedAt: now, outcome }] } : s;
export const mayRaise = (s: ChangeState, key: HabitKey, now: number): boolean =>
  now - (s.declined[key] ?? -Infinity) > REST_AFTER_DECLINE_DAYS * DAY_MS;

export interface ChangeProgress {
  /** 1 on the first day. */
  day: number;
  over: boolean;
  /** Things finished since it began, and in an average week of the three before. */
  done: number;
  perWeekBefore: number;
}
export function changeProgress(c: Change, tasks: Task[], index: TaskTreeIndex, now: number, startHour: number): ChangeProgress {
  const day = (planDayOf(now, startHour) - planDayOf(c.startedAt, startHour)) / DAY_MS + 1;
  const before = finishedIn(tasks, index, c.startedAt - WINDOW_DAYS * DAY_MS, c.startedAt).length;
  return { day, over: day > c.days, done: finishedIn(tasks, index, c.startedAt, now).length, perWeekBefore: Math.round((before / (WINDOW_DAYS / 7)) * 10) / 10 };
}

/** What the assistant is told each turn; empty when there is nothing to say. */
export function habitNote(o: HabitInput, state: ChangeState): string {
  const head = '=== 他的做法（app 从他的记录里算出，只供你判断，不要整段念给他）===';
  if (state.current) {
    const c = state.current;
    const p = changeProgress(c, o.tasks, o.index, o.now, o.startHour);
    return [
      head,
      `正在进行的改变：「${c.action}」（针对：${HABITS[c.habit].name}）。第 ${Math.min(p.day, c.days)} 天，共 ${c.days} 天。开始以来做完 ${p.done} 件；之前三周平均每周 ${p.perWeekBefore} 件。`,
      p.over
        ? '期限已到。这次对话里回看一次：如实说前后的数字，问他感觉如何，再用 end_change 提议保留（keep）或放下（drop）。没有效果就承认这个建议不对，不怪他。'
        : '期间不提新的改变。他来问做什么、怎么安排时，按这个改变替他安排好，不必反复提醒。',
    ].join('\n');
  }
  const ready = habitsReady(o);
  if (ready === 'back') return `${head}\n他隔了一段时间才回来。不提断了多久，不谈习惯，只给一件接得上的小事。`;
  if (ready === 'new') return '';
  const habits = findHabits(o).filter((h) => mayRaise(state, h.key, o.now)).slice(0, 3);
  if (!habits.length) return `${head}\n没有发现明显拖住他的习惯。他问起时如实说没有，不要硬找。`;
  return [
    head,
    ...habits.map((h) => `- ${HABITS[h.key].name}（key: ${h.key}）：${h.fact} 可以试的改变：${HABITS[h.key].change}。`),
    '何时说、怎么说见重要规则 12。',
  ].join('\n');
}
