import { useSyncExternalStore } from 'react';
import { store } from '@/db';
import type { ChatMessage } from '@/lib/ai/provider';
import { applyChangeSetWithUndo, opRefs, topLevelCreated, type ChangeOp, type UndoStep } from './changeset';

/**
 * The agent's proposal that is still waiting for the user — shared between
 * the chat (where it was made) and the relation graph (where it is reviewed
 * in place, as ghost nodes; docs/ai-agent.md 4.3.1).
 *
 * Why a module and not the chat's own state: the usual path is "chat in the
 * full-screen agent view → open the graph", and the agent view is unmounted by
 * then. So the pending proposal, and accepting / rejecting it, must work with
 * no chat on screen. The transcript in IndexedDB stays the single source of
 * truth: deciding here writes `opsStatus` onto that message, and a mounted
 * chat is told so it updates its own copy (`onPendingDecided`).
 */

/** A `focusRequest.taskId` that means "centre the graph on the pending
 *  proposal" rather than on a task. */
export const PROPOSAL_FOCUS_ID = '__agentProposal__';

/** Same key the chat persists its transcript under. */
export const CHAT_KEY = 'certain.agentChat.v1';
/** The chat's rolling summary of messages that scrolled out of its window. */
export const SUMMARY_KEY = 'certain.agentSummary.v1';

export interface PendingProposal {
  /** `at` of the assistant message carrying the ops — its identity. */
  at: number;
  ops: ChangeOp[];
}

let current: PendingProposal | null = null;

/**
 * In-memory copy of the stored transcript + summary. The agent view is
 * unmounted whenever you leave it (App.tsx), and reading IndexedDB on every
 * mount meant each visit first painted the empty "no conversation" screen,
 * then the history a fraction of a second later. With this copy the view
 * starts from the full history on its very first frame. Filled at start-up
 * (`loadPendingFromStore`) and kept in step with every write — the chat's
 * saves (`publishPending`, `cacheSummary`) and decisions made on the graph.
 * null until the first read finishes.
 */
let transcript: ChatMessage[] | null = null;
let summary: { summary: string; count: number } | null = null;

export function cachedChat(): { messages: ChatMessage[]; summary: { summary: string; count: number } | null } | null {
  return transcript ? { messages: transcript, summary } : null;
}

export function cacheSummary(s: string, count: number): void {
  summary = { summary: s, count };
}
const listeners = new Set<() => void>();
const decided = new Set<
  (at: number, status: 'accepted' | 'rejected', createdIds?: string[], undo?: UndoStep[]) => void
>();

function emit() {
  for (const l of listeners) l();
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

/** Called by the chat whenever its transcript changes, and once at start-up
 *  from the stored transcript. */
export function publishPending(messages: ChatMessage[]): void {
  transcript = messages;
  const next = findPending(messages);
  if (next?.at === current?.at && next?.ops === current?.ops) return;
  current = next;
  emit();
}

export async function loadPendingFromStore(): Promise<void> {
  try {
    const sum = await store.getKV<{ summary?: unknown; count?: unknown }>(SUMMARY_KEY);
    if (sum && typeof sum.summary === 'string') {
      summary = { summary: sum.summary, count: typeof sum.count === 'number' ? Math.max(0, sum.count) : 0 };
    }
    const stored = await store.getKV<ChatMessage[]>(CHAT_KEY);
    // Nothing stored: leave the cache empty so the chat still runs its own
    // first load (which also migrates a transcript left in localStorage).
    if (Array.isArray(stored) && !transcript) publishPending(stored);
  } catch {
    /* no transcript yet — nothing pending */
  }
}

export function usePendingProposal(): PendingProposal | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}

/** Let a mounted chat mirror a decision made elsewhere. */
export function onPendingDecided(
  fn: (at: number, status: 'accepted' | 'rejected', createdIds?: string[], undo?: UndoStep[]) => void,
): () => void {
  decided.add(fn);
  return () => decided.delete(fn);
}

/**
 * Accept (only `chosen`, default all) or reject the pending proposal from
 * outside the chat. Applies through the same `applyChangeSet` the review card
 * uses, then records the decision on the message in the stored transcript.
 */
export async function decidePending(
  status: 'accepted' | 'rejected',
  chosen?: ChangeOp[],
): Promise<string[]> {
  const p = current;
  if (!p) return [];
  let createdIds: string[] | undefined;
  let undo: UndoStep[] | undefined;
  if (status === 'accepted') {
    const applied = chosen ?? p.ops;
    const res = await applyChangeSetWithUndo(applied);
    createdIds = topLevelCreated(applied, res.idMap);
    undo = res.undo;
  }
  const msgs = (await store.getKV<ChatMessage[]>(CHAT_KEY)) ?? [];
  const mark = (m: ChatMessage): ChatMessage =>
    m.role === 'assistant' && m.at === p.at
      ? { ...m, opsStatus: status, ...(createdIds?.length ? { createdIds } : {}), ...(undo?.length ? { undo } : {}) }
      : m;
  await store.setKV(CHAT_KEY, msgs.map(mark));
  if (transcript) transcript = transcript.map(mark);
  current = null;
  emit();
  for (const fn of decided) fn(p.at, status, createdIds, undo);
  return createdIds ?? [];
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
