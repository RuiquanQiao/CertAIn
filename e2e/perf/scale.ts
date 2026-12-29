/** A made-up library the size of a heavy user's after five months of daily use:
 *  same number of rows, same depth, same spread of children and sessions. Every
 *  word in it is invented; the numbers are counts, nothing else. */
import type { Task, TaskRelation, TimeBlock } from '../../src/types/domain';
import { TABLE_NAMES, type LibraryDump, type Row } from '../../src/lib/library/format';

export const SIZE = { tasks: 1146, contains: 1101, precedes: 183, timeBlocks: 5222, estimates: 253, delays: 747, sessionResults: 514, sessionKda: 387, stackEvents: 129, scheduleLogs: 37, tokenUsage: 131, days: 152 };
/** Tasks at each depth, roots first. */
const DEPTH = [45, 254, 367, 304, 129, 46, 1];
const DAY = 86_400_000;
const ZH = ['复习', '整理', '第三章', '实验报告', '线性代数', '数据结构', '练习', '笔记', '小组展示', '提交', '阅读', '论文', '错题', '期末', '讲义', '代码', '调试', '简历', '面试题', '计划'];
const EN = ['review', 'draft', 'Chapter 4', 'lab report', 'exercise', 'slides', 'reading list', 'notes', 'assignment', 'practice exam', 'figures', 'outline'];

export function buildScale(now: number): LibraryDump {
  let seed = 20261230;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
  const pick = <X,>(a: readonly X[]) => a[Math.floor(rnd() * a.length)]!;
  const dump = Object.fromEntries(TABLE_NAMES.map((t) => [t, []])) as unknown as LibraryDump;
  const put = (t: keyof LibraryDump, row: object) => dump[t].push(row as Row);
  const id = (k: string, n: number) => `${k}${String(n).padStart(5, '0')}`;
  const day = (ago: number, h = 0) => { const d = new Date(now); return new Date(d.getFullYear(), d.getMonth(), d.getDate() - ago, 0, Math.round(h * 60)).getTime(); };

  const title = () => {
    const words = rnd() < 0.7 ? ZH : EN, long = rnd();
    const n = long > 0.97 ? 12 : long > 0.85 ? 7 : 2 + Math.floor(rnd() * 3);
    return Array.from({ length: n }, () => pick(words)).join(words === EN ? ' ' : '');
  };
  const levels: Task[][] = [];
  let n = 0, r = 0;
  DEPTH.forEach((count, level) => {
    levels[level] = Array.from({ length: count }, () => {
      const made = Math.floor(rnd() * SIZE.days), roll = rnd(), createdAt = day(made, 9 + rnd() * 12);
      const status = roll < 0.42 ? 'done' : roll < 0.8 ? 'doing' : roll < 0.97 ? 'todo' : 'dropped';
      const completedAt = status === 'done' ? Math.min(now - 60_000, createdAt + rnd() * made * DAY + 3_600_000) : undefined;
      const t: Task = {
        id: id('t', ++n), title: title(), status, type: pick(['study', 'job', 'work', 'life']), createdAt, updatedAt: completedAt ?? createdAt,
        ...(level < 2 && rnd() < 0.3 && { isGoal: true }), ...(rnd() < 0.45 && { deadline: day(made - 3 - Math.floor(rnd() * 60), 18) }),
        ...(rnd() < 0.22 && { estimateMinutes: 15 * (1 + Math.floor(rnd() * 12)) }), ...(completedAt && { completedAt }),
        ...(rnd() < 0.01 && { description: `${title()}\n\n`.repeat(400) }),
      };
      put('tasks', t);
      return t;
    });
    // A third of the level above holds everything, so some have twenty children.
    const holders = levels[level - 1]?.filter((_, i, a) => a.length < 4 || i % 3 !== 2);
    if (holders) for (const t of levels[level]!) put('relations', { id: id('r', ++r), fromTaskId: holders[Math.floor(rnd() ** 1.6 * holders.length)]!.id, toTaskId: t.id, type: 'contains', createdAt: t.createdAt } satisfies TaskRelation);
  });
  // Lines between children of one box, always forwards, so there are no loops.
  const families = new Map<string, string[]>();
  for (const x of dump.relations as unknown as TaskRelation[]) families.set(x.fromTaskId, [...(families.get(x.fromTaskId) ?? []), x.toTaskId]);
  let lines = 0;
  for (const kids of families.values()) for (let i = 1; i < kids.length && lines < SIZE.precedes; i += 2, lines++)
    put('relations', { id: id('r', ++r), fromTaskId: kids[i - 1]!, toTaskId: kids[i]!, type: 'precedes', createdAt: now - DAY } satisfies TaskRelation);

  const tasks = dump.tasks as unknown as Task[];
  const perDay = Math.ceil(SIZE.timeBlocks / SIZE.days);
  let b = 0;
  for (let ago = SIZE.days; ago > 0; ago--) for (let k = 0, at = day(ago, 8); k < perDay && b < SIZE.timeBlocks; k++) {
    const m = rnd() < 0.9 ? 1 + rnd() * 14 : 20 + rnd() * 40, end = at + m * 60_000;
    put('timeBlocks', { id: id('b', ++b), taskId: tasks[Math.floor(rnd() ** 2 * tasks.length)]!.id, startedAt: at, endedAt: end, source: 'auto', createdAt: at } satisfies TimeBlock);
    at = end + (rnd() < 0.12 ? 50 : 1) * 60_000;
  }
  const blocks = dump.timeBlocks as unknown as TimeBlock[];
  for (let i = 0; i < SIZE.estimates; i++) put('estimates', { id: id('e', i), taskId: pick(tasks).id, estimateMinutes: 30 * (1 + (i % 8)), source: 'manual', createdAt: day(i % SIZE.days, 12) });
  for (let i = 0; i < SIZE.delays; i++) { const at = day(i % SIZE.days, 20); put('delays', { id: id('d', i), taskId: pick(tasks).id, previousDeadline: at, newDeadline: at + 3 * DAY, createdAt: at }); }
  for (let i = 0; i < SIZE.sessionResults; i++) { const s = blocks[i * 10]!; put('sessionResults', { sessionId: s.id, verdict: i % 5 < 3 ? 'win' : 'loss', startedAt: s.startedAt, ratedAt: s.endedAt }); }
  for (let i = 0; i < SIZE.sessionKda; i++) { const s = blocks[i * 10]!; put('sessionKda', { sessionId: s.id, kills: i % 7, deaths: i % 4, assists: i % 9, startedAt: s.startedAt, updatedAt: s.endedAt }); }
  for (let i = 0; i < SIZE.stackEvents; i++) put('stackEvents', { id: id('s', i), at: now - (SIZE.stackEvents - i) * 3_600_000, kind: 'push', taskId: tasks[i * 7]!.id });
  for (let i = 0; i < SIZE.scheduleLogs; i++) { const d = new Date(day(i % 14)); put('scheduleLogs', { id: id('l', i), day: Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()), startMin: 480, endMin: 540, text: title(), order: i, createdAt: d.getTime(), updatedAt: d.getTime() }); }
  for (let i = 0; i < SIZE.tokenUsage; i++) put('tokenUsage', { id: id('u', i), at: day(i % 60, 15), prompt: 9000, completion: 600, total: 9600 });
  return dump;
}
