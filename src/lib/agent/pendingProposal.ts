import { useSyncExternalStore } from 'react';
import type { ChatMessage } from '@/lib/ai/provider';
import { applyChangeSetWithUndo, opRefs, topLevelCreated, type ChangeOp } from './changeset';
import { store } from '@/db';
import { leftOut } from './approval';
import { onChatsChanged, patchMessage, theMessages } from './chats';

/**
 * The agent's proposal that is still waiting for the user, in the
 * conversation — shared between the chat (where it was made) and the relation
 * graph (where it is reviewed in place, as ghost nodes; docs/ai-agent.md
 * 6.4). Read from the conversation itself (chats.ts), so deciding in one
 * place is seen in the other.
 */

/** A `focusRequest.taskId` that means "centre the graph on the pending
 *  proposal" rather than on a task. */
export const PROPOSAL_FOCUS_ID = '__agentProposal__';

export interface PendingProposal {
  /** `at` of the assistant message carrying the ops — its identity. */
  at: number;
  ops: ChangeOp[];
}

/** The newest assistant message whose ops nobody has decided on yet. */
export function findPending(messages: ChatMessage[]): PendingProposal | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role !== 'assistant' || !m.ops?.length || m.at === undefined) continue;
    return m.opsStatus == null ? { at: m.at, ops: m.ops } : null;
  }
  return null;
}

let current: PendingProposal | null = null;
/** The same object for as long as it is the same proposal. */
function snapshot(): PendingProposal | null {
  const next = findPending(theMessages());
  if (next?.at !== current?.at || next?.ops !== current?.ops) current = next;
  return current;
}
export function usePendingProposal(): PendingProposal | null {
  return useSyncExternalStore(onChatsChanged, snapshot);
}

/** Accept (only `chosen`, default all) or reject the pending proposal from
 *  outside the chat, and record the decision on its message. */
export async function decidePending(status: 'accepted' | 'rejected', chosen?: ChangeOp[]): Promise<string[]> {
  const p = snapshot();
  if (!p) return [];
  const mark = (patch: Partial<ChatMessage>) => {
    const idx = theMessages().findIndex((m) => m.role === 'assistant' && m.at === p.at);
    if (idx >= 0) patchMessage(idx, patch);
  };
  if (status === 'rejected') {
    mark({ opsStatus: status });
    return [];
  }
  const ops = chosen ?? p.ops;
  const { idMap, undo } = await applyChangeSetWithUndo(ops);
  const createdIds = topLevelCreated(ops, idMap);
  const left = leftOut(p.ops, ops, await store.listTasks());
  mark({ opsStatus: status, ...(left.length ? { left } : {}), ...(createdIds.length ? { createdIds } : {}), ...(undo.length ? { undo } : {}) });
  return createdIds;
}

/**
 * Leaving an op out must take everything that only makes sense with it: a
 * skipped `createTask` drags along the tasks created under it and every link
 * or update that points at it — otherwise applying the rest would wire
 * relations to a task that was never made. Returns the closed set of indices.
 */
export function closeOverDependents(ops: ChangeOp[], skipped: ReadonlySet<number>): Set<number> {
  const out = new Set(skipped);
  let grew = true;
  while (grew) {
    grew = false;
    const gone = new Set<string>();
    for (const i of out) {
      const op = ops[i];
      if (op?.kind === 'createTask') gone.add(op.tempId);
    }
    ops.forEach((op, i) => {
      if (out.has(i)) return;
      if (opRefs(op).some((r) => gone.has(r))) {
        out.add(i);
        grew = true;
      }
    });
  }
  return out;
}

/**
 * Flip op `i` in or out of the user's skip set, keeping dependents coherent:
 * leaving a task out leaves out what hangs off it (`closeOverDependents`);
 * putting back an op that was only out because its parent task was left out
 * puts that parent (and its parent…) back too. Shared by the review card and
 * the graph's ghost layer so a click means the same thing in both.
 */
export function toggleSkip(ops: ChangeOp[], skip: ReadonlySet<number>, i: number): Set<number> {
  const next = new Set(skip);
  if (next.has(i)) {
    next.delete(i);
    return next;
  }
  if (!closeOverDependents(ops, next).has(i)) {
    next.add(i);
    return next;
  }
  const seen = new Set<number>();
  const revive = (j: number) => {
    if (seen.has(j)) return;
    seen.add(j);
    for (const ref of opRefs(ops[j]!)) {
      const k = ops.findIndex((o) => o.kind === 'createTask' && o.tempId === ref);
      if (k >= 0) {
        next.delete(k);
        revive(k);
      }
    }
  };
  revive(i);
  return next;
}
