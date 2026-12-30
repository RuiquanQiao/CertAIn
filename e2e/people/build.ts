/** Turns a stage of a made-up user (stages.ts) into a complete library. */
import type { Task, TaskRelation, TimeBlock, DelayRecord, EstimateRecord, JournalEntry, ViewKey } from '../../src/types/domain';
import type { AppPrefs } from '../../src/types/prefs';
import { TABLE_NAMES, type LibraryDump, type Row } from '../../src/lib/library/format';

export type T = [title: string, status: 'todo' | 'doing' | 'done' | 'onhold' | 'dropped', o?: {
  type?: string;
  /** Minutes estimated, minutes tracked. */
  est?: number; min?: number;
  /** Days ago it was written down / finished; days from now it is due (negative: past). */
  made?: number; done?: number; due?: number;
  /** What finished means. */
  when?: string;
  /** Times its deadline was moved, and by how many days each time. */
  moved?: [times: number, days: number];
  /** Days ago it was chosen for the day. */
  pick?: number[];
  sub?: T[];
}];
export interface Stage {
  id: string;
  /** Folder and library name. */
  name: string;
  /** What to look at when this is opened. */
  look: string;
  days: number;
  views: ViewKey[];
  extras?: AppPrefs['extras'];
  prefs?: Partial<AppPrefs>;
  /** Hour the day's first session starts, minutes per session. */
  hour?: number; sit?: number;
  /** Days ago without any session. */
  off?: (daysAgo: number) => boolean;
  tasks: T[];
  /** [days ago, what the user said, what the assistant answered] */
  chat?: [number, string, string][];
  memory?: string;
  journal?: [number, string][];
}

const DAY = 86_400_000;
const TYPES = [
  { id: 'study', label: '学习', color: '#6366f1' }, { id: 'job', label: '求职', color: '#0ea5e9' },
  { id: 'work', label: '工作', color: '#f97316' }, { id: 'life', label: '生活', color: '#10b981' },
];
const TYPES_EN = ['Study', 'Career', 'Work', 'Life'];

export function buildStage(s: Stage, now: number): LibraryDump {
  const dump = Object.fromEntries(TABLE_NAMES.map((t) => [t, []])) as unknown as LibraryDump;
  // Calendar days, so a change to or from summer time does not shift the hours.
  const day = (ago: number, h = 0) => {
    const d = new Date(now);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() - ago, Math.floor(h), Math.round((h % 1) * 60)).getTime();
  };
  const past = (ms: number) => Math.min(ms, now - 60_000);
  const dayKey = (ago: number) => { const d = new Date(day(ago, 12)); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()); };
  let n = 0;
  const id = (kind: string) => `${s.id}-${kind}${String(++n).padStart(4, '0')}`;
  const put = (t: keyof LibraryDump, row: object) => dump[t].push(row as Row);
  const work: { id: string; left: number; from: number; to: number }[] = [];

  const add = ([title, status, o = {}]: T, parent?: string, type?: string, parentMade = s.days) => {
    const me = id('t');
    const made = Math.min(o.made ?? parentMade, s.days);
    const createdAt = past(day(made, 20) + n * 1000);
    const deadline = o.due === undefined ? undefined : day(-o.due, 18);
    const completedAt = status === 'done' ? Math.max(createdAt + 60_000, past(day(o.done ?? 0, 21.5) + n * 1000)) : undefined;
    const task: Task = {
      id: me, title, status, createdAt, updatedAt: completedAt ?? createdAt,
      ...((o.type ?? type) && { type: o.type ?? type }),
      ...(o.est && { estimateMinutes: o.est }), ...(deadline && { deadline }), ...(completedAt && { completedAt }),
      ...(o.when && { doneWhen: o.when }),
      ...(o.pick && { plannedFor: o.pick.map((p) => ({ day: dayKey(p), at: past(day(p, 8) + n * 1000) })) }),
      ...(!parent && o.sub && { planStartAt: day(made) }),
    };
    put('tasks', task);
    if (parent) put('relations', { id: id('r'), fromTaskId: parent, toTaskId: me, type: 'contains', createdAt } satisfies TaskRelation);
    if (o.est) put('estimates', { id: id('e'), taskId: me, estimateMinutes: o.est, source: 'manual', createdAt } satisfies EstimateRecord);
    if (o.moved && deadline) {
      const [times, by] = o.moved;
      for (let i = times; i > 0; i--)
        put('delays', { id: id('d'), taskId: me, previousDeadline: deadline - i * by * DAY, newDeadline: deadline - (i - 1) * by * DAY, createdAt: Math.max(createdAt, past(deadline - i * by * DAY)) } satisfies DelayRecord);
    }
    if (o.min) work.push({ id: me, left: o.min, from: made, to: status === 'done' ? (o.done ?? 0) : 0 });
    for (const c of o.sub ?? []) add(c, me, o.type ?? type, made);
  };
  for (const t of s.tasks) add(t);

  // The tracked minutes, spread over the days each task was open: one session
  // after another, no two at once, none in the future.
  const sit = s.sit ?? 45;
  const total = work.reduce((a, w) => a + w.left, 0);
  for (let pass = 0, ago = s.days; ago >= 0; ago--) {
    if (s.off?.(ago)) continue;
    const open = work.filter((w) => w.left > 0 && w.from >= ago && w.to <= ago);
    const daysLeft = (w: (typeof work)[number]) => { let k = 0; for (let a = ago; a >= w.to; a--) if (!s.off?.(a)) k++; return Math.max(1, k); };
    let at = day(ago, s.hour ?? 9) + ((ago * 7) % 5) * 6 * 60_000;
    // Built at noon for someone who starts at two: today began earlier, not never.
    if (ago === 0) at = Math.max(day(0), Math.min(at, now - 3 * 3_600_000));
    for (const w of open.sort((a, b) => a.to - b.to || a.left - b.left)) {
      let share = Math.ceil(w.left / daysLeft(w));
      if (share < Math.min(20, w.left)) { if ((ago + pass++) % 3) continue; share = Math.min(w.left, 25); }
      while (share > 0) {
        const m = share <= sit * 1.4 ? share : sit;
        const end = at + m * 60_000;
        if (end > now - 60_000 || end > day(ago, 23.9)) break;
        put('timeBlocks', { id: id('b'), taskId: w.id, startedAt: at, endedAt: end, source: 'auto', createdAt: at } satisfies TimeBlock);
        w.left -= m; share -= m;
        at = end + (pass++ % 3 === 2 ? 55 : 8) * 60_000;
      }
    }
  }
  if (total && dump.timeBlocks.length === 0) throw new Error(`${s.id}: no time could be placed`);

  for (const [ago, text] of s.journal ?? [])
    put('journals', { id: id('j'), day: dayKey(ago), period: 'evening', text, createdAt: past(day(ago, 22)) } satisfies JournalEntry);

  const en = s.prefs?.language === 'en';
  const kv = (key: string, value: unknown) => put('kv', { key, value });
  const pref = (key: string, value: unknown) => kv(`prefs:${key}`, { raw: typeof value === 'string' ? value : JSON.stringify(value), updatedAt: now });
  kv('prefs:complete', true);
  pref('certain.appPrefs.v1', { language: 'zh', theme: 'light', look: 'pi', onboarded: !!s.chat?.length && s.days > 0, gamification: false, viewsTrimmed: true, extras: s.extras ?? [], modules: { views: [...s.views, 'agent'] }, ...s.prefs });
  pref('certain.taskTypes.v1', TYPES.map((t, i) => (en ? { ...t, label: TYPES_EN[i] } : t)));
  if (s.memory) pref('certain.agentMemory.v1', s.memory);
  if (s.chat?.length) {
    const talk = s.chat.flatMap(([ago, user, reply], i) => {
      const at = past(day(ago, 22.5) + i * 60_000);
      return [{ role: 'user', content: user, at: at - 40_000 }, { role: 'assistant', content: reply, at }];
    });
    kv('certain.agentChat.v1', talk);
  }
  return dump;
}
