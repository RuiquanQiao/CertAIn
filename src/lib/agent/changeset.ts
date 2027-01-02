import { absorb } from './noticed';
import { link, linkedAt, loadLinked, noteHow, unlink } from './linked';
import { startWork } from './work';
import { format } from 'date-fns';
import { store } from '@/db';
import type { JournalPeriod, Task, TaskStatus, ViewKey } from '@/types/domain';
import { formatDurationMin } from '@/lib/duration';
import { featuresOf, switchFeatures, type FeatureKey, type FeatureState } from '@/lib/modules';
import { suppressDeadlineEvents } from '@/lib/deadlineEvents';
import { toDayKey } from '@/lib/calendarDays';
import { withPick, withoutPick } from '@/lib/today';
import { HABITS, endChange, startChange, type ChangeState, type HabitKey } from '@/lib/habits';
import { careState, saveChange } from '@/lib/care';
import { computeLeafHeights, fittedWidth, graphMeasureFont } from '@/lib/graphSettle';
import { loadTitleHeightCache } from '@/lib/graphTitleHeightCache';
import { placeProposal, withPlacement } from './placement';
import { applyRecord, describeRecord, isRecord, isRecordUndo, recordRefs, undoRecord, type RecordOp, type RecordUndo } from './records';
import { appendMemoryFact, getMemory, setMemory } from './memory';
import { PRINCIPLES, changeRule, getRules, setRules, type Aspect, type Principle, type Rule } from './rules';

/** Deadline ms → review-card label; 0 / undefined reads as "cleared". */
function fmtDeadline(ms: number | undefined): string {
  if (ms === undefined || ms <= 0) return '清除';
  // A bare date (the 23:59 "done by that day" every date picker writes) reads
  // as just the date.
  const d = new Date(ms);
  return d.getHours() === 23 && d.getMinutes() === 59 ? format(ms, 'yyyy-MM-dd') : format(ms, 'yyyy-MM-dd HH:mm');
}

/**
 * A change the agent *proposes* — never applied until the user accepts it in
 * the review card (our "git diff", but at the data-op level, not files). Refs
 * are either an existing task id OR a `tempId` minted by a `createTask` op in
 * the same set, so the agent can build a whole tree (parent + children +
 * prerequisites) in one proposal and we resolve the wiring on apply.
 */
export type ChangeOp = (
  | RecordOp
  | {
      kind: 'createTask';
      tempId: string;
      title: string;
      status?: TaskStatus;
      type?: string;
      estimateMinutes?: number;
      description?: string;
      /** What counts as finished (`Task.doneWhen`). */
      doneWhen?: string;
      /** Deadline as epoch ms. */
      deadline?: number;
      /** The date is the assistant's own planning, not set from outside: the
       *  app may move it (`Task.auto.deadline`). */
      flexible?: boolean;
      /** Parent task ref (existing id or another op's tempId). A task created
       *  without a parent stands on its own; once it holds others it is a goal
       *  (`isGoalTask`, X1). */
      parentRef?: string;
      /** Where it goes on the relation graph — relative to the parent's
       *  content origin, or absolute for a top-level task. Filled in by code
       *  (agent/placement.ts) when the proposal is shown or applied, never by
       *  the model; the graph's ghost preview and the real result share it
       *  (docs/ai-agent.md X6). */
      graphX?: number;
      graphY?: number;
      graphW?: number;
    }
  | {
      kind: 'updateTask';
      taskId: string;
      title?: string;
      status?: TaskStatus;
      type?: string;
      estimateMinutes?: number;
      /** The estimate is raised because the work ran over: the one before it is
       *  kept as `Task.estimateWas`. */
      overrun?: boolean;
      description?: string;
      /** New completion criterion; '' clears it. */
      doneWhen?: string;
      /** New deadline as epoch ms. Pass 0 to clear (matches the panel's
       *  "unset"); any positive value sets it. */
      deadline?: number;
      /** Agent's feasibility verdict for a goal (a parentless top-level
       *  task) — remaining subtree estimate vs days until `deadline`. Set on
       *  the same turn the goal is created/evaluated so it never sits at
       *  "unknown". `at` is stamped at apply time. */
      goalFeasibility?: {
        verdict: 'ok' | 'tight' | 'overdue' | 'unknown';
        note?: string;
      };
      /** Swimlane left edge — when the user means to start on it in earnest
       *  (`Task.planStartAt`). */
      planStartAt?: number;
      /** Part of a cascade started by moving this task (`plan_cascade`,
       *  lib/cascade.ts) — the card groups the chain under it. */
      cascadeOf?: string;
      /** For a cascade row: the date it had when proposed, so the card still
       *  reads "old → new" after the change has landed. */
      deadlineBefore?: number;
    }
  | {
      kind: 'updateProgress';
      taskId: string;
      /** Checkbox lines to ensure are present, in order. The applier merges
       *  these into the task's `# Progress` section of `description`,
       *  preserving any existing user-checked `- [x]` items. Items matching
       *  an existing line by text are skipped (no duplicates); new items
       *  append after the last existing line. Sub-task lines (real Tasks)
       *  live in the table, not here — this is the lightweight side of the
       *  granularity split. */
      items: Array<{ text: string; checked?: boolean }>;
    }
  | { kind: 'linkContains'; parentRef: string; childRef: string }
  | { kind: 'linkPrecedes'; fromRef: string; toRef: string }
  | {
      kind: 'addJournal';
      /** startOfDay timestamp the entry belongs to. */
      day: number;
      period?: JournalPeriod;
      text: string;
      /** Task refs this reflection touched (existing ids or in-batch tempIds). */
      taskRefs?: string[];
    }
  | {
      kind: 'setRule';
      /** What the user wants from now on; absent = take `old` away. */
      text?: string;
      /** The requirement it replaces or removes. */
      old?: string;
      /** The principle it sets aside, against advice. */
      over?: Principle;
      about?: Aspect;
      /** The user's own words. */
      said?: string;
    }
  | {
      kind: 'remember';
      /** A durable fact to append to long-term memory. */
      text: string;
      /** Optional `## section` to file it under (目标 / 在学课程 / 作息 / 偏好…). */
      section?: string;
    }
  | {
      kind: 'setModules';
      /** Features to switch on and off (lib/modules.ts); the rest stay as they
       *  are when this is accepted. */
      add?: FeatureKey[];
      remove?: FeatureKey[];
      /** Conversations from before 2026-12-29: the full list of views to have. */
      views?: ViewKey[];
      gamification?: boolean;
      /** Why each one, in the user's own terms — shown on the review card. */
      reasons?: Array<{ key: FeatureKey; why: string }>;
    }
  | {
      /** Put a task on the stack (任务栈, docs/views/stack.md) — or take it off. */
      kind: 'stackPush' | 'stackDrop';
      taskId: string;
    }
  | {
      /** Choose a task for a day in the Today view, or take it off
       *  (`lib/today.ts`). `day` is a day key. */
      kind: 'todayAdd' | 'todayRemove';
      taskId: string;
      day: number;
      /** A day after the present one. */
      later?: true;
    }
  | {
      /** Let the assistant look into a folder on this computer, never write (linked.ts). */
      kind: 'linkFolder';
      path: string;
      /** What is in it. */
      what?: string;
      how?: string;
    }
  | {
      /** Hand something to the user's Claude Code, to do with a skill (work.ts). */
      kind: 'useSkill';
      /** Of a folder it may look into. */
      path: string;
      name: string;
      ask: string;
      /** No work has been done in this folder yet: to accept is to allow it. */
      first?: true;
    }
  | {
      /** One thing to do differently for a while (lib/habits.ts). */
      kind: 'startChange';
      habit: HabitKey;
      action: string;
      days: number;
    }
  | {
      /** The end of it: it helped and stays, or it is let go. */
      kind: 'endChange';
      outcome: 'keep' | 'drop';
    }
) & {
  /** The assistant's one-line reason for this change (X2: every proposal says
   *  why, so the user's picture and the assistant's line up). Shown under the
   *  row on the review card. */
  why?: string;
};

/** Applies stack ops through the app's single `useStack` (App registers it). */
/** Resolves true when it changed anything (pushing what is already on the
 *  stack is a no-op, and must not be "undone" into a drop). */
let stackApplier: ((kind: 'stackPush' | 'stackDrop', taskId: string) => Promise<boolean>) | null = null;
export function registerStackApplier(fn: typeof stackApplier): () => void {
  stackApplier = fn;
  return () => {
    if (stackApplier === fn) stackApplier = null;
  };
}

/** Applies a `setModules` op to the app's prefs. Prefs live in a React
 *  provider, so App registers the writer at start-up. Returns the op that
 *  takes the change back. */
export type SetupOp = Extract<ChangeOp, { kind: 'setModules' }>;
let modulesApplier: ((op: SetupOp) => Pick<SetupOp, 'add' | 'remove'> | void) | null = null;
/** The features after an accepted setup, and the switches that undo it. */
export function setupFeatures(now: FeatureState, op: SetupOp): { next: FeatureState; undo: Pick<SetupOp, 'add' | 'remove'> } {
  const before = featuresOf(now);
  let add = op.add ?? [];
  let remove = op.remove ?? [];
  if (op.views) {
    const views = op.views;
    add = [...views, ...(op.gamification ? (['game'] as const) : [])];
    remove = [...now.modules.views.filter((v) => !views.includes(v)), ...(op.gamification === false ? (['game'] as const) : [])];
  }
  const next = switchFeatures(now, add, remove);
  const after = featuresOf(next);
  return {
    next,
    undo: { add: [...before].filter((k) => !after.has(k)), remove: [...after].filter((k) => !before.has(k)) },
  };
}
export function registerModulesApplier(fn: typeof modulesApplier): () => void {
  modulesApplier = fn;
  return () => {
    if (modulesApplier === fn) modulesApplier = null;
  };
}

/** Every task ref an op points AT (not the task it creates): the parent of a
 *  new task, both ends of a link, the target of an update. Used to drop the
 *  ops that depend on a task the user chose not to create. */
export function opRefs(op: ChangeOp): string[] {
  if (isRecord(op)) return recordRefs(op);
  switch (op.kind) {
    case 'createTask':
      return op.parentRef ? [op.parentRef] : [];
    case 'updateTask':
    case 'updateProgress':
      return [op.taskId];
    case 'linkContains':
      return [op.parentRef, op.childRef];
    case 'linkPrecedes':
      return [op.fromRef, op.toRef];
    case 'addJournal':
      return op.taskRefs ?? [];
    case 'stackPush':
    case 'stackDrop':
      return [op.taskId];
    case 'remember':
    case 'setRule':
      return [];
    default:
      // A kind this build no longer has (e.g. `createGoal` from before the
      // isGoal migration), still sitting in an old stored transcript.
      return [];
  }
}

/**
 * Apply an accepted set of ops through the existing store, in two passes so a
 * relation can reference a task created in the same batch:
 *   1. create every task, recording tempId → real id
 *   2. wire relations + updates, resolving refs through that map
 */
export async function applyChangeSet(ops: ChangeOp[]): Promise<Map<string, string>> {
  return (await applyChangeSetWithUndo(ops)).idMap;
}

/**
 * One step of taking an accepted proposal back (docs/ai-agent.md 6.3 快照
 * rollback). Recorded while the change set is applied — the exact rows it
 * created and the exact field values it overwrote — and stored on the chat
 * message, so the card's undo works after a restart. Plain JSON: a field that
 * was empty before is written as `null` and restored to empty.
 */
export type UndoStep =
  | RecordUndo
  | { kind: 'deleteTask'; id: string }
  | { kind: 'deleteRelation'; id: string }
  | { kind: 'restoreTask'; id: string; fields: Record<string, unknown> }
  | { kind: 'deleteEstimate'; id: string }
  | { kind: 'deleteDelay'; id: string }
  | { kind: 'deleteJournal'; id: string }
  | { kind: 'restoreMemory'; text: string }
  | { kind: 'restoreRules'; rules: Rule[] }
  | { kind: 'unlink'; id: string }
  | { kind: 'restoreChange'; state: ChangeState }
  | ({ kind: 'restoreModules' } & Pick<SetupOp, 'add' | 'remove' | 'views' | 'gamification'>)
  | { kind: 'stack'; op: 'stackPush' | 'stackDrop'; taskId: string };

export async function applyChangeSetWithUndo(
  ops: ChangeOp[],
): Promise<{ idMap: Map<string, string>; undo: UndoStep[] }> {
  // A cascade in this set already moves the chain; its own deadline writes
  // must not offer the same chain again (lib/deadlineEvents.ts). Moves the
  // set does NOT cover still get the offer.
  const covered = ops.some((o) => o.kind === 'updateTask' && o.cascadeOf);
  const placed = await place(ops);
  return absorb(() => (covered ? suppressDeadlineEvents(() => applyOps(placed)) : applyOps(placed)));
}

/** New tasks go where the graph's preview shows them, wherever they were
 *  accepted from. */
async function place(ops: ChangeOp[]): Promise<ChangeOp[]> {
  if (!ops.some((o) => o.kind === 'createTask' && o.graphX === undefined)) return ops;
  const [tasks, relations] = await Promise.all([store.listTasks(), store.listRelations()]);
  const font = graphMeasureFont();
  return withPlacement(ops, placeProposal(ops, tasks, relations, (arr) => computeLeafHeights(arr, font), (x) => fittedWidth(x, font), loadTitleHeightCache()));
}

async function applyOps(ops: ChangeOp[]): Promise<{ idMap: Map<string, string>; undo: UndoStep[] }> {
  const idMap = new Map<string, string>();
  const undo: UndoStep[] = [];
  const resolve = (ref: string) => idMap.get(ref) ?? ref;
  /** Snapshot the fields a patch is about to overwrite, once per task. */
  const snapshot = async (id: string, keys: Array<keyof Task>) => {
    const before = await store.getTask(id);
    if (!before) return;
    const fields: Record<string, unknown> = {};
    // A field written here loses its mark as the app's guess; so that comes back too.
    for (const k of [...keys, ...(before.auto ? (['auto'] as const) : [])]) fields[k] = before[k] === undefined ? null : before[k];
    undo.push({ kind: 'restoreTask', id, fields });
  };

  for (const op of ops) {
    if (op.kind !== 'createTask') continue;
    const created = await store.createTask({
      title: op.title,
      status: op.status ?? 'todo',
      type: op.type,
      estimateMinutes: op.estimateMinutes,
      description: op.description,
      ...(op.doneWhen ? { doneWhen: op.doneWhen } : {}),
      deadline: op.deadline && op.deadline > 0 ? op.deadline : undefined,
      ...(op.flexible && op.deadline ? { auto: { deadline: true } } : {}),
      graphX: op.graphX,
      graphY: op.graphY,
      graphW: op.graphW,
    });
    idMap.set(op.tempId, created.id);
    // Deleting the task also sweeps its relations, estimates and delays.
    undo.push({ kind: 'deleteTask', id: created.id });
    if (op.estimateMinutes !== undefined) {
      await store.recordEstimate({
        taskId: created.id,
        estimateMinutes: op.estimateMinutes,
        source: 'ai',
        rationale: op.why,
      });
    }
  }

  const relate = async (fromTaskId: string, toTaskId: string, type: 'contains' | 'precedes') => {
    const rel = await store.createRelation({ fromTaskId, toTaskId, type });
    undo.push({ kind: 'deleteRelation', id: rel.id });
  };

  for (const op of ops) {
    if (isRecord(op)) {
      undo.push(...(await applyRecord(op, resolve)));
    } else if (op.kind === 'createTask') {
      if (op.parentRef) await relate(resolve(op.parentRef), resolve(op.tempId), 'contains');
    } else if (op.kind === 'linkContains') {
      await relate(resolve(op.parentRef), resolve(op.childRef), 'contains');
    } else if (op.kind === 'linkPrecedes') {
      await relate(resolve(op.fromRef), resolve(op.toRef), 'precedes');
    } else if (op.kind === 'updateTask') {
      const id = resolve(op.taskId);
      const patch: Partial<Task> = {};
      if (op.title !== undefined) patch.title = op.title;
      if (op.status !== undefined) {
        patch.status = op.status;
        // Same as the detail panel: finishing stamps the moment, reopening
        // clears it — the daily debrief and calibration read `completedAt`.
        const cur = await store.getTask(id);
        if (op.status === 'done' && cur?.status !== 'done') patch.completedAt = Date.now();
        else if (op.status !== 'done' && cur?.status === 'done') patch.completedAt = undefined;
      }
      if (op.type !== undefined) patch.type = op.type;
      if (op.estimateMinutes !== undefined) patch.estimateMinutes = op.estimateMinutes;
      if (op.overrun) {
        const cur = await store.getTask(id);
        patch.estimateWas = cur?.estimateWas ?? cur?.estimateMinutes;
      }
      if (op.description !== undefined) patch.description = op.description;
      if (op.doneWhen !== undefined) patch.doneWhen = op.doneWhen || undefined;
      if (op.planStartAt !== undefined) patch.planStartAt = op.planStartAt;
      if (op.goalFeasibility !== undefined) {
        patch.goalFeasibility = { ...op.goalFeasibility, at: Date.now() };
      }
      // Deadline: positive ms sets it, 0 clears it. Record a delay row when an
      // existing deadline moves, same as the detail panel, so the reschedule
      // history stays consistent regardless of who made the change.
      const nextDeadline = op.deadline === undefined ? undefined : op.deadline > 0 ? op.deadline : null;
      if (nextDeadline !== undefined) patch.deadline = nextDeadline ?? undefined;
      const isNew = [...idMap.values()].includes(id);
      if (!isNew) await snapshot(id, Object.keys(patch) as Array<keyof Task>);
      if (nextDeadline !== undefined) {
        const was = await store.getTask(id);
        const before = was?.deadline;
        // Pushed along with a chain, a planned date is still a planned date.
        if (op.cascadeOf && was?.auto) patch.auto = was.auto;
        if (nextDeadline !== null && before !== undefined && before !== nextDeadline) {
          const rec = await store.recordDelay({
            taskId: id,
            previousDeadline: before,
            newDeadline: nextDeadline,
            reason: op.why,
          });
          undo.push({ kind: 'deleteDelay', id: rec.id });
        }
      }
      await store.updateTask(id, patch);
      if (op.estimateMinutes !== undefined) {
        const rec = await store.recordEstimate({
          taskId: id,
          estimateMinutes: op.estimateMinutes,
          source: 'ai',
          rationale: op.why,
        });
        if (!isNew) undo.push({ kind: 'deleteEstimate', id: rec.id });
      }
    } else if (op.kind === 'updateProgress') {
      const id = resolve(op.taskId);
      const existing = await store.getTask(id);
      if (![...idMap.values()].includes(id)) await snapshot(id, ['description']);
      const merged = mergeProgressIntoNotes(existing?.description ?? '', op.items);
      await store.updateTask(id, { description: merged });
    } else if (op.kind === 'addJournal') {
      const entry = await store.createJournal({
        day: op.day,
        period: op.period,
        text: op.text,
        taskIds: op.taskRefs?.map(resolve),
      });
      undo.push({ kind: 'deleteJournal', id: entry.id });
    } else if (op.kind === 'remember') {
      undo.push({ kind: 'restoreMemory', text: getMemory() });
      appendMemoryFact(op.text, op.section);
    } else if (op.kind === 'linkFolder') {
      await loadLinked();
      if (linkedAt(op.path)) continue;
      const x = await link(op.path, { folder: true, ...(op.what ? { what: op.what } : {}) });
      if (op.how) await noteHow(x.id, op.how);
      undo.push({ kind: 'unlink', id: x.id });
    } else if (op.kind === 'useSkill') {
      await startWork(op.path, op.ask);
    } else if (op.kind === 'setRule') {
      undo.push({ kind: 'restoreRules', rules: getRules() });
      setRules(changeRule(getRules(), op, Date.now()));
    } else if (op.kind === 'startChange' || op.kind === 'endChange') {
      const before = careState().change;
      undo.push({ kind: 'restoreChange', state: before });
      const at = Date.now();
      await saveChange(op.kind === 'endChange' ? endChange(before, op.outcome, at) : startChange(before, { habit: op.habit, action: op.action, days: op.days, startedAt: at }));
    } else if (op.kind === 'setModules') {
      const prev = modulesApplier?.(op);
      if (prev) undo.push({ kind: 'restoreModules', ...prev });
    } else if (op.kind === 'todayAdd' || op.kind === 'todayRemove') {
      const id = resolve(op.taskId);
      const task = await store.getTask(id);
      if (!task) continue;
      const add = op.kind === 'todayAdd';
      if (![...idMap.values()].includes(id)) await snapshot(id, ['plannedFor']);
      await store.updateTask(id, { plannedFor: add ? withPick({ plannedFor: task.plannedFor?.filter((p) => p.day < op.day && !(op.later && p.day >= toDayKey(Date.now()))) }, op.day, Date.now()) : withoutPick(task, op.day) });
    } else if (op.kind === 'stackPush' || op.kind === 'stackDrop') {
      if (stackApplier && (await stackApplier(op.kind, resolve(op.taskId)))) {
        undo.push({ kind: 'stack', op: op.kind === 'stackPush' ? 'stackDrop' : 'stackPush', taskId: resolve(op.taskId) });
      }
    }
  }
  return { idMap, undo };
}

/**
 * Take an accepted proposal back, newest step first. Best-effort per step: a
 * task the user has since deleted, say, is simply skipped rather than failing
 * the rest. What the user changed by hand AFTER accepting is overwritten only
 * for the fields this proposal itself had changed.
 */
export async function undoChangeSet(steps: UndoStep[]): Promise<void> {
  // Restoring an old deadline is not a new slip: no delay row, no cascade offer.
  await suppressDeadlineEvents(async () => {
    for (const s of [...steps].reverse()) {
      try {
        if (isRecordUndo(s)) {
          await undoRecord(s);
          continue;
        }
        switch (s.kind) {
          case 'deleteTask':
            await store.deleteTask(s.id);
            break;
          case 'deleteRelation':
            await store.deleteRelation(s.id);
            break;
          case 'restoreTask': {
            if (!(await store.getTask(s.id))) break;
            const patch: Record<string, unknown> = {};
            for (const [k, v] of Object.entries(s.fields)) patch[k] = v === null ? undefined : v;
            await store.updateTask(s.id, patch as Partial<Task>);
            break;
          }
          case 'deleteEstimate':
            await store.deleteEstimate(s.id);
            break;
          case 'deleteDelay':
            await store.deleteDelay(s.id);
            break;
          case 'deleteJournal':
            await store.deleteJournal(s.id);
            break;
          case 'restoreMemory':
            setMemory(s.text);
            break;
          case 'unlink':
            await unlink(s.id);
            break;
          case 'restoreRules':
            setRules(s.rules);
            break;
          case 'restoreChange':
            await saveChange(s.state);
            break;
          case 'restoreModules':
            modulesApplier?.({ ...s, kind: 'setModules' });
            break;
          case 'stack':
            await stackApplier?.(s.op, s.taskId);
            break;
        }
      } catch {
        /* that row is already gone — carry on with the rest */
      }
    }
  });
}

/** The ops a person counts when reviewing a proposal: each new task, each
 *  change to something that exists, the module setup. Links that only order
 *  new siblings, and a new goal's feasibility verdict, are shown folded into
 *  the new tasks (numbering, a badge), so they aren't items of their own. The
 *  review card and the graph's proposal bar both count with this. */
export function shownOpIndices(ops: ChangeOp[]): number[] {
  const newIds = new Set(ops.flatMap((o) => (o.kind === 'createTask' ? [o.tempId] : [])));
  return ops.flatMap((o, i) => {
    if (o.kind === 'linkPrecedes' && newIds.has(o.fromRef) && newIds.has(o.toRef)) return [];
    if (o.kind === 'linkContains' && newIds.has(o.parentRef) && newIds.has(o.childRef)) return [];
    if (o.kind === 'updateTask' && newIds.has(o.taskId) && o.goalFeasibility && Object.keys(o).length <= 3) return [];
    return [i];
  });
}

/** The real ids of the tasks a proposal created at its top — new tasks whose
 *  parent already existed, and new top-level tasks — in proposal order. These
 *  are what the hand-over shows the user (docs/ai-agent.md X5); everything
 *  else new sits inside one of them. */
export function topLevelCreated(ops: ChangeOp[], idMap: Map<string, string>): string[] {
  const newIds = new Set(ops.flatMap((o) => (o.kind === 'createTask' ? [o.tempId] : [])));
  const nested = new Set<string>();
  for (const o of ops) {
    if (o.kind === 'createTask' && o.parentRef && newIds.has(o.parentRef)) nested.add(o.tempId);
    if (o.kind === 'linkContains' && newIds.has(o.parentRef) && newIds.has(o.childRef)) nested.add(o.childRef);
  }
  return ops.flatMap((o) =>
    o.kind === 'createTask' && !nested.has(o.tempId) && idMap.has(o.tempId) ? [idMap.get(o.tempId)!] : [],
  );
}

/** Resolve a ref (existing task id or an in-batch `createTask` tempId) to a
 *  display title. Shared by the tools' confirmations and the review card so
 *  the two stay in sync. */
export function makeRefTitleResolver(
  ops: ChangeOp[],
  titleById: (id: string) => string | undefined,
): (ref: string) => string {
  return (ref) => {
    for (const op of ops) {
      if (op.kind === 'createTask' && op.tempId === ref) return op.title;
    }
    return titleById(ref) ?? ref;
  };
}

/**
 * The task an op concerns, for the review card's clickable "code block" title.
 *  - `ref`: the task id (existing) or tempId (a task created in this batch)
 *  - `isExisting`: true when `ref` is a real task id you can open the detail
 *    panel for; false for a task being created (no detail page yet)
 * Returns null for ops that don't centre on a single task (links / journal /
 * memory). */
export function opTaskTarget(op: ChangeOp): { ref: string; isExisting: boolean } | null {
  switch (op.kind) {
    case 'updateTask':
      return { ref: op.taskId, isExisting: true };
    case 'updateProgress':
      return { ref: op.taskId, isExisting: true };
    case 'createTask':
      return { ref: op.tempId, isExisting: false };
    default:
      return null;
  }
}

/** One readable line per op for the review card. `titleOf` resolves a ref
 *  (existing id or in-batch tempId) to a display title. */
export function describeOp(
  op: ChangeOp,
  titleOf: (ref: string) => string,
): { verb: 'create' | 'update' | 'link' | 'journal' | 'memory' | 'progress' | 'setup' | 'stack' | 'today' | 'change' | 'folder' | 'record'; text: string } {
  if (isRecord(op)) return { verb: 'record', text: describeRecord(op, titleOf) };
  switch (op.kind) {
    case 'linkFolder':
      return { verb: 'folder', text: `允许助手查看文件夹（只读）：${op.path}${op.what ? `（${op.what}）` : ''}` };
    case 'useSkill':
      return { verb: 'folder', text: `交给 Claude Code${op.first ? `，并允许它今后在文件夹「${op.name}」中修改文件` : `（文件夹「${op.name}」）`}：${op.ask}` };
    case 'startChange':
      return { verb: 'change', text: `未来 ${op.days} 天的改变（${HABITS[op.habit].name}）：${op.action}` };
    case 'endChange':
      return { verb: 'change', text: op.outcome === 'keep' ? '结束本次改变：有效，继续保持' : '结束本次改变：效果不佳，不再继续' };
    case 'stackPush':
      return { verb: 'stack', text: `进栈「${titleOf(op.taskId)}」` };
    case 'stackDrop':
      return { verb: 'stack', text: `出栈「${titleOf(op.taskId)}」` };
    case 'todayAdd':
      return { verb: 'today', text: op.later ? `安排到 ${new Date(op.day).toISOString().slice(5, 10)}「${titleOf(op.taskId)}」` : `加入今天「${titleOf(op.taskId)}」` };
    case 'todayRemove':
      return { verb: 'today', text: `移出今天「${titleOf(op.taskId)}」` };
    case 'createTask': {
      const bits: string[] = [];
      if (op.doneWhen) bits.push(`完成标准：${op.doneWhen}`);
      if (op.estimateMinutes !== undefined) bits.push(`估时 ${op.estimateMinutes}m`);
      if (op.deadline !== undefined && op.deadline > 0) bits.push(`截止 ${fmtDeadline(op.deadline)}`);
      if (op.parentRef) bits.push(`隶属「${titleOf(op.parentRef)}」`);
      const suffix = bits.length ? `（${bits.join('、')}）` : '';
      return { verb: 'create', text: `新建任务「${op.title}」${suffix}` };
    }
    case 'updateTask': {
      const bits: string[] = [];
      if (op.title !== undefined) bits.push(`标题→「${op.title}」`);
      if (op.status !== undefined) bits.push(`状态→${op.status}`);
      if (op.estimateMinutes !== undefined) bits.push(`估时→${op.estimateMinutes}m`);
      if (op.deadline !== undefined) bits.push(`截止→${fmtDeadline(op.deadline)}`);
      if (op.type !== undefined) bits.push('改类型');
      if (op.doneWhen !== undefined) bits.push(`完成标准→${op.doneWhen || '清除'}`);
      if (op.description !== undefined) bits.push('改描述');
      if (op.planStartAt !== undefined) bits.push(`着手→${fmtDeadline(op.planStartAt)}`);
      if (op.goalFeasibility !== undefined) bits.push(`可行性→${op.goalFeasibility.verdict}`);
      return { verb: 'update', text: `更新「${titleOf(op.taskId)}」：${bits.join('、') || '（无变化）'}` };
    }
    case 'updateProgress': {
      const n = op.items.length;
      return {
        verb: 'progress',
        text: `更新「${titleOf(op.taskId)}」的进度清单（${n} 项）`,
      };
    }
    case 'linkContains':
      return { verb: 'link', text: `「${titleOf(op.parentRef)}」➜ 子任务「${titleOf(op.childRef)}」` };
    case 'linkPrecedes':
      return { verb: 'link', text: `「${titleOf(op.fromRef)}」→ 前置于「${titleOf(op.toRef)}」` };
    case 'addJournal': {
      const preview = op.text.length > 48 ? `${op.text.slice(0, 48)}…` : op.text;
      return { verb: 'journal', text: `记入每日回顾：${preview}` };
    }
    case 'remember': {
      const preview = op.text.length > 48 ? `${op.text.slice(0, 48)}…` : op.text;
      return { verb: 'memory', text: `记住${op.section ? `（${op.section}）` : ''}：${preview}` };
    }
    case 'setRule':
      return { verb: 'memory', text: !op.text ? `删除要求：${op.old}` : op.old ? `更改要求：${op.old} → ${op.text}` : `今后的要求：${op.text}${op.over ? `（代替默认规则：${PRINCIPLES[op.over]}）` : ''}` };
    case 'setModules':
      return { verb: 'setup', text: `功能：${[...(op.add ?? op.views ?? []).map((k) => `+${k}`), ...(op.remove ?? []).map((k) => `−${k}`)].join('、')}` };
    default:
      // Old stored transcripts can hold kinds this build dropped (`createGoal`,
      // `updateGoal`); show them as a plain line instead of crashing the card.
      return { verb: 'update', text: `旧版操作（${(op as { kind: string }).kind}）` };
  }
}

/** A single line in the expanded `git diff`-style detail view. `+`/`-` lines
 *  show as added / removed (like a unified diff); `~` and `=` are advisory
 *  context lines that get a muted background. */
export interface OpDiffLine {
  /** `+` added · `-` removed · `~` changed (use when before / after fit on
   *  one line, e.g. `估时: 60m → 90m`) · `=` context */
  kind: '+' | '-' | '~' | '=';
  text: string;
}

/** Cheap predicate the review card uses to decide whether to render the
 *  expand chevron — saves computing full diff lines for every collapsed row.
 *  Kept in sync with the `case` list at the bottom of `describeOpDetails`. */
export function opHasDetails(op: ChangeOp): boolean {
  return (
    op.kind === 'createTask' || op.kind === 'updateTask' || op.kind === 'updateProgress'
  );
}

/** Field-level "diff" preview for the verbose ops (updateTask /
 *  updateProgress / createTask). Returns `null` when the op type is a
 *  one-liner (link / journal / memory) — the review card just uses
 *  `describeOp` for those. `existing` lets `updateTask` show before-values;
 *  pass `undefined` for tempIds minted in this batch. */
export function describeOpDetails(
  op: ChangeOp,
  existing: (id: string) => Task | undefined,
  typeLabel: (id?: string) => string | undefined,
): OpDiffLine[] | null {
  switch (op.kind) {
    case 'createTask': {
      const lines: OpDiffLine[] = [];
      const add = (label: string, value: string | undefined) => {
        if (value === undefined) return;
        lines.push({ kind: '+', text: `${label}: ${value}` });
      };
      add('标题', op.title);
      add('完成标准', op.doneWhen);
      add('状态', op.status);
      add('类型', op.type ? typeLabel(op.type) ?? op.type : undefined);
      add('估时', op.estimateMinutes !== undefined ? formatDurationMin(op.estimateMinutes) : undefined);
      add('截止', op.deadline !== undefined && op.deadline > 0 ? fmtDeadline(op.deadline) : undefined);
      if (op.description) {
        for (const ln of op.description.split('\n')) lines.push({ kind: '+', text: ln });
      }
      return lines;
    }
    case 'updateTask': {
      const before = existing(op.taskId);
      const lines: OpDiffLine[] = [];
      // Git-style field change: the old value as a removed (red, struck) line
      // and the new value as an added (green) line. No `→` arrow — the two
      // lines read like a diff. A field with no prior value shows only the
      // added line.
      const change = (label: string, prev: string | undefined, next: string | undefined) => {
        if (next === undefined) return;
        if (prev !== undefined && prev !== next) {
          lines.push({ kind: '-', text: `${label}: ${prev}` });
        }
        lines.push({ kind: '+', text: `${label}: ${next}` });
      };
      if (op.title !== undefined) change('标题', before?.title, op.title);
      if (op.doneWhen !== undefined) change('完成标准', before?.doneWhen, op.doneWhen || '清除');
      if (op.status !== undefined) change('状态', before?.status, op.status);
      if (op.type !== undefined) change('类型', typeLabel(before?.type), typeLabel(op.type) ?? op.type);
      if (op.estimateMinutes !== undefined) {
        change(
          '估时',
          before?.estimateMinutes !== undefined ? formatDurationMin(before.estimateMinutes) : undefined,
          formatDurationMin(op.estimateMinutes),
        );
      }
      if (op.deadline !== undefined) {
        change(
          '截止',
          before?.deadline !== undefined ? fmtDeadline(before.deadline) : undefined,
          fmtDeadline(op.deadline),
        );
      }
      if (op.planStartAt !== undefined) {
        change(
          '着手',
          before?.planStartAt !== undefined ? fmtDeadline(before.planStartAt) : undefined,
          fmtDeadline(op.planStartAt),
        );
      }
      if (op.goalFeasibility !== undefined) {
        const v = op.goalFeasibility.verdict;
        const verbal: Record<typeof v, string> = {
          ok: '✓ 节奏正常',
          tight: '! 时间偏紧',
          overdue: '× 按当前节奏赶不上',
          unknown: '· 尚未评估',
        };
        change(
          '可行性',
          before?.goalFeasibility ? verbal[before.goalFeasibility.verdict] : undefined,
          verbal[v],
        );
        if (op.goalFeasibility.note) {
          lines.push({ kind: '+', text: op.goalFeasibility.note });
        }
      }
      if (op.description !== undefined) {
        // Multi-line diff for the notes blob — show removed lines on top,
        // added lines below. Cheap line-set diff, not LCS, but matches what
        // a code review looks like for small edits.
        const prev = (before?.description ?? '').split('\n');
        const next = op.description.split('\n');
        const prevSet = new Set(prev);
        const nextSet = new Set(next);
        for (const ln of prev) if (!nextSet.has(ln)) lines.push({ kind: '-', text: ln });
        for (const ln of next) if (!prevSet.has(ln)) lines.push({ kind: '+', text: ln });
      }
      return lines;
    }
    case 'updateProgress': {
      const before = existing(op.taskId);
      // Reuse the same parser the applier uses — single source of truth on
      // what's "already present" in the user's notes.
      const sec = findProgressSection(before?.description ?? '');
      const lines: OpDiffLine[] = [];
      for (const it of op.items) {
        const text = it.text.trim();
        if (!text) continue;
        if (sec.existingChecklistTexts.has(text.toLowerCase())) {
          // Won't be re-added at apply time (mergeProgressIntoNotes drops
          // dupes); shown as context so the user can see what was skipped.
          lines.push({ kind: '=', text: `- [${it.checked ? 'x' : ' '}] ${text}（已有）` });
        } else {
          lines.push({ kind: '+', text: `- [${it.checked ? 'x' : ' '}] ${text}` });
        }
      }
      return lines;
    }
    // Single-line ops have no expanded view.
    case 'linkContains':
    case 'linkPrecedes':
    case 'addJournal':
    case 'remember':
    case 'linkFolder':
    case 'useSkill':
    case 'setRule':
    case 'setModules':
    case 'stackPush':
    case 'stackDrop':
    case 'todayAdd':
    case 'todayRemove':
      return null;
  }
  return null;
}

/**
 * Canonical model of a task's NOTES `# Progress` section.
 *
 * Both reading (estimate.ts feeding existing progress to the agent) and
 * writing (this file merging in new checklist items) use this parser, so
 * the two halves of the contract — heading regex, section boundary, line
 * shape — only live in one place.
 */
export interface ProgressSection {
  /** All lines of the source notes. */
  lines: string[];
  /** Index of the `# Progress` heading, or -1 if none. */
  headingIdx: number;
  /** First line index inside the section (heading + 1), or -1 if none. */
  sectionStart: number;
  /** Exclusive end of the section — the next top-level `#` heading or
   *  `lines.length`. -1 if no `# Progress` heading exists. */
  sectionEnd: number;
  /** Index of the last non-blank line inside the section, or `sectionStart - 1`
   *  if the section is empty. -1 if no heading. */
  lastContentIdx: number;
  /** Lower-cased trimmed text of every `- [ ]` / `- [x]` line in the section
   *  (used to de-dupe new additions). Empty when no heading. */
  existingChecklistTexts: Set<string>;
}

const PROGRESS_HEADING_RE = /^#\s+Progress\b/i;
const TOP_HEADING_RE = /^#\s+/;
const CHECKLIST_LINE_RE = /^\s*-\s*\[[ xX]\]\s+(.*)$/;

/** Single-pass parse of the `# Progress` section. Tracks heading/boundary/
 *  last-content index and accumulates existing checklist texts in one sweep. */
export function findProgressSection(notes: string): ProgressSection {
  const lines = notes.split('\n');
  const empty: ProgressSection = {
    lines,
    headingIdx: -1,
    sectionStart: -1,
    sectionEnd: -1,
    lastContentIdx: -1,
    existingChecklistTexts: new Set(),
  };
  let inSection = false;
  let headingIdx = -1;
  let sectionEnd = lines.length;
  let lastContentIdx = -1;
  const existingChecklistTexts = new Set<string>();
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (PROGRESS_HEADING_RE.test(line)) {
      if (inSection) {
        // A second `# Progress` would also be a top-level heading and end
        // the first section. Treat it as the boundary.
        sectionEnd = i;
        break;
      }
      headingIdx = i;
      inSection = true;
      lastContentIdx = i; // heading itself counts as content for the trim
      continue;
    }
    if (!inSection) continue;
    if (TOP_HEADING_RE.test(line)) {
      sectionEnd = i;
      break;
    }
    if (line.trim() !== '') lastContentIdx = i;
    const m = line.match(CHECKLIST_LINE_RE);
    if (m) existingChecklistTexts.add(m[1]!.trim().toLowerCase());
  }
  if (headingIdx === -1) return empty;
  return {
    lines,
    headingIdx,
    sectionStart: headingIdx + 1,
    sectionEnd,
    lastContentIdx,
    existingChecklistTexts,
  };
}

/** Pull the `# Progress` section body (heading excluded) out of a NOTES
 *  markdown string. Returns '' when there is no `# Progress` heading. Used
 *  by `proposeNeighborhoodEstimates` to show the agent the user's real
 *  progress on a re-estimate. */
export function extractProgressBlock(notes: string): string {
  if (!notes) return '';
  const sec = findProgressSection(notes);
  if (sec.headingIdx === -1) return '';
  return sec.lines.slice(sec.sectionStart, sec.sectionEnd).join('\n').trim();
}

/**
 * Merge a proposed Progress checklist into a task's existing NOTES markdown.
 *
 * Contract:
 *   - Any pre-existing `- [ ]` / `- [x]` line inside the `# Progress` section
 *     is preserved, **including its checked state** — that's how the user's
 *     real progress survives a re-estimate.
 *   - New items are appended after the last existing content line. An item
 *     with the same trimmed text as an existing one is skipped (no duplicates).
 *   - If the notes have no `# Progress` heading yet, one is created — at
 *     the end of the notes so the user's prose stays on top.
 *   - Lines outside the `# Progress` section are returned untouched.
 */
export function mergeProgressIntoNotes(
  notes: string,
  items: Array<{ text: string; checked?: boolean }>,
): string {
  const sec = findProgressSection(notes);

  const additions: string[] = [];
  for (const it of items) {
    const text = it.text.trim();
    if (!text) continue;
    if (sec.existingChecklistTexts.has(text.toLowerCase())) continue;
    additions.push(`- [${it.checked ? 'x' : ' '}] ${text}`);
  }
  if (additions.length === 0 && sec.headingIdx !== -1) return notes;

  if (sec.headingIdx === -1) {
    // No section yet — append one. Keep user's prose intact above it.
    const prefix = notes.replace(/\n+$/, '');
    const block = ['# Progress', ...additions].join('\n');
    return prefix ? `${prefix}\n\n${block}\n` : `${block}\n`;
  }

  // Append after the last content line of the existing section.
  return [
    ...sec.lines.slice(0, sec.lastContentIdx + 1),
    ...additions,
    ...sec.lines.slice(sec.sectionEnd),
  ].join('\n');
}
