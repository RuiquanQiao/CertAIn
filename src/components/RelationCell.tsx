import { useEffect, useMemo, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import clsx from 'clsx';
import type { Task } from '@/types/domain';
import { useT } from '@/lib/i18n';
import { RelationChip } from './RelationChip';
import { StatusBadge } from './StatusBadge';
import { tip } from '@/components/ui/tip';
import { DropPanel } from '@/components/ui/DropPanel';
import { ICON } from '@/lib/iconSize';

export interface RelationCellProps {
  /** Currently linked tasks (shown as chips). */
  linked: Task[];
  /** All tasks (for the picker candidate list). */
  allTasks: Task[];
  /** IDs to exclude from the picker (self, descendants, already-linked, …). */
  excludeIds: Set<string>;
  /** Called when the user picks an existing task. */
  onLink: (taskId: string) => Promise<void> | void;
  /** Called when the user removes an existing link from a chip. */
  onUnlink: (taskId: string) => Promise<void> | void;
  /** Optional: called when the user types a fresh title and chooses "Create". Should create the task and link it. */
  onCreate?: (title: string) => Promise<void> | void;
  /** Click on a chip's title — usually opens the detail panel. */
  onSelectTask: (taskId: string) => void;
  /** If false, hides the "+" once one task is linked (e.g. single-parent column). */
  multi?: boolean;
  /** Placeholder text in the empty state. */
  placeholder?: string;
  /** `cell`: chips in a table cell, the "+" shown when the row is pointed at (a
   *  `group` ancestor). `property`: a row of the detail panel, one task a line;
   *  empty, the whole row opens the picker. */
  variant?: 'cell' | 'property';
  /** Hard cap on chips rendered before collapsing the rest under a "+N"
   *  overflow button. Used by the table view to keep wide-fan-out cells
   *  (e.g. a course with 12 weeks of sub-items) from blowing up the row
   *  height. Undefined = no cap. */
  maxVisible?: number;
  /** Click handler for the "+N" overflow chip. Typically opens the owning
   *  task's detail panel where the full list is visible. */
  onShowMore?: () => void;
}

export function RelationCell({
  linked,
  allTasks,
  excludeIds,
  onLink,
  onUnlink,
  onCreate,
  onSelectTask,
  multi = true,
  placeholder,
  variant = 'cell',
  maxVisible,
  onShowMore,
}: RelationCellProps) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);
  const resolvedPlaceholder = placeholder ?? t('relation.add');

  const canAddMore = multi || linked.length === 0;

  // Close on outside click / Esc
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) {
        setOpen(false);
        setFilter('');
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault(); // the picker only, not the panel around it
        setOpen(false);
        setFilter('');
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const candidates = useMemo(() => {
    const lower = filter.trim().toLowerCase();
    return allTasks
      .filter((t) => !excludeIds.has(t.id))
      .filter((t) => (lower ? t.title.toLowerCase().includes(lower) : true))
      .slice(0, 8);
  }, [allTasks, excludeIds, filter]);

  const trimmedFilter = filter.trim();
  const exactMatch = candidates.some((c) => c.title.toLowerCase() === trimmedFilter.toLowerCase());
  const showCreate = !!onCreate && !!trimmedFilter && !exactMatch;

  // Truncate the chip strip to `maxVisible`; the remainder collapses behind
  // a "+N" chip whose click hands off to `onShowMore`. The add ("+") button,
  // picker, and link/unlink behaviour are unaffected — only the visible
  // portion of `linked` is constrained.
  const overflow =
    maxVisible !== undefined && linked.length > maxVisible ? linked.length - maxVisible : 0;
  const visibleLinked = overflow > 0 ? linked.slice(0, maxVisible) : linked;

  const property = variant === 'property';
  const toggle = (e: React.MouseEvent) => {
    e.stopPropagation();
    setOpen((o) => !o);
  };
  if (property && linked.length === 0 && !open) {
    return (
      <button
        onClick={toggle}
        {...tip(resolvedPlaceholder)}
        className="flex min-h-[1.875rem] w-full items-center rounded border border-transparent px-2 text-left text-body text-[var(--color-fg-dim)]/75 transition-colors hover:bg-[var(--color-bg-hover)]"
      >
        {t('detail.empty')}
      </button>
    );
  }

  return (
    <div
      ref={rootRef}
      className={
        property
          ? clsx('group relative flex min-h-[1.875rem] w-full flex-col justify-center rounded focus-within:pr-7 hover:pr-7', open && 'bg-[var(--color-bg-hover)]')
          : 'relative flex flex-wrap items-center gap-1 min-h-[24px]'
      }
    >
      {visibleLinked.map((t) => (
        <RelationChip
          key={t.id}
          task={t}
          variant={variant}
          onSelect={onSelectTask}
          onUnlink={() => void onUnlink(t.id)}
        />
      ))}
      {overflow > 0 && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            onShowMore?.();
          }}
          {...tip(t('relation.moreTooltip', { n: String(overflow) }))}
          className="inline-flex items-center px-1.5 py-0.5 rounded text-caption text-[var(--color-fg-dim)] border border-[var(--color-border)] bg-[var(--color-bg)] hover:text-[var(--color-accent)] hover:border-[var(--color-accent)]/60"
        >
          +{overflow}
        </button>
      )}
      {canAddMore && (
        <button
          onClick={toggle}
          {...tip(property ? resolvedPlaceholder : undefined)}
          aria-label={resolvedPlaceholder}
          className={clsx(
            'hit inline-flex items-center gap-0.5 rounded text-[var(--color-fg-dim)] opacity-0 transition-opacity hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)] group-hover:opacity-100 focus:opacity-100',
            property ? 'absolute right-0.5 top-[0.1875rem] p-1' : 'px-1 py-0.5 text-caption',
          )}
        >
          <Plus size={property ? ICON.lg : ICON.sm} />
          {!property && linked.length === 0 && <span>{resolvedPlaceholder.replace(/^\+\s*/, '')}</span>}
        </button>
      )}
      {open && (
        <DropPanel
          className="w-64 rounded-md border border-[var(--color-border)] bg-[var(--color-bg)] shadow-lg"
          onClick={(e) => e.stopPropagation()}
        >
          <input
            autoFocus
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder={t('relation.searchPlaceholder')}
            className="w-full bg-transparent outline-none px-2 py-1.5 text-body border-b border-[var(--color-border)] placeholder:text-[var(--color-fg-dim)]"
            onKeyDown={async (e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                if (candidates[0]) {
                  await onLink(candidates[0].id);
                  setOpen(false);
                  setFilter('');
                } else if (showCreate && onCreate) {
                  await onCreate(trimmedFilter);
                  setOpen(false);
                  setFilter('');
                }
              }
            }}
          />
          <div className="max-h-56 overflow-auto py-1">
            {candidates.length === 0 && !showCreate && (
              <div className="px-2 py-1.5 text-label text-[var(--color-fg-dim)]">{t('relation.noCandidates')}</div>
            )}
            {candidates.map((t) => (
              <button
                key={t.id}
                onClick={async () => {
                  await onLink(t.id);
                  setOpen(false);
                  setFilter('');
                }}
                className="flex items-center gap-2 w-full px-2 py-1 text-body text-left hover:bg-[var(--color-bg-hover)]"
              >
                <StatusBadge status={t.status} />
                <span className="truncate">{t.title}</span>
              </button>
            ))}
            {showCreate && (
              <button
                onClick={async () => {
                  await onCreate!(trimmedFilter);
                  setOpen(false);
                  setFilter('');
                }}
                className="flex items-center gap-2 w-full px-2 py-1 text-body text-left text-[var(--color-accent)] hover:bg-[var(--color-bg-hover)]"
              >
                <Plus size={ICON.sm} />
                <span className="truncate">{t('relation.create', { title: trimmedFilter })}</span>
              </button>
            )}
          </div>
        </DropPanel>
      )}
    </div>
  );
}
