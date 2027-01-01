import type { ToolDef } from '@/lib/ai/provider';
import { addDays } from 'date-fns';
import { fromDayKey, localDateString, toDayKey } from '@/lib/calendarDays';
import { slotWindowMs } from '@/lib/schedule';
import { groupIntoSessions } from '@/lib/sessions';
import { diaryOpen, startDiary } from '@/lib/diary/diary';
import { isViewKey } from '@/lib/modules';
import { LOOKS, TYPEFACES } from '@/types/prefs';
import type { ToolContext } from './tools';
import { theDesk, type RecordOp, type Settable } from './records';

/** The assistant's hands on the pages themselves (docs/ai-agent.md 4.7): what
 *  the user could do there with a mouse, done on being told. */
const WHY = { type: 'string', description: '一句话：为什么' };
const str = (description: string) => ({ type: 'string', description });
const def = (name: string, description: string, properties: Record<string, unknown>, required: string[] = []): ToolDef => ({
  name, description, parameters: { type: 'object', properties, ...(required.length ? { required } : {}), additionalProperties: false },
});

const SETTINGS: { [K in keyof Settable]-?: readonly (string | number)[] } = {
  theme: ['dark', 'light', 'sepia', 'mint', 'system'],
  look: LOOKS,
  language: ['zh', 'en'],
  typeface: TYPEFACES,
  fontSize: ['sm', 'md', 'lg'],
  weekStartsOn: [0, 1, 2, 3, 4, 5, 6],
  dayStartHour: [0, 1, 2, 3, 4, 5, 6, 7, 8],
  worldWatch: [0, 7, 14, 30],
};

export const RECORD_TOOLS: ToolDef[] = [
  def('get_records', '一段日期内的逐条记录，带 id：时间块、连续专注的各局及其胜负、手动添加的对局。要更正、删除、评定某一条之前先查。', {
    fromDate: str('起始日期 YYYY-MM-DD'), toDate: str('结束日期（含），默认同起始日期'),
  }, ['fromDate']),
  def('log_game', '「对局与段位」里的课外对局：离开课桌做的事（做饭、洗衣、运动、办事、临睡前看手机……）记为一局，不计时。他说起做了这样的事、用了多久，就直接记下，不必他动手。title 写那件事本身（「做饭和洗衣」）。**多长才算一局**：照他说过的标准（长期记忆、用户的要求）；没有说过时，约半小时及以上、自成一段的算一局，几分钟到十来分钟的走动是局间休息，不记。他说出输赢才填 verdict，不替他判定。时间取事情开始的时刻，说不准的按他的话估一个。', {
    action: { type: 'string', enum: ['add', 'remove'] }, title: str('新增时必填'), startIso: str('开始时间，ISO 8601；昨晚的事写昨晚的时间'),
    verdict: { type: 'string', enum: ['win', 'loss', 'skip'] }, aram: { type: 'boolean', description: '他说是大乱斗（不计段位）时为 true' }, id: str('移除时必填，来自 get_records'), why: WHY,
  }, ['action']),
  def('rate_session', '按他的话评定某一局（胜、负、不计、撤销评定）或记 KDA。只记他说的，不从数据推断。', {
    sessionId: str('来自 get_records'), verdict: { type: 'string', enum: ['win', 'loss', 'skip', 'clear'] },
    kda: { type: 'array', items: { type: 'number' }, description: '[击杀, 死亡, 助攻]' },
  }, ['sessionId']),
  def('write_diary', '把他说的写进「日记」。写什么：他吐露的感受、想法的转折、对自己的认识、对某件事的看法为什么变了，日后能看出他怎样一路走来的话。**用第一人称，尽量保留他的原话**，只去掉口头的重复，不加你的评论、安慰和总结；一件事一篇。只是交代任务、查询、闲聊的不写。只能写，读不到已有的日记。', {
    text: str('日记正文'), atIso: str('所写事情的时间，默认现在'),
  }, ['text']),
  def('timer', '替他开始或停止计时。', { action: { type: 'string', enum: ['start', 'stop'] }, taskId: str('开始时必填') }, ['action']),
  def('log_time', '补记、更正或删除一段在某任务上投入的时间（忘了计时、开着计时离开了）。只按他说的时间。', {
    action: { type: 'string', enum: ['add', 'edit', 'remove'] }, taskId: str('新增时必填；更正时填则改归这个任务'), id: str('更正、删除时必填，来自 get_records'),
    fromIso: str('开始'), toIso: str('结束'), why: WHY,
  }, ['action']),
  def('schedule_note', '在「课表」某个时段写一条记录或勾选块，或修改、勾选、删除已有的一条（id 来自 get_schedule）。', {
    action: { type: 'string', enum: ['add', 'edit', 'remove'] }, id: str('修改、删除时必填'), date: str('YYYY-MM-DD，默认今天'), from: str('HH:MM'), to: str('HH:MM'),
    text: str('内容'), checkbox: { type: 'boolean', description: '是否带勾选框，默认带' }, checked: { type: 'boolean' },
  }, ['action']),
  def('put_away', '归档（默认，可撤销）、移出归档，或永久删除任务。只有他明确说「删除」时才用 delete；不再要紧的用 archive。', {
    taskId: str('任务 id'), how: { type: 'string', enum: ['archive', 'restore', 'delete'] }, why: WHY,
  }, ['taskId', 'how']),
  def('remove_link', '解除两个任务之间的隶属关系（type=contains，from 为父任务）或先后关系（type=precedes）。', {
    fromRef: str('任务 id'), toRef: str('任务 id'), type: { type: 'string', enum: ['contains', 'precedes'] }, why: WHY,
  }, ['fromRef', 'toRef', 'type']),
  def('change_setting', `按他的话更改应用的设置。可改：${Object.entries(SETTINGS).map(([k, v]) => `${k}（${v.join(' / ')}）`).join('；')}。weekStartsOn 0 为周日；dayStartHour 为新的一天从几点算起；worldWatch 为隔几天查看外界变化，0 为不查看。功能的开关用 propose_setup；你自己的权限只能由他在输入框旁更改。`, {
    key: { type: 'string', enum: Object.keys(SETTINGS) }, value: { description: '新的值' },
  }, ['key', 'value']),
  def('open_view', '替他打开应用的某一页，或在详情中打开某个任务。只在他要求「打开」「带我去看」时用。', {
    view: str('页面的 key，见 list_modules'), taskId: str('同时打开的任务'),
  }),
];
const NAMES = new Set(RECORD_TOOLS.map((d) => d.name));
export const isRecordTool = (name: string) => NAMES.has(name);

const dayOf = (v: unknown, now: number): number | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v ?? '').trim());
  return v === undefined || v === '' || v === 'today' ? fromDayKey(toDayKey(now)) : m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() : null;
};
const clock = (v: unknown): number | null => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(v ?? '').trim());
  const min = m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
  return min >= 0 && min <= 1440 ? min : null;
};
const time = (v: unknown) => (typeof v === 'string' && v.trim() ? Date.parse(v) : NaN);
const DONE = '已记下，立即生效，他可以撤销';

export async function runRecordTool(name: string, a: Record<string, unknown>, ctx: ToolContext): Promise<string> {
  const now = ctx.now();
  const why = typeof a.why === 'string' && a.why.trim() ? { why: a.why.trim() } : {};
  const push = (op: RecordOp, said = DONE) => (ctx.ops.push({ ...op, ...why }), said);
  const known = (id: string) => ctx.byId.has(id) || ctx.ops.some((o) => o.kind === 'createTask' && o.tempId === id);
  const title = (id: string) => ctx.byId.get(id)?.title ?? id;
  const { store } = await import('@/db');
  const sessions = () => groupIntoSessions(ctx.blocks, now);
  const off = (key: 'game' | 'timer' | 'schedule' | 'diary', what: string) =>
    ctx.modules.includes(key) || ctx.ops.some((o) => o.kind === 'setModules' && o.add?.includes(key)) ? null : `错误：「${what}」没有开启。先用 propose_setup 提议（add: ["${key}"]），并告诉他开启后这一条会怎样记；此刻先记进记事本`;
  switch (name) {
    case 'get_records': {
      const from = dayOf(a.fromDate, now);
      const last = a.toDate ? dayOf(a.toDate, now) : from;
      if (from === null || last === null) return '错误：日期用 YYYY-MM-DD';
      const to = addDays(last, 1).getTime();
      const inside = (at: number) => at >= from && at < to;
      const at = (ms: number) => `${localDateString(ms)} ${new Date(ms).toTimeString().slice(0, 5)}`;
      const [results, games] = await Promise.all([store.listSessionResults(), store.listManualGames()]);
      const verdict = (id: string) => results.find((r) => r.sessionId === id)?.verdict ?? null;
      return JSON.stringify({
        sessions: sessions().filter((s) => inside(s.startedAt)).slice(-60).map((s) => ({ sessionId: s.id, from: at(s.startedAt), to: at(s.endedAt), verdict: verdict(s.id) })),
        timeBlocks: ctx.blocks.filter((b) => inside(b.startedAt)).slice(-150).map((b) => ({ id: b.id, taskId: b.taskId, title: title(b.taskId), from: at(b.startedAt), to: b.endedAt ? at(b.endedAt) : '进行中' })),
        games: games.filter((g) => inside(g.playedAt)).map((g) => ({ id: g.id, title: g.title, at: at(g.playedAt), verdict: verdict(g.id) })),
      });
    }
    case 'log_game': {
      const closed = off('game', '对局与段位');
      if (closed) return closed;
      if (a.action === 'remove') {
        const g = (await store.listManualGames()).find((x) => x.id === a.id);
        return g ? push({ kind: 'removeGame', id: g.id, title: g.title }, '已加入提议') : '错误：没有这一局，先用 get_records 查 id';
      }
      const what = String(a.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
      if (!what) return '错误：title 不能为空';
      const at = a.startIso === undefined ? now : time(a.startIso);
      if (Number.isNaN(at) || at > now) return '错误：startIso 无法解析，或在将来';
      if ((await store.listManualGames()).some((g) => g.title === what && Math.abs(g.playedAt - at) < 10 * 60_000)) return '这一局已经记过';
      return push({ kind: 'addGame', title: what, mode: a.aram === true ? 'aram' : 'ranked', playedAt: at, ...(a.verdict ? { verdict: a.verdict as 'win' } : {}) });
    }
    case 'rate_session': {
      const id = String(a.sessionId ?? '');
      const s = sessions().find((x) => x.id === id);
      const g = s ? undefined : (await store.listManualGames()).find((x) => x.id === id);
      if (!s && !g) return '错误：没有这一局，先用 get_records 查 sessionId';
      const kda = Array.isArray(a.kda) && a.kda.length === 3 && a.kda.every((n) => Number.isInteger(n) && (n as number) >= 0) ? (a.kda as [number, number, number]) : undefined;
      if (!a.verdict && !kda) return '错误：verdict 与 kda 至少给一个';
      const startedAt = s?.startedAt ?? g!.playedAt;
      return push({ kind: 'rate', sessionId: id, startedAt, name: g?.title ?? `${localDateString(startedAt)} ${new Date(startedAt).toTimeString().slice(0, 5)} 的一局`, ...(a.verdict ? { verdict: a.verdict as 'win' } : {}), ...(kda ? { kda } : {}) });
    }
    case 'write_diary': {
      const closed = off('diary', '日记');
      if (closed) return closed;
      const text = String(a.text ?? '').trim();
      if (!text) return '错误：text 不能为空';
      await startDiary();
      if (!diaryOpen()) return '错误：日记整本加密且此刻锁着，写不进去。告诉他解锁日记之后可以再说一次，由你写入';
      const at = a.atIso ? time(a.atIso) : now;
      if (Number.isNaN(at) || at > now + 60_000) return '错误：atIso 无法解析，或在将来';
      return push({ kind: 'writeDiary', text, at });
    }
    case 'timer': {
      const closed = off('timer', '计时器');
      if (closed) return closed;
      if (a.action === 'stop') return push({ kind: 'timer' }, '计时将在这一轮结束时停止');
      const id = String(a.taskId ?? '');
      return known(id) ? push({ kind: 'timer', taskId: id }, '计时将在这一轮结束时开始') : '错误：没有这个任务';
    }
    case 'log_time': {
      if (a.action === 'add') {
        const [id, from, to] = [String(a.taskId ?? ''), time(a.fromIso), time(a.toIso)];
        if (!known(id)) return '错误：没有这个任务';
        if (!(to > from) || to > now + 60_000) return '错误：fromIso、toIso 无法解析，或结束不晚于开始，或在将来';
        if (ctx.blocks.some((b) => b.startedAt < to && (b.endedAt ?? now) > from)) return '错误：与已有的时间记录重叠。先用 get_records 查看，再决定更正哪一条';
        return push({ kind: 'addTime', taskId: id, from, to });
      }
      const b = ctx.blocks.find((x) => x.id === a.id);
      if (!b) return '错误：没有这条记录，先用 get_records 查 id';
      if (b.endedAt === undefined) return '错误：这一段正在计时，先用 timer 停止';
      if (a.action === 'remove') return push({ kind: 'removeTime', id: b.id, taskId: b.taskId, from: b.startedAt, to: b.endedAt }, '已加入提议');
      const [id, from, to] = [a.taskId ? String(a.taskId) : b.taskId, a.fromIso ? time(a.fromIso) : b.startedAt, a.toIso ? time(a.toIso) : b.endedAt];
      if (!ctx.byId.has(id) || !(to > from) || to > now + 60_000) return '错误：任务不存在，或时间不成立';
      return push({ kind: 'editTime', id: b.id, taskId: id, from, to });
    }
    case 'schedule_note': {
      const closed = off('schedule', '课表');
      if (closed) return closed;
      const text = a.text === undefined ? undefined : String(a.text).trim();
      const day = dayOf(a.date, now);
      const [from, to] = [clock(a.from), clock(a.to)];
      if (day === null) return '错误：date 用 YYYY-MM-DD';
      if (a.action !== 'add') {
        const l = (await store.listScheduleLogs()).find((x) => x.id === a.id);
        if (!l) return '错误：没有这一条，先用 get_schedule 查 id';
        if (a.action === 'remove') return push({ kind: 'removeNote', id: l.id, text: l.text }, '已加入提议');
        const patch = {
          ...(text ? { text } : {}), ...(a.date !== undefined ? { day: toDayKey(day) } : {}), ...(from !== null ? { startMin: from } : {}), ...(to !== null ? { endMin: to } : {}),
          ...(typeof a.checkbox === 'boolean' ? { todo: a.checkbox } : {}), ...(typeof a.checked === 'boolean' ? { checked: a.checked } : {}),
        };
        return Object.keys(patch).length ? push({ kind: 'editNote', id: l.id, was: l.text, patch }) : '错误：没有要改的内容';
      }
      if (!text || from === null || to === null) return '错误：text、from、to 必填，时间用 HH:MM';
      const inSlot = ctx.scheduleSlots.some((s) => s.startMin === from && s.endMin === to && slotWindowMs(day, s));
      return push({ kind: 'addNote', day: toDayKey(day), startMin: from, endMin: to, text, todo: a.checkbox !== false, ...(a.checked === true ? { checked: true } : {}), layout: inSlot ? 'timetable' : 'hourly' });
    }
    case 'put_away': {
      const id = String(a.taskId ?? '');
      if (!ctx.byId.has(id)) return '错误：没有这个任务';
      if (a.how === 'delete') return push({ kind: 'deleteTask', taskId: id }, '已加入提议，等他同意；删除后无法撤销');
      return push({ kind: 'archive', taskId: id, on: a.how !== 'restore' }, '已加入提议');
    }
    case 'remove_link': {
      const [from, to] = [String(a.fromRef ?? ''), String(a.toRef ?? '')];
      const there = a.type === 'contains' ? ctx.index.parentOf.get(to) === from : (ctx.index.predecessorsOf.get(to) ?? []).includes(from);
      return there ? push({ kind: 'unlink', fromRef: from, toRef: to, type: a.type as 'contains' }, '已加入提议') : '错误：两者之间没有这种关系';
    }
    case 'change_setting': {
      const key = String(a.key ?? '') as keyof Settable;
      if (!Object.hasOwn(SETTINGS, key)) return '错误：没有这项设置，或不能由你更改';
      const value = SETTINGS[key].find((v) => String(v) === String(a.value));
      return value === undefined ? `错误：可用的值：${SETTINGS[key].join('、')}` : push({ kind: 'setting', change: { [key]: value } as Settable });
    }
    case 'open_view': {
      const desk = theDesk();
      if (!desk) return '错误：此处无法打开页面';
      const id = a.taskId ? String(a.taskId) : undefined;
      if (id && !ctx.byId.has(id)) return '错误：没有这个任务';
      const view = a.view === undefined ? undefined : String(a.view);
      if (view !== undefined && (!isViewKey(view) || !ctx.modules.includes(view))) return '错误：没有这一页，或尚未开启';
      if (!view && !id) return '错误：view 与 taskId 至少给一个';
      desk.open((view ?? 'today') as Parameters<typeof desk.open>[0], id);
      ctx.wrote++;
      return '已打开';
    }
    default:
      return `错误：未知工具 ${name}`;
  }
}
