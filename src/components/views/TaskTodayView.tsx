import { TellAssistant } from '../TellAssistant';
import { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { DndContext, DragOverlay, PointerSensor, pointerWithin, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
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
import { goalOf } from '@/lib/daily';
import { outlook, type DayShare } from '@/lib/blueprint';
import { blueprintInput, spoken } from '@/lib/standing';
import { rollupSum, type TaskTreeIndex } from '@/lib/taskTree';
import { LONG_PICK_MIN, MAX_PICKS, dayResult, donePatch, finishedByGoal, withPick } from '@/lib/today';
import { Ahead, MoveTo, dayDrop } from '../today/Ahead';
import { Rhythm } from '../today/Rhythm';
import { Engagements } from '../today/Engagements';
import { Outcome } from '../today/Outcome';
import { CareLines } from '../today/CareLines';
import { TimerCell } from '../TimerCell';
import { Popover } from '../ui/Popover';
import { tip } from '../ui/tip';
import { ICON } from '@/lib/iconSize';

/**
 * Today: what to do, what comes of doing it, and what of not (docs/views/today.md).
 * The day is laid out before anyone looks; the days after it show where the rest
 * went. It counts finished things only.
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
  onOpenPlan,
  onConclude,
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
  onOpenPlan?: () => void;
  /** Puts words in the composer for the user to finish. */
  onConclude?: (text: string) => void;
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
  // The input is made afresh when the tasks change, or the day turns over.
  const input = useMemo(
    () => blueprintInput({ tasks, index, blocks, now: Date.now(), prefs }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `day`: another day, another plan
    [tasks, index, blocks, prefs, day],
  );
  const plan = useMemo(() => outlook(input), [input]);
  const shares = plan.days.get(day) ?? [];
  const spare = shares.filter((x) => !today.ids.has(x.id));
  const towards = useMemo(() => new Set(picks.map((x) => goalOf(x.id, index))), [picks, index]);
  const left = shares.filter((x) => today.ids.has(x.id)).reduce((n, x) => n + x.min, 0);

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const [held, setHeld] = useState<string | null>(null);
  const drop = (e: DragEndEvent) => {
    setHeld(null);
    const id = (e.active.data.current as { taskId?: string } | undefined)?.taskId;
    const to = e.over?.id;
    if (!id || typeof to !== 'string' || !to.startsWith('day:')) return;
    const on = Number(to.slice(4));
    if (String(e.active.id) !== `ahead:${on}:${id}` && !(on === day && today.ids.has(id))) today.put(id, on);
  };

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
    <DndContext sensors={sensors} collisionDetection={pointerWithin} onDragStart={(e) => setHeld((e.active.data.current as { taskId: string }).taskId)} onDragCancel={() => setHeld(null)} onDragEnd={drop}>
      <div className="@container h-full overflow-y-auto" data-today-view>
        <div className="mx-auto w-full max-w-[68rem] px-4 pb-16 pt-8 @2xl:px-6">
          <div className="text-label text-[var(--color-fg-dim)]">
            {date(fromDayKey(day), { month: 'long', day: 'numeric', weekday: 'long' })}
            {day !== toDayKey(Date.now()) && (
              <span className="ml-2">{t('today.turnsOver', { h: `${String(dayStartHour).padStart(2, '0')}:00` })}</span>
            )}
          </div>
          <div className={clsx('mt-1 flex items-center gap-2 text-title font-semibold', complete && 'text-[var(--color-done)]')} data-today-state>
            {complete && <Check size={ICON.xxl} strokeWidth={3} className="shrink-0" />}
            {complete ? t('today.complete') : total > 0 ? t('today.progress', { a: done, b: total }) : t('today.none')}
          </div>
          <div className="mt-1 text-body text-[var(--color-fg-dim)]">
            {complete ? t('today.completeNote') : total > 0 ? (left >= 1 ? t('today.left', { d: spoken(t, left) }) : '') : tasks.length ? t('today.noneNote') : ''}
          </div>

          <Engagements day={day} tasks={tasks} onSelect={onSelect} onAskAgent={onConclude} />

          <div className="mt-5 grid items-start gap-x-10 gap-y-8 @4xl:grid-cols-[minmax(0,1fr)_20rem]">
            <TodayList day={day}>
              {picks.map((task) => (
                <PickRow
                  key={task.id}
                  task={task}
                  goal={goalTitle(task.id)}
                  estimateMin={estimateOf(task.id)}
                  day={day}
                  isActive={activeTimerTaskId === task.id}
                  onStartTimer={onStartTimer}
                  onStopTimer={onStopTimer}
                  onToggleDone={() => void save(task.id, donePatch(task, task.status !== 'done', Date.now()))}
                  onDoneWhen={(v) => void save(task.id, { doneWhen: v || undefined })}
                  onRemove={() => today.toggle(task.id)}
                  onPut={today.put}
                  onSelect={() => onSelect(task.id)}
                  onSplit={onAskAgent && (() => onAskAgent(t('today.splitAsk', { x: task.title })))}
                />
              ))}
              {complete && !addingMore ? (
                <button
                  onClick={() => setAddingMore(true)}
                  className="rounded-md px-2 py-1 text-label text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
                >
                  {t('today.addMore')}
                </button>
              ) : (
                <>
                  <AddPick key={picks.length} tasks={tasks} exclude={today.ids} goalTitle={goalTitle} onPick={today.toggle} onCreate={(title) => void create(title)} />
                  {/* The day is short of work only because the rest has no steps yet. */}
                  {plan.whole.length > 0 && picks.length + spare.length < MAX_PICKS && onAskAgent && (
                    <p data-today-whole className="px-1 py-1 text-label text-[var(--color-fg-dim)]">
                      {t('today.whole', { n: plan.whole.length })}
                      <button type="button" onClick={() => onAskAgent(t('blueprint.whole.say', { x: plan.whole.slice(0, 8).map((w) => `「${byId.get(w.id)?.title}」`).join('') }))} className="ml-2 text-[var(--color-accent)] underline-offset-2 hover:underline">{t('blueprint.whole.ask')}</button>
                    </p>
                  )}
                  {spare.length > 0 && <Spare shares={spare} byId={byId} goalTitle={goalTitle} onPick={today.toggle} />}
                </>
              )}
            </TodayList>
            <Outcome input={input} plan={plan} today={towards} onSelect={onSelect} onOpenPlan={onOpenPlan} />
          </div>

          {tasks.length === 0 && <TellAssistant className="mx-auto py-8 text-[var(--color-fg-dim)]" />}
          {(plan.days.size > 0 || picks.length > 0) && <Ahead plan={plan} tasks={tasks} goalTitle={goalTitle} onPut={today.put} onSelect={onSelect} />}

          <Rhythm />
          <CareLines tasks={tasks} index={index} blocks={blocks} startHour={dayStartHour} onChange={onChange} onSelect={onSelect} onAskAgent={onAskAgent} />
          {tasks.length > 0 && <Week tasks={tasks} index={index} day={day} startHour={dayStartHour} weekStartsOn={weekStartsOn} date={date} onSelect={onSelect} />}
        </div>
      </div>
      {createPortal(
        <DragOverlay dropAnimation={null}>
          {held && <div className="line-clamp-2 max-w-[16rem] cursor-grabbing rounded-md border border-[var(--color-accent)] bg-[var(--color-bg-elev)] px-2 py-1.5 text-label shadow-lg [overflow-wrap:anywhere]">{byId.get(held)?.title}</div>}
        </DragOverlay>,
        document.body,
      )}
    </DndContext>
  );
}

function TodayList({ day, children }: { day: number; children: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: dayDrop(day) });
  return <div ref={setNodeRef} data-today-list className={clsx('min-w-0 space-y-2 rounded-lg', isOver && 'outline outline-2 outline-offset-4 outline-[var(--color-accent)]/50')}>{children}</div>;
}

/** What else the plan has room for today: folded, and never needed. */
function Spare({ shares, byId, goalTitle, onPick }: { shares: DayShare[]; byId: ReadonlyMap<string, Task>; goalTitle: (id: string) => string | undefined; onPick: (id: string) => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <div data-today-spare>
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="flex items-center gap-1 rounded-md px-1 py-1 text-label text-[var(--color-fg-dim)] hover:text-[var(--color-fg)]">
        <ChevronRight size={ICON.md} className={clsx('transition-transform', open && 'rotate-90')} />
        {t('today.spare', { n: shares.length })}
      </button>
      {open && shares.map((x) => (
        <button key={x.id} type="button" onClick={() => onPick(x.id)} {...tip(t('today.add'))} className="flex w-full items-center gap-3 rounded-md px-1 py-1.5 text-left text-body hover:bg-[var(--color-bg-hover)]">
          <Plus size={ICON.md} className="shrink-0 text-[var(--color-fg-dim)]" />
          <span className="min-w-0 flex-1 truncate">{byId.get(x.id)?.title}</span>
          {goalTitle(x.id) && <span className="max-w-[35%] shrink-0 truncate text-caption text-[var(--color-fg-dim)]">{goalTitle(x.id)}</span>}
          <span className="shrink-0 whitespace-nowrap text-caption tabular-nums text-[var(--color-fg-dim)]">{spoken(t, x.min)}</span>
        </button>
      ))}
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
  onPut,
  onSelect,
  onSplit,
  day,
}: {
  task: Task;
  day: number;
  onPut: TodayControl['put'];
  onSplit?: () => void;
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
  const { setNodeRef, listeners, isDragging } = useDraggable({ id: `today:${task.id}`, data: { taskId: task.id }, disabled: ended });
  return (
    <div
      ref={setNodeRef}
      data-today-pick={task.id}
      style={isDragging ? { opacity: 0.4 } : undefined}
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
          {...listeners}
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
          {!ended && estimateMin > LONG_PICK_MIN && (onSplit ? <button type="button" onClick={onSplit} className="text-left text-[var(--color-doing)] underline-offset-2 hover:underline">{t('today.longAsk')}</button> : <span className="text-[var(--color-doing)]">{t('today.long')}</span>)}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {!ended && <TimerCell taskId={task.id} isActive={isActive} onStart={onStartTimer} onStop={onStopTimer} />}
        {!ended && <MoveTo taskId={task.id} from={day} today={day} onPut={onPut} />}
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
          const r = dayResult(tasks, key, startHour, key < day);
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
