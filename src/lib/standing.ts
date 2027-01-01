import { follow as followFields, lineageNote, loadLineage, theFields } from './agent/lineage';
import { useSyncExternalStore } from 'react';
import { store } from '@/db';
import { STATUS_DONE, STATUS_ONHOLD, isOutOfPlay, isTerminalStatus, type Task, type TaskTypeOption } from '@/types/domain';
import type { AIProvider } from '@/lib/ai/provider';
import { applyChangeSetWithUndo, undoChangeSet, type ChangeOp, type UndoStep } from '@/lib/agent/changeset';
import { suppressDeadlineEvents } from '@/lib/deadlineEvents';
import { loadChats, post, theMessages, wake, withdraw } from '@/lib/agent/chats';
import { closeFinished, closeNote, dueNotes, editNote, noteLine, theNotes } from '@/lib/agent/notebook';
import { askSources, chosenLast, follow, forBrief, judged, loadSources, publish, receive, retire, theEditions, theLess, theReceived, theSources, unjudged, unread } from '@/lib/agent/sources';
import { chooseSources, shouldChoose } from '@/lib/agent/chooseSources';
import { HEADLINES, triage, urgent, workDay, type BriefInput } from '@/lib/agent/brief';
import { letGo, loadSelf, logDay, onTrial, passedNote, selfNote, trialsDue, tryTopics } from '@/lib/agent/self';
import { askDates, askRemaining, type Remaining } from '@/lib/agent/reestimate';
import { WORLD_GOALS, goalsToWatch, searchWorld, type WorldItem } from '@/lib/agent/world';
import { linkIsDead } from '@/lib/agent/webTools';
import { getRules } from '@/lib/agent/rules';
import { lateFixed, replan, type CareInput } from '@/lib/care';
import { localDateString } from '@/lib/calendarDays';
import { dateLocked } from '@/lib/lockedDates';
import { dueAt } from '@/lib/replan';
import { picksOf, planDayOf } from '@/lib/today';
import { drawUp } from './agent/agenda';
import { featureOn } from '@/lib/modules';
import { outlook, slipDays, type BlueprintInput, type Change, type Outlook } from '@/lib/blueprint';
import { keepLedger, theLedger } from '@/lib/ledger';
import { overruns, roundUp } from '@/lib/overrun';

/**
 * Standing by (docs/ai-agent.md 5.5): what the app notices by itself. It opens
 * nothing. Almost all of it waits on the assistant's page until the user looks;
 * the conversation is for the little that goes wrong if it is not known in
 * time. Nothing here is a list of things to do: a matter shown on the page is
 * read off the tasks themselves and goes when it is settled there. Runs while
 * the app is open (hooks/useStandingBy.ts); what was missed is caught up at the
 * next start.
 */
const KEY = 'certain.standing.v1';
const DAY = 86_400_000;
type T = (key: string, vars?: Record<string, string | number>) => string;
export interface StandingInput extends CareInput {
  typeOptions: TaskTypeOption[];
  t: T;
}

/** An estimate or a date the assistant has changed, and how to take it back. */
export interface Corrected {
  at: number;
  taskId: string;
  /** Minutes unless it says otherwise. */
  what?: 'date';
  from: number;
  to: number;
  why: string;
  /** Planned dates that moved with it. */
  moved: number;
  undo: UndoStep[];
}
interface Standing {
  /** Not known how much is left of a task, at this estimate. */
  asked: Record<string, number>;
  /** The user would rather not be asked, at this estimate. */
  quiet: Record<string, number>;
  corrected: Corrected[];
  /** Whose dates are: set by the outside world, the user's own aim, or not
   *  clear, each for the date it was asked about. */
  dates: Record<string, { due: number; whose: 'outside' | 'own' | 'unsure' }>;
  /** Fixed dates that do not fit, the date they had, and what is missing. */
  late: Record<string, number>;
  short: Record<string, number>;
  world: {
    lastAt?: number;
    /** The last search did not come through. */
    failedAt?: number;
    goals: string[];
    /** Addresses told, and what they said. */
    urls: string[];
    told: string[];
  };
}
const NOTHING: Standing = { asked: {}, quiet: {}, corrected: [], dates: {}, late: {}, short: {}, world: { goals: [], urls: [], told: [] } };
let state: Standing | null = null;
let searching = false;
let sifting = false;
const listeners = new Set<() => void>();
const tell = () => {
  view = { lastAt: state?.world.lastAt, failedAt: state?.world.failedAt, searching, reading: sifting };
  for (const l of listeners) l();
};
let view: { lastAt?: number; failedAt?: number; searching: boolean; /** The sources are being asked, or the brief written. */ reading: boolean } = { searching: false, reading: false };
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));
export const useWorldState = () => useSyncExternalStore(subscribe, () => view);
/** What the page shows as needing attention; null = not read yet. */
export const useStanding = () => useSyncExternalStore(subscribe, () => state);

export async function loadStanding(): Promise<void> {
  const s = await store.getKV<Partial<Standing>>(KEY);
  // Before 2.16 it asked about almost everything: those are looked at again.
  state = { ...NOTHING, ...s, ...(s && !s.dates ? { asked: {} } : {}), world: { ...NOTHING.world, ...s?.world } };
  tell();
}
async function save(patch: Partial<Standing>): Promise<void> {
  state = { ...state!, ...patch };
  await store.setKV(KEY, state);
  tell();
}

/** "2 小时 15 分钟" / "2 h 15 min". */
export function spoken(t: T, min: number): string {
  const m = Math.max(1, Math.round(min));
  const [h, r] = [Math.floor(m / 60), m % 60];
  return [h ? t('desk.hours', { n: h }) : '', r ? t('desk.minutes', { n: r }) : ''].filter(Boolean).join(' ');
}

/** Changes that can be taken back. */
const KEPT = 100;
// ── Work that has run over ────────────────────────────────────────────────
/** Re-estimate what has run over where the records tell, and keep the rest as
 *  a question on the page. Says nothing. Returns whether anything changed. */
export async function watchOverruns(o: StandingInput, provider: AIProvider | null, signal?: AbortSignal): Promise<boolean> {
  if (!state) return false;
  const over = overruns(o.tasks, o.blocks, o.now);
  const fresh = over.filter((x) => state!.asked[x.task.id] !== x.task.estimateMinutes && state!.quiet[x.task.id] !== x.task.estimateMinutes).slice(0, 5);
  if (!fresh.length) return false;

  const spent = new Map<string, number>();
  for (const b of o.blocks) spent.set(b.taskId, (spent.get(b.taskId) ?? 0) + ((b.endedAt ?? o.now) - b.startedAt) / 60_000);
  const left: Remaining[] = provider
    ? await askRemaining({ provider, over: fresh, tasks: o.tasks, index: o.index, spentMin: (id) => spent.get(id) ?? 0, rules: getRules(), signal }).catch((e: unknown) => {
        if (signal?.aborted) throw e;
        return fresh.map((x) => ({ id: x.task.id })); // no service: ask instead
      })
    : fresh.map((x) => ({ id: x.task.id }));

  let changed = false;
  for (const { task: was, spentMin } of fresh) {
    // It may have been finished, re-estimated or deleted while this was thinking.
    const task = await store.getTask(was.id);
    if (!task || task.status !== was.status || task.estimateMinutes !== was.estimateMinutes) continue;
    const r = left.find((x) => x.id === task.id);
    if (r?.moreMin) {
      const to = roundUp(spentMin + r.moreMin);
      const { undo } = await applyChangeSetWithUndo([{ kind: 'updateTask', taskId: task.id, estimateMinutes: to, overrun: true, why: r.why } as ChangeOp]);
      const moved = await replanAfter(o);
      changed = true;
      await save({ corrected: [{ at: o.now, taskId: task.id, from: task.estimateMinutes!, to, why: r.why!, moved, undo }, ...state.corrected].slice(0, KEPT) });
    } else await save({ asked: { ...state.asked, [task.id]: task.estimateMinutes! } });
  }
  return changed;
}
/** The user says how much is left of `task`, or with null that it is finished. */
export async function answerOverrun(task: Task, spentMin: number, moreMin: number | null): Promise<void> {
  await applyChangeSetWithUndo([
    moreMin === null
      ? { kind: 'updateTask', taskId: task.id, status: STATUS_DONE }
      : { kind: 'updateTask', taskId: task.id, estimateMinutes: roundUp(spentMin + moreMin), overrun: true },
  ]);
}
export const leaveOverrun = (task: Task) => save({ quiet: { ...state!.quiet, [task.id]: task.estimateMinutes! } });
export async function undoCorrected(c: Corrected): Promise<void> {
  await undoChangeSet(c.undo);
  // It would be changed straight back otherwise.
  await save({
    corrected: state!.corrected.filter((x) => x !== c),
    ...(c.what === 'date' ? { dates: { ...state!.dates, [c.taskId]: { due: c.from, whose: 'outside' as const } } } : { asked: { ...state!.asked, [c.taskId]: c.from }, quiet: { ...state!.quiet, [c.taskId]: c.from } }),
  });
}
async function replanAfter(o: StandingInput): Promise<number> {
  const tasks = await store.listTasks();
  return replan({ ...o, tasks }, true);
}

// ── The blueprint ─────────────────────────────────────────────────────────
export const blueprintInput = (o: Pick<CareInput, 'tasks' | 'index' | 'blocks' | 'now' | 'prefs'>): BlueprintInput => ({ tasks: o.tasks, index: o.index, blocks: o.blocks, now: o.now, startHour: o.prefs.dayStartHour, dailyHours: o.prefs.stackTuning.dailyHours, unsizedMin: o.prefs.stackTuning.fallbackEstimateMin });
export const outlookOf = (o: Parameters<typeof blueprintInput>[0]): Outlook => outlook(blueprintInput(o));

/** The same for the assistant to read. */
function outlookNote(o: CareInput): string {
  const { goals } = outlookOf(o);
  const moved = theLedger()?.today?.effects.map((e) => `「${e.title}」${slipDays(e) > 0 ? '推迟' : '提前'} ${Math.abs(slipDays(e))} 天`) ?? [];
  return goals.length ? `按目前的进度估计：\n${goals.map((g) => `- 「${g.title}」：剩余约 ${Math.round(g.leftMin / 60)} 小时，预计 ${dayText(g.end)} 完成${g.due !== undefined ? `，期限 ${dayText(g.due)}` : ''}`).join('\n')}${moved.length ? `\n今天的变动（「今天」页上已画出，不必告知）：${moved.join('，')}。` : ''}` : '';
}

/** A date set by hand that will not hold. The user's own aim moves to the day
 *  it is likely to be done; what the outside world set stays; where it is not
 *  clear which, the page asks. Returns whether anything moved. */
export async function watchDates(o: StandingInput, provider: AIProvider | null, signal?: AbortSignal): Promise<boolean> {
  if (!state || !provider) return false;
  const { ends, day } = outlookOf(o);
  const wrong = o.tasks.filter((t) => {
    if (t.deadline === undefined || t.auto?.deadline || dateLocked(t) || isOutOfPlay(t) || t.status === STATUS_ONHOLD || t.archivedAt !== undefined) return false;
    const due = planDayOf(t.deadline, 0);
    return due < day || (ends.get(t.id) ?? 0) > due;
  });
  const open = wrong.filter((t) => state!.dates[t.id]?.due !== t.deadline).slice(0, 10);
  if (open.length) {
    const said = await askDates({ provider, tasks: open, all: o.tasks, index: o.index, typeOptions: o.typeOptions, rules: getRules(), now: o.now, signal });
    await save({ dates: { ...state.dates, ...Object.fromEntries(open.map((t) => [t.id, { due: t.deadline!, whose: said.get(t.id) ?? 'unsure' }])) } });
  }
  let moved = false;
  for (const t of wrong) if (state.dates[t.id]?.whose === 'own' && state.dates[t.id]!.due === t.deadline && (await moveDate(t, Math.max(day, ends.get(t.id) ?? day), o.now))) moved = true;
  return moved;
}
async function moveDate(was: Task, day: number, now: number): Promise<boolean> {
  const t = await store.getTask(was.id);
  if (!t || t.deadline !== was.deadline || t.auto?.deadline || dateLocked(t)) return false;
  const [from, to] = [t.deadline!, dueAt(day)];
  if (from === to) return false;
  // From here on it is a planned date like any other: moved without asking again.
  await suppressDeadlineEvents(() => store.updateTask(t.id, { deadline: to, auto: { ...t.auto, deadline: true } }));
  await save({
    corrected: [{ at: now, taskId: t.id, what: 'date' as const, from, to, why: '', moved: 0, undo: [{ kind: 'restoreTask' as const, id: t.id, fields: { deadline: from, auto: t.auto ?? null } }] }, ...state!.corrected].slice(0, KEPT),
  });
  return true;
}
/** The user says whose the date is. */
export async function answerDate(t: Task, whose: 'outside' | 'own'): Promise<void> {
  await save({ dates: { ...state!.dates, [t.id]: { due: t.deadline!, whose } } });
}

/** Keep the record of the blueprint. Plans move all the time, so a move is
 *  drawn on the page and never announced; a fixed date it endangers is
 *  (watchLate), and whether anything else is worth a word the assistant
 *  decides in its own work (brief.ts `say`). */
export async function watchBlueprint(o: StandingInput): Promise<void> {
  await keepLedger(outlookOf(o), o.blocks, o.prefs.dayStartHour, o.now);
}
const dayText = (day: number) => localDateString(dueAt(day));
export function causeText(t: T, c: Change['causes'][number], name: (id: string) => string): string {
  if (c.kind === 'estimate') return t('blueprint.cause.estimate', { task: name(c.taskId), from: spoken(t, c.from), to: spoken(t, c.to) });
  if (c.kind === 'idle') return t('blueprint.cause.idle', { n: c.days, min: c.min < 1 ? t('desk.minutes', { n: 0 }) : spoken(t, c.min), expected: spoken(t, c.expected) });
  if (c.kind === 'pace') return t(c.to < c.from ? 'blueprint.cause.slower' : 'blueprint.cause.faster', { from: spoken(t, c.from), to: spoken(t, c.to) });
  return t(`blueprint.cause.${c.kind}`, { goal: name(c.goalId), n: c.n, d: spoken(t, c.min) });
}

// ── Fixed dates that no longer fit ────────────────────────────────────────
const LATE_DAYS = 21;
const LATE_MIN = 60;
/** `judged`: whether a service has said whose the dates are. */
export async function watchLate(o: StandingInput, judged = false): Promise<void> {
  if (!state) return;
  const byId = new Map(o.tasks.map((t) => [t.id, t] as const));
  const late = lateFixed(o).filter((l) => l.due >= o.now && l.due < o.now + LATE_DAYS * DAY && l.shortMin >= LATE_MIN && byId.has(l.taskId) && (!judged || dateLocked(byId.get(l.taskId)!) || state!.dates[l.taskId]?.whose === 'outside')).slice(0, 5);
  if (!late.length) {
    if (!Object.keys(state.late).length) return;
    await save({ late: {}, short: {} });
    return withdraw((k) => k === 'late');
  }
  const short = Object.fromEntries(late.map((l) => [l.taskId, roundUp(l.shortMin)]));
  if (Object.keys(state.short).length !== late.length || late.some((l) => state!.short[l.taskId] !== short[l.taskId])) await save({ short });
  // Said again only for one that was not in it before, or whose date changed.
  if (late.every((l) => state!.late[l.taskId] === l.due)) return;
  await save({ late: { ...state.late, ...Object.fromEntries(late.map((l) => [l.taskId, l.due])) } });
  await post({
    key: 'late',
    content: [
      `### ${o.t('desk.late.title')}`,
      o.t('desk.late.head'),
      late.map((l) => `- ${o.t('desk.late.row', { task: byId.get(l.taskId)!.title, date: localDateString(l.due), short: spoken(o.t, roundUp(l.shortMin)) })}`).join('\n'),
      o.t('desk.late.fixed'),
    ].join('\n\n'),
    choices: (['less', 'move'] as const).map((k) => ({ label: o.t(`desk.late.${k}`), say: o.t(`desk.late.${k}.say`) })),
  });
}

// ── The world outside ─────────────────────────────────────────────────────
const everyMs = (o: StandingInput) => o.prefs.worldWatch * DAY;
/** A goal is left alone until its title and steps have had time to be written. */
const SETTLED_MS = 30 * 60_000;

/** The goals to look into now; empty = not yet. */
export function worldDue(o: StandingInput, force = false): Task[] {
  if (!state || (!force && !o.prefs.worldWatch)) return [];
  const goals = goalsToWatch(o.tasks, o.index);
  const { lastAt, goals: known } = state.world;
  if (force || lastAt === undefined || o.now - lastAt >= everyMs(o)) return goals.slice(0, WORLD_GOALS);
  return goals.filter((g) => !known.includes(g.id) && o.now - g.createdAt >= SETTLED_MS).slice(0, WORLD_GOALS);
}

/** Look, and report. `force`: asked for by hand. */
export async function watchWorld(o: StandingInput, provider: AIProvider, force = false, signal?: AbortSignal): Promise<void> {
  const goals = worldDue(o, force);
  if (!goals.length || searching) return;
  searching = true;
  tell();
  try {
    await loadSources();
    const w = state!.world;
    const found = await searchWorld({ provider, goals, tasks: o.tasks, index: o.index, typeOptions: o.typeOptions, told: w.told.slice(-30), sources: theSources(), rules: getRules(), now: o.now, signal });
    const known = new Set(w.urls);
    const told: (WorldItem & { goal: string })[] = [];
    for (const g of found) for (const i of g.items) if (!known.has(i.url) && !(await linkIsDead(i.url))) told.push({ ...i, goal: g.id });
    const all = goals.length === Math.min(WORLD_GOALS, goalsToWatch(o.tasks, o.index).length) || force;
    for (const g of found) for (const x of g.sources) await follow({ ...x, goal: g.id, by: 'assistant' }, o.now).catch(() => null);
    await receive(told.map((i) => ({
      id: i.url, title: i.what, url: i.url, from: i.source, at: Date.parse(i.date), foundAt: o.now, verdict: { what: i.what, effect: i.effect, goal: i.goal },
    })));
    // Written down first: closed halfway, nothing is told twice.
    await save({
      world: {
        lastAt: all ? o.now : w.lastAt,
        goals: [...new Set([...w.goals, ...goals.map((g) => g.id)])].filter((id) => o.tasks.some((t) => t.id === id)),
        urls: [...w.urls, ...told.map((i) => i.url)].slice(-300),
        told: [...w.told, ...told.map((i) => i.what)].slice(-60),
      },
    });
    await sayNow(o, told);
  } catch (e) {
    await save({ world: { ...state!.world, failedAt: o.now } });
    throw e;
  } finally {
    searching = false;
    tell();
  }
}

/** The words of a page inside a Markdown line. */
const plain = (s: string) => s.replace(/([\\`*_[\]<>#|])/g, '\\$1');
const mdUrl = (u: string) => u.replace(/[()]/g, (c) => (c === '(' ? '%28' : '%29'));
/** Into the conversation goes only what cannot wait. */
async function sayNow(o: StandingInput, told: WorldItem[]): Promise<void> {
  const now = told.filter((i) => i.now);
  if (now.length) await post({ key: `news:${o.now}`, content: worldNote(o.t, now) });
}
export const worldNote = (t: T, items: WorldItem[]): string =>
  [
    `### ${t('desk.world.title')}`,
    ...items.map((i) => `**${plain(i.what)}**${t('desk.world.source', { date: i.date, link: `[${plain(i.source)}](${mdUrl(i.url)})` })}  \n${plain(i.effect)}`),
  ].join('\n\n');

// ── What the sources bring in ─────────────────────────────────────────────
/** Lots of headlines judged in one go. */
const LOTS = 4;
/** Ask the sources that are due, judge what came, and once a day let the
 *  assistant do its own work and write the brief. `provider` = null: what is new waits until there is a service.
 *  `editor`: the model that writes; `again`: write today's anew. */
export async function watchSources(o: StandingInput, provider: AIProvider | null, editor = provider, again = false, signal?: AbortSignal): Promise<void> {
  if (!state || sifting) return;
  sifting = true;
  tell();
  let notChosen: unknown;
  try {
    await loadSources();
    if (!o.prefs.worldWatch) return;
    // Choosing them must not hold up the ones there are, nor pass unnoticed.
    if (provider && shouldChoose(o.now, chosenLast()))
      await chooseSources({
        provider, goals: goalsToWatch(o.tasks, o.index).slice(0, 12), tasks: o.tasks.filter((x) => !isTerminalStatus(x.status)), index: o.index, memory: o.memory,
        rules: getRules(), language: languageOf(o), now: o.now, signal,
      }).catch((e: unknown) => void (notChosen = e));
    await askSources(o.now, again ? theSources() : undefined);
    if (!provider || !editor) return;
    await Promise.all([loadSelf(), loadLineage()]);
    const base: Omit<BriefInput, 'items'> = {
      provider, passed: passedNote(), goals: goalsToWatch(o.tasks, o.index).slice(0, 12), tasks: o.tasks, index: o.index, memory: o.memory, less: theLess(), nature: natures(), rules: getRules(), language: languageOf(o), now: o.now, signal,
    };
    // After days away there is more than one lot; a brief is not written on half of it.
    for (let lot = 0; lot < LOTS; lot++) {
      const items = unjudged(o.now).slice(0, HEADLINES);
      if (!items.length) break;
      const { tiers, now } = await triage({ ...base, items });
      await judged(tiers);
      const known = new Set(state.world.urls);
      const first = now.filter((i) => !known.has(i.url));
      const told = first.length ? await urgent({ ...base, items: first }) : [];
      if (told.length) {
        await save({ world: { ...state.world, urls: [...state.world.urls, ...told.map((x) => x.url)].slice(-300), told: [...state.world.told, ...told.map((x) => x.what)].slice(-60) } });
        await sayNow(o, told);
      }
    }
    const day = planDayOf(o.now, o.prefs.dayStartHour);
    if (!again && theEditions()[0]?.day === day) return;
    const { items: kept, total } = forBrief(day);
    // Nothing to go by yet: neither a goal nor a source.
    if (!total && !base.goals.length) return;
    await loadChats();
    const waiting = unread(day);
    const trials = trialsDue(o.now);
    const { edition, ...work } = await workDay({
      ...base, passed: undefined, provider: editor, items: kept, total, outlook: outlookNote(o), self: selfNote(), before: theEditions().filter((e) => e.day < day), unread: waiting, trials, watching: onTrial(), told: state.world.told.slice(-8), presiding: featureOn(o.prefs, 'preside'), lineage: lineageNote(), fields: theFields().map((f) => f.name),
      said: theMessages().flatMap((m) => (m.role === 'user' && m.content ? [m.content.replace(/\s+/g, ' ').slice(0, 300)] : [])).slice(-12),
    });
    await publish({ ...edition, day });
    if (work.say) await post({ key: `say:${day}`, content: work.say });
    await followFields(work.fields);
    await letGo(work.passed);
    await tryTopics({ fresh: work.fresh, checked: trials.map((x) => x.topic), stands: work.stands }, o.now);
    const off = await retire(o.now, (id) => o.tasks.some((x) => x.id === id && !isTerminalStatus(x.status) && x.archivedAt === undefined));
const found = [...work.found, ...(off.length ? [o.t('self.retired', { x: off.join(o.t('desk.comma')) })] : [])];
    await logDay(work.aims, { day, at: o.now, looked: work.looked, headline: work.did, found, did: [work.did, ...found].join(' '), next: work.next });
  } finally {
    sifting = false;
    tell();
    if (notChosen) throw notChosen;
  }
}
/** What each source is like, in a few words for the model. */
const ORIGIN = { official: '发布者本人', maker: '亲历者', researcher: '研究者', analyst: '分析者', media: '媒体', hub: '汇集平台' };
const STAKE = { own: '介绍自家产品或成果', independent: '立场独立', mixed: '多方说法' };
const natures = () =>
  new Map(theSources().flatMap((s) => (s.tags?.origin || s.tags?.stake ? [[s.name, [s.tags.origin && ORIGIN[s.tags.origin], s.tags.stake && STAKE[s.tags.stake]].filter(Boolean).join('，')] as const] : [])));
/** The day's engagements, for someone who wants them (5.7). */
export async function watchAgenda(o: StandingInput, provider: AIProvider | null): Promise<void> {
  if (!provider || !featureOn(o.prefs, 'preside')) return;
  await loadSources();
  const day = planDayOf(o.now, o.prefs.dayStartHour);
  await drawUp({ provider, day, tasks: o.tasks, picks: picksOf(o.tasks, day), sources: theSources(), received: theReceived(), memory: o.memory, rules: getRules(), language: languageOf(o), now: o.now });
}
export const languageOf = (o: Pick<StandingInput, 'prefs'>) => (o.prefs.language === 'en' ? ('en' as const) : ('zh' as const));

// ── The assistant's own notebook ──────────────────────────────────────────
/** Entries a wake-up deals with at once. */
const AT_ONCE = 5;
const WAKE_AGAIN = 3_600_000;
/** See to what has come due in the notebook. */
export async function watchNotebook(o: StandingInput, provider: AIProvider | null): Promise<void> {
  const byId = new Map(o.tasks.map((t) => [t.id, t] as const));
  await closeFinished((id) => !byId.has(id) || isTerminalStatus(byId.get(id)!.status));
  const due = dueNotes(o.now).slice(0, AT_ONCE);
  if (!due.length) return;
  // Put off first: whatever happens next, it does not come round every minute.
  for (const e of due) await editNote(e.id, { retryAt: o.now + WAKE_AGAIN });
  if (!provider) {
    await post({ key: `own:${due[0]!.id}:${o.now}`, content: [o.t('desk.own.due'), due.map((e) => `- ${plain(e.text)}`).join('\n')].join('\n\n') });
    for (const e of due) await closeNote(e.id);
    return;
  }
  const line = due.map((e) => `- ${noteLine(e, (id) => byId.get(id)?.title)}`).join('\n');
  const done = await wake(
        [
          '（这不是用户的发言，而是你的记事本到时提醒。现在处理以下记事：）', line, '',
          ...(due.some((e) => o.now - e.due! > DAY) ? ['有的提醒日子已过：先想清楚这件事现在还要不要紧。已不要紧的，直接了结，不提；仍要紧的，按今天的情形说，不说迟了几天、错过了什么。'] : []),
          '需要查证的先用工具查。能由你做完的直接做完。每一条处理后都要用 notebook 了结（done，写明 result），或改到更合适的时间（update，写新的 due）。',
          '需要他知道或答复时，直接写出要对他说的话，第一句点明是哪件事，像熟人开口那样自然、简短，不借机布置任务，不提「记事本」「提醒」这些内部说法；有几件时合成一条说。',
          '没有任何需要告诉他的，就只回复 SILENT。',
        ].join('\n'),
        `own:${due[0]!.id}:${o.now}`,
      );
  if (done) {
    // Neither settled nor put off: it has been dealt with once, and that is it.
    for (const e of due) {
      const now = theNotes().find((x) => x.id === e.id);
      if (now && !now.doneAt && now.due === e.due) await closeNote(e.id);
    }
  }
}

/** Only for tests. */
export const resetStandingForTest = () => {
  state = null;
  searching = false;
  sifting = false;
};
