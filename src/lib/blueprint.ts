import type { Task, TimeBlock } from '@/types/domain';
import { STATUS_DOING, STATUS_ONHOLD, isOutOfPlay, isTerminalStatus } from '@/types/domain';
import { atLocalMinute, fromDayKey } from '@/lib/calendarDays';
import { dateLocked } from '@/lib/lockedDates';
import { dayCapacity } from '@/lib/replan';
import { LONG_PICK_MIN, planDayOf } from '@/lib/today';
import { goalIds, type TaskTreeIndex } from '@/lib/taskTree';

/**
 * The blueprint (docs/ai-agent.md 3.4): when each goal is likely to be done if
 * work goes on as it has lately, and how far that is from its date. Worked out
 * from the tasks every time, never kept as a plan of its own.
 *
 * replan.ts decides dates and gives fixed work its room as late as it can go;
 * this answers another question — in what order things would get finished — so
 * everything is laid out forwards, the nearest date first.
 */
const DAY_MS = 86_400_000;
const HORIZON_DAYS = 1095;
/** A task by itself is a goal from this size on; smaller ones are summed up. */
const GOAL_MIN = 120;
/** Less than this is not worth a sitting of its own. */
const SCRAP_MIN = 15;

export interface GoalOutlook {
  id: string;
  title: string;
  spentMin: number;
  leftMin: number;
  /** Open tasks without an estimate, each counted as an hour. */
  unsized: number;
  /** Took longer than it was given: what is left is not known. */
  over?: true;
  /** The day it is likely to be done (calendarDays.ts day keys). */
  end: number;
  /** Its date, where someone set one. */
  due?: number;
  /** When it was begun. */
  since: number;
  /** What it is made of: open task → minutes given. */
  parts: Record<string, number>;
}
export interface Outlook {
  day: number;
  /** Minutes a day, and whether that comes from records. */
  perDayMin: number;
  basis: 'set' | 'measured' | 'few';
  unsizedMin: number;
  goals: GoalOutlook[];
  /** Nothing to go by: no estimate anywhere in it. */
  unknown: { id: string; title: string }[];
  /** Small tasks on their own. */
  small: { n: number; leftMin: number };
  /** Finished in the last two weeks. */
  finished: { id: string; title: string; at: number }[];
  /** The likely day of every open task, containers included. */
  ends: ReadonlyMap<string, number>;
  /** What each day would hold, in the order to do it: work of a few hours at
   *  most. Neither containers nor what is still to be broken down are in it. */
  days: ReadonlyMap<number, DayShare[]>;
  /** Too big to be a day's work, and no steps under it yet, the most pressing first. */
  whole: { id: string; leftMin: number }[];
}
/** A day's part of a task. */
export interface DayShare {
  id: string;
  min: number;
  /** The task is finished that day. */
  last: boolean;
  /** The user put it on that day. */
  pinned?: true;
  /** The user put it on this earlier day, but what it waits for is not done by then. */
  wanted?: number;
}
export interface BlueprintInput {
  tasks: Task[];
  index: TaskTreeIndex;
  blocks: TimeBlock[];
  now: number;
  startHour: number;
  /** 0: as the record has it (`dayCapacity`). */
  dailyHours: number;
  /** What a task without an estimate counts as. */
  unsizedMin: number;
  /** Nothing gets done for this many days first. */
  idleDays?: number;
}

export function outlook(o: BlueprintInput): Outlook {
  const { index, now, startHour } = o;
  const day = planDayOf(now, startHour);
  const byId = new Map(o.tasks.map((t) => [t.id, t] as const));
  const live = (t: Task | undefined): t is Task => !!t && !isOutOfPlay(t) && t.status !== STATUS_ONHOLD && t.archivedAt === undefined;
  const spent = new Map<string, number>();
  const begun = new Map<string, number>();
  const worked = new Set<number>();
  for (const b of o.blocks) {
    const end = b.endedAt ?? now;
    if (end <= b.startedAt) continue;
    spent.set(b.taskId, (spent.get(b.taskId) ?? 0) + (end - b.startedAt) / 60_000);
    begun.set(b.taskId, Math.min(begun.get(b.taskId) ?? Infinity, b.startedAt));
    const d = planDayOf(b.startedAt, startHour);
    if (d < day && d >= day - 28 * DAY_MS) worked.add(d);
  }
  const perDayMin = dayCapacity(o.blocks, now, o.dailyHours, startHour);

  const under = (id: string): Task[] => {
    const out: Task[] = [];
    const seen = new Set<string>();
    const walk = (x: string) => {
      if (seen.has(x)) return;
      seen.add(x);
      const t = byId.get(x);
      if (t) out.push(t);
      for (const c of index.childrenOf.get(x) ?? []) walk(c);
    };
    walk(id);
    return out;
  };
  const holdsOpen = (t: Task) => (index.childrenOf.get(t.id) ?? []).some((c) => live(byId.get(c)));
  /** A container without a number of its own is as big as its parts. */
  const given = (t: Task): number => t.estimateMinutes ?? (holdsOpen(t) ? 0 : o.unsizedMin);
  const need = (t: Task): number => (given(t) ? Math.max(15, given(t) - (spent.get(t.id) ?? 0)) : 0);
  const setDue = (t: Task) => (t.deadline !== undefined && (!t.auto?.deadline || dateLocked(t)) ? planDayOf(t.deadline, 0) : undefined);

  const units = goalIds(index);
  const roots = units.flatMap((id) => (live(byId.get(id)) ? [byId.get(id)!] : []));
  const sized = new Map<string, Task[]>();
  const unknown: Outlook['unknown'] = [];
  const guessed = new Set<string>();
  for (const r of roots) {
    const open = under(r.id).filter(live);
    if (open.some((t) => t.estimateMinutes !== undefined)) sized.set(r.id, open);
    else if (r.title.trim()) {
      unknown.push({ id: r.id, title: r.title });
      for (const t of open) guessed.add(t.id);
    }
  }

  // ── Laid out forwards: the nearest date first, nothing before what it waits for. ──
  // What has no estimate anywhere still has a place in the days, at an hour each;
  // no day is promised for it. What the user put on a day comes first, from that day.
  const first = day + (o.idleDays ?? 0) * DAY_MS;
  const pinOf = (t: Task): number | undefined => {
    // Laid out by the app for today: it holds today, and says nothing of later.
    const on = (t.plannedFor ?? []).filter((p) => p.day >= day).map((p) => p.day);
    return on.length ? Math.min(...on) : undefined;
  };
  const byPin = (a?: number, b?: number) => (a === b ? 0 : (a ?? Infinity) < (b ?? Infinity) ? -1 : 1);
  const all = [...[...sized.values()].flat(), ...[...guessed].map((id) => byId.get(id)!)].map((t, i) => {
    let key = t.deadline === undefined ? Infinity : planDayOf(t.deadline, 0);
    const seen = new Set([t.id]);
    for (let p = index.parentOf.get(t.id); p && !seen.has(p); p = index.parentOf.get(p)) {
      seen.add(p);
      const d = byId.get(p)?.deadline;
      if (d !== undefined) key = Math.min(key, planDayOf(d, 0));
    }
    const pin = pinOf(t);
    // Begun, or meant for an earlier day: before what has not been touched.
    const begunOnce = t.status === STATUS_DOING || !!t.plannedFor?.length;
    return { t, i, key, pin, before: undefined as number | undefined, begunOnce };
  });
  // More than one sitting, with nothing said of how: that is an aim, not
  // something to do on a day (docs/views/today.md D3).
  const tooBig = (t: Task) => !holdsOpen(t) && need(t) > LONG_PICK_MIN;
  const ends = new Map<string, number>();
  /** Lay `queue` out from the first day on. `settled`: when what is not in the
   *  queue would be done, for whatever waits for it. */
  const lay = (queue: typeof all, settled?: ReadonlyMap<string, number>) => {
    const waiting = new Set(queue.map((x) => x.t.id));
    const mine = new Set(waiting);
    const held = (t: Task) => (index.predecessorsOf.get(t.id) ?? []).some((p) => waiting.has(p) || (settled?.has(p) && !mine.has(p)));
    // Put on a day, a task has that day, not every day until it is finished: the
    // rest of it goes by the dates like everything else.
    const left = new Map<number, number>();
    const kept = new Map<string, [number, number]>();
    for (const x of queue.filter((q) => q.pin !== undefined).sort((a, b) => a.pin! - b.pin! || a.i - b.i)) {
      if (held(x.t)) {
        x.before = x.pin;
        continue;
      }
      const d = Math.max(first, x.pin!);
      const m = Math.min(need(x.t), left.get(d) ?? perDayMin);
      if (m < 1) continue;
      left.set(d, (left.get(d) ?? perDayMin) - m);
      kept.set(x.t.id, [d, m]);
    }
    // What something waits for is as pressing as the thing itself.
    const inQueue = new Map(queue.map((x) => [x.t.id, x] as const));
    const press = [...queue];
    while (press.length) {
      const x = press.pop()!;
      for (const id of index.predecessorsOf.get(x.t.id) ?? []) {
        const p = inQueue.get(id);
        if (!p || (p.key <= x.key && (p.before ?? Infinity) <= (x.before ?? Infinity))) continue;
        p.key = Math.min(p.key, x.key);
        if (x.before !== undefined) p.before = Math.min(p.before ?? Infinity, x.before);
        press.push(p);
      }
    }
    queue.sort((a, b) => byPin(a.before, b.before) || (a.key === b.key ? 0 : a.key < b.key ? -1 : 1) || Number(b.begunOnce) - Number(a.begunOnce) || a.i - b.i);
    const ends = new Map<string, number>();
    const days = new Map<number, DayShare[]>();
    while (queue.length) {
      const at = Math.max(0, queue.findIndex((x) => !(index.predecessorsOf.get(x.t.id) ?? []).some((p) => waiting.has(p))));
      const { t, pin } = queue.splice(at, 1)[0]!;
      waiting.delete(t.id);
      let d = Math.max(first, pin ?? first);
      for (const p of index.predecessorsOf.get(t.id) ?? []) d = Math.max(d, ends.get(p) ?? settled?.get(p) ?? day);
      let rest = need(t);
      const shares: [number, DayShare][] = [];
      const own = kept.get(t.id);
      if (own) {
        d = own[0];
        rest -= own[1];
        shares.push([d, { id: t.id, min: own[1], last: false, ...(pin === d ? { pinned: true as const } : {}) }]);
        if (rest >= 1) d += DAY_MS;
      }
      for (const stop = d + HORIZON_DAYS * DAY_MS; d < stop && rest >= 1; ) {
        // No five minutes of it on one day and the rest on another: a little over
        // the day's measure is still that day, a little under it is the next.
        const room = Math.max(0, left.get(d) ?? perDayMin);
        const m = room >= 1 && rest - room <= SCRAP_MIN ? rest : room < Math.min(SCRAP_MIN, perDayMin) ? 0 : Math.min(rest, room);
        left.set(d, (left.get(d) ?? perDayMin) - m);
        rest -= m;
        if (m >= 1) shares.push([d, { id: t.id, min: m, last: false, ...(pin === d ? { pinned: true as const } : pin !== undefined && !shares.length && d > pin && pin > day ? { wanted: pin } : {}) }]);
        if (rest >= 1) d += DAY_MS;
      }
      if (shares.length) shares.at(-1)![1].last = true;
      if (!holdsOpen(t)) for (const [on, x] of shares) days.set(on, [...(days.get(on) ?? []), x]);
      ends.set(t.id, d);
    }
    return { ends, days };
  };
  const copy = () => all.map((x) => ({ ...x }));
  // When things would be finished counts everything; what a day holds, only
  // what can be done on a day, or the big ones would crowd it out unseen.
  const whole = all.filter((x) => tooBig(x.t)).sort((a, b) => (a.key === b.key ? a.i - b.i : a.key < b.key ? -1 : 1));
  const full = lay(copy());
  for (const [id, d] of full.ends) ends.set(id, d);
  // One the user has put on a day stays where it was put.
  const aside = new Set(whole.filter((x) => x.pin === undefined).map((x) => x.t.id));
  const days = aside.size ? lay(copy().filter((x) => !aside.has(x.t.id)), full.ends).days : full.days;

  const goals: GoalOutlook[] = [];
  const small = { n: 0, leftMin: 0 };
  for (const [id, open] of sized) {
    const root = byId.get(id)!;
    const all = under(id);
    const leftMin = open.reduce((n, t) => n + need(t), 0);
    const end = Math.max(...open.map((t) => ends.get(t.id)!));
    ends.set(id, end);
    const due = setDue(root);
    if (all.length === 1 && (root.estimateMinutes ?? 0) < GOAL_MIN) {
      small.n++;
      small.leftMin += leftMin;
      continue;
    }
    const from = Math.min(...all.map((t) => begun.get(t.id) ?? Infinity));
    goals.push({
      id, title: root.title, leftMin, end, ...(due !== undefined ? { due } : {}),
      spentMin: all.reduce((n, t) => n + (spent.get(t.id) ?? 0), 0),
      unsized: open.filter((t) => t.estimateMinutes === undefined && !holdsOpen(t)).length,
      ...(open.some((t) => t.estimateMinutes !== undefined && (spent.get(t.id) ?? 0) >= t.estimateMinutes) ? { over: true as const } : {}),
      since: planDayOf(Number.isFinite(from) ? from : root.createdAt, startHour),
      parts: Object.fromEntries(open.filter((t) => given(t)).map((t) => [t.id, given(t)])),
    });
  }
  for (const id of guessed) ends.delete(id);
  // A goal with stages is there when the last of those set out so far is.
  for (const id of index.staged ?? []) {
    const last = (index.childrenOf.get(id) ?? []).flatMap((c) => ends.get(c) ?? []);
    if (last.length && live(byId.get(id))) ends.set(id, Math.max(...last));
  }
  // The same for every container further down.
  for (const [id] of ends) if (holdsOpen(byId.get(id)!)) ends.set(id, Math.max(...under(id).flatMap((t) => ends.get(t.id) ?? [])));

  goals.sort((a, b) => a.end - b.end || (a.due ?? Infinity) - (b.due ?? Infinity));
  const finished = units.flatMap((id) => {
    const t = byId.get(id);
    if (!t || !isTerminalStatus(t.status) || t.completedAt === undefined || t.completedAt < now - 14 * DAY_MS) return [];
    return (index.childrenOf.get(id)?.length ?? 0) > 0 || (t.estimateMinutes ?? 0) >= GOAL_MIN || (spent.get(id) ?? 0) >= GOAL_MIN ? [{ id, title: t.title, at: t.completedAt }] : [];
  }).sort((a, b) => b.at - a.at);
  return { day, perDayMin, basis: o.dailyHours > 0 ? 'set' : worked.size >= 5 ? 'measured' : 'few', unsizedMin: o.unsizedMin, goals, unknown, small, finished, ends, days, whole: whole.map((x) => ({ id: x.t.id, leftMin: need(x.t) })) };
}

/** Days past its date; negative = to spare; undefined = no date. */
export const daysLate = (g: Pick<GoalOutlook, 'end' | 'due'>): number | undefined => (g.due === undefined ? undefined : Math.round((g.end - g.due) / DAY_MS));

/** The longest anyone needs to know they can stay away for. */
const MOST_IDLE = 60;
/** For every goal with a date: how many days in a row could pass without any
 *  work before it is missed. -1 = missed as things are; MOST_IDLE = at least so many. */
export function roomToSpare(o: BlueprintInput): Map<string, number> {
  const known = new Map<number, Map<string, number>>();
  const late = (idleDays: number) => {
    if (!known.has(idleDays)) known.set(idleDays, new Map(outlook({ ...o, idleDays }).goals.flatMap((g) => (g.due === undefined ? [] : [[g.id, g.end - g.due] as const]))));
    return known.get(idleDays)!;
  };
  return new Map([...late(0)].map(([id, by]) => {
    if (by > 0) return [id, -1];
    let [ok, no] = [0, MOST_IDLE + 1];
    while (no - ok > 1) {
      const at = Math.floor((ok + no) / 2);
      if (late(at).get(id)! <= 0) ok = at;
      else no = at;
    }
    return [id, ok];
  }));
}

// ── What changed, and what came of it ─────────────────────────────────────
type SnapGoal = Pick<GoalOutlook, 'title' | 'end' | 'due' | 'parts'>;
export interface Snapshot {
  day: number;
  perDayMin: number;
  goals: Record<string, SnapGoal>;
}
export const snapshot = (o: Outlook): Snapshot => ({
  day: o.day, perDayMin: Math.round(o.perDayMin),
  goals: Object.fromEntries(o.goals.map((g) => [g.id, { title: g.title, end: g.end, parts: g.parts, ...(g.due !== undefined ? { due: g.due } : {}) }])),
});

export type Cause =
  | { kind: 'estimate'; taskId: string; goalId: string; from: number; to: number }
  | { kind: 'added'; goalId: string; n: number; min: number }
  | { kind: 'less'; goalId: string; n: number; min: number }
  /** Days went by with less work than the forecast counted on. */
  | { kind: 'idle'; days: number; min: number; expected: number }
  | { kind: 'pace'; from: number; to: number };
export interface Effect {
  goalId: string;
  title: string;
  from: number;
  to: number;
  /** Its date before, and now if that moved. */
  due?: number;
  dueNow?: number;
}
export interface Change {
  day: number;
  causes: Cause[];
  effects: Effect[];
}
export const missesNow = (e: Effect): boolean => e.due !== undefined && e.from <= e.due && e.to > e.due;
export const slipDays = (e: Effect): number => Math.round((e.to - e.from) / DAY_MS);

/** Where a goal's likely end has stood on the days it moved, oldest first and
 *  now last; empty when it has not moved since `since`. */
export function drift(goalId: string, end: number, changes: Change[], since: number): { day: number; end: number }[] {
  const moved = changes.filter((c) => c.day >= since).sort((a, b) => a.day - b.day).flatMap((c) => c.effects.filter((e) => e.goalId === goalId).map((e) => ({ day: c.day, ...e })));
  if (!moved.length) return [];
  const at = [{ day: moved[0]!.day - DAY_MS, end: moved[0]!.from }, ...moved.map((m) => ({ day: m.day, end: m.to }))];
  at[at.length - 1]!.end = end;
  return at.filter((p, i) => i === at.length - 1 || p.end !== at[i + 1]!.end);
}
/** Null when no goal is expected on another day than before. `workedMin`: what
 *  was put in between the two days. */
export function diff(was: Snapshot, now: Snapshot, workedMin = 0): Change | null {
  const effects: Effect[] = [];
  const causes: Cause[] = [];
  for (const [goalId, g] of Object.entries(now.goals)) {
    const b = was.goals[goalId];
    if (b && b.end !== g.end) effects.push({ goalId, title: g.title, from: b.end, to: g.end, ...(b.due !== undefined ? { due: b.due } : g.due !== undefined ? { due: g.due } : {}), ...(g.due !== undefined && b.due !== undefined && g.due !== b.due ? { dueNow: g.due } : {}) });
    const fresh = Object.keys(g.parts).filter((id) => !(id in (b?.parts ?? {})));
    if (fresh.length) causes.push({ kind: 'added', goalId, n: fresh.length, min: fresh.reduce((n, id) => n + g.parts[id]!, 0) });
    for (const [taskId, to] of Object.entries(g.parts)) {
      const from = b?.parts[taskId];
      if (from !== undefined && from !== to) causes.push({ kind: 'estimate', taskId, goalId, from, to });
    }
  }
  if (!effects.length) return null;
  for (const [goalId, b] of Object.entries(was.goals)) {
    const gone = Object.keys(b.parts).filter((id) => !(id in (now.goals[goalId]?.parts ?? {})));
    if (gone.length) causes.push({ kind: 'less', goalId, n: gone.length, min: gone.reduce((n, id) => n + b.parts[id]!, 0) });
  }
  const days = Math.round((now.day - was.day) / DAY_MS);
  const expected = days * was.perDayMin;
  if (days > 0 && workedMin < expected * 0.8) causes.push({ kind: 'idle', days, min: Math.round(workedMin), expected });
  if (Math.abs(now.perDayMin - was.perDayMin) > was.perDayMin * 0.1) causes.push({ kind: 'pace', from: was.perDayMin, to: now.perDayMin });
  const weight = (c: Cause) => (c.kind === 'estimate' ? Math.abs(c.to - c.from) : c.kind === 'idle' ? c.expected - c.min : c.kind === 'pace' ? 1 : c.min);
  causes.sort((a, b) => weight(b) - weight(a));
  effects.sort((a, b) => Number(missesNow(b)) - Number(missesNow(a)) || slipDays(b) - slipDays(a));
  return { day: now.day, causes, effects };
}
export const startOfDay = (day: number, startHour: number): number => atLocalMinute(fromDayKey(day), startHour * 60);
