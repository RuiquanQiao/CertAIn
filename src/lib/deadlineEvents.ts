/**
 * "A deadline just moved" — fired by the store every time a `DelayRecord` is
 * written, which is every deadline move anywhere in the app (detail panel,
 * table, swimlane, calendar, the agent's accepted proposals).
 *
 * The cascade offer (docs/ai-agent.md C5, `components/agent/CascadeOffer.tsx`)
 * listens here: once a burst of moves settles, it works out which tasks after
 * them would now be late and offers to push the whole chain at once, so the
 * user never moves a row of tasks by hand.
 *
 * `suppressDeadlineEvents` mutes it while a change set that already contains
 * its own cascade is being applied — otherwise accepting the agent's chain
 * would immediately offer the same chain again.
 */

type Listener = (taskId: string) => void;

const listeners = new Set<Listener>();
let muted = 0;

export function onDeadlineMoved(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function notifyDeadlineMoved(taskId: string): void {
  if (muted > 0) return;
  for (const fn of listeners) fn(taskId);
}

export async function suppressDeadlineEvents<T>(fn: () => Promise<T>): Promise<T> {
  muted++;
  try {
    return await fn();
  } finally {
    muted--;
  }
}
