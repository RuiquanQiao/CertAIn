import { fromDayKey } from '@/lib/calendarDays';
import { planDayOf } from '@/lib/today';
import { addDays, startOfDay } from 'date-fns';
import type { StackEvent, Task, TimeBlock } from '@/types/domain';
import { descendantsOf, rollupSum, type TaskTreeIndex } from './taskTree';

/**
 * The stack engine — one stage (a "leg") and everything derived from it.
 *
 * Why this exists (docs/views/stack.md): the app's feedback used to
 * come at two timescales only — one session (~30 min, the ranked ladder) and one
 * goal (~100 h, the swimlane). A day can't contain an achievement, so a daily
 * settlement can only ever hand out reassurance; a goal takes a month, so its
 * reward arrives three times a month. The missing unit is the multi-day stretch:
 * long enough to hold a real result, short enough to be felt.
 *
 * Two rules, and neither is negotiable:
 *
 *  1. **A leg has no preset length.** Its length is an OUTCOME, read off after
 *     it ends ("that one took six days"), never a duration agreed up front.
 *  2. **Only closing ends a leg, and it empties the stack outright.** An empty
 *     stack does not close a leg — the user says when it's over. And when they
 *     do, EVERYTHING comes off the stack regardless of status
 *     (2026-08-24): a task at 80% is neither done nor a debt to carry
 *     into the next one. Nothing is carried; the next campaign is one you pick
 *     up deliberately. **No status is ever written by closing** — an unfinished
 *     task leaves the stack exactly as unfinished as it was.
 *
 * Everything below is a pure replay of the event stream. Nothing derived is
 * persisted, so re-judging or repairing history redraws it instead of leaving a
 * stale total behind — the same discipline `lib/rank.ts` follows.
 */

/** Scope changes closer together than this fold into ONE version — sitting down
 *  and picking up five tasks is one act of re-planning, not five. Overridable
 *  from `StackPrefs.versionGapMin` (V2: no hardcoded window). */
export const DEFAULT_VERSION_GAP_MS = 10 * 60_000;

/** One recorded state of a leg's scope: what it contained, how heavy it was and
 *  therefore how long it was expected to take, at one moment. */
export interface StackVersion {
  /** `26.1` for a leg's opening scope, `26.1.1`, `26.1.2`, … for each later
   *  re-planning. */
  version: string;
  at: number;
  /** Members immediately after this scope change. */
  memberIds: string[];
  /** What this particular change did. Empty on the opening version's `removed`. */
  addedIds: string[];
  removedIds: string[];
}

export interface StackLeg {
  /** Same string as the leg's LATEST version — what the header shows. */
  version: string;
  /** Two-digit year the leg started in; leg ordinals restart every year. */
  year: number;
  /** n in `YY.n`. */
  ordinal: number;
  startedAt: number;
  /** Set once closing has happened; undefined while the leg is still running. */
  closedAt?: number;
  /** The leg's name. A RUNNING leg reads it off its `name` event — a campaign
   *  can be named from the start, so you know what this stretch is for while
   *  you're in it (2026-10-01; the first cut only allowed naming at closing).
   *  A CLOSED leg reads it off its `close` event alone, which closing stamped with
   *  the name the leg had then. Undefined when the user never gave one. */
  name?: string;
  /** Id of the `close` event, so a rename of a closed leg can patch the one
   *  fact that holds the name. Undefined while the leg is still running. */
  closeEventId?: string;
  /** Id of the running leg's `name` event, so renaming patches it instead of
   *  piling up a new event per edit. Undefined before the first naming. */
  nameEventId?: string;
  /** Members right now (or at closing, for a closed leg). */
  memberIds: string[];
  /** Finished during this leg, in the order they were finished. */
  clearedIds: string[];
  /** Put back down unfinished during this leg. */
  droppedIds: string[];
  /** Scope snapshots, oldest first. Always at least one. */
  versions: StackVersion[];
  /** This leg's slice of the stream, oldest first (excludes its own `close`). */
  events: StackEvent[];
}

/** Format a leg's version string. Patch 0 = the opening scope, so it's `26.1`
 *  rather than `26.1.0` — a leg nobody has re-planned shouldn't look revised. */
function formatVersion(year: number, ordinal: number, patch: number): string {
  const yy = String(year % 100).padStart(2, '0');
  return patch === 0 ? `${yy}.${ordinal}` : `${yy}.${ordinal}.${patch}`;
}

/**
 * Replay the whole event stream into legs, oldest first. The last leg is the
 * open one unless the stream ends with a `close`.
 *
 * `gapMs` folds bursts of scope changes into a single version (see
 * `DEFAULT_VERSION_GAP_MS`). Only `push` and `drop` count as scope changes —
 * finishing something (`pop`) is progress through the plan, not a change to it,
 * so it must never bump the version.
 */
export function deriveLegs(
  events: StackEvent[],
  gapMs: number = DEFAULT_VERSION_GAP_MS,
): StackLeg[] {
  const sorted = [...events].sort((a, b) => a.at - b.at);
  const legs: StackLeg[] = [];

  /** How many legs have started in each calendar year so far. */
  const ordinalByYear = new Map<number, number>();

  let cursor = 0;
  while (cursor < sorted.length) {
    // Slice off this leg: everything up to and including the next `close`.
    let end = cursor;
    while (end < sorted.length && sorted[end]!.kind !== 'close') end++;
    const closeEvent = end < sorted.length ? sorted[end] : undefined;
    const legEvents = sorted.slice(cursor, end);
    cursor = end + 1;

    // A leg starts at its first event. closing hands nothing on, so a `close` with
    // no events before it is a stray — skipped rather than emitted as a phantom
    // zero-length leg.
    const startedAt = legEvents[0]?.at;
    if (startedAt === undefined) {
      if (closeEvent) continue;
      break;
    }

    const year = new Date(startedAt).getFullYear();
    const ordinal = (ordinalByYear.get(year) ?? 0) + 1;
    ordinalByYear.set(year, ordinal);

    const members = new Set<string>();
    const cleared: string[] = [];
    const dropped: string[] = [];
    const versions: StackVersion[] = [];

    let patch = 0;
    let batchStart = -Infinity;
    let batchAdded: string[] = [];
    let batchRemoved: string[] = [];
    // Snapshot taken as the batch's LAST scope change lands, not when the batch
    // is flushed (which happens once the next one opens, by which time tasks
    // finished in between would have been subtracted). A version has to record
    // what you signed up for at that moment, or the history reads as though you
    // had planned less than you did.
    let batchMembers: string[] = [];
    const flushBatch = (at: number) => {
      if (batchAdded.length === 0 && batchRemoved.length === 0) return;
      versions.push({
        version: formatVersion(year, ordinal, patch),
        at,
        memberIds: batchMembers,
        addedIds: batchAdded,
        removedIds: batchRemoved,
      });
      patch++;
      batchAdded = [];
      batchRemoved = [];
    };

    for (const ev of legEvents) {
      const isScopeChange = ev.kind === 'push' || ev.kind === 'drop';
      if (isScopeChange && ev.at - batchStart > gapMs) {
        flushBatch(batchStart);
        batchStart = ev.at;
      }
      if (!ev.taskId) continue;
      switch (ev.kind) {
        case 'push':
          if (!members.has(ev.taskId)) {
            members.add(ev.taskId);
            batchAdded.push(ev.taskId);
            batchMembers = [...members];
          }
          break;
        case 'drop':
          if (members.delete(ev.taskId)) {
            dropped.push(ev.taskId);
            batchRemoved.push(ev.taskId);
            batchMembers = [...members];
            // Putting something down takes it out of the campaign whether or
            // not it was finished — it can't be listed as this leg's result
            // once it isn't in this leg.
            const wasCleared = cleared.indexOf(ev.taskId);
            if (wasCleared >= 0) cleared.splice(wasCleared, 1);
          }
          break;
        case 'pop':
          // Finishing something does NOT take it off the stack. It stays a
          // member, struck through, and the stack fills up with what you got
          // done — until nothing on it is unfinished, which is the moment closing
          // exists for. (2026-08-23: if finishing took it off, one out today and one in
          // tomorrow would mean a stack that is never clear: endless drudgery.)
          if (members.has(ev.taskId) && !cleared.includes(ev.taskId)) cleared.push(ev.taskId);
          break;
      }
    }
    flushBatch(batchStart === -Infinity ? startedAt : batchStart);

    // A leg with no scope change at all still needs one version to be named by.
    if (versions.length === 0) {
      versions.push({
        version: formatVersion(year, ordinal, 0),
        at: startedAt,
        memberIds: [...members],
        addedIds: [],
        removedIds: [],
      });
    }

    // The latest `name` event wins (there should only ever be one — renaming
    // patches it — but replay must not depend on that). It names the leg only
    // while it runs: once called, the `close` event is the sole source, so
    // clearing a closed leg's name can't resurrect the one it had mid-run.
    let nameEvent: StackEvent | undefined;
    for (const ev of legEvents) if (ev.kind === 'name') nameEvent = ev;
    const name = closeEvent ? closeEvent.name : nameEvent?.name;

    legs.push({
      version: versions[versions.length - 1]!.version,
      year,
      ordinal,
      startedAt,
      closedAt: closeEvent?.at,
      ...(name ? { name } : {}),
      ...(closeEvent ? { closeEventId: closeEvent.id } : {}),
      ...(!closeEvent && nameEvent ? { nameEventId: nameEvent.id } : {}),
      memberIds: [...members],
      clearedIds: cleared,
      droppedIds: dropped,
      versions,
      events: legEvents,
    });

  }

  return legs;
}

// ── Membership: a parent carries its whole subtree ─────────────────────────
//
// Picking a task up picks up everything under it — a task is not
// finished while its subtasks are not. So only the task the user actually pushed carries
// `stackedAt` (it is the MEMBER, the root of what was taken on); its
// descendants are on the stack by inheritance, never by their own flag.
//
// Keeping the flag on the member alone is what makes the arithmetic hold: the
// weight of a member is already the roll-up of its subtree, so a child that
// also carried a flag would be counted twice — once as itself and once inside
// its parent.

/**
 * The member a task belongs to: itself when it was the one pushed, otherwise
 * the nearest ancestor that was. `undefined` when the task is not on the stack
 * at all.
 */
export function stackMemberOf(
  taskId: string,
  isMember: (id: string) => boolean,
  index: TaskTreeIndex,
): string | undefined {
  let cur: string | undefined = taskId;
  const guard = new Set<string>();
  while (cur && !guard.has(cur)) {
    if (isMember(cur)) return cur;
    guard.add(cur);
    cur = index.parentOf.get(cur);
  }
  return undefined;
}

/** Every task on the stack: the members plus everything beneath them. What the
 *  graph lights up, and what "is this on the stack?" means anywhere outside the
 *  stack view's own member list. */
export function expandStackMembers(
  memberIds: Iterable<string>,
  index: TaskTreeIndex,
): Set<string> {
  const out = new Set<string>();
  for (const id of memberIds) {
    out.add(id);
    for (const d of descendantsOf(id, index)) out.add(d);
  }
  return out;
}

/** The leg still running, if any. */
export function currentLeg(legs: StackLeg[]): StackLeg | undefined {
  const last = legs[legs.length - 1];
  return last && last.closedAt === undefined ? last : undefined;
}

// ── Weight ──────────────────────────────────────────────────────────────────

/**
 * Rolled-up per-task numbers for one metric: a task's own value PLUS every
 * descendant's. This is the app's standing rule for both estimate and actual —
 * see the Estimate/Actual columns in `TaskTableView` and the detail panel, which
 * have always worked this way.
 *
 * The stack has to obey it too, and the reason is the user's: **picking a parent
 * up means committing to its subtree** — you haven't finished the parent until
 * its children are done, so neither its weight nor its progress may ignore them.
 */
export function rolledUpMinutes(
  ownByTask: Map<string, number>,
  index: TaskTreeIndex,
  taskId: string,
): number {
  return rollupSum(taskId, ownByTask, index);
}

export interface StackWeight {
  /** Σ estimate over the members, imputed values included. Finished members
   *  stay in this number: it's the scope you signed up for, not the arrears. */
  totalMin: number;
  /** Σ max(0, estimate − time already spent) over the members that are still
   *  UNFINISHED — what's actually left to carry. A finished member weighs
   *  nothing no matter how its hours came out against its estimate. */
  remainingMin: number;
  /** The per-task number used for members that have no estimate of their own. */
  imputedMin: number;
  /** Members whose estimate was imputed, so the UI can say so out loud. */
  imputedIds: string[];
}

/**
 * How heavy the stack is.
 *
 * `estimateOf` / `spentMinOf` are expected to be ROLLED UP (own + descendants) —
 * see `rolledUpMinutes`. A member with no estimate anywhere in its subtree is
 * filled in with **the average of the members that do have one** (the user's
 * rule), falling back to `fallbackMin` when not a single member is estimated.
 * That imputed number is for display and projection ONLY — it is never written
 * to the task, because a guessed estimate landing in `EstimateRecord` would
 * poison the estimate calibration that C2/X4 depend on.
 */
export function computeStackWeight(
  memberIds: string[],
  estimateOf: (taskId: string) => number | undefined,
  spentMinOf: (taskId: string) => number,
  fallbackMin: number,
  /** Which members are already done. Finishing something doesn't take it off
   *  the stack (see `deriveLegs`), so the weight is what tells the difference:
   *  a cleared member keeps its place in the scope and drops out of the load.
   *  Omit and nothing is treated as finished. */
  isCleared?: (taskId: string) => boolean,
): StackWeight {
  const known = memberIds.map(estimateOf).filter((m): m is number => !!m && m > 0);
  const imputedMin =
    known.length > 0 ? known.reduce((a, b) => a + b, 0) / known.length : fallbackMin;

  let totalMin = 0;
  let remainingMin = 0;
  const imputedIds: string[] = [];
  for (const id of memberIds) {
    const own = estimateOf(id);
    const est = own && own > 0 ? own : (imputedIds.push(id), imputedMin);
    totalMin += est;
    if (!isCleared?.(id)) remainingMin += Math.max(0, est - spentMinOf(id));
  }
  return { totalMin, remainingMin, imputedMin, imputedIds };
}

/**
 * How many days this much work is expected to take.
 *
 * Divided by a deliberately un-heroic `dailyHours` (the record's, or the user's own): odd jobs will land on the days ahead, and a
 * projection that assumes a perfect day is a projection that is always wrong in
 * the same direction.
 */
export function projectDays(remainingMin: number, dailyHours: number): number {
  if (dailyHours <= 0) return 0;
  return remainingMin / (dailyHours * 60);
}

/** Projected finish, from `remainingMin` at `fromMs`. A day's worth is counted
 *  from the start of the day it is asked on, as the Today page does
 *  (`outlook`, lib/blueprint.ts), so that both name the same date. */
export function projectFinishAt(
  remainingMin: number,
  dailyHours: number,
  fromMs: number,
  startHour = 0,
): number {
  const start = fromDayKey(planDayOf(fromMs, startHour));
  return Math.max(fromMs, start + projectDays(remainingMin, dailyHours) * 86_400_000 - 1);
}

// ── Burn-down ───────────────────────────────────────────────────────────────

export interface BurndownPoint {
  at: number;
  /** Weight left on the stack at this moment. */
  remainingMin: number;
  /** Set when this point is also an event — the milestone markers on the
   *  curve. `pop` points carry the task that was finished. */
  event?: StackEvent;
}

/**
 * Own (not rolled-up) minutes spent per task at or before `until`.
 *
 * Exported because the version strip asks the same historical question the
 * curve does — "what was still on my back the moment I signed this version?" —
 * and both have to answer it the same way, or the list and the chart would
 * disagree about the same instant. Roll up per member with `rollupSum` before
 * feeding `computeStackWeight`.
 */
export function spentUpTo(blocks: TimeBlock[], until: number, nowMs: number): Map<string, number> {
  const out = new Map<string, number>();
  for (const b of blocks) {
    if (b.startedAt > until) continue;
    const end = Math.min(b.endedAt ?? nowMs, until);
    if (end <= b.startedAt) continue;
    out.set(b.taskId, (out.get(b.taskId) ?? 0) + (end - b.startedAt) / 60_000);
  }
  return out;
}

/**
 * The leg's weight over time — the curve the whole view is built around.
 *
 * Sampled at every event plus every day boundary plus "now", so it both falls
 * continuously as hours go in and steps down sharply at each finished task. The
 * steps are the milestones; the shape is the campaign.
 *
 * Estimates come from `ownEstimatesOverride` when the caller supplies one, and
 * from the tasks' current values otherwise. A leg still RUNNING wants the
 * current values — re-estimating something you're carrying should redraw the
 * curve with what you now believe. A leg that has been closed wants the values
 * it had at `closedAt`, replayed out of the estimate log
 * (`lib/estimateHistory`), because a finished campaign is a record and a record
 * that moves overnight is not one (2026-09-01). The first cut read
 * current values in both cases, which is why a closed leg's weight drifted.
 *
 * Both estimate and time-spent are ROLLED UP over each member's subtree, so a
 * parent's hours include the work done on its children — the same rule the
 * table and the detail panel have always followed.
 */
export function buildBurndown(
  leg: StackLeg,
  tasks: Map<string, Task>,
  blocks: TimeBlock[],
  nowMs: number,
  fallbackMin: number,
  index: TaskTreeIndex,
  /** Own (not rolled-up) estimates to draw with. Omit for the live values. */
  ownEstimatesOverride?: Map<string, number>,
): BurndownPoint[] {
  const endMs = leg.closedAt ?? nowMs;
  const ownEstimates = ownEstimatesOverride ?? new Map<string, number>();
  if (ownEstimatesOverride === undefined) {
    for (const task of tasks.values()) {
      if (task.estimateMinutes !== undefined) ownEstimates.set(task.id, task.estimateMinutes);
    }
  }
  const estimateOf = (id: string) => {
    const rolled = rollupSum(id, ownEstimates, index);
    return rolled > 0 ? rolled : undefined;
  };

  // Sample times: leg start, every event, every midnight in between, and the end.
  const stamps = new Set<number>([leg.startedAt, endMs]);
  for (const ev of leg.events) stamps.add(ev.at);
  // Real midnights, stepped by calendar day — `+= 24 h` drifts off midnight
  // after a DST switch (docs/views/principles.md V4).
  const firstMidnight = new Date(leg.startedAt);
  firstMidnight.setHours(24, 0, 0, 0);
  for (let t = firstMidnight.getTime(); t < endMs; t = addDays(t, 1).getTime()) stamps.add(t);

  const eventAt = new Map<number, StackEvent>();
  for (const ev of leg.events) if (ev.kind === 'pop' || ev.kind === 'drop') eventAt.set(ev.at, ev);

  const ordered = [...stamps].sort((a, b) => a - b);
  const out: BurndownPoint[] = [];
  for (const at of ordered) {
    // Members as of `at`: replay this leg's events up to that moment. A `pop`
    // no longer removes anything — finishing keeps a task on the stack — so it
    // is recorded separately and the weight is what drops to zero. That is what
    // still puts a STEP in the curve at every finish.
    const members = new Set<string>();
    const clearedBy = new Set<string>();
    for (const ev of leg.events) {
      if (ev.at > at || !ev.taskId) continue;
      if (ev.kind === 'push') members.add(ev.taskId);
      else if (ev.kind === 'pop') clearedBy.add(ev.taskId);
      else {
        members.delete(ev.taskId);
        clearedBy.delete(ev.taskId);
      }
    }
    const spent = spentUpTo(blocks, at, nowMs);
    const ids = [...members];
    const w = computeStackWeight(
      ids,
      estimateOf,
      (id) => rollupSum(id, spent, index),
      fallbackMin,
      (id) => clearedBy.has(id),
    );
    out.push({ at, remainingMin: w.remainingMin, event: eventAt.get(at) });
  }
  return out;
}

/**
 * When each task was itself on the stack (docs/views/stack.md S9). Finishing
 * one leaves it there (S2.2): only taking it off, or the end of the leg, ends
 * it. A leg's last day counts whole: the hours that brought it to its end were
 * spent on it.
 */
export function memberSpans(events: readonly StackEvent[]): Map<string, { from: number; to: number }[]> {
  const spans = new Map<string, { from: number; to: number }[]>();
  const open = new Map<string, number>();
  const end = (id: string, to: number) => {
    const from = open.get(id);
    if (from === undefined) return;
    spans.set(id, [...(spans.get(id) ?? []), { from, to }]);
    open.delete(id);
  };
  for (const e of [...events].sort((a, b) => a.at - b.at)) {
    if (e.kind === 'close') for (const id of [...open.keys()]) end(id, addDays(startOfDay(e.at), 1).getTime());
    else if (e.kind === 'drop' && e.taskId) end(e.taskId, e.at);
    else if (e.kind === 'push' && e.taskId && !open.has(e.taskId)) open.set(e.taskId, e.at);
  }
  for (const id of [...open.keys()]) end(id, Infinity);
  return spans;
}
