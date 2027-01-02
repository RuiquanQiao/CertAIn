import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Check, ChevronDown, CircleHelp, Clock3, Undo2 } from 'lucide-react';
import clsx from 'clsx';
import type { Task, TimeBlock } from '@/types/domain';
import type { TaskTreeIndex } from '@/lib/taskTree';
import { stagedGoals, type StagedGoal } from '@/lib/stages';
import { store } from '@/db';
import { topOf } from '@/lib/taskTree';
import { DateTimePicker } from '../ui/DateTimePicker';
import { DoneWhenInput } from '../today/DoneWhenInput';
import { daysLate, drift, outlook, slipDays, type BlueprintInput, type Change, type GoalOutlook, type Outlook } from '@/lib/blueprint';
import { loadLedger, useLedger } from '@/lib/ledger';
import { causeText, spoken, undoCorrected, useStanding } from '@/lib/standing';
import { undoPlan, useCare } from '@/lib/care';
import { planDayOf } from '@/lib/today';
import { tip } from '@/components/ui/tip';
import { useT } from '@/lib/i18n';
import { ICON } from '@/lib/iconSize';
import { act, button, dim, head, useDayText } from './parts';

const DAY_MS = 86_400_000;
/** The axis stops here; what lies further off is shown at its edge. */
const AHEAD = 240;
const BEHIND = 14;
/** How far back a goal's earlier forecasts are drawn. */
const DRIFT_DAYS = 30;
/** A slip is written out from here on; a day either way is only drawn. */
const SAY_FROM = 2;
/** Steps between two dates on the axis, in days. */
const STEPS = [1, 2, 7, 14, 30, 60];

type Say = ReturnType<typeof useT>;
/** All of it in a sentence. */
export function verdictOf(t: Say, { goals, day }: Outlook, text: (day: number) => string): string {
  const dated = goals.filter((g) => g.due !== undefined);
  const late = dated.filter((g) => daysLate(g)! > 0);
  const last = goals.length ? Math.max(...goals.map((g) => g.end)) : day;
  return !goals.length ? t('blueprint.verdict.none')
    : late.length ? t('blueprint.verdict.late', { n: late.length, of: goals.length })
      : dated.length ? t('blueprint.verdict.ok', { n: dated.length }) : t('blueprint.verdict.undated', { n: goals.length, date: text(last) });
}

/**
 * Where everything is heading (docs/ai-agent.md 3.4): one line per goal, from
 * when it was begun to the day it is likely to be done, with its date beside it,
 * where that day stood before it moved, and how long it can be left alone.
 * The stages of one goal stand together under what it is to come to.
 * Read off the tasks; nothing here is a plan of its own.
 */
export function Blueprint({ tasks, index, blocks, input, plan, room, color, onChange, onSelectTask, onAsk }: {
  tasks: Task[];
  index: TaskTreeIndex;
  blocks: TimeBlock[];
  input: BlueprintInput;
  plan: Outlook;
  /** Days each dated goal can be left alone. */
  room: ReadonlyMap<string, number>;
  color: (id: string) => string | undefined;
  onChange: () => Promise<void> | void;
  onSelectTask?: (id: string) => void;
  /** None while there is no assistant to ask. */
  onAsk?: (text: string) => void;
}) {
  const t = useT();
  const text = useDayText();
  const ledger = useLedger();
  const { goals, unknown, small } = plan;
  const idle = useMemo(() => new Map(outlook({ ...input, idleDays: 1 }).goals.map((g) => [g.id, g.end])), [input]);
  const drifts = useMemo(() => {
    const changes = [...(ledger?.today ? [ledger.today] : []), ...(ledger?.past ?? [])];
    return new Map(goals.map((g) => [g.id, drift(g.id, g.end, changes, plan.day - DRIFT_DAYS * DAY_MS)]));
  }, [ledger, goals, plan.day]);
  const groups = useMemo(() => {
    const states = stagedGoals(tasks, index, blocks, Date.now()).map((p) => ({ p, goals: goals.filter((g) => g.id !== p.task.id && topOf(g.id, index) === p.task.id) }));
    const named = new Set(states.flatMap((x) => x.goals.map((g) => g.id)));
    return { states, rest: goals.filter((g) => !named.has(g.id)) };
  }, [tasks, index, blocks, goals]);
  const moved = [...drifts.values()].some((d) => d.length > 1);
  const split = new Set(plan.whole.map((w) => w.id));

  const span = useMemo(() => {
    const from = Math.max(plan.day - BEHIND * DAY_MS, Math.min(plan.day - 2 * DAY_MS, ...goals.map((g) => g.since)));
    const to = Math.min(plan.day + AHEAD * DAY_MS, Math.max(plan.day + 6 * DAY_MS, ...goals.flatMap((g) => [g.end, g.due ?? 0, ...(drifts.get(g.id) ?? []).map((d) => d.end)])));
    const days = (to - from) / DAY_MS + 1;
    const step = STEPS.find((s) => days / s <= 6) ?? 60;
    const ticks: number[] = [];
    for (let d = plan.day + step * DAY_MS; d <= to; d += step * DAY_MS) ticks.push(d);
    return { from, to, days, ticks };
  }, [plan, goals, drifts]);
  /** The middle of a day, across the axis. */
  const x = (day: number) => ((Math.min(Math.max(day, span.from), span.to) - span.from) / DAY_MS + 0.5) / span.days * 100;
  const rows = (list: GoalOutlook[]) => (
    <ul className="border-t border-[var(--color-border)]">
      {list.map((g) => <Row key={g.id} g={g} plan={plan} x={x} color={color(g.id)} whole={split.has(g.id)} idle={idle.get(g.id) ?? g.end} room={room.get(g.id)} past={drifts.get(g.id)!} ticks={span.ticks} beyond={g.end > span.to} onSelectTask={onSelectTask} />)}
    </ul>
  );

  if (!goals.length && !unknown.length && !groups.states.length) return null;
  return (
    <section data-blueprint>
      <h2 className={head}>{t('blueprint.title')}</h2>
      <p className={clsx(dim, 'mt-1')}>
        {t(`blueprint.basis.${plan.basis}`, { d: spoken(t, plan.perDayMin), u: spoken(t, plan.unsizedMin) })}
        {small.n > 0 && t('blueprint.small', { n: small.n, d: spoken(t, small.leftMin) })}
      </p>
      {(goals.length > 0 || groups.states.length > 0) && (
        <div className="mt-5">
          {goals.length > 0 && (
            <div className="grid gap-x-5 @3xl:grid-cols-[minmax(0,15rem)_minmax(0,1fr)_11rem]">
              <div aria-hidden className="relative h-5 text-caption @3xl:col-start-2 text-[var(--color-fg-dim)]">
                <span className="absolute -translate-x-1/2 whitespace-nowrap font-medium text-[var(--color-fg)]" style={{ left: `${x(plan.day)}%` }}>{t('blueprint.today')}</span>
                {span.ticks.filter((d) => x(d) - x(plan.day) > 9 && x(d) < 96).map((d) => (
                  <span key={d} className="absolute -translate-x-1/2 whitespace-nowrap tabular-nums" style={{ left: `${x(d)}%` }}>{text(d)}</span>
                ))}
              </div>
            </div>
          )}
          <div className="space-y-6">
            {groups.states.map(({ p, goals: list }) => (
              <div key={p.task.id} data-staged={p.task.title}>
                <StagedHead p={p} onChange={onChange} onSelect={onSelectTask} />
                {list.length > 0 ? rows(list) : (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-[var(--color-border)] py-3">
                    <p className="text-label text-[var(--color-fg-dim)]">{t(p.open.length ? 'stages.unsized' : 'stages.idle')}</p>
                    {onAsk && !p.open.length && <button type="button" className={button} onClick={() => onAsk(t('stages.next.say', { x: p.task.title }))}><CircleHelp size={ICON.md} />{t('stages.next')}</button>}
                  </div>
                )}
              </div>
            ))}
            {groups.rest.length > 0 && (
              <div>
                {groups.states.length > 0 && <h3 className="pb-2 text-body font-medium">{t('stages.others')}</h3>}
                {rows(groups.rest)}
              </div>
            )}
          </div>
          {goals.length > 0 && (
            <div aria-hidden className={clsx(dim, 'mt-2 flex flex-wrap items-center gap-x-5 gap-y-1')}>
              <span className="flex items-center gap-1.5"><i className="h-1.5 w-5 rounded-full bg-[var(--color-fg-dim)]" />{t('blueprint.key.done')}</span>
              <span className="flex items-center gap-1.5"><i className="h-1.5 w-5 rounded-full bg-[color-mix(in_srgb,var(--color-fg-dim)_35%,var(--color-bg))]" />{t('blueprint.key.left')}</span>
              {goals.some((g) => g.due !== undefined) && <span className="flex items-center gap-1.5"><Diamond />{t('blueprint.key.due')}</span>}
              {moved && <span className="flex items-center gap-1.5"><span className="relative h-4 w-8"><Drift from={6} to={94} marks={[6, 45]} /></span>{t('blueprint.key.was')}</span>}
            </div>
          )}
        </div>
      )}
      {unknown.length > 0 && (
        <div data-unknown className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2">
          <p className="min-w-0 text-label [overflow-wrap:anywhere]">
            <span className="text-[var(--color-fg-dim)]">{t('blueprint.unknown')}</span>
            {unknown.slice(0, 8).map((u, i) => (
              <span key={u.id}>{i > 0 && t('desk.comma')}<button type="button" className="text-left hover:underline" onClick={() => onSelectTask?.(u.id)}>{u.title}</button></span>
            ))}
            {unknown.length > 8 && ` ${t('blueprint.andMore', { n: unknown.length - 8 })}`}
          </p>
          {onAsk && (
            <button type="button" className={button} onClick={() => onAsk(t('blueprint.unknown.say', { x: unknown.slice(0, 8).map((u) => `「${u.title}」`).join('') }))}>
              <CircleHelp size={ICON.md} />{t('blueprint.unknown.ask')}
            </button>
          )}
        </div>
      )}
    </section>
  );
}

/** What the stages below are for: written here, in place. */
function StagedHead({ p: { task, spentMin }, onChange, onSelect }: { p: StagedGoal; onChange: () => Promise<void> | void; onSelect?: (id: string) => void }) {
  const t = useT();
  const save = async (to: Partial<Task>) => {
    if (to.deadline !== undefined && task.deadline !== undefined && to.deadline !== task.deadline) await store.recordDelay({ taskId: task.id, previousDeadline: task.deadline, newDeadline: to.deadline });
    await store.updateTask(task.id, to);
    await onChange();
  };
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pb-2">
      <h3 className="min-w-0 text-body font-medium [overflow-wrap:anywhere]">
        <button type="button" className="text-left hover:underline" onClick={() => onSelect?.(task.id)}>{task.title}</button>
      </h3>
      <div className="min-w-0 flex-1 basis-64">
        <DoneWhenInput key={task.doneWhen ?? ''} className="" value={task.doneWhen ?? ''} label={t('stages.aim')} placeholder={t('stages.aimHint')} onCommit={(v) => void save({ doneWhen: v || undefined })} />
      </div>
      <span className="shrink-0"><DateTimePicker showTime={false} value={task.deadline} placeholder={t('stages.by')} onChange={(ms) => void save({ deadline: ms })} /></span>
      {spentMin >= 1 && <span className={clsx(dim, 'shrink-0 whitespace-nowrap tabular-nums')}>{t('blueprint.row.spent', { d: spoken(t, spentMin) })}</span>}
    </div>
  );
}

const Diamond = () => <i className="h-2.5 w-2.5 rotate-45 border-2 border-[var(--color-fg)] bg-[var(--color-bg)]" />;

/** From where the end first stood to where it stands: a thin arrow under the
 *  bar, with a mark at each day it stood at in between. */
const Drift = ({ from, to, marks }: { from: number; to: number; marks: number[] }) => (
  <>
    <i className="absolute bottom-0 h-px bg-[var(--color-fg-dim)]" style={{ left: `${Math.min(from, to)}%`, width: `${Math.abs(to - from)}%` }} />
    {marks.map((m, i) => <i key={i} data-was className="absolute bottom-0 h-1.5 w-px bg-[var(--color-fg-dim)]" style={{ left: `${m}%` }} />)}
    <i className={clsx('absolute bottom-0 h-1.5 w-1.5 origin-center translate-y-[2.5px] border-[var(--color-fg-dim)]', to >= from ? '-translate-x-full rotate-45 border-r border-t' : '-rotate-45 border-l border-t')} style={{ left: `${to}%` }} />
  </>
);

function Row({ g, plan, x, color = 'var(--color-accent)', whole, idle, room, past, ticks, beyond, onSelectTask }: {
  color?: string;
  /** Not broken into steps, and so on no day. */
  whole: boolean;
  /** When it would be done if nothing were today. */
  idle: number;
  room?: number;
  g: GoalOutlook; plan: Outlook; x: (day: number) => number; past: { day: number; end: number }[]; ticks: number[]; beyond: boolean; onSelectTask?: (id: string) => void;
}) {
  const t = useT();
  const text = useDayText();
  const off = daysLate(g);
  const state = off === undefined ? '' : off > 0 ? t('blueprint.late', { n: off }) : off < 0 ? t('blueprint.early', { n: -off }) : t('blueprint.onTime');
  const notes = [
    t('blueprint.row.left', { d: spoken(t, g.leftMin) }),
    g.over ? t('blueprint.row.over') : '',
    g.unsized ? t('blueprint.row.unsized', { n: g.unsized }) : '',
    whole ? t('blueprint.row.whole') : '',
  ].filter(Boolean).join(t('blueprint.sep'));
  const first = past.length > 1 ? past[0] : undefined;
  const slip = first ? Math.round((g.end - first.end) / DAY_MS) : 0;
  const moves = first && Math.abs(slip) >= SAY_FROM ? t(slip > 0 ? 'blueprint.drift.later' : 'blueprint.drift.earlier', { date: text(first.day), n: Math.abs(slip) }) : '';
  // Both futures: today's work done is the day above, and this is the other.
  const skip = g.due === undefined ? (idle > g.end ? t('outcome.skip', { d: text(idle) }) : '') : room === undefined || room < 0 || room >= 60 || (room > 0 && room === -off!) ? '' : room ? t('outcome.spare', { n: room }) : t('outcome.none');
  const [a, now, b] = [x(Math.min(g.since, plan.day)), x(plan.day), x(g.end)];
  return (
    <li data-goal={g.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-5 gap-y-2 border-b border-[var(--color-border)] py-3 @3xl:grid-cols-[minmax(0,15rem)_minmax(0,1fr)_11rem]">
      <div className="min-w-0">
        <button type="button" onClick={() => onSelectTask?.(g.id)} className="block max-w-full truncate text-left text-body font-medium hover:underline">{g.title}</button>
        <p className={clsx(dim, '[overflow-wrap:anywhere]')}>{notes}</p>
      </div>
      <div
        role="img"
        aria-label={`${g.title}: ${t('blueprint.row.end', { date: text(g.end) })}${state ? `, ${state}` : ''}${moves ? `, ${moves}` : ''}`}
        data-tip={[t('blueprint.row.spent', { d: g.spentMin >= 1 ? spoken(t, g.spentMin) : t('desk.minutes', { n: 0 }) }), t('blueprint.row.left', { d: spoken(t, g.leftMin) }), g.due !== undefined ? t('blueprint.row.due', { date: text(g.due) }) : '', first ? t('blueprint.drift.all', { x: past.map((p) => text(p.end)).join(' → ') }) : ''].filter(Boolean).join('\n')}
        className="relative order-last col-span-2 h-7 @3xl:order-none @3xl:col-span-1"
      >
        {ticks.map((d) => <i key={d} className="absolute inset-y-0 w-px bg-[var(--color-border)]" style={{ left: `${x(d)}%` }} />)}
        <i className="absolute inset-y-0 w-px bg-[var(--color-fg-dim)]" style={{ left: `${now}%` }} />
        <i className="absolute top-1/2 h-2 -translate-y-1/2 rounded-l-full" style={{ left: `${a}%`, width: `${now - a}%`, background: color }} />
        <i data-ahead className={clsx('absolute top-1/2 h-2 min-w-1 -translate-y-1/2', !beyond && 'rounded-r-full')} style={{ left: `calc(${now}% + 2px)`, width: `calc(${b - now}% - 2px)`, background: `color-mix(in srgb, ${color} 35%, var(--color-bg))` }} />
        {first && <Drift from={x(first.end)} to={b} marks={past.slice(0, -1).map((p) => x(p.end))} />}
        {g.due !== undefined && <span className="absolute top-1/2 flex -translate-x-1/2 -translate-y-1/2" style={{ left: `${x(g.due)}%` }}><Diamond /></span>}
      </div>
      <div className="text-right @3xl:text-left">
        <div className="text-body tabular-nums">{`${g.over ? '≥ ' : ''}${text(g.end)}`}</div>
        {state && (
          <div data-late={off! > 0 || undefined} className={clsx('flex items-center justify-end gap-1 text-label @3xl:justify-start', off! > 0 ? 'text-[var(--color-blocked-text)]' : 'text-[var(--color-fg-dim)]')}>
            {off! > 0 ? <Clock3 size={ICON.sm} className="shrink-0" /> : <Check size={ICON.sm} className="shrink-0" />}{state}
          </div>
        )}
        {skip && <div data-skip className={clsx('text-label', room === 0 ? 'text-[var(--color-blocked-text)]' : 'text-[var(--color-fg-dim)]')}>{skip}</div>}
        {moves && <div data-drift={slip} className={dim}>{moves}</div>}
      </div>
    </li>
  );
}

// ── What changed, and what came of it ─────────────────────────────────────
const DAYS_SHOWN = 3;
export function Changes({ tasks, onSelectTask, onChange }: { tasks: Task[]; onSelectTask?: (id: string) => void; onChange: () => Promise<void> | void }) {
  const t = useT();
  const ledger = useLedger();
  const s = useStanding();
  const { plan } = useCare();
  const [days, setDays] = useState(DAYS_SHOWN);
  const [open, setOpen] = useState(false);
  useEffect(() => void loadLedger(), []);
  const byId = new Map(tasks.map((x) => [x.id, x] as const));
  const all = [...(ledger?.today ? [ledger.today] : []), ...(ledger?.past ?? [])];
  // Only what still stands can be put back.
  const mine = (s?.corrected ?? []).filter((c) => (c.what === 'date' ? byId.get(c.taskId)?.deadline === c.to : byId.get(c.taskId)?.estimateMinutes === c.to));
  const moves = (plan?.moves ?? []).filter((m) => byId.get(m.taskId)?.deadline === m.to);
  const text = useDayText();
  const date = (ms: number) => text(planDayOf(ms, 0));
  const then = (work: Promise<unknown>) => void work.then(() => onChange());
  return (
    <section data-changes>
      <h2 className={head}>{t('blueprint.changes')}</h2>
      {!all.length && <p className={clsx(dim, 'mt-1')}>{t('blueprint.changes.none')}</p>}
      {all.length > 0 && (
        <ul className="mt-2 divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
          {all.slice(0, days).map((c) => <ChangeRow key={c.day} c={c} name={(id) => byId.get(id)?.title ?? t('blueprint.gone')} onSelectTask={onSelectTask} />)}
        </ul>
      )}
      {all.length > days && <button type="button" className={clsx(button, 'mt-2')} onClick={() => setDays((n) => n + 7)}>{t('blueprint.changes.more')}</button>}
      {mine.length + moves.length > 0 && (
        <div data-adjusted className="mt-3">
          <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className={clsx(dim, 'flex items-center gap-1 text-left hover:text-[var(--color-fg)]')}>
            {t('blueprint.adjusted', { n: mine.length + moves.length })}
            <ChevronDown size={ICON.md} className={clsx('shrink-0 transition-transform', open && 'rotate-180')} />
          </button>
          {open && (
            <ul className="mt-1 divide-y divide-[var(--color-border)]">
              {mine.map((c) => (
                <li key={c.at + c.taskId + (c.what ?? '')} className="flex items-start gap-2 py-2">
                  <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                    <button type="button" className="text-left text-body hover:underline" onClick={() => onSelectTask?.(c.taskId)}>{byId.get(c.taskId)!.title}</button>
                    <p className={dim}>
                      {c.what === 'date' ? t('blueprint.adjusted.date', { from: date(c.from), to: date(c.to) }) : t('blueprint.adjusted.estimate', { from: spoken(t, c.from), to: spoken(t, c.to), why: c.why.replace(/[。.]+$/, '') })}
                    </p>
                  </div>
                  <button type="button" className={act} onClick={() => then(undoCorrected(c))} {...tip(t('blueprint.adjusted.undo'))}><Undo2 size={ICON.md} /></button>
                </li>
              ))}
              {moves.length > 0 && (
                <li className="flex items-start gap-2 py-2">
                  <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                    <p className="text-body">{t('blueprint.adjusted.moves', { n: moves.length })}</p>
                    {moves.map((m) => (
                      <p key={m.taskId} className={dim}>
                        <button type="button" className="text-left hover:underline" onClick={() => onSelectTask?.(m.taskId)}>{byId.get(m.taskId)!.title}</button>{t('blueprint.sep')}{m.from !== undefined && `${date(m.from)} → `}{date(m.to)}
                      </p>
                    ))}
                  </div>
                  <button type="button" className={act} onClick={() => then(undoPlan())} {...tip(t('replan.undoTip'))} aria-label={t('replan.undo')}><Undo2 size={ICON.md} /></button>
                </li>
              )}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

const CAUSES = 3;
function ChangeRow({ c, name, onSelectTask }: { c: Change; name: (id: string) => string; onSelectTask?: (id: string) => void }) {
  const t = useT();
  const text = useDayText();
  const [every, setEvery] = useState(false);
  const causes = every ? c.causes : c.causes.slice(0, CAUSES);
  return (
    <li data-change-day={c.day} className="py-3 text-label [overflow-wrap:anywhere]">
      <p className="text-[var(--color-fg-dim)]">{text(c.day)}</p>
      {causes.map((x, i) => <p key={i} className="mt-1">{causeText(t, x, name)}</p>)}
      {c.causes.length > CAUSES && !every && <button type="button" className="mt-1 text-[var(--color-accent)] hover:underline" onClick={() => setEvery(true)}>{t('blueprint.causes.more', { n: c.causes.length - CAUSES })}</button>}
      {c.effects.map((e) => {
        const n = slipDays(e);
        const misses = e.due !== undefined && e.to > e.due;
        return (
          <div key={e.goalId} data-effect className="mt-2 flex items-start gap-1.5">
            <ArrowRight size={ICON.md} className="mt-0.5 shrink-0 text-[var(--color-fg-dim)]" />
            <div className="min-w-0">
              <button type="button" className="block text-left font-medium hover:underline" onClick={() => onSelectTask?.(e.goalId)}>{e.title}</button>
              <p>{t(n > 0 ? 'blueprint.effect.later' : 'blueprint.effect.earlier', { n: Math.abs(n), from: text(e.from), to: text(e.to) })}</p>
              {e.due !== undefined && <p className={misses ? 'text-[var(--color-blocked-text)]' : 'text-[var(--color-fg-dim)]'}>{t(misses ? 'blueprint.effect.misses' : 'blueprint.effect.holds', { date: text(e.due) })}</p>}
            </div>
          </div>
        );
      })}
    </li>
  );
}
