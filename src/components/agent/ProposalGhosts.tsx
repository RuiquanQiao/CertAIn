import { memo } from 'react';
import { Check, Crosshair, Sparkles, X } from 'lucide-react';
import clsx from 'clsx';
import { describeOp, shownOpIndices, type ChangeOp } from '@/lib/agent/changeset';
import type { ProposalLayout } from '@/lib/agent/proposalLayout';
import { formatDurationMin } from '@/lib/duration';
import { localDateString } from '@/lib/calendarDays';
import { useT } from '@/lib/i18n';
import { tip } from '@/components/ui/tip';
import { ICON } from '@/lib/iconSize';

/**
 * The agent's undecided proposal drawn ON the relation graph (docs/ai-agent.md
 * 6.4 + X6): dashed ghost boxes exactly where — and as big as — the new
 * tasks will be once accepted (new boxes holding their children, chains in
 * rows), dashed arrows for the proposed order, a dashed outline round each
 * existing task it would change and round the size an existing box will grow
 * to. Click a ghost to leave it out (its subtree and links go with it) or put
 * it back. World-space, rendered inside the graph's scaled node layer.
 *
 * Display only: nothing here is in the graph's layout, nothing is written,
 * no real node moves (P0 / V0). Positions come from `layoutProposal`.
 */
export const ProposalGhostLayer = memo(function ProposalGhostLayer({
  layout,
  ops,
  off,
  titleOf,
  onToggle,
}: {
  layout: ProposalLayout;
  ops: ChangeOp[];
  /** Op indices currently left out (already closed over dependents). */
  off: ReadonlySet<number>;
  titleOf: (ref: string) => string;
  onToggle: (opIndex: number) => void;
}) {
  const t = useT();
  // Badges for updates aimed at a task created in this same proposal (e.g. a
  // feasibility verdict on a new goal): shown on its ghost card.
  const badgesFor = (tempId: string) =>
    ops.flatMap((op, i) =>
      op.kind === 'updateTask' && op.taskId === tempId && op.goalFeasibility
        ? [{ i, text: t('graph.proposal.feasibility', { v: op.goalFeasibility.verdict }) }]
        : [],
    );

  return (
    <>
      {layout.growth.map((g) => (
        <div
          key={`ghost-grow-${g.taskId}`}
          className="absolute rounded-lg"
          style={{
            left: g.box.x,
            top: g.box.y,
            width: g.box.w,
            height: g.box.h,
            border: '1.5px dashed color-mix(in srgb, var(--color-accent) 55%, transparent)',
            pointerEvents: 'none',
          }}
        />
      ))}
      {layout.outlines.map((o) => {
        const d = describeOp(ops[o.opIndex]!, titleOf).text;
        const short = d.includes('：') ? d.slice(d.indexOf('：') + 1) : d;
        return (
          <div
            key={`ghost-outline-${o.opIndex}`}
            className={clsx('absolute rounded-lg', off.has(o.opIndex) && 'opacity-30')}
            style={{
              left: o.box.x - 4,
              top: o.box.y - 4,
              width: o.box.w + 8,
              height: o.box.h + 8,
              border: '2px dashed var(--color-accent)',
              pointerEvents: 'none',
            }}
          >
            <span
              data-graph-node
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => onToggle(o.opIndex)}
              {...tip(d)}
              className="absolute -top-6 right-0 max-w-[320px] cursor-pointer truncate rounded-md bg-[var(--color-accent-fill)] px-1.5 py-0.5 text-caption text-[var(--color-on-accent)] shadow"
              style={{ pointerEvents: 'auto' }}
            >
              <Sparkles size={ICON.xs} className="mr-1 inline" />
              {short}
            </span>
          </div>
        );
      })}

      <svg
        className="absolute top-0 left-0"
        width={1}
        height={1}
        style={{ overflow: 'visible', pointerEvents: 'none' }}
      >
        <defs>
          <marker id="ghost-arrowhead" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--color-accent)" />
          </marker>
        </defs>
        {layout.arrows.map((a) => {
          // Same shape as a real precedence line: out of the predecessor's right
          // side, into the successor's left side, control points half the
          // horizontal span (capped) so it reads as a sigmoid.
          const c = Math.max(24, Math.min(200, Math.abs(a.to.x - a.from.x) / 2));
          return (
            <path
              key={`ghost-arrow-${a.opIndex}`}
              d={`M ${a.from.x} ${a.from.y} C ${a.from.x + c} ${a.from.y}, ${a.to.x - c} ${a.to.y}, ${a.to.x - 2} ${a.to.y}`}
              fill="none"
              stroke="var(--color-accent)"
              strokeWidth={1.5}
              strokeDasharray="6 4"
              markerEnd="url(#ghost-arrowhead)"
              opacity={off.has(a.opIndex) ? 0.25 : 0.9}
            />
          );
        })}
      </svg>

      {layout.cards.map((c) => {
        const op = ops[c.opIndex];
        if (op?.kind !== 'createTask') return null;
        const isOff = off.has(c.opIndex);
        const bits: string[] = [];
        if (op.estimateMinutes) bits.push(t('graph.proposal.estimate', { d: formatDurationMin(op.estimateMinutes) }));
        if (op.deadline) bits.push(t('graph.proposal.deadline', { d: localDateString(op.deadline) }));
        const badges = badgesFor(op.tempId);
        return (
          <div
            key={`ghost-${c.opIndex}`}
            data-graph-node
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => onToggle(c.opIndex)}
            {...tip(isOff ? t('graph.proposal.include') : t('graph.proposal.exclude'))}
            className={clsx(
              'absolute flex cursor-pointer items-start gap-1.5 rounded-md px-3 text-body transition-opacity',
              c.isContainer ? 'pt-1.5' : 'pt-2 shadow-sm',
              isOff ? 'opacity-35' : 'opacity-95',
            )}
            style={{
              left: c.x,
              top: c.y,
              width: c.w,
              height: c.h,
              border: '1.5px dashed var(--color-accent)',
              background: c.isContainer
                ? 'color-mix(in srgb, var(--color-bg) 70%, var(--color-accent) 6%)'
                : 'color-mix(in srgb, var(--color-bg-elev) 88%, var(--color-accent) 12%)',
              pointerEvents: 'auto',
            }}
          >
            <span
              className={clsx(
                'mt-[3px] flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border',
                isOff
                  ? 'border-[var(--color-border)]'
                  : 'border-[var(--color-accent)] bg-[var(--color-accent)]/15 text-[var(--color-accent)]',
              )}
            >
              {!isOff && <Check size={ICON.xs} />}
            </span>
            <span
              className={clsx(
                'min-w-0 flex-1 break-words font-medium leading-5',
                isOff && 'line-through',
              )}
            >
              {!op.parentRef && '⭐ '}
              {op.title}
            </span>
            {/* In the corner a real task has its figures in, never beside the title. */}
            <span className="absolute bottom-2 right-3 flex items-center gap-1.5 whitespace-nowrap text-micro leading-none tabular-nums text-[var(--color-fg-dim)]">
              {badges.map((b) => <span key={b.i} className="text-[var(--color-accent)]">{b.text}</span>)}
              {bits.join(' · ')}
            </span>
          </div>
        );
      })}
    </>
  );
});

/** Screen-space bar over the graph while a proposal is pending: what it adds
 *  up to, a button to bring it into view, and accept / reject. */
export function ProposalBar({
  ops,
  off,
  busy,
  canFocus,
  onFocus,
  onAccept,
  onReject,
}: {
  ops: ChangeOp[];
  off: ReadonlySet<number>;
  busy: boolean;
  canFocus: boolean;
  onFocus: () => void;
  onAccept: () => void;
  onReject: () => void;
}) {
  const t = useT();
  const count = (k: ChangeOp['kind']) => ops.filter((o) => o.kind === k).length;
  // "Changes" = edits to tasks that already exist. An update aimed at a task
  // this same proposal creates (a new goal's feasibility) is a badge on that
  // ghost, not a separate change.
  const newIds = new Set(ops.flatMap((o) => (o.kind === 'createTask' ? [o.tempId] : [])));
  const changes = ops.filter(
    (o) =>
      (o.kind === 'updateTask' && !newIds.has(o.taskId)) ||
      (o.kind === 'linkContains' && !newIds.has(o.childRef)),
  ).length;
  const elsewhere = ops.filter(
    (o) => o.kind === 'addJournal' || o.kind === 'remember' || o.kind === 'setRule' || o.kind === 'updateProgress',
  ).length;
  // Same count as the review card: what a person sees as items.
  const chosen = shownOpIndices(ops).filter((i) => !off.has(i)).length;
  const parts = [
    count('createTask') && t('graph.proposal.creates', { n: String(count('createTask')) }),
    count('linkPrecedes') && t('graph.proposal.links', { n: String(count('linkPrecedes')) }),
    changes && t('graph.proposal.updates', { n: String(changes) }),
    elsewhere && t('graph.proposal.elsewhere', { n: String(elsewhere) }),
  ].filter(Boolean);
  return (
    <div
      data-graph-node
      onPointerDown={(e) => e.stopPropagation()}
      className="pointer-events-auto flex items-center gap-2 whitespace-nowrap rounded-lg border border-[var(--color-accent)]/50 bg-[var(--color-bg-elev)] px-3 py-1.5 text-label shadow-lg"
    >
      <Sparkles size={ICON.md} className="shrink-0 text-[var(--color-accent)]" />
      <span className="text-[var(--color-fg)]" {...tip(t('graph.proposal.hint'))}>
        {t('graph.proposal.title')}
      </span>
      <span className="text-[var(--color-fg-dim)]">{parts.join(' · ')}</span>
      {canFocus && (
        <button
          onClick={onFocus}
          className="flex items-center gap-1 rounded-md px-2 py-0.5 text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
        >
          <Crosshair size={ICON.sm} />
          {t('graph.proposal.focus')}
        </button>
      )}
      <button
        onClick={onReject}
        disabled={busy}
        className="flex items-center gap-1 rounded-md px-2 py-0.5 text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)] disabled:opacity-40"
      >
        <X size={ICON.sm} />
        {t('agent.reject')}
      </button>
      <button
        onClick={onAccept}
        disabled={busy || chosen === 0}
        className="flex items-center gap-1 rounded-md bg-[var(--color-accent-fill)] px-2 py-0.5 font-medium text-[var(--color-on-accent)] hover:opacity-90 disabled:opacity-40"
      >
        <Check size={ICON.sm} />
        {t('agent.accept', { n: String(chosen) })}
      </button>
    </div>
  );
}
