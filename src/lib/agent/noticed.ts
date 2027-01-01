import { useSyncExternalStore } from 'react';
import { store } from '@/db';
import type { Task } from '@/types/domain';
import { STATUS_DONE, STATUS_DROPPED, STATUS_ONHOLD } from '@/types/domain';
import { localDateString } from '@/lib/calendarDays';
import { buildTaskTreeIndex, type TaskTreeIndex } from '@/lib/taskTree';

/**
 * What the user has changed by hand, as the assistant gets to know it
 * (docs/ai-agent.md 4.9).
 *
 * Nothing listens to the editing. A picture of the tasks as the assistant last
 * knew them is kept, and what differs from it is the change: typing a title is
 * one change however many keys it took, and something moved there and back is
 * none. A change counts as finished once it has stood for a minute.
 *
 * What the assistant or the app itself wrote is no news to it: its own writes go
 * into the picture as they are made (`absorb`), and a field the app filled in is
 * marked as such on the task.
 */
export interface Known {
  title: string;
  status: string;
  deadline?: number;
  estimate?: number;
  doneWhen?: string;
  parent?: string;
  project?: string;
  type?: string;
  archived?: true;
  /** Ids, sorted. */
  before?: string;
  /** Of the notes only that they changed. */
  notes?: string;
}
type Field = keyof Known;
type Picture = Record<string, Known>;
export interface Noticed {
  id: string;
  title: string;
  what: 'new' | 'gone' | 'set';
  /** For `set`; values as text that needs no looking up later. */
  fields?: { f: Field; from?: string | number; to?: string | number }[];
}
export interface Batch {
  at: number;
  changes: Noticed[];
  /** The assistant has had it in front of it. */
  told?: true;
}
interface Saved {
  picture?: Picture;
  log: Batch[];
  /** When it last went over the changes unasked. */
  lookedAt?: number;
}
const KEY = 'certain.noticed.v1';
const LOG = 60;
/** More than this at once is summed up. */
const SPELT_OUT = 30;
const SETTLED_MS = 60_000;
/** It goes over the changes by itself when the user has left off, at most so often. */
const QUIET_MS = 10 * 60_000;
const AGAIN_MS = 60 * 60_000;

let data: Saved = { log: [] };
let ready = false;
let standing: { sign: string; since: number } | undefined;
const listeners = new Set<() => void>();
const theLog = () => data.log;
export const useNoticed = () => useSyncExternalStore((l) => (listeners.add(l), () => void listeners.delete(l)), theLog);

let loading: Promise<void> | null = null;
export function loadNoticed(): Promise<void> {
  loading ??= store.getKV<Partial<Saved>>(KEY).then((raw) => {
    data = {
      log: (Array.isArray(raw?.log) ? raw.log : []).filter((b) => b && typeof b.at === 'number' && Array.isArray(b.changes)),
      ...(raw?.picture && typeof raw.picture === 'object' ? { picture: raw.picture } : {}),
      ...(typeof raw?.lookedAt === 'number' ? { lookedAt: raw.lookedAt } : {}),
    };
    ready = true;
    for (const l of listeners) l();
  });
  loading.catch(() => (loading = null));
  return loading;
}
async function save(next: Saved): Promise<void> {
  data = { ...next, log: next.log.slice(0, LOG) };
  for (const l of listeners) l();
  await store.setKV(KEY, data);
}

const short = (s: string) => {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return `${s.length}.${h}`;
};
export function pictureOf(tasks: readonly Task[], index: TaskTreeIndex): Picture {
  const out: Picture = {};
  for (const t of tasks) {
    if (!t.title.trim()) continue; // being typed
    const before = (index.predecessorsOf.get(t.id) ?? []).slice().sort().join(' ');
    const parent = index.parentOf.get(t.id);
    out[t.id] = {
      title: t.title.trim(), status: t.status,
      ...(t.deadline !== undefined ? { deadline: t.deadline } : {}),
      ...(t.estimateMinutes !== undefined ? { estimate: t.estimateMinutes } : {}),
      ...(t.doneWhen ? { doneWhen: t.doneWhen } : {}),
      ...(parent ? { parent } : {}), ...(t.project ? { project: t.project } : {}), ...(t.type ? { type: t.type } : {}),
      ...(t.archivedAt !== undefined ? { archived: true as const } : {}), ...(before ? { before } : {}),
      ...(t.description?.trim() ? { notes: short(t.description) } : {}),
    };
  }
  return out;
}
const FIELDS: Field[] = ['title', 'status', 'deadline', 'estimate', 'parent', 'before', 'project', 'type', 'doneWhen', 'archived', 'notes'];
const AUTO: Partial<Record<Field, keyof NonNullable<Task['auto']>>> = { deadline: 'deadline', estimate: 'estimate', doneWhen: 'doneWhen', project: 'project' };

/** What differs. `tasks`: for the marks on what the app filled in by itself. */
export function difference(was: Picture, now: Picture, tasks: readonly Task[] = []): Noticed[] {
  const auto = new Map(tasks.map((t) => [t.id, t.auto] as const));
  const name = (id: string) => now[id]?.title ?? was[id]?.title ?? '';
  const tell = (f: Field, v: Known[Field]): string | number | undefined =>
    v === undefined || f === 'notes' ? undefined : f === 'parent' ? name(String(v)) : f === 'before' ? String(v).split(' ').map(name).filter(Boolean).join('、') : typeof v === 'boolean' ? 1 : v;
  const out: Noticed[] = [];
  for (const [id, t] of Object.entries(now)) {
    const old = was[id];
    if (!old) {
      out.push({ id, title: t.title, what: 'new', fields: FIELDS.flatMap((f) => (['deadline', 'estimate', 'parent'].includes(f) && t[f] !== undefined && !(AUTO[f] && auto.get(id)?.[AUTO[f]!]) ? [{ f, to: tell(f, t[f]) }] : [])) });
      continue;
    }
    const fields = FIELDS.flatMap((f) => (old[f] === t[f] || (AUTO[f] && auto.get(id)?.[AUTO[f]!]) ? [] : [{ f, from: tell(f, old[f]), to: tell(f, t[f]) }]));
    if (fields.length) out.push({ id, title: fields.some((x) => x.f === 'title') ? old.title : t.title, what: 'set', fields });
  }
  for (const [id, t] of Object.entries(was)) if (!now[id]) out.push({ id, title: t.title, what: 'gone' });
  return out;
}

/** Look at the tasks as they are. A difference that stood for a minute is a
 *  finished change and goes on record. */
export async function lookOver(tasks: readonly Task[], index: TaskTreeIndex, now: number): Promise<void> {
  await loadNoticed();
  const picture = pictureOf(tasks, index);
  if (!data.picture) return save({ ...data, picture });
  const changes = difference(data.picture, picture, tasks);
  if (!changes.length) {
    standing = undefined;
    // What the app filled in by itself.
    if (JSON.stringify(picture) !== JSON.stringify(data.picture)) await save({ ...data, picture });
    return;
  }
  const sign = JSON.stringify(changes);
  if (standing?.sign !== sign) standing = { sign, since: now };
  if (now - standing.since < SETTLED_MS) return;
  standing = undefined;
  await save({ ...data, picture, log: [{ at: now, changes }, ...data.log] });
}

/** Writes of the assistant's own: they are no news to it. What the user changed
 *  in the same tasks meanwhile still is. */
export async function absorb<T>(work: () => Promise<T>): Promise<T> {
  if (!ready || !data.picture) return work();
  const look = async () => {
    const [tasks, relations] = await Promise.all([store.listTasks(), store.listRelations()]);
    return pictureOf(tasks, buildTaskTreeIndex(tasks, relations));
  };
  const before = await look();
  try {
    return await work();
  } finally {
    const after = await look();
    const picture: Picture = { ...data.picture };
    for (const id of new Set([...Object.keys(before), ...Object.keys(after)])) {
      const [a, b] = [before[id], after[id]];
      if (!b) delete picture[id];
      else if (!a) picture[id] = b;
      else {
        const moved = FIELDS.filter((f) => a[f] !== b[f]);
        if (!moved.length || !picture[id]) continue;
        const next: Record<string, unknown> = { ...picture[id] };
        for (const f of moved) if (b[f] === undefined) delete next[f]; else next[f] = b[f];
        picture[id] = next as unknown as Known;
      }
    }
    await save({ ...data, picture });
  }
}

// ── For the assistant ─────────────────────────────────────────────────────
const NAMES: Record<Field, string> = { title: '标题', status: '状态', deadline: '截止', estimate: '估时', doneWhen: '完成标准', parent: '上级任务', project: '项目', type: '类型', archived: '归档', before: '前置任务', notes: '笔记' };
const say = (f: Field, v: string | number | undefined) => (v === undefined ? '无' : f === 'deadline' ? localDateString(Number(v)) : f === 'estimate' ? `${v} 分钟` : f === 'title' || f === 'parent' ? `「${v}」` : String(v));
const line = (c: Noticed): string => {
  const title = `「${c.title}」`;
  if (c.what === 'gone') return `删除了${title}`;
  if (c.what === 'new') return `新建了${title}${c.fields?.length ? `（${c.fields.map((x) => `${NAMES[x.f]} ${say(x.f, x.to)}`).join('，')}）` : ''}`;
  return `${title}：${c.fields!.map((x) => (x.f === 'notes' ? '改写了笔记' : x.f === 'archived' ? (x.to ? '归档' : '取消归档') : `${NAMES[x.f]} ${say(x.f, x.from)} → ${say(x.f, x.to)}`)).join('；')}`;
};
/** What he has changed since it last spoke with him, finished or not, and what
 *  to do once it has read that. */
export async function noticedNote(tasks: readonly Task[], index: TaskTreeIndex, now: number): Promise<{ note: string; read: () => Promise<void> }> {
  await loadNoticed();
  const picture = pictureOf(tasks, index);
  const fresh = data.picture ? difference(data.picture, picture, tasks) : [];
  const waiting = data.log.filter((b) => !b.told);
  const all = [...waiting.slice().reverse().flatMap((b) => b.changes), ...fresh];
  const note = all.length
    ? `=== 他自上次以来亲手改动的（以此为准；照旧计划说的话随之更正，不必复述） ===\n${all.slice(-SPELT_OUT).map((c) => `- ${line(c)}`).join('\n')}${all.length > SPELT_OUT ? `\n（另有 ${all.length - SPELT_OUT} 项较早的）` : ''}`
    : '';
  return {
    note,
    read: async () => {
      const seen = new Set(waiting);
      const log = data.log.map((b) => (seen.has(b) ? { ...b, told: true as const } : b));
      // Written down meanwhile by a look of its own: not twice.
      const same = data.picture && !difference(data.picture, picture, tasks).length;
      await save({ ...data, picture: same ? data.picture : picture, log: fresh.length && !same ? [{ at: now, changes: fresh, told: true }, ...log] : log });
    },
  };
}

const ENDS: readonly string[] = [STATUS_DONE, STATUS_DROPPED, STATUS_ONHOLD];
/** Others hang on it: dates, sizes, structure, and what has come to an end. */
const weighty = (c: Noticed) =>
  c.what !== 'set' || c.fields!.some((x) => ['deadline', 'estimate', 'parent', 'before', 'archived'].includes(x.f) || (x.f === 'status' && ENDS.includes(String(x.to))));
/** Whether the changes call for going over them now, with nobody asking. */
export const worthALook = (now: number): boolean => {
  const waiting = data.log.filter((b) => !b.told);
  return waiting.some((b) => b.changes.some(weighty)) && now - waiting[0]!.at >= QUIET_MS && now - (data.lookedAt ?? 0) >= AGAIN_MS;
};
export const lookedOver = (now: number): Promise<void> => save({ ...data, lookedAt: now });
export const AFTER_CHANGES = [
  '（这不是用户的发言：他刚才亲手改动了任务库，改动列在「他自上次以来亲手改动的」中。现在把受影响的事理顺：）',
  '- 你的记事、你说过的话、等他确认的提议，有没有因此过时；过时的记事用 notebook 改掉或了结。',
  '- 他的改动使别处前后矛盾的（例如上级早于下级截止、后续任务早于前置任务），按他的权限设置提议或直接改正。不改回他刚改的，不评论他的改动。',
  '- 只有不说会误事的才写给他，一两句。其余一律只回复 SILENT，这是常态。',
].join('\n');

/** Only for tests. */
export const resetNoticedForTest = () => {
  data = { log: [] };
  ready = false;
  loading = null;
  standing = undefined;
};
