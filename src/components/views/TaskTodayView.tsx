import { TellAssistant } from '../TellAssistant';
import { useMemo, useRef, useState } from 'react';
import { addDays, startOfWeek } from 'date-fns';
import { Check, ChevronLeft, ChevronRight, Plus, X } from 'lucide-react';
import clsx from 'clsx';
import type { Task, TimeBlock } from '@/types/domain';
import { STATUS_DROPPED, STATUS_TODO, isOutOfPlay } from '@/types/domain';
import { store } from '@/db';
import { useAppPrefs } from '@/hooks/useAppPrefs';
import type { TodayControl } from '@/hooks/useToday';
import { useT } from '@/lib/i18n';
import { formatDurationMin } from '@/lib/duration';
import { fromDayKey, toDayKey } from '@/lib/calendarDays';
import { computeDayDigest, computeMorningBrief, goalOf } from '@/lib/daily';
import { rollupSum, type TaskTreeIndex } from '@/lib/taskTree';
import { LONG_PICK_MIN, MAX_PICKS, carriedOver, dayResult, donePatch, finishedByGoal, withPick } from '@/lib/today';
import { CareLines } from '../today/CareLines';
import { TimerCell } from '../TimerCell';
import { Popover } from '../ui/Popover';
import { tip } from '../ui/tip';
import { ICON } from '@/lib/iconSize';

/**
 * Today: up to three concrete things. When they are done, the day is done
 * (docs/relation-graph.md 第十部分). The page counts finished things only; it
 * shows no hours, no score, and adds nothing by itself once the day is done.
 */
export function TaskTodayView({
  tasks,
  index,
  blocks,
  today,
  onChange,
  onSelect,
  activeTimerTaskId,
  onStartTimer,
  onStopTimer,
  onAskAgent,
}: {
  /** Every task, archived ones included: the week below is a record. */
  tasks: Task[];
  index: TaskTreeIndex;
  blocks: TimeBlock[];
  today: TodayControl;
  onChange: () => Promise<void> | void;
  onSelect: (id: string) => void;
  activeTimerTaskId: string | null;
  onStartTimer: (taskId: string) => Promise<void> | void;
  onStopTimer: () => Promise<void> | void;
  onAskAgent?: (text: string) => void;
}) {
  const t = useT();
  const { prefs } = useAppPrefs();
  const { language, weekStartsOn, dayStartHour } = prefs;
  const byId = useMemo(() => new Map(tasks.map((x) => [x.id, x] as const)), [tasks]);
  const estimates = useMemo(
    () => new Map(tasks.flatMap((x) => (x.estimateMinutes ? [[x.id, x.estimateMinutes] as const] : []))),
    [tasks],
  );
  const estimateOf = (id: string) => rollupSum(id, estimates, index);
  /** The larger thing a task belongs to, when there is one. */
  const goalTitle = (id: string) => {
    const root = goalOf(id, index);
    return root === id ? undefined : byId.get(root)?.title;
  };

  const { day } = today;
  const { picks, total, done, complete } = useMemo(() => dayResult(tasks, day, dayStartHour), [tasks, day, dayStartHour]);
  const [addingMore, setAddingMore] = useState(false);
  const canAdd = picks.length < MAX_PICKS && (!complete || addingMore);

  const carried = useMemo(() => carriedOver(tasks, day), [tasks, day]);
  // What the morning brief would pick, offered here as plain choices.
  const suggested = useMemo(() => {
    if (!canAdd) return [];
    const now = Date.now();
    const live = tasks.filter((x) => x.archivedAt === undefined);
    const digest = computeDayDigest({ tasks: live, index, blocks, now });
    const taken = new Set([...picks, ...carried].map((x) => x.id));
    return computeMorningBrief({ tasks: live, index, digest, blocks, now })
      .items.map((i) => byId.get(i.taskId)!)
      .filter((x) => x && !taken.has(x.id));
  }, [canAdd, tasks, index, blocks, picks, carried, byId]);

  const save = async (id: string, patch: Partial<Task>) => {
    await store.updateTask(id, patch);
    await onChange();
  };
  const create = async (title: string) => {
    await store.createTask({ title, status: STATUS_TODO, plannedFor: withPick({}, day, Date.now()) });
    await onChange();
  };

  const date = (ms: number, opts: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(language === 'zh' ? 'zh-CN' : 'en-AU', opts).format(ms);

  return (
    <div className="h-full overflow-y-auto" data-today-view>
      <div className="mx-auto w-full max-w-[720px] px-6 pb-16 pt-10">
        <div className="text-label text-[var(--color-fg-dim)]">
          {date(fromDayKey(day), { month: 'long', day: 'numeric', weekday: 'long' })}
          {day !== toDayKey(Date.now()) && (
            <span className="ml-2">{t('today.turnsOver', { h: `${String(dayStartHour).padStart(2, '0')}:00` })}</span>
          )}
        </div>
        <div className={clsx('mt-1 flex items-center gap-2 text-title font-semibold', complete && 'text-[var(--color-done)]')} data-today-state>
          {complete && <Check size={ICON.xxl} strokeWidth={3} className="shrink-0" />}
          {complete ? t('today.complete') : total > 0 ? t('today.progress', { a: done, b: total }) : t('today.choose')}
        </div>
        <div className="mt-1 text-body text-[var(--color-fg-dim)]">
          {complete ? t('today.completeNote') : t('today.chooseNote', { n: MAX_PICKS })}
        </div>

        <div className="mt-6 space-y-2">
          {picks.map((task) => (
            <PickRow
              key={task.id}
              task={task}
              goal={goalTitle(task.id)}
              estimateMin={estimateOf(task.id)}
              isActive={activeTimerTaskId === task.id}
              onStartTimer={onStartTimer}
              onStopTimer={onStopTimer}
              onToggleDone={() => void save(task.id, donePatch(task, task.status !== 'done', Date.now()))}
              onDoneWhen={(v) => void save(task.id, { doneWhen: v || undefined })}
              onRemove={() => today.toggle(task.id)}
              onSelect={() => onSelect(task.id)}
            />
          ))}
          {canAdd && (
            <AddPick
              key={picks.length}
              tasks={tasks}
              exclude={today.ids}
              goalTitle={goalTitle}
              onPick={today.toggle}
              onCreate={(title) => void create(title)}
            />
          )}
          {complete && !addingMore && picks.length < MAX_PICKS && (
            <button
              onClick={() => setAddingMore(true)}
              className="rounded-md px-2 py-1 text-label text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
            >
              {t('today.addMore')}
            </button>
          )}
        </div>

        {canAdd && (
          <>
            <Choices title={t('today.carried')} items={carried} goalTitle={goalTitle} estimateOf={estimateOf} onPick={today.toggle} />
            <Choices title={t('today.suggested')} items={suggested} goalTitle={goalTitle} estimateOf={estimateOf} onPick={today.toggle} />
          </>
        )}

        {tasks.length === 0 && <TellAssistant className="mx-auto py-8 text-[var(--color-fg-dim)]" />}

        <CareLines tasks={tasks} index={index} blocks={blocks} startHour={dayStartHour} onChange={onChange} onSelect={onSelect} onAskAgent={onAskAgent} />

        <Week
          tasks={tasks}
          index={index}
          day={day}
          startHour={dayStartHour}
          weekStartsOn={weekStartsOn}
          date={date}
          onSelect={onSelect}
        />
      </div>
    </div>
  );
}

function PickRow({
  task,
  goal,
  estimateMin,
  isActive,
  onStartTimer,
  onStopTimer,
  onToggleDone,
  onDoneWhen,
  onRemove,
  onSelect,
}: {
  task: Task;
  goal?: string;
  estimateMin: number;
  isActive: boolean;
  onStartTimer: (taskId: string) => Promise<void> | void;
  onStopTimer: () => Promise<void> | void;
  onToggleDone: () => void;
  onDoneWhen: (v: string) => void;
  onRemove: () => void;
  onSelect: () => void;
}) {
  const t = useT();
  const done = task.status === 'done';
  const ended = done || task.status === STATUS_DROPPED;
  return (
    <div
      data-today-pick={task.id}
      className="group flex items-start gap-3 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-elev)] px-4 py-3"
    >
      <button
        role="checkbox"
        aria-checked={done}
        aria-label={task.title}
        onClick={onToggleDone}
        className={clsx(
          'mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded border transition-colors',
          done
            ? 'border-[var(--color-done)] bg-[var(--color-done)] text-white'
            : 'border-[var(--color-fg-dim)]/60 hover:border-[var(--color-accent)]',
        )}
      >
        {done && <Check size={ICON.md} strokeWidth={3} />}
      </button>
      <div className="min-w-0 flex-1">
        <button
          onClick={onSelect}
          className={clsx(
            'block max-w-full text-left text-heading font-medium [overflow-wrap:anywhere]',
            ended && 'text-[var(--color-fg-dim)] line-through',
          )}
        >
          {task.title}
        </button>
        <DoneWhenInput key={`${task.id}:${task.doneWhen ?? ''}`} value={task.doneWhen ?? ''} onCommit={onDoneWhen} />
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-caption text-[var(--color-fg-dim)]">
          {goal && <span className="[overflow-wrap:anywhere]">{t('today.for', { goal })}</span>}
          {estimateMin > 0 && <span className="whitespace-nowrap tabular-nums">{t('today.estimate', { d: formatDurationMin(estimateMin) })}</span>}
          {!ended && estimateMin > LONG_PICK_MIN && <span className="text-[var(--color-doing)]">{t('today.long')}</span>}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {!ended && <TimerCell taskId={task.id} isActive={isActive} onStart={onStartTimer} onStop={onStopTimer} />}
        <button
          onClick={onRemove}
          aria-label={t('today.remove')}
          {...tip(t('today.remove'))}
          className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
        >
          <X size={ICON.md} />
        </button>
      </div>
    </div>
  );
}

/** "Done when …", written in place. Saves on Enter or on leaving the field. */
export function DoneWhenInput({
  value,
  onCommit,
  placeholder,
  className = 'mt-0.5',
}: {
  value: string;
  onCommit: (v: string) => void;
  placeholder?: string;
  className?: string;
}) {
  const t = useT();
  const [draft, setDraft] = useState(value);
  return (
    <textarea
      rows={1}
      value={draft}
      aria-label={t('today.doneWhen')}
      placeholder={placeholder ?? t('today.doneWhenHint')}
      onChange={(e) => setDraft(e.target.value.replace(/\n/g, ' '))}
      onBlur={() => draft.trim() !== value && onCommit(draft.trim())}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
          e.preventDefault();
          e.currentTarget.blur();
        }
      }}
      className={clsx(
        'block w-full resize-none bg-transparent text-body text-[var(--color-fg)] outline-none [field-sizing:content] placeholder:text-[var(--color-fg-dim)]/75',
        className,
      )}
    />
  );
}

/** Type a new task, or find one that exists. */
function AddPick({
  tasks,
  exclude,
  goalTitle,
  onPick,
  onCreate,
}: {
  tasks: Task[];
  exclude: ReadonlySet<string>;
  goalTitle: (id: string) => string | undefined;
  onPick: (id: string) => void;
  onCreate: (title: string) => void;
}) {
  const t = useT();
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const q = text.trim().toLowerCase();
  const found = useMemo(
    () => (q ? tasks.filter((x) => !isOutOfPlay(x) && !exclude.has(x.id) && x.title.toLowerCase().includes(q)) : []),
    [q, tasks, exclude],
  );
  // The new task leads: typing a name and pressing Enter must do what it says.
  const options = q ? [null, ...found] : [];
  const choose = (o: Task | null) => {
    setOpen(false);
    setText('');
    if (o) onPick(o.id);
    else onCreate(text.trim());
  };
  return (
    <div ref={boxRef} className="flex items-center gap-3 rounded-lg border border-dashed border-[var(--color-border)] px-4 py-3 focus-within:border-[var(--color-accent)]">
      <Plus size={ICON.xl} className="shrink-0 text-[var(--color-fg-dim)]" />
      <input
        value={text}
        role="combobox"
        aria-expanded={open && options.length > 0}
        aria-label={t('today.addHint')}
        placeholder={t('today.addHint')}
        onChange={(e) => {
          setText(e.target.value);
          setAt(0);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || !options.length) return;
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            setOpen(true);
            setAt((i) => (i + (e.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length);
          } else if (e.key === 'Enter') {
            e.preventDefault();
            choose(options[Math.min(at, options.length - 1)]!);
          }
        }}
        className="min-w-0 flex-1 bg-transparent text-body outline-none placeholder:text-[var(--color-fg-dim)]"
      />
      {open && options.length > 0 && (
        <Popover anchor={boxRef.current} onClose={() => setOpen(false)} className="p-1" role="listbox" data-today-options>
          <div className="max-h-[320px]" style={{ width: boxRef.current?.offsetWidth }}>
            {options.map((o, i) => (
              <button
                key={o?.id ?? 'new'}
                role="option"
                aria-selected={i === at}
                ref={(el) => {
                  if (i === at) el?.scrollIntoView({ block: 'nearest' });
                }}
                onMouseEnter={() => setAt(i)}
                onClick={() => choose(o)}
                className={clsx('flex w-full items-baseline gap-2 rounded-md px-3 py-1.5 text-left text-body', i === at && 'bg-[var(--color-bg-hover)]')}
              >
                <span className="min-w-0 truncate">{o ? o.title : t('today.create', { title: text.trim() })}</span>
                {o && goalTitle(o.id) && (
                  <span className="ml-auto max-w-[45%] shrink-0 truncate text-caption text-[var(--color-fg-dim)]">{goalTitle(o.id)}</span>
                )}
              </button>
            ))}
          </div>
        </Popover>
      )}
    </div>
  );
}

const CHOICES_SHOWN = 5;

function Choices({
  title,
  items,
  goalTitle,
  estimateOf,
  onPick,
}: {
  title: string;
  items: Task[];
  goalTitle: (id: string) => string | undefined;
  estimateOf: (id: string) => number;
  onPick: (id: string) => void;
}) {
  const t = useT();
  const [all, setAll] = useState(false);
  if (!items.length) return null;
  return (
    <div className="mt-6">
      <div className="mb-1 px-1 text-label text-[var(--color-fg-dim)]">{title}</div>
      {(all ? items : items.slice(0, CHOICES_SHOWN)).map((x) => (
        <button
          key={x.id}
          onClick={() => onPick(x.id)}
          className="flex w-full items-center gap-3 rounded-md px-1 py-1.5 text-left text-body hover:bg-[var(--color-bg-hover)]"
        >
          <Plus size={ICON.md} className="shrink-0 text-[var(--color-fg-dim)]" />
          <span className="min-w-0 flex-1 truncate">{x.title}</span>
          {goalTitle(x.id) && <span className="max-w-[35%] shrink-0 truncate text-caption text-[var(--color-fg-dim)]">{goalTitle(x.id)}</span>}
          {estimateOf(x.id) > 0 && (
            <span className="shrink-0 whitespace-nowrap text-caption tabular-nums text-[var(--color-fg-dim)]">{formatDurationMin(estimateOf(x.id))}</span>
          )}
        </button>
      ))}
      {!all && items.length > CHOICES_SHOWN && (
        <button onClick={() => setAll(true)} className="px-1 py-1 text-label text-[var(--color-fg-dim)] hover:text-[var(--color-fg)]">
          {t('today.showAll', { n: items.length })}
        </button>
      )}
    </div>
  );
}

/** What was finished in a week, and what each thing was for. */
function Week({
  tasks,
  index,
  day,
  startHour,
  weekStartsOn,
  date,
  onSelect,
}: {
  tasks: Task[];
  index: TaskTreeIndex;
  day: number;
  startHour: number;
  weekStartsOn: 0 | 1 | 2 | 3 | 4 | 5 | 6;
  date: (ms: number, opts: Intl.DateTimeFormatOptions) => string;
  onSelect: (id: string) => void;
}) {
  const t = useT();
  const [back, setBack] = useState(0);
  const first = addDays(startOfWeek(fromDayKey(day), { weekStartsOn }), -7 * back);
  const days = Array.from({ length: 7 }, (_, i) => addDays(first, i).getTime());
  const from = toDayKey(days[0]!);
  const to = toDayKey(days[6]!);
  const groups = useMemo(() => finishedByGoal(tasks, index, from, to, startHour), [tasks, index, from, to, startHour]);
  const md: Intl.DateTimeFormatOptions = { month: 'numeric', day: 'numeric' };
  const arrow = 'flex h-6 w-6 items-center justify-center rounded text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)] disabled:opacity-30 disabled:hover:bg-transparent';
  return (
    <section className="mt-12 border-t border-[var(--color-border)] pt-5" data-today-week>
      <div className="flex items-center gap-2">
        <h2 className="text-body font-medium">{back === 0 ? t('today.week') : `${date(days[0]!, md)} – ${date(days[6]!, md)}`}</h2>
        <div className="ml-auto flex">
          <button className={arrow} aria-label={t('today.weekPrev')} {...tip(t('today.weekPrev'))} onClick={() => setBack((b) => b + 1)}>
            <ChevronLeft size={ICON.lg} />
          </button>
          <button className={arrow} aria-label={t('today.weekNext')} {...tip(t('today.weekNext'))} disabled={back === 0} onClick={() => setBack((b) => b - 1)}>
            <ChevronRight size={ICON.lg} />
          </button>
        </div>
      </div>
      <div className="mt-3 grid grid-cols-7 gap-1 text-center">
        {days.map((ms) => {
          const key = toDayKey(ms);
          const r = dayResult(tasks, key, startHour);
          return (
            <div key={key} className={clsx('rounded-md py-1.5', key === day && 'bg-[var(--color-bg-hover)]')}>
              <div className="whitespace-nowrap text-caption text-[var(--color-fg-dim)]">{date(ms, { weekday: 'short' })}</div>
              <div
                className={clsx(
                  'mt-0.5 flex h-5 items-center justify-center gap-0.5 whitespace-nowrap text-label tabular-nums',
                  r.complete ? 'font-medium text-[var(--color-done)]' : 'text-[var(--color-fg-dim)]',
                )}
              >
                {r.complete && <Check size={ICON.sm} strokeWidth={3} />}
                {r.total > 0 && `${r.done}/${r.total}`}
              </div>
            </div>
          );
        })}
      </div>
      {groups.length === 0 ? (
        <p className="mt-4 text-body text-[var(--color-fg-dim)]">{t('today.weekEmpty')}</p>
      ) : (
        groups.map((g) => (
          <div key={g.goal?.id ?? ''} className="mt-4">
            <div className="flex items-center gap-1.5 text-label text-[var(--color-fg-dim)]">

              <span className="[overflow-wrap:anywhere]">{g.goal ? t('today.for', { goal: g.goal.title }) : t('today.standalone')}</span>
              <span className="shrink-0 tabular-nums">{g.tasks.length}</span>
            </div>
            {g.tasks.map((x) => (
              <button
                key={x.id}
                onClick={() => onSelect(x.id)}
                className="flex w-full items-baseline gap-2 rounded-md py-1 text-left text-body hover:bg-[var(--color-bg-hover)]"
              >
                <Check size={ICON.md} strokeWidth={3} className="shrink-0 translate-y-0.5 text-[var(--color-done)]" />
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{x.title}</span>
                <span className="shrink-0 whitespace-nowrap text-caption tabular-nums text-[var(--color-fg-dim)]">
                  {date(x.completedAt!, md)}
                </span>
              </button>
            ))}
          </div>
        ))
      )}
    </section>
  );
}
