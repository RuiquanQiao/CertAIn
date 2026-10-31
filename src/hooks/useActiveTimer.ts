import { useCallback, useEffect, useRef, useState } from 'react';
import { store } from '@/db';
import type { TimeBlock } from '@/types/domain';
import { STATUS_DOING, STATUS_ONHOLD, STATUS_TODO } from '@/types/domain';
import type { TimerPrefs } from '@/types/prefs';
import { SESSION_GAP_MS } from '@/lib/sessions';

export interface ActiveTimerState {
  block: TimeBlock;
  /** Wall-clock ms when this session should auto-end (undefined for stopwatch). */
  targetEndAt?: number;
  /** Start of the current continuous desk-session — the first block's start in
   *  the unbroken run of blocks up to `block`. Switching tasks without a Stop
   *  keeps this fixed (a "lap"); a fresh start after a Stop resets it. Drives
   *  the session-mode total (`now − sessionStartedAt`). */
  sessionStartedAt: number;
}

/** Re-exported (imported above for local use) from the shared session helper so
 *  this hook and the Time Blocks view agree on what "continuous session" means. */
export { SESSION_GAP_MS };

/**
 * Reconstruct the current session's start after a reload: walk backwards from
 * `anchorStartedAt` (the resumed open block's start) through closed blocks that
 * chain into it with no real gap (< SESSION_GAP_MS between one's end and the
 * next's start). Returns the earliest contiguous block's start — i.e. when the
 * user first sat down this session. Pure + exported for testing.
 */
export function sessionStartFromBlocks(blocks: TimeBlock[], anchorStartedAt: number): number {
  const closed = blocks
    .filter((b): b is TimeBlock & { endedAt: number } => b.endedAt !== undefined)
    .sort((x, y) => x.startedAt - y.startedAt);
  let start = anchorStartedAt;
  for (let i = closed.length - 1; i >= 0; i--) {
    const prev = closed[i]!;
    if (prev.endedAt <= start && start - prev.endedAt < SESSION_GAP_MS) {
      start = prev.startedAt;
    }
  }
  return start;
}

export interface UseActiveTimerResult {
  active: ActiveTimerState | null;
  /** Start a new session for taskId. Auto-stops any existing session first. */
  start: (taskId: string) => Promise<void>;
  /** Stop the current session (no-op if none). */
  stop: () => Promise<void>;
  /** Are we still loading the on-mount lookup? */
  loading: boolean;
}

/**
 * Manages the single currently-running TimeBlock across the whole app.
 * Resumes on reload by querying the store for an unfinished block.
 *
 * `prefs` controls pomodoro behavior. When `prefs.mode === 'pomodoro'`, a
 * `targetEndAt` is computed at start time and the session auto-stops when
 * the countdown elapses, invoking `onPomodoroDone` for any side effect
 * (sound, notification, …).
 */
export function useActiveTimer(
  prefs: TimerPrefs,
  onPomodoroDone?: () => void,
  onMutation?: () => void,
): UseActiveTimerResult {
  const [active, setActive] = useState<ActiveTimerState | null>(null);
  const [loading, setLoading] = useState(true);
  const onPomDoneRef = useRef(onPomodoroDone);
  onPomDoneRef.current = onPomodoroDone;
  const onMutationRef = useRef(onMutation);
  onMutationRef.current = onMutation;

  // On mount, find any in-progress block and adopt it.
  // If multiple open blocks exist (legacy bug or rapid clicking before useActiveTimer
  // landed), keep the most recent one as active and close the rest as zero-duration
  // so they vanish from visualizations without losing the audit record.
  useEffect(() => {
    let alive = true;
    (async () => {
      const all = await store.listTimeBlocks();
      if (!alive) return;
      const open = all
        .filter((b) => b.endedAt === undefined)
        .sort((a, b) => b.startedAt - a.startedAt);

      // Cleanup orphans (all but the most recent)
      if (open.length > 1) {
        await Promise.all(
          open.slice(1).map((orphan) => store.stopTimeBlock(orphan.id, orphan.startedAt)),
        );
      }

      const a = open[0];
      if (a) {
        const targetEndAt =
          prefs.mode === 'pomodoro'
            ? a.startedAt + prefs.pomodoroMinutes * 60_000
            : undefined;
        // Rebuild the session start after a reload from the contiguous chain.
        const sessionStartedAt = sessionStartFromBlocks(all, a.startedAt);
        setActive({ block: a, targetEndAt, sessionStartedAt });
      }
      setLoading(false);
    })();
    return () => {
      alive = false;
    };
    // intentionally only on mount — prefs are captured as a snapshot
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const start = useCallback(
    async (taskId: string) => {
      // Auto-stop existing session first so the user can "switch tasks"
      if (active) {
        await store.stopTimeBlock(active.block.id);
      }
      // Starting to work on a not-started ('todo') or parked ('onhold') task
      // implicitly transitions it back to 'doing'.
      const task = await store.getTask(taskId);
      if (task && (task.status === STATUS_TODO || task.status === STATUS_ONHOLD)) {
        await store.updateTask(taskId, { status: STATUS_DOING });
      }
      const block = await store.startTimeBlock(taskId);
      const targetEndAt =
        prefs.mode === 'pomodoro'
          ? block.startedAt + prefs.pomodoroMinutes * 60_000
          : undefined;
      // Switching from a running task (there was an `active`) continues the same
      // desk-session — a "lap"; starting cold begins a fresh session here.
      const sessionStartedAt = active ? active.sessionStartedAt : block.startedAt;
      setActive({ block, targetEndAt, sessionStartedAt });
      onMutationRef.current?.();
    },
    [active, prefs.mode, prefs.pomodoroMinutes],
  );

  const stop = useCallback(async () => {
    if (!active) return;
    await store.stopTimeBlock(active.block.id);
    setActive(null);
    onMutationRef.current?.();
  }, [active]);

  // Auto-stop when pomodoro countdown reaches zero
  useEffect(() => {
    if (!active?.targetEndAt) return;
    const remainder = active.targetEndAt - Date.now();
    if (remainder <= 0) {
      void (async () => {
        await stop();
        onPomDoneRef.current?.();
      })();
      return;
    }
    const t = setTimeout(() => {
      void (async () => {
        await stop();
        onPomDoneRef.current?.();
      })();
    }, remainder);
    return () => clearTimeout(t);
  }, [active?.targetEndAt, active?.block.id, stop]);

  return { active, start, stop, loading };
}
