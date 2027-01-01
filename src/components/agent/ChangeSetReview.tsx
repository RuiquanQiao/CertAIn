import { useMemo, useState } from 'react';
import {
  BookOpen,
  Brain,
  CalendarCheck,
  Sprout,
  CalendarClock,
  Check,
  ClipboardCheck,
  ChevronDown,
  ChevronRight,
  FolderOpen,
  Layers,
  LayoutGrid,
  ListChecks,
  Network,
  Plus,
  Link2,
  Pencil,
  TableProperties,
  Undo2,
  X,
} from 'lucide-react';
import clsx from 'clsx';
import type { Task, TaskRelation, ViewKey } from '@/types/domain';
import type { TaskTreeIndex } from '@/lib/taskTree';
import {
  describeOp,
  describeOpDetails,
  makeRefTitleResolver,
  opTaskTarget,
  shownOpIndices,
  type ChangeOp,
} from '@/lib/agent/changeset';
import { closeOverDependents, toggleSkip } from '@/lib/agent/pendingProposal';
import { buildTaskTreeIndex } from '@/lib/taskTree';
import { orderSiblings } from '@/lib/checklist';
import { featureInfo, isFeatureKey, isViewKey, modulePitch, type FeatureKey } from '@/lib/modules';
import { useAppPrefs } from '@/hooks/useAppPrefs';
import { formatDurationMin } from '@/lib/duration';
import { localDateString } from '@/lib/calendarDays';
import { useTaskTypes } from '@/hooks/useTaskTypes';
import { useT } from '@/lib/i18n';
import { tip } from '@/components/ui/tip';
import { ICON } from '@/lib/iconSize';

/**
 * The review card for what the agent proposes (docs/ai-agent.md 6.3, X3, X5).
 * Nothing is applied until Accept; the parent applies only the ops left
 * ticked.
 *
 * Laid out so the user knows exactly what they are agreeing to — the plan is
 * not theirs, so the gap between what the AI did and what they understand
 * must be small:
 *  - a module setup (first conversation) reads as the set of things they'll
 *    get, each with why it helps them, each removable;
 *  - new tasks read as the tree they will become — nested under the task they
 *    go into, siblings numbered in the order they are to be done — not as a
 *    list of operations;
 *  - everything else (edits to existing tasks, links, journal, memory) is one
 *    line each, expandable to a field-level diff.
 * Once accepted, the card offers to open the user's own views on the new
 * tasks, so they see where things landed in the view they actually use.
 */

const CHANNELS: Array<{ key: ViewKey; icon: typeof ListChecks; labelKey: string }> = [
  { key: 'checklist', icon: ListChecks, labelKey: 'agent.handoff.checklist' },
  { key: 'table', icon: TableProperties, labelKey: 'agent.handoff.table' },
  { key: 'graph', icon: Network, labelKey: 'agent.handoff.graph' },
];

type CreateOp = Extract<ChangeOp, { kind: 'createTask' }>;
type SetupOp = Extract<ChangeOp, { kind: 'setModules' }>;
type UpdateOp = Extract<ChangeOp, { kind: 'updateTask' }>;

/** The assistant's one-line reason under a row (X2). */
function Why({ text, indent }: { text?: string; indent?: number }) {
  if (!text) return null;
  return (
    <div className="text-caption leading-snug text-[var(--color-fg-dim)]" style={{ paddingLeft: indent ?? 0 }}>
      ↳ {text}
    </div>
  );
}

export function ChangeSetReview({
  ops,
  tasks,
  index,
  applied,
  busy,
  onApply,
  onReject,
  onUndo,
  autoApplied,
  onSelectTask,
  onShowInGraph,
  createdIds,
  views,
  onShowTasks,
}: {
  ops: ChangeOp[];
  tasks: Task[];
  /** For the "goes into A › B" path of where new tasks land. */
  index?: TaskTreeIndex;
  /** Once accepted/rejected the card locks into a summary state; `undone` =
   *  accepted, then taken back. */
  applied: 'accepted' | 'rejected' | 'undone' | null;
  /** Take an accepted card back (only offered when the message carries an
   *  undo log). */
  onUndo?: () => void;
  /** Applied without review (the global re-estimate switch). */
  autoApplied?: boolean;
  busy: boolean;
  onApply: (ops: ChangeOp[]) => void;
  onReject: () => void;
  /** Click a task's code-block title to open its detail panel. Only fires for
   *  existing tasks (a task being created has no detail page yet). */
  onSelectTask?: (taskId: string) => void;
  /** Review this proposal as ghost nodes on the relation graph. Only offered
   *  while it is undecided and touches something the graph can show. */
  onShowInGraph?: () => void;
  /** After acceptance: the top-level tasks it created. */
  createdIds?: string[];
  /** The user's modules. */
  views?: readonly ViewKey[];
  /** Open a view on some tasks (empty list = just open the view). */
  onShowTasks?: (view: ViewKey, ids: string[]) => void;
}) {
  const t = useT();
  const { prefs } = useAppPrefs();
  const { byId: byTypeId } = useTaskTypes();
  const [skip, setSkip] = useState<Set<number>>(new Set());
  /** Modules the user unticked inside a setup proposal. */
  const [moduleOff, setModuleOff] = useState<Set<FeatureKey>>(new Set());
  // Whole-card collapse. Collapsed once acted on (it's a log entry then) —
  // except right after an accepted plan, whose hand-over buttons matter.
  const [collapsed, setCollapsed] = useState(
    applied === 'rejected' || applied === 'undone' || (applied === 'accepted' && !createdIds?.length && !autoApplied),
  );

  const tasksById = useMemo(() => new Map(tasks.map((tk) => [tk.id, tk] as const)), [tasks]);
  const titleOf = useMemo(
    () => makeRefTitleResolver(ops, (id) => tasksById.get(id)?.title),
    [ops, tasksById],
  );
  const existing = (id: string) => tasksById.get(id);
  const typeLabel = (id?: string) => (id ? byTypeId(id)?.label : undefined);

  const toggle = (i: number) => setSkip((s) => toggleSkip(ops, s, i));
  // Unticking a new task also unticks what hangs off it (its subtasks, links
  // to it) — applying those alone would wire relations to a task never made.
  const off = useMemo(() => closeOverDependents(ops, skip), [ops, skip]);
  const chosen = ops
    .filter((_, i) => !off.has(i))
    .map((o) =>
      o.kind === 'setModules' && moduleOff.size
        ? {
            ...o,
            ...(o.views && { views: o.views.filter((v) => !moduleOff.has(v)) }),
            ...(o.add && { add: o.add.filter((k) => !moduleOff.has(k)) }),
            ...(o.remove && { remove: o.remove.filter((k) => !moduleOff.has(k)) }),
          }
        : o,
    );
  const graphVisible = ops.some(
    (o) => o.kind === 'createTask' || o.kind === 'updateTask' || o.kind === 'linkPrecedes' || o.kind === 'linkContains',
  );

  // ── The new tasks as a tree ───────────────────────────────────────────
  const plan = useMemo(() => {
    const creates = ops.map((o, i) => [o, i] as const).filter((x): x is [CreateOp, number] => x[0].kind === 'createTask');
    if (creates.length === 0) return null;
    const newIds = new Set(creates.map(([c]) => c.tempId));
    const opIndexOf = new Map(creates.map(([c, i]) => [c.tempId, i] as const));
    // A throwaway index over just the new tasks (plus their links among
    // themselves) gives the order siblings are to be done in.
    const now = Date.now();
    const fake: Task[] = creates.map(([c]) => ({ id: c.tempId, title: c.title, status: 'todo', createdAt: now, updatedAt: now }));
    const rels = ops.flatMap((o, i): TaskRelation[] => {
      if (o.kind === 'createTask' && o.parentRef && newIds.has(o.parentRef))
        return [{ id: `c${i}`, fromTaskId: o.parentRef, toTaskId: o.tempId, type: 'contains' as const, createdAt: now }];
      if (o.kind === 'linkPrecedes' && newIds.has(o.fromRef) && newIds.has(o.toRef))
        return [{ id: `p${i}`, fromTaskId: o.fromRef, toTaskId: o.toRef, type: 'precedes' as const, createdAt: now }];
      return [];
    });
    const index = buildTaskTreeIndex(fake, rels);
    // Group the tops by where they go: an existing task, or the top level.
    const groups = new Map<string, string[]>();
    for (const [c] of creates) {
      if (c.parentRef && newIds.has(c.parentRef)) continue;
      const anchor = c.parentRef ?? '';
      if (!groups.has(anchor)) groups.set(anchor, []);
      groups.get(anchor)!.push(c.tempId);
    }
    // Which existing task each new one follows (shown as "after X").
    const after = new Map<string, string[]>();
    for (const o of ops) {
      if (o.kind === 'linkPrecedes' && newIds.has(o.toRef) && !newIds.has(o.fromRef)) {
        if (!after.has(o.toRef)) after.set(o.toRef, []);
        after.get(o.toRef)!.push(o.fromRef);
      }
    }
    return { creates: new Map(creates.map(([c]) => [c.tempId, c] as const)), opIndexOf, index, groups, after, newIds };
  }, [ops]);

  // Ops shown as their own lines: not the creates (the tree) and not the
  // links that only order new siblings (the numbering shows those).
  const shown = shownOpIndices(ops);
  const isCascade = (o: ChangeOp): o is UpdateOp => o.kind === 'updateTask' && !!o.cascadeOf;
  const restIdx = shown.filter(
    (i) => ops[i]!.kind !== 'createTask' && ops[i]!.kind !== 'setModules' && !isCascade(ops[i]!),
  );
  // A cascade (plan_cascade) reads as one chain: the task that moved, then
  // everything that moves with it, each with its old → new date and why.
  const cascades = useMemo(() => {
    const groups = new Map<string, number[]>();
    ops.forEach((o, i) => {
      if (!isCascade(o)) return;
      const arr = groups.get(o.cascadeOf!) ?? [];
      arr.push(i);
      groups.set(o.cascadeOf!, arr);
    });
    return [...groups.entries()];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ops]);
  /** "Goal › Phase › Step" for an existing task. */
  const pathOf = (id: string): string => {
    if (!index) return titleOf(id);
    const parts: string[] = [];
    let cur: string | undefined = id;
    const seen = new Set<string>();
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      parts.unshift(titleOf(cur));
      cur = index.parentOf.get(cur);
    }
    return parts.join(' › ');
  };
  const setup = ops.find((o): o is SetupOp => o.kind === 'setModules');
  const setupIdx = setup ? ops.indexOf(setup) : -1;
  const shownChosen = shown.filter((i) => !off.has(i)).length;

  const verbStyle = {
    create: 'text-[var(--color-done)]',
    update: 'text-[var(--color-doing)]',
    progress: 'text-[var(--color-doing)]',
    link: 'text-[var(--color-fg-dim)]',
    journal: 'text-[var(--color-accent)]',
    memory: 'text-[var(--color-accent)]',
    setup: 'text-[var(--color-accent)]',
    today: 'text-[var(--color-accent)]',
    change: 'text-[var(--color-accent)]',
    folder: 'text-[var(--color-accent)]',
    stack: 'text-[var(--color-accent)]',
    record: 'text-[var(--color-accent)]',
  } as const;
  const VerbIcon = {
    create: Plus,
    update: Pencil,
    progress: ListChecks,
    link: Link2,
    journal: BookOpen,
    memory: Brain,
    setup: LayoutGrid,
    stack: Layers,
    today: CalendarCheck,
    change: Sprout,
    folder: FolderOpen,
    record: ClipboardCheck,
  } as const;

  const tick = (on: boolean, onClick: () => void, tipText: string) =>
    applied === null ? (
      <button
        onClick={onClick}
        className={clsx(
          'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors',
          on
            ? 'border-[var(--color-accent)] bg-[var(--color-accent)]/15 text-[var(--color-accent)]'
            : 'border-[var(--color-border)]',
        )}
        {...tip(tipText)}
      >
        {on && <Check size={ICON.sm} />}
      </button>
    ) : null;

  const renderNode = (id: string, depth: number, n: number | null): React.ReactNode => {
    if (!plan) return null;
    const c = plan.creates.get(id)!;
    const i = plan.opIndexOf.get(id)!;
    const isOff = off.has(i);
    const kids = orderSiblings(plan.index.childrenOf.get(id) ?? [], plan.index);
    const ordered = kids.length > 1 && kids.some((k) => (plan.index.predecessorsOf.get(k) ?? []).length > 0);
    const bits: string[] = [];
    if (c.estimateMinutes) bits.push(formatDurationMin(c.estimateMinutes));
    if (c.deadline && c.deadline > 0) bits.push(t('agent.plan.due', { d: localDateString(c.deadline) }));
    // A new goal's feasibility verdict rides on its row, not as a separate line.
    const verdict = ops.find(
      (o): o is Extract<ChangeOp, { kind: 'updateTask' }> =>
        o.kind === 'updateTask' && o.taskId === id && !!o.goalFeasibility,
    )?.goalFeasibility;
    if (verdict) bits.push(t(`agent.plan.verdict.${verdict.verdict}`));
    const follows = plan.after.get(id);
    return (
      <div key={id}>
        <div
          className={clsx('flex items-start gap-2 py-1 text-body', isOff && 'opacity-40')}
          style={{ paddingLeft: depth * 18 }}
        >
          {tick(!isOff, () => toggle(i), isOff ? t('agent.include') : t('agent.exclude'))}
          {n !== null && <span className="mt-px w-4 shrink-0 text-right text-caption tabular-nums text-[var(--color-fg-dim)]">{n}.</span>}
          <span className={clsx('min-w-0 flex-1 leading-snug', kids.length > 0 && 'font-medium', isOff && 'line-through')}>
            {!c.parentRef && kids.length > 0 && '⭐ '}
            {c.title}
            {follows && (
              <span className="ml-1.5 text-caption text-[var(--color-fg-dim)]">
                {t('agent.plan.after', { t: follows.map((f) => titleOf(f)).join('、') })}
              </span>
            )}
          </span>
          {bits.length > 0 && (
            <span className="mt-px shrink-0 text-caption tabular-nums text-[var(--color-fg-dim)]">{bits.join(' · ')}</span>
          )}
        </div>
        {!isOff && c.doneWhen && (
          <div
            className="text-caption text-[var(--color-fg-dim)] [overflow-wrap:anywhere]"
            style={{ paddingLeft: depth * 18 + (applied === null ? 24 : 0) + (n !== null ? 24 : 0) }}
          >
            {t('today.doneWhenIs', { v: c.doneWhen })}
          </div>
        )}
        {!isOff && <Why text={c.why} indent={depth * 18 + (applied === null ? 24 : 0) + (n !== null ? 24 : 0)} />}
        {kids.map((k, j) => renderNode(k, depth + 1, ordered ? j + 1 : null))}
      </div>
    );
  };

  const channels = CHANNELS.filter((ch) => views?.includes(ch.key));

  return (
    <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] overflow-hidden">
      <div className="flex items-center gap-1.5 px-2 py-2 border-b border-[var(--color-border)] bg-[var(--color-bg-elev)]">
        <button
          onClick={() => setCollapsed((c) => !c)}
          className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-[var(--color-fg-dim)] hover:text-[var(--color-fg)] hover:bg-[var(--color-bg-hover)]"
          {...tip(t(collapsed ? 'agent.expand' : 'agent.collapse'))}
        >
          {collapsed ? <ChevronRight size={ICON.md} /> : <ChevronDown size={ICON.md} />}
        </button>
        <span className="text-label font-medium text-[var(--color-fg-dim)]">
          {t('agent.proposedChanges', { n: shown.length })}
        </span>
        <span className="ml-auto flex items-center gap-2">
          {applied === 'accepted' && onUndo && (
            <button
              onClick={onUndo}
              disabled={busy}
              className="flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-caption text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)] disabled:opacity-40"
              {...tip(t('agent.undoHint'))}
            >
              <Undo2 size={ICON.sm} />
              {t('agent.undo')}
            </button>
          )}
          {applied === 'accepted' && (
            <span className="text-caption text-[var(--color-done)]">
              {t(autoApplied ? 'agent.autoApplied' : 'agent.applied')}
            </span>
          )}
          {applied === 'rejected' && (
            <span className="text-caption text-[var(--color-fg-dim)]">{t('agent.rejected')}</span>
          )}
          {applied === 'undone' && (
            <span className="text-caption text-[var(--color-fg-dim)]">{t('agent.undone')}</span>
          )}
        </span>
      </div>

      {!collapsed && (
        <>
          {setup && (
            <div className={clsx('border-b border-[var(--color-border)] px-3 py-2', off.has(setupIdx) && 'opacity-40')}>
              <div className="mb-1.5 flex items-center gap-2 text-label font-medium text-[var(--color-fg-dim)]">
                <LayoutGrid size={ICON.md} className="text-[var(--color-accent)]" />
                {t('agent.setup.title')}
              </div>
              {[...(setup.add ?? setup.views ?? []), ...(setup.remove ?? [])]
                .filter((v) => v !== 'agent' && isFeatureKey(v))
                .map((v) => {
                  const m = featureInfo(v);
                  const leaving = !!setup.remove?.includes(v);
                  const why = setup.reasons?.find((r) => r.key === v)?.why ?? modulePitch(m, prefs.language);
                  const on = !moduleOff.has(v);
                  return (
                    <div key={v} className={clsx('flex items-start gap-2 py-1 text-body', !on && 'opacity-40')}>
                      {tick(
                        on,
                        () =>
                          setModuleOff((prev) => {
                            const next = new Set(prev);
                            if (next.has(v)) next.delete(v);
                            else next.add(v);
                            return next;
                          }),
                        on ? t('agent.exclude') : t('agent.include'),
                      )}
                      <div className="min-w-0 flex-1">
                        {leaving && <span className="mr-1.5 text-label text-[var(--color-fg-dim)]">{t('agent.setup.off')}</span>}
                        {applied === 'accepted' && onShowTasks && !leaving && isViewKey(v) ? (
                          <button
                            onClick={() => onShowTasks(v, [])}
                            className="font-medium text-[var(--color-accent)] hover:underline"
                          >
                            {t(m.labelKey)}
                          </button>
                        ) : (
                          <span className="font-medium">{t(m.labelKey)}</span>
                        )}
                        <span className="ml-2 text-label leading-snug text-[var(--color-fg-dim)]">{why}</span>
                      </div>
                    </div>
                  );
                })}
              {setup.gamification !== undefined && (
                <div className="py-1 text-label text-[var(--color-fg-dim)]">
                  {t(setup.gamification ? 'agent.setup.gameOn' : 'agent.setup.gameOff')}
                </div>
              )}
              <div className="mt-1 text-caption text-[var(--color-fg-dim)]">{t('agent.setup.note')}</div>
            </div>
          )}

          {plan && (
            <div className="border-b border-[var(--color-border)] px-3 py-2">
              {[...plan.groups].map(([anchor, tops]) => {
                const ordered = orderSiblings(tops, plan.index);
                const numbered = ordered.length > 1 && ordered.some((k) => (plan.index.predecessorsOf.get(k) ?? []).length > 0);
                return (
                  <div key={anchor || '_top'} className="mb-1 last:mb-0">
                    <div className="mb-0.5 text-caption text-[var(--color-fg-dim)]">
                      {anchor ? (
                        <>
                          {t('agent.plan.into')}{' '}
                          <button
                            disabled={!onSelectTask}
                            onClick={() => onSelectTask?.(anchor)}
                            className="rounded border border-[var(--color-border)] bg-[var(--color-bg-elev)] px-1 text-caption text-[var(--color-fg)] enabled:hover:border-[var(--color-accent)]/60"
                          >
                            {pathOf(anchor)}
                          </button>
                        </>
                      ) : (
                        t('agent.plan.newGoal')
                      )}
                    </div>
                    {ordered.map((id, j) => renderNode(id, 0, numbered ? j + 1 : null))}
                  </div>
                );
              })}
            </div>
          )}

          {cascades.map(([origin, idxs]) => {
            const head = idxs.map((i) => ops[i] as UpdateOp).find((o) => o.taskId === origin);
            const followers = idxs.filter((i) => (ops[i] as UpdateOp).taskId !== origin);
            const date = (ms?: number) => (ms && ms > 0 ? localDateString(ms) : '—');
            return (
              <div key={`cascade-${origin}`} className="border-b border-[var(--color-border)] px-3 py-2">
                <div className="mb-1 flex items-center gap-2 text-label font-medium text-[var(--color-fg-dim)]">
                  <CalendarClock size={ICON.md} className="text-[var(--color-doing)]" />
                  {t('agent.cascade.title')}
                </div>
                <div className="mb-1 text-body leading-snug">
                  {t(followers.length ? 'agent.cascade.head' : 'agent.cascade.headAlone', {
                    t: titleOf(origin),
                    d: date(head?.deadline),
                    n: followers.length,
                  })}
                </div>
                <Why text={head?.why} />
                {idxs.map((i) => {
                  const o = ops[i] as UpdateOp;
                  const isOff = off.has(i);
                  const before = o.deadlineBefore ?? tasksById.get(o.taskId)?.deadline;
                  return (
                    <div key={i} className={clsx('py-0.5', isOff && 'opacity-40')}>
                      <div className="flex items-start gap-2 text-body">
                        {tick(!isOff, () => toggle(i), isOff ? t('agent.include') : t('agent.exclude'))}
                        <button
                          type="button"
                          disabled={!onSelectTask}
                          onClick={() => onSelectTask?.(o.taskId)}
                          className={clsx('min-w-0 flex-1 truncate text-left leading-snug enabled:hover:underline', isOff && 'line-through')}
                        >
                          {titleOf(o.taskId)}
                        </button>
                        <span className="mt-px shrink-0 text-caption tabular-nums">
                          <span className="text-[var(--color-fg-dim)] line-through">{date(before)}</span>
                          {' → '}
                          <span className="text-[var(--color-doing)]">{date(o.deadline)}</span>
                        </span>
                      </div>
                      {o.taskId !== origin && !isOff && <Why text={o.why} indent={applied === null ? 24 : 0} />}
                    </div>
                  );
                })}
              </div>
            );
          })}

          {restIdx.length > 0 && (
            <ul className="divide-y divide-[var(--color-border)]">
              {restIdx.map((i) => {
                const op = ops[i]!;
                const d = describeOp(op, titleOf);
                const Icon = VerbIcon[d.verb];
                const isOff = off.has(i);
                const target = opTaskTarget(op);
                const details = describeOpDetails(op, existing, typeLabel);
                const canOpen = !!(target?.isExisting && onSelectTask);
                return (
                  <li key={i} className={clsx('flex flex-col gap-1 px-3 py-2 text-body', isOff && 'opacity-40')}>
                    <div className="flex items-start gap-2">
                      {tick(!isOff, () => toggle(i), isOff ? t('agent.include') : t('agent.exclude'))}
                      <Icon size={ICON.md} className={clsx('mt-1 shrink-0', verbStyle[d.verb])} />
                      {target ? (
                        <button
                          type="button"
                          disabled={!canOpen}
                          onClick={() => canOpen && onSelectTask!(target.ref)}
                          {...tip(canOpen ? t('agent.openTask') : undefined)}
                          className={clsx(
                            'min-w-0 max-w-full truncate rounded-md border border-[var(--color-border)] bg-[var(--color-bg-elev)] px-1.5 py-0.5 text-left text-label text-[var(--color-fg)]',
                            canOpen
                              ? 'cursor-pointer hover:border-[var(--color-accent)]/60 hover:bg-[var(--color-bg-hover)]'
                              : 'cursor-default',
                          )}
                        >
                          {titleOf(target.ref)}
                        </button>
                      ) : (
                        <span className="min-w-0 leading-snug [overflow-wrap:anywhere]">{d.text}</span>
                      )}
                    </div>
                    {!isOff && <Why text={op.why} indent={applied === null ? 36 : 20} />}
                    {details && details.length > 0 && (
                      <div className="ml-9 flex max-w-full flex-col gap-px overflow-x-auto rounded-md border border-[var(--color-border)] bg-[var(--color-bg-elev)] py-1 font-mono text-caption leading-snug">
                        {details.map((ln, k) => (
                          <div
                            key={k}
                            className={clsx(
                              'flex gap-1.5 whitespace-pre-wrap break-words px-2',
                              ln.kind === '+' && 'bg-[var(--color-done)]/12 text-[var(--color-done)]',
                              ln.kind === '-' && 'bg-[var(--color-blocked)]/12 text-[var(--color-blocked)] line-through',
                              ln.kind === '~' && 'bg-[var(--color-doing)]/12 text-[var(--color-doing)]',
                              ln.kind === '=' && 'text-[var(--color-fg-dim)]',
                            )}
                          >
                            <span className="select-none opacity-70">
                              {ln.kind === '+' ? '+' : ln.kind === '-' ? '−' : ' '}
                            </span>
                            <span className="min-w-0 break-words">{ln.text}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          {applied === null && (
            <div className="flex flex-wrap items-center justify-end gap-2 px-3 py-2">
              {onShowInGraph && graphVisible && (
                <button
                  onClick={onShowInGraph}
                  disabled={busy}
                  className="mr-auto flex items-center gap-1 whitespace-nowrap rounded-md px-2.5 py-1 text-label text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)] disabled:opacity-40"
                >
                  <Network size={ICON.md} />
                  {t('agent.showInGraph')}
                </button>
              )}
              <button
                onClick={onReject}
                disabled={busy}
                className="flex items-center gap-1 whitespace-nowrap rounded-md px-2.5 py-1 text-label text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)] disabled:opacity-40"
              >
                <X size={ICON.md} />
                {t('agent.reject')}
              </button>
              <button
                onClick={() => onApply(chosen)}
                disabled={busy || chosen.length === 0}
                className="flex items-center gap-1 whitespace-nowrap rounded-md bg-[var(--color-accent-fill)] px-2.5 py-1 text-label font-medium text-[var(--color-on-accent)] hover:opacity-90 disabled:opacity-40"
              >
                <Check size={ICON.md} />
                {t('agent.accept', { n: shownChosen })}
              </button>
            </div>
          )}

          {applied === 'accepted' && createdIds && createdIds.length > 0 && onShowTasks && channels.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 px-3 py-2">
              <span className="mr-1 text-caption text-[var(--color-fg-dim)]">{t('agent.handoff.label')}</span>
              {channels.map((ch) => {
                const Icon = ch.icon;
                return (
                  <button
                    key={ch.key}
                    onClick={() => onShowTasks(ch.key, createdIds)}
                    className="flex items-center gap-1 rounded-md border border-[var(--color-border)] px-2 py-0.5 text-label text-[var(--color-fg)] hover:border-[var(--color-accent)]/60 hover:bg-[var(--color-bg-hover)]"
                  >
                    <Icon size={ICON.sm} />
                    {t(ch.labelKey)}
                  </button>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
