import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { store } from '@/db';
import { isTerminalStatus, type StackEvent, type Task } from '@/types/domain';
import { descendantsOf, type TaskTreeIndex } from '@/lib/taskTree';
import {
  currentLeg as pickCurrentLeg,
  deriveLegs,
  expandStackMembers,
  stackMemberOf,
  type StackLeg,
} from '@/lib/stack';

export interface UseStackResult {
  /** The whole stream, oldest-first. */
  events: StackEvent[];
  /** Every leg ever, oldest-first (see `lib/stack.ts`). */
  legs: StackLeg[];
  /** The leg still running, if one is. */
  leg: StackLeg | undefined;
  /** The MEMBERS — the tasks actually pushed, per the leg replay. */
  stackedIds: Set<string>;
  /** Everything on the stack: the members plus every descendant they carry.
   *  This is what "is this task on the stack?" means outside the member list. */
  onStackIds: Set<string>;
  /** The member a task belongs to (itself, or the ancestor that was pushed);
   *  `undefined` when it isn't on the stack at all. */
  memberOf: (taskId: string) => string | undefined;
  loading: boolean;
  /** Pick a task up, along with everything under it. A no-op if it's already on
   *  the stack — including via an ancestor. */
  push: (taskId: string) => Promise<void>;
  /** Put a MEMBER back down, and its subtree with it. A no-op on a task that is
   *  on the stack only because an ancestor is. */
  drop: (taskId: string) => Promise<void>;
  /** closing — declare this leg over and empty the stack. Asks for nothing: the
   *  name, if the leg has one, was given along the way and is carried onto the
   *  `close` event as-is. */
  close: () => Promise<void>;
  /** Name or rename a leg, running or closed (V1: a name is never a one-shot).
   *  A running leg's name lives on its `name` event (patched if there is one,
   *  appended otherwise); a closed leg's on its `close` event. An empty name
   *  leaves the leg unnamed. */
  rename: (leg: StackLeg, name: string) => Promise<void>;
  refresh: () => Promise<void>;
}

/**
 * The stack's state, and the four things that can change it.
 *
 * Membership is written in two places at once and that is deliberate:
 * `Task.stackedAt` is the CURRENT state (so every view can ask a task whether
 * it's on the stack without replaying anything), while the `StackEvent` stream
 * is the HISTORY (so legs, versions and the burn-down are always a replay and
 * can never hold a stale total). The reconcile effect below keeps the two
 * honest.
 *
 * @param tasks     the app's live task list — drives the auto-`pop` reconcile
 * @param onTasksChanged  refresh callback for the task list after a write
 */
export function useStack(
  tasks: Task[],
  index: TaskTreeIndex,
  onTasksChanged: () => Promise<void>,
  versionGapMs: number,
): UseStackResult {
  const [events, setEvents] = useState<StackEvent[]>([]);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    setEvents(await store.listStackEvents());
    setLoading(false);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const legs = useMemo(() => deriveLegs(events, versionGapMs), [events, versionGapMs]);
  const leg = useMemo(() => pickCurrentLeg(legs), [legs]);
  const stackedIds = useMemo(() => new Set(leg?.memberIds ?? []), [leg]);
  const onStackIds = useMemo(() => expandStackMembers(stackedIds, index), [stackedIds, index]);
  const memberOf = useMemo(
    () => (taskId: string) => stackMemberOf(taskId, (id) => stackedIds.has(id), index),
    [stackedIds, index],
  );

  /**
   * Pick a task up — along with everything under it.
   *
   * Already on the stack via an ancestor → nothing to do, it's in.
   * Any descendant that was its own member gets put down first: it hasn't left
   * the campaign, it has been absorbed into this one, and leaving its flag set
   * would list it twice and count its hours twice (a member's weight already
   * rolls up its subtree).
   */
  const push = useCallback(
    async (taskId: string) => {
      const task = tasks.find((t) => t.id === taskId);
      if (!task) return;
      const isMember = (id: string) => tasks.find((x) => x.id === id)?.stackedAt !== undefined;
      if (stackMemberOf(taskId, isMember, index) !== undefined) return;
      const at = Date.now();
      for (const childId of descendantsOf(taskId, index)) {
        if (!isMember(childId)) continue;
        await store.updateTask(childId, { stackedAt: undefined });
        await store.appendStackEvent('drop', childId, at);
      }
      await store.updateTask(taskId, { stackedAt: at });
      await store.appendStackEvent('push', taskId, at);
      await Promise.all([refresh(), onTasksChanged()]);
    },
    [tasks, index, refresh, onTasksChanged],
  );

  /** Put a task down — and everything under it with it: when a parent leaves the
   *  stack, its subtasks leave too. Only a MEMBER can be put down; a task that is on the stack
   *  because an ancestor is holds no flag of its own, and popping it out from
   *  under that ancestor isn't a thing this model can express. */
  const drop = useCallback(
    async (taskId: string) => {
      const task = tasks.find((t) => t.id === taskId);
      if (!task || task.stackedAt === undefined) return;
      const at = Date.now();
      await store.updateTask(taskId, { stackedAt: undefined });
      await store.appendStackEvent('drop', taskId, at);
      // Defensive: a descendant should never hold a flag while its ancestor
      // does, but repaired data or an older build could leave one behind.
      for (const childId of descendantsOf(taskId, index)) {
        if (tasks.find((x) => x.id === childId)?.stackedAt === undefined) continue;
        await store.updateTask(childId, { stackedAt: undefined });
        await store.appendStackEvent('drop', childId, at);
      }
      await Promise.all([refresh(), onTasksChanged()]);
    },
    [tasks, index, refresh, onTasksChanged],
  );

  /**
   * closing — one press: this campaign ends and the stack is empty afterwards.
   *
   * **Everything comes off, whatever its status** (2026-08-24). Getting
   * six weeks of revision to 80% each is exactly the kind of stretch worth
   * calling over: none of it is `done`, all of it is a relief, and dragging the
   * remainder into the next campaign would make the relief a lie. Nothing is
   * carried — the next campaign is one you pick up on purpose.
   *
   * **No status is written here.** A task at 80% leaves the stack exactly as
   * unfinished as it was; closing ends a campaign, it doesn't finish tasks.
   *
   * Never automatic: this only ever runs from the button the user pressed.
   *
   * The leg's running name is copied onto the `close` event: from here on that
   * is the only place a closed leg's name is read from (see `deriveLegs`).
   */
  const close = useCallback(async () => {
    for (const id of leg?.memberIds ?? []) {
      await store.updateTask(id, { stackedAt: undefined });
    }
    await store.appendStackEvent('close', undefined, undefined, leg?.name);
    await Promise.all([refresh(), onTasksChanged()]);
  }, [leg, refresh, onTasksChanged]);

  const rename = useCallback(
    async (target: StackLeg, name: string) => {
      if (target.closeEventId) await store.updateStackEvent(target.closeEventId, { name });
      else if (target.nameEventId) await store.updateStackEvent(target.nameEventId, { name });
      else {
        const trimmed = name.trim();
        if (!trimmed) return;
        await store.appendStackEvent('name', undefined, undefined, trimmed);
      }
      await refresh();
    },
    [refresh],
  );

  // ── Reconcile: finishing a member records a CLEAR, it does not unstack ────
  //
  // **Finishing something never takes it off the stack.** It stays a member,
  // struck through, and the stack fills up with what this campaign got done —
  // until nothing on it is unfinished, which is the moment closing exists for.
  // (2026-08-23: the old auto-pop meant the stack was never clear, one out today and
  // one in tomorrow, endless drudgery. It turned the stack
  // into a leaking to-do queue you could never stand back and look at.)
  //
  // A task can reach a terminal status from anywhere — the table, the graph,
  // the detail panel, the timer, an agent change set — so the `pop` is recorded
  // here, from the task list, rather than at any one of those call sites.
  //
  // It runs both ways: un-finishing a task (a mistake, or rework) **revokes**
  // the clear by deleting that event. The record follows the fact.
  //
  // Nothing in here ever ends a leg. There is no automatic closing, at all.
  const busy = useRef(false);
  useEffect(() => {
    if (loading || busy.current) return;
    const clearedNow = new Set(leg?.clearedIds ?? []);
    const memberNow = new Set(leg?.memberIds ?? []);
    // Done, on the stack, not yet recorded as cleared → record it.
    const toClear = tasks.filter(
      (t) =>
        t.stackedAt !== undefined &&
        isTerminalStatus(t.status) &&
        memberNow.has(t.id) &&
        !clearedNow.has(t.id),
    );
    // Recorded as cleared but no longer terminal → the clear is revoked.
    const toRevoke = tasks.filter((t) => clearedNow.has(t.id) && !isTerminalStatus(t.status));
    if (toClear.length === 0 && toRevoke.length === 0) return;
    busy.current = true;
    void (async () => {
      try {
        for (const t of toClear) {
          // Stamp the clear at the moment the task was completed when we know
          // it, so a task finished yesterday steps the burn-down down yesterday
          // rather than whenever the app happened to next be opened.
          await store.appendStackEvent('pop', t.id, t.completedAt ?? Date.now());
        }
        for (const t of toRevoke) {
          // Delete rather than log an "un-pop": the stream is replayed from
          // scratch every time, so removing the event removes the milestone,
          // the step in the curve and the strike-through in one go — which is
          // what "it was never actually done" should look like.
          for (const ev of events) {
            if (ev.kind === 'pop' && ev.taskId === t.id) await store.deleteStackEvent(ev.id);
          }
        }
        await Promise.all([refresh(), onTasksChanged()]);
      } finally {
        busy.current = false;
      }
    })();
  }, [tasks, events, leg, loading, refresh, onTasksChanged]);

  return {
    events,
    legs,
    leg,
    stackedIds,
    onStackIds,
    memberOf,
    loading,
    push,
    drop,
    close,
    rename,
    refresh,
  };
}
