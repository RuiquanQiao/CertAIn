import { useSyncExternalStore } from 'react';
import { store } from '@/db';
import { STATUS_DONE, isTerminalStatus, type Task, type TaskTypeOption } from '@/types/domain';
import type { AIProvider } from '@/lib/ai/provider';
import { applyChangeSetWithUndo, undoChangeSet, type ChangeOp, type UndoStep } from '@/lib/agent/changeset';
import { loadChats, post, theMessages, wake, withdraw } from '@/lib/agent/chats';
import { closeFinished, closeNote, dueNotes, editNote, noteLine, theNotes } from '@/lib/agent/notebook';
import { askSources, chosenLast, follow, inbox, judged, loadSources, receive, theSources } from '@/lib/agent/sources';
import { chooseSources, shouldChoose } from '@/lib/agent/chooseSources';
import { HEADLINES, sift } from '@/lib/agent/sift';
import { askRemaining, type Remaining } from '@/lib/agent/reestimate';
import { WORLD_GOALS, goalsToWatch, searchWorld, type WorldItem } from '@/lib/agent/world';
import { linkIsDead } from '@/lib/agent/webTools';
import { getRules } from '@/lib/agent/rules';
import { lateFixed, replan, type CareInput } from '@/lib/care';
import { localDateString } from '@/lib/calendarDays';
import { overruns, roundUp } from '@/lib/overrun';

/**
 * Standing by (docs/ai-agent.md 2.14): what the app notices by itself. It opens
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

/** An estimate the assistant has corrected, and how to take it back. */
export interface Corrected {
  at: number;
  taskId: string;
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
const NOTHING: Standing = { asked: {}, quiet: {}, corrected: [], late: {}, short: {}, world: { goals: [], urls: [], told: [] } };
let state: Standing | null = null;
let searching = false;
const listeners = new Set<() => void>();
const tell = () => {
  view = { lastAt: state?.world.lastAt, failedAt: state?.world.failedAt, searching };
  for (const l of listeners) l();
};
let view: { lastAt?: number; failedAt?: number; searching: boolean } = { searching: false };
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));
export const useWorldState = () => useSyncExternalStore(subscribe, () => view);
/** What the page shows as needing attention; null = not read yet. */
export const useStanding = () => useSyncExternalStore(subscribe, () => state);

export async function loadStanding(): Promise<void> {
  const s = await store.getKV<Partial<Standing>>(KEY);
  state = { ...NOTHING, ...s, world: { ...NOTHING.world, ...s?.world } };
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

// ── Work that has run over ────────────────────────────────────────────────
/** Re-estimate what has run over where the records tell, and keep the rest as
 *  a question on the page. Says nothing. Returns whether anything changed. */
export async function watchOverruns(o: StandingInput, provider: AIProvider | null, signal?: AbortSignal): Promise<boolean> {
  if (!state) return false;
  const over = overruns(o.tasks, o.blocks, o.now);
  await loadChats();
  // Asked in the conversation by an earlier version.
  if (theMessages().some((m) => m.choices && /^(over|world):/.test(m.key ?? ''))) await withdraw((k) => /^(over|world):/.test(k));
  const fresh = over.filter((x) => state!.asked[x.task.id] !== x.task.estimateMinutes).slice(0, 5);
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
      await save({ corrected: [{ at: o.now, taskId: task.id, from: task.estimateMinutes!, to, why: r.why!, moved, undo }, ...state.corrected.filter((c) => c.taskId !== task.id)].slice(0, 10) });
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
  // Its question would come straight back otherwise.
  await save({ corrected: state!.corrected.filter((x) => x !== c), asked: { ...state!.asked, [c.taskId]: c.from } });
}
export const forgetCorrected = (c: Corrected) => save({ corrected: state!.corrected.filter((x) => x !== c) });
async function replanAfter(o: StandingInput): Promise<number> {
  const tasks = await store.listTasks();
  return replan({ ...o, tasks }, true);
}

// ── Fixed dates that no longer fit ────────────────────────────────────────
const LATE_DAYS = 21;
const LATE_MIN = 60;
export async function watchLate(o: StandingInput): Promise<void> {
  if (!state) return;
  const byId = new Map(o.tasks.map((t) => [t.id, t] as const));
  const late = lateFixed(o).filter((l) => l.due >= o.now && l.due < o.now + LATE_DAYS * DAY && l.shortMin >= LATE_MIN && byId.has(l.taskId)).slice(0, 5);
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
let sifting = false;
/** Ask the sources that are due, and judge what came. `provider` = null: what
 *  is new waits until there is a service. */
export async function watchSources(o: StandingInput, provider: AIProvider | null, signal?: AbortSignal): Promise<void> {
  if (!state || sifting) return;
  sifting = true;
  let notChosen: unknown;
  try {
    await loadSources();
    // Choosing them must not hold up the ones there are, nor pass unnoticed.
    if (o.prefs.worldWatch && provider && shouldChoose(o.now, chosenLast()))
      await chooseSources({
        provider, goals: goalsToWatch(o.tasks, o.index).slice(0, 12), tasks: o.tasks.filter((x) => !isTerminalStatus(x.status)), index: o.index, memory: o.memory,
        rules: getRules(), language: o.prefs.language === 'en' ? 'en' : 'zh', now: o.now, signal,
      }).catch((e: unknown) => void (notChosen = e));
    if (o.prefs.worldWatch) await askSources(o.now);
    const items = [...inbox()].sort((a, b) => (b.at ?? b.foundAt) - (a.at ?? a.foundAt)).slice(0, HEADLINES);
    if (!items.length || !provider || !o.prefs.worldWatch) return;
    const w = state.world;
    const goals = goalsToWatch(o.tasks, o.index).slice(0, 12);
    const known = new Set(w.urls);
    const told = (await sift({
      provider, items, goals, tasks: o.tasks, index: o.index, memory: o.memory, told: w.told.slice(-30), rules: getRules(), now: o.now, signal,
      nameOf: (id) => theSources().find((s) => s.id === id)?.name ?? '',
    })).filter((x) => !known.has(x.url));
    await judged(items, told.map((x) => ({ item: x.item, verdict: { what: x.what, effect: x.effect, ...(x.goal ? { goal: x.goal } : {}) } })));
    if (!told.length) return;
    await save({ world: { ...state.world, urls: [...state.world.urls, ...told.map((x) => x.url)].slice(-300), told: [...state.world.told, ...told.map((x) => x.what)].slice(-60) } });
    await sayNow(o, told);
  } finally {
    sifting = false;
    if (notChosen) throw notChosen;
  }
}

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
