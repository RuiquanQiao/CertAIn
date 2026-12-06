import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SCHEDULE_SLOTS,
  MAX_WINDOW_DAYS,
  groupLogsByRow,
  HOURLY_LAYOUT_SINCE_MS,
  hourlyRows,
  logLayoutOf,
  logOrderKey,
  minutesToHHMM,
  orderKeyForInsert,
  normaliseHourlyRange,
  normaliseSlots,
  normaliseWindowDays,
  todayColumnIndex,
  windowContainsDay,
  windowStartFor,
  parseHHMM,
  reseedSeedLabels,
  rowAtMinute,
  rowForRange,
  rowWindowMs,
  scheduleRows,
  slotDurationMin,
  slotLabelOf,
  slotUtilisation,
  slotWindowMs,
  windowTrackedMs,
  writableRows,
  type ScheduleSlot,
} from './schedule';
import type { TimeBlock } from '@/types/domain';
import { DICT } from './i18n';
import { blockProgressBackground } from './colorScheme';

const slot = (
  id: string,
  startMin: number,
  endMin: number,
  kind: ScheduleSlot['kind'] = 'class',
): ScheduleSlot => ({ id, label: id, startMin, endMin, kind });

const block = (startedAt: number, endedAt: number | undefined): TimeBlock => ({
  id: `b-${startedAt}`,
  taskId: 't',
  startedAt,
  endedAt,
  source: 'manual',
  createdAt: startedAt,
});

const DAY = new Date(2026, 8, 18).getTime(); // local midnight, 2026-09-18
const min = (m: number) => DAY + m * 60_000;

describe('schedule geometry', () => {
  it('formats and parses HH:mm, refusing garbage instead of guessing', () => {
    expect(minutesToHHMM(7 * 60 + 10)).toBe('07:10');
    expect(minutesToHHMM(24 * 60)).toBe('00:00'); // 一天结束 = 下一天开始
    expect(parseHHMM('07:10')).toBe(430);
    expect(parseHHMM('7:5')).toBe(425);
    expect(parseHHMM('710')).toBeNull();
    expect(parseHHMM('25:00')).toBeNull();
    expect(parseHHMM('07:75')).toBeNull();
  });

  it('measures a period, including one that crosses midnight', () => {
    expect(slotDurationMin(slot('a', 7 * 60 + 10, 7 * 60 + 40))).toBe(30);
    // 23:00 → 00:30 是 90 分钟，不是负数。
    expect(slotDurationMin(slot('night', 23 * 60, 30))).toBe(90);
  });

  it('projects a period onto a given day', () => {
    const { startMs, endMs } = slotWindowMs(DAY, slot('a', 7 * 60 + 10, 7 * 60 + 40));
    expect(startMs).toBe(min(430));
    expect(endMs).toBe(min(460));
  });

  it('normalises a schedule without deleting overlapping periods (V1)', () => {
    const out = normaliseSlots([
      slot('late', 13 * 60, 14 * 60),
      slot('early', 7 * 60, 8 * 60),
      // 重叠是允许的（用户可能故意并排记两套），只排序不砍。
      slot('overlap', 7 * 60 + 30, 9 * 60),
      // 零时长被撑成 1 分钟，负时长按跨零点解释。
      slot('zero', 10 * 60, 10 * 60),
    ]);
    expect(out.map((s) => s.id)).toEqual(['early', 'overlap', 'zero', 'late']);
    expect(slotDurationMin(out.find((s) => s.id === 'zero')!)).toBe(1);
  });

  it('keeps ids unique so two periods can never share a column key', () => {
    const out = normaliseSlots([slot('p1', 60, 120), slot('p1', 180, 240)]);
    expect(new Set(out.map((s) => s.id)).size).toBe(2);
  });

  it('lays the schedule out as ROWS: periods with the gaps between them', () => {
    // 空档（课间）也是一行——用户 2026-09-19：「你这 10min between 不还是什么
    // 进度条都没有么？！」
    const rows = scheduleRows(normaliseSlots([slot('a', 460, 490), slot('b', 500, 545)]));
    expect(rows.map((r) => [r.type, r.key, r.startMin, r.durationMin])).toEqual([
      ['slot', 'a', 460, 30],
      ['gap', 'gap:490', 490, 10],
      ['slot', 'b', 500, 45],
    ]);
  });

  it('does not invent rows before the first period or after the last', () => {
    // 首尾那一大片睡觉时间不画成行（画出来只是空白）；真有记录落在那里，K4 的
    // 「表外」那一行会兜住。
    const rows = scheduleRows(normaliseSlots([slot('a', 460, 490)]));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.type).toBe('slot');
  });

  it('projects any row (period OR gap) onto a given day', () => {
    const rows = scheduleRows(normaliseSlots([slot('a', 460, 490), slot('b', 500, 545)]));
    const gap = rows.find((r) => r.type === 'gap')!;
    expect(rowWindowMs(DAY, gap)).toEqual({ startMs: min(490), endMs: min(500) });
  });

  it("knows which row 'now' is in — including a gap — and says null when none", () => {
    const rows = scheduleRows(normaliseSlots([slot('a', 460, 490), slot('b', 500, 545)]));
    expect(rowAtMinute(rows, 470)?.key).toBe('a');
    // 课间也是一行，所以 09:35 不再是"什么都不在"。
    expect(rowAtMinute(rows, 495)?.type).toBe('gap');
    // 右开：一节结束的那一分钟已经属于下一行（这里是空档）。
    expect(rowAtMinute(rows, 490)?.key).toBe('gap:490');
    expect(rowAtMinute(rows, 1200)).toBeNull();
  });
});

describe('where a note lands', () => {
  const slots = normaliseSlots([
    slot('reading', 430, 460),
    slot('p1', 470, 515),
    slot('lunch', 705, 760, 'meal'),
  ]);
  const rows = scheduleRows(slots);

  it('goes to the row it overlaps MOST, not the first one it touches', () => {
    // 07:05–07:55：和早读重叠 25 分钟、和课间 10 分钟、和第一节 5 分钟 → 早读。
    expect(rowForRange(rows, 425, 475)?.key).toBe('reading');
    // 07:55–08:30：只和第一节重叠。
    expect(rowForRange(rows, 475, 510)?.key).toBe('p1');
  });

  it('never files a note into a GAP row — those rows take no writing', () => {
    // 用户 2026-09-19：「不要有文本框，我不在乎课间干了什么，只在乎我利用了多少
    // 时间。」所以归属只在节次行之间分：07:41–07:49 整段落在课间里的记录进
    // 「表外」，而不是进一个没有输入口、看不见的桶。
    expect(rowForRange(rows, 461, 469)?.type).toBe('gap'); // 几何上确实是课间
    expect(rowForRange(writableRows(rows), 461, 469)).toBeNull(); // 但它不收字
  });

  it('writableRows keeps periods and drops gaps, in order', () => {
    expect(writableRows(rows).map((r) => r.key)).toEqual(['reading', 'p1', 'lunch']);
    expect(writableRows(rows).every((r) => r.type === 'slot')).toBe(true);
  });

  it('returns null for a note no row covers — the view keeps it off-grid', () => {
    expect(rowForRange(rows, 1320, 1380)).toBeNull();
  });

  it('survives the schedule being re-timed under it (the whole point of the time anchor)', () => {
    // 一条写在早读（07:10–07:40）里的记录。用户后来把早读改到 07:00–07:30：
    const moved = scheduleRows(normaliseSlots([slot('reading', 420, 450), slot('p1', 470, 515)]));
    expect(rowForRange(moved, 430, 460)?.key).toBe('reading');
    // 再把早读整个挪走，它就落到「表外」，而不是被悄悄塞进第一节或消失。
    const gone = scheduleRows(normaliseSlots([slot('p1', 470, 515)]));
    expect(rowForRange(gone, 430, 460)).toBeNull();
  });

  it('groups a day by row and keeps each cell in the order it was written (V0)', () => {
    const logs = [
      { id: 'second', day: DAY, startMin: 430, endMin: 460, createdAt: 200 },
      { id: 'first', day: DAY, startMin: 430, endMin: 460, createdAt: 100 },
      { id: 'lunch', day: DAY, startMin: 705, endMin: 760, createdAt: 50 },
      { id: 'inGap', day: DAY, startMin: 462, endMin: 468, createdAt: 20 },
      { id: 'stray', day: DAY, startMin: 1320, endMin: 1380, createdAt: 10 },
    ];
    const grouped = groupLogsByRow(logs, writableRows(rows));
    expect(grouped.get('reading')!.map((l) => l.id)).toEqual(['first', 'second']);
    expect(grouped.get('lunch')!.map((l) => l.id)).toEqual(['lunch']);
    // 课间里那条和深夜那条一起进「表外」——看得见、删得掉，不会变成幽灵数据。
    // 表外这一格内部照样按时间排（07:42 的在 22:00 的前面）。
    expect(grouped.get(null)!.map((l) => l.id)).toEqual(['inGap', 'stray']);
    expect(grouped.get('gap:460')).toBeUndefined();
    expect(grouped.get('p1')).toBeUndefined();
  });

  it('a block dragged between two others lands exactly there, and only it changes (K8)', () => {
    const a = { id: 'a', day: DAY, startMin: 430, endMin: 460, createdAt: 100 };
    const b = { id: 'b', day: DAY, startMin: 430, endMin: 460, createdAt: 200 };
    const c = { id: 'c', day: DAY, startMin: 430, endMin: 460, createdAt: 300 };
    // c 拖到 a 和 b 中间：siblings 不含 c 自己。
    const moved = { ...c, order: orderKeyForInsert([a, b], 1) };
    const grouped = groupLogsByRow([a, b, moved], writableRows(rows));
    expect(grouped.get('reading')!.map((l) => l.id)).toEqual(['a', 'c', 'b']);
    // 拖到最前 / 最后 / 空格子。
    expect(orderKeyForInsert([a, b], 0)).toBeLessThan(logOrderKey(a));
    expect(orderKeyForInsert([a, b], 2)).toBeGreaterThan(logOrderKey(b));
    expect(orderKeyForInsert([], 0)).toBeUndefined();
    // 已经拖过的块按拖出来的键排，没拖过的仍按写下的时刻。
    expect(logOrderKey({ order: 150, createdAt: 999 })).toBe(150);
    expect(logOrderKey({ createdAt: 999 })).toBe(999);
  });
});

describe('tracked time in a window', () => {
  it('counts only the overlap, and runs an open block to now', () => {
    const blocks = [
      block(min(420), min(440)), // 07:00–07:20，和 07:10–07:40 重叠 10 分钟
      block(min(445), min(455)), // 完全在窗口里 = 10 分钟
      block(min(600), min(620)), // 窗口外
    ];
    expect(windowTrackedMs(blocks, min(430), min(460), min(900))).toBe(20 * 60_000);
    // 未结束的块按 now 截断。
    expect(windowTrackedMs([block(min(435), undefined)], min(430), min(460), min(445))).toBe(
      10 * 60_000,
    );
  });
});

describe('the day-count window is a preset, not a limit', () => {
  it('clamps to a readable band and rounds', () => {
    expect(normaliseWindowDays(3)).toBe(3);
    expect(normaliseWindowDays(0)).toBe(1);
    expect(normaliseWindowDays(3.4)).toBe(3);
    expect(normaliseWindowDays(999)).toBe(MAX_WINDOW_DAYS);
    expect(normaliseWindowDays(Number.NaN)).toBe(7);
  });
});

describe('the window starts on the first weekday and only grows to the right', () => {
  const sun = new Date(2026, 11, 6, 20, 0); // Sunday Dec 6, 2026
  const mon = new Date(2026, 10, 30, 9, 0); // Monday Nov 30
  const day = (d: Date) => [d.getFullYear(), d.getMonth() + 1, d.getDate()];
  it('a week or longer starts on the first weekday, whatever the count', () => {
    expect(day(windowStartFor(sun, 7, 1))).toEqual([2026, 11, 30]);
    expect(day(windowStartFor(sun, 10, 1))).toEqual([2026, 11, 30]); // the 2026-12-06 bug: was Dec 6
    expect(day(windowStartFor(sun, 31, 1))).toEqual([2026, 11, 30]);
    expect(day(windowStartFor(sun, 7, 0))).toEqual([2026, 12, 6]);
    expect(day(windowStartFor(sun, 7, 6))).toEqual([2026, 12, 5]);
  });
  it('too few days to reach today: today becomes the last column, never hidden', () => {
    expect(day(windowStartFor(sun, 1, 1))).toEqual([2026, 12, 6]);
    expect(day(windowStartFor(sun, 3, 1))).toEqual([2026, 12, 4]);
    expect(day(windowStartFor(mon, 3, 1))).toEqual([2026, 11, 30]);
  });
  it('starts at midnight', () => {
    expect(windowStartFor(sun, 10, 1).getHours()).toBe(0);
  });
  it('knows whether a window holds a day', () => {
    const start = new Date(2026, 10, 30);
    expect(windowContainsDay(start, 7, sun)).toBe(true);
    expect(windowContainsDay(start, 6, sun)).toBe(false);
    expect(windowContainsDay(new Date(2026, 11, 7), 7, sun)).toBe(false);
  });
});

describe("the default schedule is the user's own, transcribed", () => {
  it('has every period in order, positive length, and no double-booking inside a period', () => {
    const slots = DEFAULT_SCHEDULE_SLOTS;
    expect(slots).toHaveLength(17);
    for (const s of slots) expect(slotDurationMin(s)).toBeGreaterThan(0);
    for (let i = 1; i < slots.length; i++) {
      const prevEnd = slots[i - 1]!.startMin + slotDurationMin(slots[i - 1]!);
      expect(slots[i]!.startMin).toBeGreaterThanOrEqual(prevEnd);
    }
    // 抽查两头：早读 07:10 开始、晚延长 21:50 结束。
    expect(minutesToHHMM(slots[0]!.startMin)).toBe('07:10');
    const last = slots[slots.length - 1]!;
    expect(minutesToHHMM(last.endMin)).toBe('21:50');
  });

  it('turns every passing period into a row of its own (10 gaps in that timetable)', () => {
    const rows = scheduleRows(DEFAULT_SCHEDULE_SLOTS);
    const gaps = rows.filter((r) => r.type === 'gap');
    expect(rows.filter((r) => r.type === 'slot')).toHaveLength(17);
    // 那张表里恰好 10 个课间：07:40、09:45、10:45、13:20、14:15、15:10、16:05、
    // 17:00、19:40、20:55 各一个（午餐/午休/晚餐是紧接着的，没有空档）。
    expect(gaps).toHaveLength(10);
    // 第一个空档就是 07:40→07:50 那 10 分钟。
    expect([gaps[0]!.startMin, gaps[0]!.durationMin]).toEqual([460, 10]);
    // 行是按时间接起来的：每一行都从上一行的结束或更晚开始，永不重叠。
    for (let i = 1; i < rows.length; i++) {
      const prevEnd = rows[i - 1]!.startMin + rows[i - 1]!.durationMin;
      expect(rows[i]!.startMin).toBeGreaterThanOrEqual(prevEnd);
    }
  });
});

describe('period names follow the language setting until the user renames one', () => {
  // 假的 t：把 key 原样吐出来就够验证"走的是哪一条路"。
  const t = (key: string) => `T:${key}`;

  it('resolves a SEED period through its i18n key', () => {
    const seed = DEFAULT_SCHEDULE_SLOTS[0]!;
    expect(seed.label).toBeUndefined();
    expect(seed.labelKey).toBe('schedule.slot.morningReading');
    expect(slotLabelOf(seed, t)).toBe('T:schedule.slot.morningReading');
  });

  it("prefers the user's own name once they have typed one", () => {
    const renamed: ScheduleSlot = { ...DEFAULT_SCHEDULE_SLOTS[0]!, label: '我的早读' };
    expect(slotLabelOf(renamed, t)).toBe('我的早读');
  });

  it('falls back to empty (the placeholder takes over) for an unnamed new period', () => {
    expect(slotLabelOf({ id: 'x', startMin: 60, endMin: 120, kind: 'class' }, t)).toBe('');
    // 空字符串不算"用户起过名"，否则清空名字就再也回不到种子名。
    expect(slotLabelOf({ ...DEFAULT_SCHEDULE_SLOTS[1]!, label: '' }, t)).toBe('T:schedule.slot.p1');
  });

  it('carries BOTH name fields through normalisation', () => {
    const out = normaliseSlots([
      { id: 'seed', labelKey: 'schedule.slot.p1', startMin: 60, endMin: 120, kind: 'class' },
      { id: 'mine', label: '我的一节', startMin: 180, endMin: 240, kind: 'study' },
    ]);
    expect(out[0]!.labelKey).toBe('schedule.slot.p1');
    expect(out[0]!.label).toBeUndefined();
    expect(out[1]!.label).toBe('我的一节');
    expect(out[1]!.labelKey).toBeUndefined();
  });

  it('gives every seed period a name key that REALLY EXISTS in both languages', () => {
    // 少一个 key 的后果不是报错，是界面上直接印出 `schedule.slot.p3` —— 所以
    // 这条断言比"有没有 labelKey"重要。
    for (const s of DEFAULT_SCHEDULE_SLOTS) {
      expect(s.labelKey).toBeTruthy();
      const entry = DICT[s.labelKey!];
      expect(entry, `missing i18n key ${s.labelKey}`).toBeDefined();
      expect(entry!.zh.length).toBeGreaterThan(0);
      expect(entry!.en.length).toBeGreaterThan(0);
    }
  });
});

describe('utilisation — every period gets one, rest included', () => {
  it('is tracked / length, clamped, and says nothing about good or bad', () => {
    // 用户的原话就是这个数：课间 30 分钟里用掉 18 分钟 = 60%。
    expect(slotUtilisation(18 * 60_000, 30 * 60_000)).toBeCloseTo(0.6);
    expect(slotUtilisation(0, 30 * 60_000)).toBe(0);
    // 窗口已经把投入裁过了，理论上不会超；真超了也夹在 1，不画出格。
    expect(slotUtilisation(45 * 60_000, 30 * 60_000)).toBe(1);
    expect(slotUtilisation(60_000, 0)).toBe(0);
  });

  it('does not depend on the period KIND — a break is measured like a class', () => {
    const lunch = DEFAULT_SCHEDULE_SLOTS.find((s) => s.kind === 'meal')!;
    const study = DEFAULT_SCHEDULE_SLOTS.find((s) => s.kind === 'study')!;
    const half = (s: ScheduleSlot) => slotUtilisation(slotDurationMin(s) * 30_000, slotDurationMin(s) * 60_000);
    expect(half(lunch)).toBeCloseTo(0.5);
    expect(half(study)).toBeCloseTo(0.5);
  });
});

describe('the one-shot reseed of the old literal seed names', () => {
  const t = (key: string) => `T:${key}`;

  it('recognises an untouched seed period and puts it back on the language', () => {
    // 2026-09-18 那一版存下来的样子：名字是中文字面量、没有 labelKey。
    const stored: ScheduleSlot[] = [
      { id: 'morning-reading', label: '早读', startMin: 430, endMin: 460, kind: 'study' },
    ];
    const out = reseedSeedLabels(stored);
    expect(out[0]!.label).toBeUndefined();
    expect(slotLabelOf(out[0]!, t)).toBe('T:schedule.slot.morningReading');
  });

  it('NEVER touches a name the user actually typed', () => {
    const mine: ScheduleSlot[] = [
      { id: 'morning-reading', label: '早读（背单词）', startMin: 430, endMin: 460, kind: 'study' },
      { id: 'p1', label: '数学', startMin: 470, endMin: 515, kind: 'class' },
      { id: 'my-own', label: '加练', startMin: 600, endMin: 640, kind: 'study' },
    ];
    expect(reseedSeedLabels(mine)).toEqual(mine);
  });

  it('leaves times and kinds alone — someone may have re-timed without renaming', () => {
    const retimed: ScheduleSlot[] = [
      { id: 'lunch', label: '午餐', startMin: 700, endMin: 740, kind: 'rest' },
    ];
    const out = reseedSeedLabels(retimed)[0]!;
    expect(out.startMin).toBe(700);
    expect(out.endMin).toBe(740);
    expect(out.kind).toBe('rest');
    expect(out.labelKey).toBe('schedule.slot.lunch');
  });

  it('is idempotent on an already-reseeded list', () => {
    const once = reseedSeedLabels(DEFAULT_SCHEDULE_SLOTS);
    expect(reseedSeedLabels(once)).toEqual(once);
    expect(once).toEqual(DEFAULT_SCHEDULE_SLOTS);
  });
});

describe('the fill means "how much of this period I used" — and 0% is blank', () => {
  // 用户 2026-09-19：「stack 里面有表达 0% 进度的任务 type 的需求而这里没有，
  // 0% 投入的课程就是空白，所以 schedule 视图里面的进度条右边的部分就是应该
  // 没有颜色。」课表传 `rest: 'none'`，征程仍然用默认的地板色。
  const scheme = { titleColor: 'type', blockColor: 'type', blockDepth: 'actual' } as const;
  const metric = { elapsedMs: 20 * 60_000, estimateMin: 30 };
  const args = [metric, '#ff8800', 0, scheme, undefined, undefined] as const;

  it('paints the remainder with nothing at all, and lays no base under it', () => {
    const css = blockProgressBackground(...args, 0.6, { rest: 'none' });
    // 剩下那 40% 是 0% 混色 = 透明；也没有 `--color-bg-elev` 垫底。
    expect(css).toMatch(/#ff8800 0%, transparent\) 60\.00% 100%/);
    expect(css).not.toMatch(/--color-bg-elev/);
  });

  it('still fills the used part with the type colour', () => {
    const css = blockProgressBackground(...args, 0.6, { rest: 'none' });
    expect(css).toMatch(/linear-gradient\(to right, color-mix\(in srgb, #ff8800 \d+%/);
  });

  it('leaves the STACK untouched: its remainder keeps the floor tint + base', () => {
    const css = blockProgressBackground(...args, 0.6);
    expect(css).toMatch(/--color-bg-elev/);
    expect(css).not.toMatch(/#ff8800 0%, transparent\) 60\.00% 100%/);
  });

  it('0% is a blank cell, not a floor-tinted one', () => {
    const css = blockProgressBackground(...args, 0, { rest: 'none' });
    expect(css).toBe('linear-gradient(color-mix(in srgb, #ff8800 0%, transparent), color-mix(in srgb, #ff8800 0%, transparent))');
  });
});

describe('hourly mode (K7) — back-to-back clock rows, no breaks', () => {
  it('cuts the range into equal rows with no gaps', () => {
    const rows = hourlyRows({ startMin: 8 * 60, endMin: 11 * 60, stepMin: 60 });
    expect(rows.map((r) => [r.startMin, r.durationMin])).toEqual([
      [480, 60],
      [540, 60],
      [600, 60],
    ]);
    expect(rows.every((r) => r.type === 'hour')).toBe(true);
  });

  it('a range that does not divide evenly ends on a shorter row, never past the end', () => {
    const rows = hourlyRows({ startMin: 9 * 60, endMin: 10 * 60 + 30, stepMin: 60 });
    expect(rows.map((r) => r.durationMin)).toEqual([60, 30]);
  });

  it('every hour row takes notes, and a note lands in the hour it overlaps most', () => {
    const rows = hourlyRows({ startMin: 9 * 60, endMin: 12 * 60, stepMin: 60 });
    expect(writableRows(rows)).toHaveLength(3);
    expect(rowForRange(writableRows(rows), 9 * 60 + 50, 10 * 60 + 40)?.key).toBe('hour:600');
    // Outside the range → off-grid (null), never dropped.
    expect(rowForRange(writableRows(rows), 13 * 60, 14 * 60)).toBeNull();
  });

  it('normalises whatever the user types', () => {
    expect(normaliseHourlyRange(undefined)).toEqual({ startMin: 360, endMin: 1440, stepMin: 60 });
    // end at/before start (00:00 typed as the end) means midnight
    expect(normaliseHourlyRange({ startMin: 600, endMin: 0, stepMin: 60 }).endMin).toBe(1440);
    expect(normaliseHourlyRange({ startMin: 0, endMin: 1440, stepMin: 1 }).stepMin).toBe(5);
  });
});

describe('a note belongs to the mode it was written in (K7.1)', () => {
  const slots = [slot('p1', 7 * 60 + 50, 8 * 60 + 35), slot('p2', 10 * 60 + 55, 11 * 60 + 45)];
  const hourly = { startMin: 6 * 60, endMin: 24 * 60, stepMin: 60 };
  const after = HOURLY_LAYOUT_SINCE_MS + 1;
  const log = (startMin: number, endMin: number, createdAt = after, layout?: 'timetable' | 'hourly') => ({
    id: 'l',
    day: DAY,
    startMin,
    endMin,
    createdAt,
    layout,
  });

  it('trusts the stored mode', () => {
    expect(logLayoutOf(log(7 * 60 + 50, 8 * 60 + 35, after, 'hourly'), slots, hourly)).toBe('hourly');
  });

  it('infers old notes from the window they were written into', () => {
    expect(logLayoutOf(log(7 * 60 + 50, 8 * 60 + 35), slots, hourly)).toBe('timetable');
    expect(logLayoutOf(log(10 * 60, 11 * 60), slots, hourly)).toBe('hourly');
    // the last hourly row ends at 24:00, stored as 1440
    expect(logLayoutOf(log(23 * 60, 24 * 60), slots, hourly)).toBe('hourly');
  });

  it('falls back on when it was written when the window matches neither', () => {
    expect(logLayoutOf(log(0, 24 * 60, HOURLY_LAYOUT_SINCE_MS - 1), slots, hourly)).toBe('timetable');
    expect(logLayoutOf(log(0, 24 * 60, after), slots, hourly)).toBe('hourly');
  });
});

describe('"today centered" puts today just left of the middle', () => {
  const sun = new Date(2026, 11, 6, 20, 0);
  const day = (d: Date) => [d.getFullYear(), d.getMonth() + 1, d.getDate()];
  it('even counts: the left one of the two middle columns', () => {
    expect(todayColumnIndex(2)).toBe(0);
    expect(todayColumnIndex(4)).toBe(1);
    expect(todayColumnIndex(10)).toBe(4);
    expect(day(windowStartFor(sun, 4, 1, 'today'))).toEqual([2026, 12, 5]);
  });
  it('odd counts: one column left of the centre', () => {
    expect(todayColumnIndex(1)).toBe(0);
    expect(todayColumnIndex(3)).toBe(0);
    expect(todayColumnIndex(7)).toBe(2);
    expect(day(windowStartFor(sun, 7, 1, 'today'))).toEqual([2026, 12, 4]);
  });
  it('ignores the first weekday', () => {
    expect(day(windowStartFor(sun, 7, 0, 'today'))).toEqual(day(windowStartFor(sun, 7, 1, 'today')));
  });
});
