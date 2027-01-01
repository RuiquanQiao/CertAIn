import { store } from '@/db';
import type { ScheduleLog, SessionKda, SessionVerdictValue, TaskRelation, TimeBlock, ViewKey } from '@/types/domain';
import type { AppPrefs } from '@/types/prefs';
import { addEntry, removeEntry, startDiary } from '@/lib/diary/diary';
import { localDateString } from '@/lib/calendarDays';
import { minutesToHHMM } from '@/lib/schedule';

/**
 * The things a user does by hand on the pages, done by the assistant on being
 * told (docs/ai-agent.md 4.7): games away from the desk, verdicts, the timer,
 * time worked, schedule notes, the diary, putting tasks away, a few settings.
 * Each is a `ChangeOp` like any other, so it shows on a card and can be taken
 * back; each page that lists such rows reads them again when told (`onRecords`).
 */
export type Game = { title: string; mode: 'ranked' | 'aram'; playedAt: number };
export type Settable = Partial<Pick<AppPrefs, 'theme' | 'look' | 'language' | 'typeface' | 'fontSize' | 'weekStartsOn' | 'dayStartHour' | 'worldWatch'>>;
export type RecordOp =
  | ({ kind: 'addGame'; verdict?: SessionVerdictValue } & Game)
  | { kind: 'removeGame'; id: string; title: string }
  | { kind: 'rate'; sessionId: string; startedAt: number; name: string; verdict?: SessionVerdictValue | 'clear'; kda?: [number, number, number] }
  | { kind: 'writeDiary'; text: string; at: number }
  | { kind: 'timer'; taskId?: string }
  | { kind: 'addTime'; taskId: string; from: number; to: number }
  | { kind: 'editTime'; id: string; taskId: string; from: number; to: number }
  | { kind: 'removeTime'; id: string; taskId: string; from: number; to: number }
  | ({ kind: 'addNote' } & Pick<ScheduleLog, 'day' | 'startMin' | 'endMin' | 'text' | 'todo' | 'checked' | 'layout'>)
  | { kind: 'editNote'; id: string; was: string; patch: Partial<Pick<ScheduleLog, 'day' | 'startMin' | 'endMin' | 'text' | 'todo' | 'checked'>> }
  | { kind: 'removeNote'; id: string; text: string }
  | { kind: 'archive'; taskId: string; on: boolean }
  | { kind: 'deleteTask'; taskId: string }
  | { kind: 'unlink'; fromRef: string; toRef: string; type: TaskRelation['type'] }
  | { kind: 'setting'; change: Settable };
export type RecordUndo =
  | { kind: 'dropGame'; id: string }
  | { kind: 'putGame'; game: Game }
  | { kind: 'putRating'; sessionId: string; startedAt: number; verdict: SessionVerdictValue | null; kda: Pick<SessionKda, 'kills' | 'deaths' | 'assists'> | null }
  | { kind: 'dropDiary'; id: string }
  | { kind: 'dropTime'; id: string }
  | { kind: 'putTime'; block: Pick<TimeBlock, 'taskId' | 'startedAt' | 'endedAt'>; id?: string }
  | { kind: 'stopTimer' }
  | { kind: 'dropNote'; id: string }
  | { kind: 'putNote'; log: Omit<ScheduleLog, 'createdAt' | 'updatedAt'>; gone?: true }
  | { kind: 'putArchived'; ids: string[]; at?: number }
  | { kind: 'putRelation'; relation: Pick<TaskRelation, 'fromTaskId' | 'toTaskId' | 'type'> }
  | { kind: 'putSetting'; change: Settable };

const KINDS: ReadonlySet<string> = new Set<RecordOp['kind']>([
  'addGame', 'removeGame', 'rate', 'writeDiary', 'timer', 'addTime', 'editTime', 'removeTime', 'addNote', 'editNote', 'removeNote', 'archive', 'deleteTask', 'unlink', 'setting',
]);
export const isRecord = (op: { kind: string }): op is RecordOp => KINDS.has(op.kind);

/** What only the running app can do. */
export interface Desk {
  timer: (taskId: string | null) => Promise<void>;
  archive: (taskId: string, on: boolean) => Promise<string[]>;
  setting: (change: Settable) => Settable;
  open: (view: ViewKey, taskId?: string) => void;
}
let desk: Desk | null = null;
export function registerDesk(d: Desk): () => void {
  desk = d;
  return () => {
    if (desk === d) desk = null;
  };
}
export const theDesk = () => desk;

const readers = new Set<() => void>();
const told = () => readers.forEach((f) => f());
/** Read again whenever the assistant has written. */
export function onRecords(f: () => void): () => void {
  readers.add(f);
  return () => void readers.delete(f);
}

export async function applyRecord(op: RecordOp, resolve: (ref: string) => string): Promise<RecordUndo[]> {
  const undo = await write(op, resolve);
  told();
  return undo;
}
async function write(op: RecordOp, resolve: (ref: string) => string): Promise<RecordUndo[]> {
  switch (op.kind) {
    case 'addGame': {
      const g = await store.createManualGame({ title: op.title, mode: op.mode, playedAt: op.playedAt });
      if (op.verdict) await store.putSessionResult({ sessionId: g.id, startedAt: g.playedAt, verdict: op.verdict });
      return [{ kind: 'dropGame', id: g.id }];
    }
    case 'removeGame': {
      const g = (await store.listManualGames()).find((x) => x.id === op.id);
      if (!g) return [];
      const was = (await store.listSessionResults()).find((x) => x.sessionId === g.id);
      await store.deleteManualGame(g.id);
      await store.deleteSessionResult(g.id);
      return [{ kind: 'putGame', game: { title: g.title, mode: g.mode, playedAt: g.playedAt, ...(was ? { verdict: was.verdict } : {}) } as Game }];
    }
    case 'rate': {
      const was = (await store.listSessionResults()).find((x) => x.sessionId === op.sessionId);
      const k = await store.getSessionKda(op.sessionId);
      if (op.verdict === 'clear') await store.deleteSessionResult(op.sessionId);
      else if (op.verdict) await store.putSessionResult({ sessionId: op.sessionId, startedAt: op.startedAt, verdict: op.verdict });
      if (op.kda) await store.putSessionKda({ ...(k ?? { sessionId: op.sessionId, startedAt: op.startedAt }), kills: op.kda[0], deaths: op.kda[1], assists: op.kda[2] });
      return [{ kind: 'putRating', sessionId: op.sessionId, startedAt: op.startedAt, verdict: was?.verdict ?? null, kda: op.kda ? { kills: k?.kills ?? 0, deaths: k?.deaths ?? 0, assists: k?.assists ?? 0 } : null }];
    }
    case 'writeDiary': {
      await startDiary();
      const id = await addEntry(op.text, false, op.at);
      return id ? [{ kind: 'dropDiary', id }] : [];
    }
    case 'timer':
      if (!desk) throw new Error('no timer here');
      await desk.timer(op.taskId ? resolve(op.taskId) : null);
      return op.taskId ? [{ kind: 'stopTimer' }] : [];
    case 'addTime': {
      const b = await store.startTimeBlock(resolve(op.taskId));
      await store.updateTimeBlock(b.id, { startedAt: op.from, endedAt: op.to });
      return [{ kind: 'dropTime', id: b.id }];
    }
    case 'editTime': {
      const b = (await store.listTimeBlocks()).find((x) => x.id === op.id);
      if (!b) return [];
      await store.updateTimeBlock(op.id, { taskId: resolve(op.taskId), startedAt: op.from, endedAt: op.to });
      return [{ kind: 'putTime', id: b.id, block: { taskId: b.taskId, startedAt: b.startedAt, endedAt: b.endedAt } }];
    }
    case 'removeTime': {
      const b = (await store.listTimeBlocks()).find((x) => x.id === op.id);
      if (!b) return [];
      await store.deleteTimeBlock(op.id);
      return [{ kind: 'putTime', block: { taskId: b.taskId, startedAt: b.startedAt, endedAt: b.endedAt } }];
    }
    case 'addNote': {
      const { kind: _, ...rest } = op;
      const l = await store.createScheduleLog(rest);
      return [{ kind: 'dropNote', id: l.id }];
    }
    case 'editNote':
    case 'removeNote': {
      const l = (await store.listScheduleLogs()).find((x) => x.id === op.id);
      if (!l) return [];
      if (op.kind === 'editNote') await store.updateScheduleLog(op.id, op.patch);
      else await store.deleteScheduleLog(op.id);
      const { createdAt: _c, updatedAt: _u, ...rest } = l;
      const log = { todo: undefined, checked: undefined, ...rest };
      return [{ kind: 'putNote', log, ...(op.kind === 'removeNote' ? { gone: true as const } : {}) }];
    }
    case 'archive': {
      const id = resolve(op.taskId);
      const was = (await store.getTask(id))?.archivedAt;
      const ids = desk ? await desk.archive(id, op.on) : [];
      return ids.length ? [{ kind: 'putArchived', ids, ...(was !== undefined ? { at: was } : {}) }] : [];
    }
    case 'deleteTask':
      // Takes its time records and links with it: not to be put back together.
      await store.deleteTask(resolve(op.taskId));
      return [];
    case 'unlink': {
      const [from, to] = [resolve(op.fromRef), resolve(op.toRef)];
      const gone = (await store.listRelations()).filter((r) => r.type === op.type && r.fromTaskId === from && r.toTaskId === to);
      for (const r of gone) await store.deleteRelation(r.id);
      return gone.slice(0, 1).map(() => ({ kind: 'putRelation' as const, relation: { fromTaskId: from, toTaskId: to, type: op.type } }));
    }
    case 'setting':
      return desk ? [{ kind: 'putSetting', change: desk.setting(op.change) }] : [];
  }
}

const UNDO: ReadonlySet<string> = new Set<RecordUndo['kind']>(['dropGame', 'putGame', 'putRating', 'dropDiary', 'dropTime', 'putTime', 'stopTimer', 'dropNote', 'putNote', 'putArchived', 'putRelation', 'putSetting']);
export const isRecordUndo = (s: { kind: string }): s is RecordUndo => UNDO.has(s.kind);
export async function undoRecord(s: RecordUndo): Promise<void> {
  switch (s.kind) {
    case 'dropGame':
      await store.deleteManualGame(s.id);
      await store.deleteSessionResult(s.id);
      break;
    case 'putGame':
      await write({ kind: 'addGame', ...s.game }, (r) => r);
      break;
    case 'putRating':
      if (s.verdict) await store.putSessionResult({ sessionId: s.sessionId, startedAt: s.startedAt, verdict: s.verdict });
      else await store.deleteSessionResult(s.sessionId);
      if (s.kda) await store.putSessionKda({ ...((await store.getSessionKda(s.sessionId)) ?? { sessionId: s.sessionId, startedAt: s.startedAt }), ...s.kda });
      break;
    case 'dropDiary':
      await removeEntry(s.id);
      break;
    case 'dropTime':
      await store.deleteTimeBlock(s.id);
      break;
    case 'putTime':
      if (s.id) await store.updateTimeBlock(s.id, s.block);
      else {
        const b = await store.startTimeBlock(s.block.taskId);
        await store.updateTimeBlock(b.id, s.block);
      }
      break;
    case 'stopTimer':
      await desk?.timer(null);
      break;
    case 'dropNote':
      await store.deleteScheduleLog(s.id);
      break;
    case 'putNote': {
      const { id, ...log } = s.log;
      if (s.gone) await store.createScheduleLog(log);
      else await store.updateScheduleLog(id, log);
      break;
    }
    case 'putArchived':
      await store.setArchived(s.ids, s.at);
      break;
    case 'putRelation':
      await store.createRelation(s.relation);
      break;
    case 'putSetting':
      desk?.setting(s.change);
      break;
  }
  told();
}

const clock = (ms: number) => new Date(ms).toTimeString().slice(0, 5);
const when = (from: number, to: number) => `${localDateString(from)} ${clock(from)}–${clock(to)}`;
const VERDICT = { win: '胜', loss: '负', skip: '不计', clear: '撤销评定' } as const;
const SETTING: Record<keyof Settable, string> = {
  theme: '明暗', look: '界面风格', language: '语言', typeface: '字体', fontSize: '字号', weekStartsOn: '每周第一天', dayStartHour: '新一天开始的时刻', worldWatch: '查看外界变化的间隔（天）',
};
export function describeRecord(op: RecordOp, titleOf: (ref: string) => string): string {
  switch (op.kind) {
    case 'addGame': return `记入对局「${op.title}」（${localDateString(op.playedAt)} ${clock(op.playedAt)}${op.mode === 'aram' ? '，大乱斗' : ''}${op.verdict ? `，${VERDICT[op.verdict]}` : ''}）`;
    case 'removeGame': return `移除对局「${op.title}」`;
    case 'rate': return `评定「${op.name}」：${[op.verdict ? VERDICT[op.verdict] : '', op.kda ? `KDA ${op.kda.join('/')}` : ''].filter(Boolean).join('，')}`;
    case 'writeDiary': return `写入日记（${localDateString(op.at)}）：${op.text}`;
    case 'timer': return op.taskId ? `开始计时「${titleOf(op.taskId)}」` : '停止计时';
    case 'addTime': return `补记时间「${titleOf(op.taskId)}」：${when(op.from, op.to)}`;
    case 'editTime': return `更正时间记录「${titleOf(op.taskId)}」：${when(op.from, op.to)}`;
    case 'removeTime': return `删除时间记录「${titleOf(op.taskId)}」：${when(op.from, op.to)}`;
    case 'addNote': return `写入课表 ${new Date(op.day).toISOString().slice(5, 10)} ${minutesToHHMM(op.startMin)}–${minutesToHHMM(op.endMin)}：${op.text}`;
    case 'editNote': return `修改课表记录「${op.was}」${op.patch.text !== undefined ? `→「${op.patch.text}」` : ''}${op.patch.checked !== undefined ? (op.patch.checked ? '：已勾选' : '：取消勾选') : ''}${op.patch.startMin !== undefined ? `，移到 ${minutesToHHMM(op.patch.startMin)}` : ''}`;
    case 'removeNote': return `删除课表记录「${op.text}」`;
    case 'archive': return `${op.on ? '归档' : '移出归档'}「${titleOf(op.taskId)}」及其子任务`;
    case 'deleteTask': return `永久删除「${titleOf(op.taskId)}」及其时间记录，无法撤销`;
    case 'unlink': return op.type === 'contains' ? `「${titleOf(op.toRef)}」不再隶属于「${titleOf(op.fromRef)}」` : `取消先后关系：「${titleOf(op.fromRef)}」→「${titleOf(op.toRef)}」`;
    case 'setting': return `更改设置：${Object.entries(op.change).map(([k, v]) => `${SETTING[k as keyof Settable]} → ${v}`).join('；')}`;
  }
}
export const recordRefs = (op: RecordOp): string[] =>
  op.kind === 'unlink' ? [op.fromRef, op.toRef] : 'taskId' in op && op.taskId ? [op.taskId] : [];
