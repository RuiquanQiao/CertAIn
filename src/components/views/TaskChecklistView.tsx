import { TellAssistant } from '../TellAssistant';
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronRight, ListChecks, Plus } from 'lucide-react';
import clsx from 'clsx';
import type { Task } from '@/types/domain';
import { STATUS_TODO } from '@/types/domain';
import { store } from '@/db';
import { useT } from '@/lib/i18n';
import { formatDurationMin } from '@/lib/duration';
import { localDateString } from '@/lib/calendarDays';
import { rollupSum, type TaskTreeIndex } from '@/lib/taskTree';
import { ancestorsToOpen, orderRoots, orderSiblings } from '@/lib/checklist';
import { TimerCell } from '../TimerCell';
import { donePatch } from '@/lib/today';
import { persistDisposable } from '@/lib/persistedPrefs';
import { tip } from '@/components/ui/tip';
import { ICON } from '@/lib/iconSize';

/**
 * Checklist view — the simplest channel onto the task tree
 * (docs/views/checklist.md 第九部分 L0–L3; docs/ai-agent.md X5).
 *
 * For someone who doesn't want to learn a tool: big things with their small
 * things nested underneath, a box to tick, nothing else to understand. Same
 * tasks as every other view — ticking here is marking done anywhere.
 *
 * Read top to bottom it is the order to do things in: siblings follow their
 * `precedes` links (`orderSiblings`), unfinished goals sit above finished
 * ones, newest goals first.
 *
 * `highlight` is how the assistant hands over what it just created: the rows
 * are opened up, scrolled to, and lit for a moment.
 */

const OPEN_KEY = 'certain.checklistOpen.v1';
const HIDE_DONE_KEY = 'certain.checklistHideDone.v1';

function readSet(key: string): Set<string> {
  try {
    const raw = window.localStorage.getItem(key);
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set();
  }
}

/** Which rows are open is a convenience, not user data: losing it costs a
 *  click, so it is written as disposable (lib/persistedPrefs.ts). */
function writeSet(key: string, s: Set<string>) {
  persistDisposable(key, [...s]);
}

const isFinished = (t: Task) => t.status === 'done' || t.status === 'dropped';

async function setDone(task: Task, done: boolean) {
  await store.updateTask(task.id, donePatch(task, done, Date.now()));
}

export function TaskChecklistView({
  tasks,
  index,
  onChange,
  onSelect,
  activeTimerTaskId,
  onStartTimer,
  onStopTimer,
  highlight,
}: {
  tasks: Task[];
  index: TaskTreeIndex;
  onChange: () => void;
  onSelect: (id: string) => void;
  activeTimerTaskId: string | null;
  onStartTimer: (taskId: string) => Promise<void> | void;
  onStopTimer: () => Promise<void> | void;
  /** Tasks to bring into view and light up (a nonce re-triggers). */
  highlight?: { ids: string[]; nonce: number } | null;
}) {
  const t = useT();
  const byId = useMemo(() => new Map(tasks.map((x) => [x.id, x] as const)), [tasks]);
  const [open, setOpen] = useState<Set<string>>(() => readSet(OPEN_KEY));
  const [hideDone, setHideDone] = useState(() => {
    try {
      return window.localStorage.getItem(HIDE_DONE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [lit, setLit] = useState<Set<string>>(new Set());
  const [addingUnder, setAddingUnder] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const estOwn = useMemo(() => {
    const m = new Map(index.hiddenEstimates);
    for (const x of tasks) if (x.estimateMinutes) m.set(x.id, x.estimateMinutes);
    return m;
  }, [tasks, index]);

  const toggleOpen = (id: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      writeSet(OPEN_KEY, next);
      return next;
    });

  // Hand-over from the assistant: open the path to each task, then scroll the
  // first one into view (before paint, so nothing jumps) and light them up.
  useEffect(() => {
    if (!highlight?.ids.length) return;
    // The path down to each new task, and everything new inside it — the
    // hand-over is for seeing the whole plan, not one folded row.
    const need = ancestorsToOpen(highlight.ids, index);
    const stack = [...highlight.ids];
    while (stack.length) {
      const id = stack.pop()!;
      const kids = index.childrenOf.get(id) ?? [];
      if (kids.length) {
        need.add(id);
        stack.push(...kids);
      }
    }
    setOpen((prev) => {
      const next = new Set(prev);
      for (const id of need) next.add(id);
      writeSet(OPEN_KEY, next);
      return next;
    });
    if (hideDone && highlight.ids.some((id) => byId.get(id) && isFinished(byId.get(id)!))) setHideDone(false);
    setLit(new Set(highlight.ids));
    const timer = setTimeout(() => setLit(new Set()), 2600);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [highlight?.nonce]);
  useLayoutEffect(() => {
    if (!lit.size) return;
    const first = scrollRef.current?.querySelector('[data-lit="1"]');
    first?.scrollIntoView({ block: 'center' });
  }, [lit]);

  const roots = useMemo(() => {
    const r = orderRoots(index, byId);
    return hideDone ? r.filter((id) => byId.get(id) && !isFinished(byId.get(id)!)) : r;
  }, [index, byId, hideDone]);

  const addTask = async (title: string, parentId: string | null) => {
    const clean = title.trim();
    if (!clean) return;
    const created = await store.createTask({ title: clean, status: STATUS_TODO });
    if (parentId) {
      await store.createRelation({ fromTaskId: parentId, toTaskId: created.id, type: 'contains' });
      setOpen((prev) => {
        const next = new Set(prev).add(parentId);
        writeSet(OPEN_KEY, next);
        return next;
      });
    }
    onChange();
  };

  const rows: React.ReactNode[] = [];
  const walk = (id: string, depth: number) => {
    const task = byId.get(id);
    if (!task) return;
    if (hideDone && isFinished(task)) return;
    const kids = orderSiblings(index.childrenOf.get(id) ?? [], index);
    const visibleKids = hideDone ? kids.filter((k) => byId.get(k) && !isFinished(byId.get(k)!)) : kids;
    const isOpen = open.has(id);
    const est = rollupSum(id, estOwn, index);
    const doneKids = kids.filter((k) => byId.get(k)?.status === 'done').length;
    rows.push(
      <Row
        key={id}
        task={task}
        depth={depth}
        hasKids={kids.length > 0}
        isOpen={isOpen}
        lit={lit.has(id)}
        estimate={est > 0 ? formatDurationMin(est) : null}
        deadline={task.deadline ? localDateString(task.deadline) : null}
        kidsLabel={kids.length > 0 ? `${doneKids}/${kids.length}` : null}
        isActive={activeTimerTaskId === id}
        onToggleOpen={toggleOpen}
        onToggleDone={async (tk, d) => {
          await setDone(tk, d);
          onChange();
        }}
        onSelect={onSelect}
        onAddChild={(pid) => setAddingUnder(pid)}
        onStartTimer={onStartTimer}
        onStopTimer={onStopTimer}
        addChildTip={t('checklist.addChild')}
      />,
    );
    if (isOpen || addingUnder === id) {
      for (const k of visibleKids) walk(k, depth + 1);
      if (addingUnder === id) {
        rows.push(
          <AddRow
            key={`add-${id}`}
            depth={depth + 1}
            placeholder={t('checklist.addChildPlaceholder')}
            autoFocus
            onSubmit={(title) => void addTask(title, id)}
            onDone={() => setAddingUnder(null)}
          />,
        );
      }
    }
  };
  for (const r of roots) walk(r, 0);

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-3 border-b border-[var(--color-border)] px-4 py-2">
        <ListChecks size={ICON.lg} className="text-[var(--color-fg-dim)]" />
        <span className="text-body font-medium">{t('view.checklist')}</span>
        <button
          onClick={() => {
            const next = !hideDone;
            setHideDone(next);
            try {
              window.localStorage.setItem(HIDE_DONE_KEY, next ? '1' : '0');
            } catch {
              /* convenience only */
            }
          }}
          className={clsx(
            'ml-auto flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-label transition-colors',
            hideDone
              ? 'border-[var(--color-accent)]/50 bg-[var(--color-accent)]/10 text-[var(--color-fg)]'
              : 'border-[var(--color-border)] text-[var(--color-fg-dim)] hover:text-[var(--color-fg)]',
          )}
        >
          {hideDone && <Check size={ICON.sm} />}
          {t('checklist.hideDone')}
        </button>
      </div>
      <div ref={scrollRef} className="check-rows flex-1 overflow-y-auto px-4 py-3">
        <AddRow depth={0} placeholder={t('checklist.addRootPlaceholder')} onSubmit={(title) => void addTask(title, null)} />
        {rows}
        {roots.length === 0 && (
          <div className="mt-10 text-center text-[var(--color-fg-dim)]"><TellAssistant className="mx-auto" /><p className="mt-6 text-label">{t('checklist.empty')}</p></div>
        )}
      </div>
    </div>
  );
}

const Row = memo(function Row({
  task,
  depth,
  hasKids,
  isOpen,
  lit,
  estimate,
  deadline,
  kidsLabel,
  isActive,
  onToggleOpen,
  onToggleDone,
  onSelect,
  onAddChild,
  onStartTimer,
  onStopTimer,
  addChildTip,
}: {
  task: Task;
  depth: number;
  hasKids: boolean;
  isOpen: boolean;
  lit: boolean;
  estimate: string | null;
  deadline: string | null;
  kidsLabel: string | null;
  isActive: boolean;
  onToggleOpen: (id: string) => void;
  onToggleDone: (task: Task, done: boolean) => void;
  onSelect: (id: string) => void;
  onAddChild: (id: string) => void;
  onStartTimer: (taskId: string) => Promise<void> | void;
  onStopTimer: () => Promise<void> | void;
  addChildTip: string;
}) {
  const t = useT();
  const done = task.status === 'done';
  const dropped = task.status === 'dropped';
  return (
    <div
      data-lit={lit ? '1' : undefined}
      data-task-id={task.id}
      className={clsx(
        'data-line group min-h-[32px] rounded-md pr-2 transition-colors duration-700',
        lit ? 'bg-[var(--color-accent)]/15' : 'hover:bg-[var(--color-bg-hover)]',
      )}
    >
      <div className="flex min-w-0 items-center gap-1.5" style={{ paddingLeft: 4 + depth * 22 }}>
      <button
        onClick={() => hasKids && onToggleOpen(task.id)}
        aria-expanded={hasKids ? isOpen : undefined}
        aria-label={t(isOpen ? 'tree.collapse' : 'tree.expand')}
        className={clsx(
          'flex h-6 w-6 shrink-0 items-center justify-center rounded text-[var(--color-fg-dim)]',
          hasKids ? 'hover:text-[var(--color-fg)]' : 'invisible',
        )}
      >
        {isOpen ? <ChevronDown size={ICON.md} /> : <ChevronRight size={ICON.md} />}
      </button>
      <button
        onClick={() => onToggleDone(task, !done)}
        role="checkbox"
        aria-checked={done}
        aria-label={t('checklist.done', { name: task.title })}
        className={clsx(
          'flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded border transition-colors',
          done
            ? 'border-[var(--color-done)] bg-[var(--color-done)] text-white'
            : 'border-[var(--color-fg-dim)]/60 hover:border-[var(--color-accent)]',
        )}
      >
        {done && <Check size={ICON.sm} strokeWidth={3} />}
      </button>
      <button
        onClick={() => onSelect(task.id)}
        className={clsx(
          'min-w-0 flex-1 truncate text-left text-body',
          depth === 0 && 'font-medium',
          (done || dropped) && 'text-[var(--color-fg-dim)] line-through',
        )}
      >
        {task.title}
      </button>
      </div>
      <span className="text-right text-caption tabular-nums text-[var(--color-fg-dim)]">{kidsLabel}</span>
      <span className="text-right text-caption tabular-nums text-[var(--color-fg-dim)]">{estimate}</span>
      <span className="text-right text-caption tabular-nums text-[var(--color-fg-dim)]">{deadline}</span>
      <button
        onClick={() => onAddChild(task.id)}
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-[var(--color-fg-dim)] opacity-0 hover:text-[var(--color-fg)] group-hover:opacity-100"
        {...tip(addChildTip)}
      >
        <Plus size={ICON.md} />
      </button>
      <div>
        {!done && !dropped && <TimerCell taskId={task.id} isActive={isActive} onStart={onStartTimer} onStop={onStopTimer} />}
      </div>
    </div>
  );
});

function AddRow({
  depth,
  placeholder,
  autoFocus,
  onSubmit,
  onDone,
}: {
  depth: number;
  placeholder: string;
  autoFocus?: boolean;
  onSubmit: (title: string) => void;
  onDone?: () => void;
}) {
  const [value, setValue] = useState('');
  return (
    <div className="flex min-h-[32px] items-center gap-1.5" style={{ paddingLeft: 4 + depth * 22 + 20 }}>
      <Plus size={ICON.md} className="shrink-0 text-[var(--color-fg-dim)]" />
      <input
        autoFocus={autoFocus}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            onSubmit(value);
            setValue('');
          } else if (e.key === 'Escape') {
            setValue('');
            onDone?.();
          }
        }}
        onBlur={() => {
          if (!value.trim()) onDone?.();
        }}
        placeholder={placeholder}
        className="min-w-0 flex-1 bg-transparent text-body outline-none placeholder:text-[var(--color-fg-dim)]/70"
      />
    </div>
  );
}
