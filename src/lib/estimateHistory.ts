import type { EstimateRecord, Task } from '@/types/domain';

/**
 * "What did I think this weighed back then?"
 *
 * A closed campaign has to read the same forever (2026-09-01): whenever it is
 * opened, it shows how far things stood when it was called. Re-estimating a
 * task last night must not move the weight of a campaign that ended last week, and finishing a
 * leftover today must not make that campaign look like it finished it.
 *
 * **Nothing is snapshotted to make that true.** The estimate already has a
 * timestamped history — `EstimateRecord`, one row per change — so the frozen
 * number is a REPLAY of that history up to `closedAt`, exactly the way legs,
 * versions and the burn-down are replays of the stack event stream (S4). A
 * stored per-leg snapshot would be the one thing that could go stale, and it
 * would cost storage that the log already spends.
 *
 * The two other ingredients need no help at all: hours come from `TimeBlock`s,
 * which carry their own start/end, and "was this finished by then?" is the
 * leg's own `clearedIds`, which is sliced at closing by construction.
 */

/** Every task's estimate records, oldest-first. Built once, asked many times. */
export type EstimateHistory = Map<string, EstimateRecord[]>;

export function buildEstimateHistory(records: EstimateRecord[]): EstimateHistory {
  const out: EstimateHistory = new Map();
  for (const rec of records) {
    const list = out.get(rec.taskId);
    if (list) list.push(rec);
    else out.set(rec.taskId, [rec]);
  }
  for (const list of out.values()) list.sort((a, b) => a.createdAt - b.createdAt);
  return out;
}

/**
 * The estimate a task carried at `at`, in minutes; `undefined` when it had none.
 *
 * Three cases, and the third is the one that needs saying out loud:
 *
 *  1. **A record at or before `at`** — the last one wins. `0` is a real answer:
 *     it means the estimate was CLEARED at that point, so the task genuinely had
 *     none. (See `store.recordEstimate`.)
 *  2. **No records at all** — the task has never had its estimate changed since
 *     whatever it was created with, so today's value IS the historical one.
 *     Falling back to it keeps old campaigns intact for every task that predates
 *     the estimate log, which is most of them.
 *  3. **Records exist, but all of them are AFTER `at`** — the estimate was first
 *     written after this moment, so at this moment the task had none. Falling
 *     back to today's value here would be the bug this whole module exists to
 *     prevent: a number invented last night leaking backwards into a campaign
 *     that closed before it was typed.
 */
export function estimateAsOf(
  history: EstimateHistory,
  task: Task,
  at: number,
): number | undefined {
  const list = history.get(task.id);
  if (list === undefined || list.length === 0) return task.estimateMinutes;
  // Records are few per task (an estimate is re-typed a handful of times at
  // most), so a backwards scan beats the ceremony of a binary search.
  for (let i = list.length - 1; i >= 0; i--) {
    const rec = list[i]!;
    if (rec.createdAt > at) continue;
    return rec.estimateMinutes > 0 ? rec.estimateMinutes : undefined;
  }
  return undefined;
}

/**
 * Own (not rolled-up) estimates for every task as they stood at `at` — the same
 * shape the live path builds from `task.estimateMinutes`, so callers can swap
 * one for the other and roll up with `rollupSum` either way.
 */
export function ownEstimatesAsOf(
  history: EstimateHistory,
  tasks: Task[],
  at: number,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const task of tasks) {
    const min = estimateAsOf(history, task, at);
    if (min !== undefined) out.set(task.id, min);
  }
  return out;
}
