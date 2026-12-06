/**
 * 作息表（schedule）—— 一张**自己拥有的**课表，外加「这一格我干了什么」的
 * 自然语言记录。
 *
 * WHY（用户 2026-09-18）：「这是我在高中的时间表……现在需要重新从这个时间表中
 * 找感觉。我希望有个视图能承载这个时间表……不光要显示，还要有记录功能，就是我
 * 用户自己用自然语言记录我做了什么。还要能切换时间尺度。」
 *
 * ⚠️ 和 `dailySchedule.ts` 同名不同物，别合并（2026-09-19 改名为 schedule 之后
 * 尤其容易混）：
 *
 *   - `dailySchedule.ts` 是**配速作息**（away / desk 两类时段 + 每段的严格学习
 *     百分比，喂给统计视图的工作/休息卡；2026-10-31 起用户可调，存在
 *     `AppPrefs.paceSegments`）。它只产出数字，不承载任何记录。
 *   - 这里的 `ScheduleSlot[]` 是**用户资产**（V1）：节次的名字、起止、性质全部
 *     可改可删可加，存在 `AppPrefs.scheduleView.slots` 里，默认值只是把用户那张
 *     高中课表抄了一遍作为**种子**，不是常量（V2）。
 *
 * ── 三条定了就别改的建模决定 ─────────────────────────────────────────────
 *
 * 1. **记录锚在时间上，不锚在节次 id 上。** 一条 `ScheduleLog` 只说「哪一天、
 *    从第几分钟到第几分钟、我干了什么」；它落在哪一行是**算**出来的（和这一行
 *    窗口重叠最多的那条记录归它，`groupLogsByRow`）。理由是课表本身会被用户改：
 *    如果记录里存了 slotId，改一次课表就有两个真理源（记录说 A，几何说 B），而
 *    这个项目在关系图的端口上已经为「第二个真理源」付过一次代价了
 *    （`docs/relation-graph.md` P1「端口就该是常量」）。时间是唯一的锚，改课表
 *    永远不会把一条记录挪走或弄丢：找不到容身的行就落到「表外」那一行。
 *
 * 2. **这里不下任何判定。** 没有「这一格合格了吗」，没有阈值。三段格（B3）的
 *    2h 合格线是用户明确要的**事后**判定；课表视图是**写**东西的地方，一边写
 *    一边被打分是用户否决过的那类设计（激励只做事后被动视图）。这个模块只做
 *    几何和归属，一个 verdict 函数都不提供。
 *
 * 3. **`kind` 不分高下。** 它只是用户给这一节贴的标签（上课/自习/课间/吃饭/
 *    休息），**不参与任何计算，也不许让某一类格子看起来"不算数"**：用户原话
 *    「休息时间也可以有进度条，因为我高中课间能利用 60% 的时间」。课间和晚自习
 *    在这个视图里是同一等公民（K1.1）。
 *
 * 4. **空档（课间）是一行，但它只回答"我利用了多少"，不收字**（2026-09-19 用户
 *    两句话定的：先是「你这 10min between 不还是什么进度条都没有么？！」，然后
 *    是「课间休息的格子就像之前一样矮就行了，只要有个进度条即可，不要有文本框，
 *    我不在乎课间干了什么，只在乎我利用了多少时间」）。所以：
 *      - 视图的行是 `scheduleRows()` 吐出来的 **slot 行 + gap 行**，两者都显示
 *        投入色块和时长；
 *      - 但**只有 slot 行收记录**（`writableRows`）：gap 行矮、没有文本框，
 *        落在空档时间里的记录归「表外」那一行（K4 的兜底照旧，一条都不丢）。
 */

import type { TimeBlock } from '@/types/domain';
import type { ScheduleDayAlign, WeekStartDay } from '@/types/prefs';
import { clipBlocksToWindow } from './sessions';
import { atLocalMinute } from './calendarDays';

/** 一天有多少分钟。跨零点的节次（`endMin <= startMin`）按「+1 天」解释。 */
export const MINUTES_PER_DAY = 24 * 60;

/**
 * 一节的性质。**纯标签**：它不参与任何计算，也不决定一格"算不算数"（见头注
 * 第 3 条）。存在的意义是让用户自己能一眼分类，以及将来做筛选/统计时有据可依。
 */
export type ScheduleSlotKind = 'class' | 'study' | 'break' | 'meal' | 'rest';

export interface ScheduleSlot {
  /** 稳定 id。改名/改时间都保留它，所以按 id 记的东西不会错行。 */
  id: string;
  /**
   * 用户自己起的节次名。一旦用户在编辑器里敲过字，这个字段就有值，并且**永远
   * 优先**于 `labelKey`——「我改过的名字就是我的」，不再跟着界面语言变。
   */
  label?: string;
  /**
   * 种子节次的 i18n key（`schedule.slot.*`）。默认那张表是**代码给的种子**，
   * 所以它必须跟着「设置 → 语言」走（和 `dailySchedule.ts` 的 `labelKey` 同一
   * 个做法）；用户一改名就换成 `label`，两者不会同时生效。
   */
  labelKey?: string;
  /** 从当天零点算起的分钟数（0–1440）。 */
  startMin: number;
  /** 同上；`<= startMin` 表示跨过零点（按 +1440 解释）。 */
  endMin: number;
  kind: ScheduleSlotKind;
}

/**
 * 解析一节的显示名：用户改过的名字优先，其次是种子的 i18n key，都没有就空字符串
 * （那是一节刚加出来还没起名的状态，输入框的 placeholder 会顶上）。
 *
 * `t` 是参数而不是 import，这个模块要保持纯函数、可单测、不碰 React。
 */
export function slotLabelOf(slot: ScheduleSlot, t: (key: string) => string): string {
  if (slot.label !== undefined && slot.label !== '') return slot.label;
  return slot.labelKey ? t(slot.labelKey) : '';
}

/**
 * 默认课表 = 用户给的那张高中作息表，原样抄录（2026-09-18）。名字走
 * `labelKey`，所以**跟着界面语言变**（2026-09-19 用户：「语言要和当前设置的
 * 匹配」）；用户一改名就变成他自己的字符串，不再翻译。
 *
 * 注意节次之间**故意留着空档**（07:40→07:50、09:45→09:55……）：那是课间，用户
 * 没给它起名字，所以这里不替他发明一节 —— 视图给它一行**矮的、只有进度色块和
 * 时长、没有文本框**的格子（头注第 4 条 / `scheduleRows` + `writableRows`）。
 */
export const DEFAULT_SCHEDULE_SLOTS: ScheduleSlot[] = [
  { id: 'morning-reading', labelKey: 'schedule.slot.morningReading', startMin: 7 * 60 + 10,  endMin: 7 * 60 + 40,  kind: 'study' },
  { id: 'p1',              labelKey: 'schedule.slot.p1',             startMin: 7 * 60 + 50,  endMin: 8 * 60 + 35,  kind: 'class' },
  { id: 'big-break',       labelKey: 'schedule.slot.bigBreak',       startMin: 8 * 60 + 35,  endMin: 9 * 60 + 5,   kind: 'break' },
  { id: 'p2',              labelKey: 'schedule.slot.p2',             startMin: 9 * 60 + 5,   endMin: 9 * 60 + 45,  kind: 'class' },
  { id: 'p3',              labelKey: 'schedule.slot.p3',             startMin: 9 * 60 + 55,  endMin: 10 * 60 + 45, kind: 'class' },
  { id: 'p4',              labelKey: 'schedule.slot.p4',             startMin: 10 * 60 + 55, endMin: 11 * 60 + 45, kind: 'class' },
  { id: 'lunch',           labelKey: 'schedule.slot.lunch',          startMin: 11 * 60 + 45, endMin: 12 * 60 + 40, kind: 'meal' },
  { id: 'siesta',          labelKey: 'schedule.slot.siesta',         startMin: 12 * 60 + 40, endMin: 13 * 60 + 20, kind: 'rest' },
  { id: 'p5',              labelKey: 'schedule.slot.p5',             startMin: 13 * 60 + 30, endMin: 14 * 60 + 15, kind: 'class' },
  { id: 'p6',              labelKey: 'schedule.slot.p6',             startMin: 14 * 60 + 25, endMin: 15 * 60 + 10, kind: 'class' },
  { id: 'p7',              labelKey: 'schedule.slot.p7',             startMin: 15 * 60 + 20, endMin: 16 * 60 + 5,  kind: 'class' },
  { id: 'p8',              labelKey: 'schedule.slot.p8',             startMin: 16 * 60 + 15, endMin: 17 * 60,      kind: 'class' },
  { id: 'drill',           labelKey: 'schedule.slot.drill',          startMin: 17 * 60 + 5,  endMin: 17 * 60 + 35, kind: 'study' },
  { id: 'dinner',          labelKey: 'schedule.slot.dinner',         startMin: 17 * 60 + 35, endMin: 18 * 60 + 20, kind: 'meal' },
  { id: 'evening-1',       labelKey: 'schedule.slot.evening1',       startMin: 18 * 60 + 20, endMin: 19 * 60 + 40, kind: 'study' },
  { id: 'evening-2',       labelKey: 'schedule.slot.evening2',       startMin: 19 * 60 + 50, endMin: 20 * 60 + 55, kind: 'study' },
  { id: 'evening-ext',     labelKey: 'schedule.slot.eveningExt',     startMin: 21 * 60 + 5,  endMin: 21 * 60 + 50, kind: 'study' },
];

/**
 * 天数尺度的**预设**（V2：预设 + 可调 + 可翻页，不是写死的一个值）。用户原话
 * 就是「是只显示 1 天，还是 3 天，还是 4 天，还是 7 天？」——这四个是按钮，
 * 其余任何天数从输入框里填，翻页按当前窗口整窗走。
 */
export const SCHEDULE_DAY_PRESETS = [1, 3, 4, 7] as const;

/** 窗口天数的下界/上界。上界不是产品限制而是**可读性**的地板：一列窄过约 90px
 *  就装不下一句话了，所以更长的跨度靠翻页而不是靠挤列（V2 的「可导航」那半）。 */
export const MIN_WINDOW_DAYS = 1;
export const MAX_WINDOW_DAYS = 31;

export function normaliseWindowDays(n: number): number {
  if (!Number.isFinite(n)) return 7;
  return Math.min(MAX_WINDOW_DAYS, Math.max(MIN_WINDOW_DAYS, Math.round(n)));
}

/**
 * 窗口最左那天。`align = 'today'`（「今天居中」）时今天永远在中间一列；默认
 * `week`（「按周排列」）：**从周首日（设置里的「每周第一天」）开始，往右排 windowDays
 * 天**；只有天数少到排不到今天时（如周日看 1 天、3 天），才往右挪到今天正好
 * 落在最右一列。任何天数下今天都看得见，能对齐周首日时一定对齐。
 *
 * 用户 2026-12-06：在周日把天数从 7 改成 10，要的是「周一…周日 + 下周前三天」，
 * 好把本周没做完的记录拖进下周。所以天数只往右伸缩，左端钉在周首日；旧实现
 * 让今天站最左，打开视图和改天数两条路都犯过。
 */
export function windowStartFor(
  today: Date,
  windowDays: number,
  weekStartsOn: WeekStartDay,
  align: ScheduleDayAlign = 'week',
): Date {
  const d = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  if (align === 'today') {
    // 今天在中间偏左（用户 2026-12-06）：偶数天取中间两列的左边那列，奇数天取正中
    // 再往左一列。详情面板从右边盖上来，右边留得多才不挡。
    const left = todayColumnIndex(windowDays);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() - left);
  }
  const back = (d.getDay() - weekStartsOn + 7) % 7;
  // 往回最多 windowDays-1 天，保证今天还在窗口里。
  const shift = Math.min(back, Math.max(0, windowDays - 1));
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - shift);
}

/** 「今天居中」时今天在第几列（0 起）：偶数 N → N/2-1，奇数 N → (N-3)/2，最小 0。
 *  7 天 → 第 3 列，4 天 → 第 2 列，3 天 / 1 天 → 第 1 列。 */
export function todayColumnIndex(columns: number): number {
  return Math.max(0, Math.floor((columns - 2) / 2));
}

/** 窗口 [start, start+windowDays) 里有没有 `today` 那一天。 */
export function windowContainsDay(start: Date, windowDays: number, today: Date): boolean {
  const t = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  const s = new Date(start.getFullYear(), start.getMonth(), start.getDate()).getTime();
  const e = new Date(start.getFullYear(), start.getMonth(), start.getDate() + windowDays).getTime();
  return t >= s && t < e;
}

/** `07:10`。分钟数 ≥ 1440（跨零点的结束时刻）取模显示。 */
export function minutesToHHMM(min: number): string {
  const m = ((Math.round(min) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** `07:10` / `7:10` / `710`(拒绝) → 分钟数；解析不出来返回 null（不猜）。 */
export function parseHHMM(text: string): number | null {
  const m = /^\s*(\d{1,2})\s*:\s*(\d{1,2})\s*$/.exec(text);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

/** 一节的时长（分钟），跨零点按 +1 天算。永远 > 0。 */
export function slotDurationMin(slot: ScheduleSlot): number {
  const end = slot.endMin > slot.startMin ? slot.endMin : slot.endMin + MINUTES_PER_DAY;
  return end - slot.startMin;
}

/**
 * 把一节次投影到某一天的绝对时间窗。`dayStartMs` 必须是那天的本地零点。
 *
 * 节次写的是**钟面时间**：「第一节 08:00」在夏令时切换那天也是墙上 08:00，
 * 不是「零点后 8 小时」（那天会落到 09:00 或 07:00）。所以走 `atLocalMinute`，
 * 时间块视图的格子也按钟面画，两边一致（docs/relation-graph.md V4）。
 */
export function slotWindowMs(
  dayStartMs: number,
  slot: ScheduleSlot,
): { startMs: number; endMs: number } {
  return {
    startMs: atLocalMinute(dayStartMs, slot.startMin),
    endMs: atLocalMinute(dayStartMs, slot.startMin + slotDurationMin(slot)),
  };
}

/** 同上，但吃任意一行（节次或空档）——视图现在按行画，所以这是它用的那个。 */
export function rowWindowMs(
  dayStartMs: number,
  row: { startMin: number; durationMin: number },
): { startMs: number; endMs: number } {
  return {
    startMs: atLocalMinute(dayStartMs, row.startMin),
    endMs: atLocalMinute(dayStartMs, row.startMin + row.durationMin),
  };
}

/**
 * 归一化一张课表：每节的时间夹进一天内、保证有正时长、按开始时间排序、id 去重。
 *
 * **不做的事**：不删重叠的节次。用户可能故意让两节重叠（比如把「晚自习 2」和
 * 「答疑」并排记两套），砍掉它就是为了整齐砍自由（V1）。重叠的归属由
 * `groupLogsByRow` 的「重叠最多者胜」确定性地解决。
 */
export function normaliseSlots(slots: ScheduleSlot[]): ScheduleSlot[] {
  const seen = new Set<string>();
  const out: ScheduleSlot[] = [];
  for (const raw of slots) {
    const startMin = Math.min(MINUTES_PER_DAY - 1, Math.max(0, Math.round(raw.startMin)));
    let endMin = Math.round(raw.endMin);
    if (!Number.isFinite(endMin)) endMin = startMin + 1;
    // 跨零点是合法的（`endMin <= startMin`），但「完全相等」= 零时长，没意义。
    if (endMin === startMin) endMin = startMin + 1;
    endMin = Math.min(MINUTES_PER_DAY, Math.max(0, endMin));
    let id = raw.id && !seen.has(raw.id) ? raw.id : `${raw.id || 'slot'}-${out.length}`;
    while (seen.has(id)) id = `${id}-x`;
    seen.add(id);
    out.push({
      id,
      // 两个名字字段都原样带过去：用户改过的名字优先，种子 key 仍然跟着语言走
      // （`slotLabelOf`）。归一化不许悄悄把其中一个吃掉。
      ...(raw.label !== undefined ? { label: raw.label } : {}),
      ...(raw.labelKey !== undefined ? { labelKey: raw.labelKey } : {}),
      startMin,
      endMin,
      kind: raw.kind,
    });
  }
  return out.sort((a, b) => a.startMin - b.startMin || slotDurationMin(a) - slotDurationMin(b));
}

/**
 * 2026-09-18 那一版**把种子名字当字面量存进了库**（那时还没有 `labelKey`），
 * 所以升级上来的那张表里每一节看起来都"被用户改过名"，于是切到 English 之后
 * 节次名还是中文——正是用户 2026-09-19 说的「语言要和当前设置的匹配」。
 *
 * 这张表就是当时那 17 个字面量，用于**一次性**把它们认回种子：只有
 * `id` 对得上、且 `label` 和当时那个字面量**完全相同**的才会被换回
 * `labelKey`。用户真的改过一个字，就不再完全相同，于是原样保留——这个迁移
 * 不可能吃掉任何人手打的名字。
 */
const LEGACY_SEED_LABELS: Record<string, string> = {
  'morning-reading': '早读',
  p1: '第 1 节课',
  'big-break': '大课间（跑操 30min）',
  p2: '第 2 节课',
  p3: '第 3 节课（含眼保健操）',
  p4: '第 4 节课',
  lunch: '午餐',
  siesta: '午休',
  p5: '第 5 节课',
  p6: '第 6 节课',
  p7: '第 7 节课',
  p8: '第 8 节课',
  drill: '小练',
  dinner: '晚餐',
  'evening-1': '晚自习 1',
  'evening-2': '晚自习 2',
  'evening-ext': '晚延长',
};

/**
 * 把"其实没被改过名"的种子节次认回 `labelKey`，让它重新跟着界面语言走。
 * 在 `migrateAppPrefs` 里跑，幂等：已经是 `labelKey` 的、或者名字真被改过的，
 * 一个字节都不动。时间和 `kind` 也一概不动——用户可能只改了时间没改名字。
 */
export function reseedSeedLabels(slots: ScheduleSlot[]): ScheduleSlot[] {
  const seedByIdLabelKey = new Map(DEFAULT_SCHEDULE_SLOTS.map((s) => [s.id, s.labelKey!] as const));
  return slots.map((s) => {
    const legacy = LEGACY_SEED_LABELS[s.id];
    const key = seedByIdLabelKey.get(s.id);
    if (!key || legacy === undefined || s.label !== legacy) return s;
    const { label: _dropped, ...rest } = s;
    return { ...rest, labelKey: key };
  });
}

/**
 * 视图里的**一行**：用户定义的一节（`slot`），或者两节之间的空档（`gap`）。
 *
 * 这是 K0 的核心名词：**行不等于节次**。空档没有名字、也不在用户的 `slots` 里
 * （用户那张表没给课间起名，我也不替他发明一节），但它**是一个时间窗**，所以
 * 它和别的行一样显示投入、一样能写字、一样有色块（头注第 4 条）。
 *
 * `key` 是 React key + 归属桶的键：slot 行用它自己的 id，gap 行用
 * `gap:<startMin>`（空档已排序且互不重叠，所以唯一）。
 */
export interface ScheduleRow {
  key: string;
  /**
   * `slot` / `gap` 是课表模式的两种行；`hour` 是**小时模式**的行（K7）：没有
   * 名字、没有性质、没有课间，就是一段等长的钟面时间，和节次行一样收字。
   */
  type: 'slot' | 'gap' | 'hour';
  /** 当天零点起算的分钟数。 */
  startMin: number;
  /** 正的时长（分钟）；`startMin + durationMin` 可以 > 1440（跨零点）。 */
  durationMin: number;
  /** 只有 slot 行有（gap / hour 行没有名字也没有性质）。 */
  slot?: ScheduleSlot;
}

/**
 * 把一张课表铺成视图要画的那一串行：节次 + 夹在它们之间的空档，按时间排好。
 *
 * 不补首尾：第一节之前和最后一节之后的时间**不**变成行（那是一大片睡觉时间，
 * 画出来只是空白）。真有记录落在那里，它会进「表外」那一行（K4 的兜底仍然
 * 成立，只是现在轮到它的情况少多了）。
 */
export function scheduleRows(slots: ScheduleSlot[]): ScheduleRow[] {
  const rows: ScheduleRow[] = [];
  for (let i = 0; i < slots.length; i++) {
    const cur = slots[i]!;
    const durationMin = slotDurationMin(cur);
    rows.push({ key: cur.id, type: 'slot', startMin: cur.startMin, durationMin, slot: cur });
    const next = slots[i + 1];
    if (!next) continue;
    const curEnd = cur.startMin + durationMin;
    if (next.startMin > curEnd) {
      rows.push({
        key: `gap:${curEnd}`,
        type: 'gap',
        startMin: curEnd,
        durationMin: next.startMin - curEnd,
      });
    }
  }
  return rows;
}

/**
 * 能收记录的那些行 = **除了空档以外的所有行**（课表模式的节次行、小时模式的
 * 小时行）。
 *
 * 用户 2026-09-19：「不要有文本框，我不在乎课间干了什么，只在乎我利用了多少
 * 时间。」所以空档行是**纯显示**：有色块、有时长，没有输入口。记录的归属因此
 * 也只在节次行之间分（`groupLogsByRow(logs, writableRows(rows))`），落在空档
 * 时间里的记录进「表外」那一行——**仍然一条都不丢**（K4）。
 *
 * 独立成一个函数而不是在 `groupLogsByRow` 里偷偷过滤：哪些行收字是**产品决定**，
 * 要在调用点看得见；哪天用户改主意说"课间也让我写"，改的是这一个函数。
 */
export function writableRows(rows: ScheduleRow[]): ScheduleRow[] {
  return rows.filter((r) => r.type !== 'gap');
}

// — 小时模式（K7）——————————————————————————————————————————————————

/**
 * 小时模式的范围与步长。和课表一样是**用户资产**，存在
 * `AppPrefs.scheduleView.hourly`：从几点到几点、一行多少分钟都能改（V2，
 * 不写死"一天 24 行"）。
 *
 * WHY（用户 2026-10-10）：「如果是外出自习，我肯定不能这样（按高中铃声走），
 * 很羞耻……希望 schedule 里面多一个模式，就是小时模式，没有休息时间，就是每个
 * 小时一行，可以理解为一个可以输入字符的 time blocks 的表格。」
 */
export interface HourlyRange {
  /** 第一行从当天第几分钟开始（0–1439）。 */
  startMin: number;
  /** 最后一行在第几分钟结束（`startMin` < endMin ≤ 1440；1440 = 24:00）。 */
  endMin: number;
  /** 一行多少分钟。默认 60 = 「每个小时一行」。 */
  stepMin: number;
}

/** 种子：06:00–24:00、一小时一行。只是种子，范围和步长都能在顶栏改。 */
export const DEFAULT_HOURLY_RANGE: HourlyRange = { startMin: 6 * 60, endMin: MINUTES_PER_DAY, stepMin: 60 };

/** 一行最短 5 分钟——再短就不是"一段时间"而是"一个时刻"了，一天也会变成几百行。 */
export const MIN_HOURLY_STEP = 5;

/** 夹住用户填的范围：起点在一天内、终点在起点之后且不过 24:00、步长 ≥ 5 分钟。 */
export function normaliseHourlyRange(raw: Partial<HourlyRange> | undefined): HourlyRange {
  const num = (v: unknown, fallback: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : fallback;
  const startMin = Math.min(MINUTES_PER_DAY - 1, Math.max(0, num(raw?.startMin, DEFAULT_HOURLY_RANGE.startMin)));
  let endMin = Math.min(MINUTES_PER_DAY, num(raw?.endMin, DEFAULT_HOURLY_RANGE.endMin));
  // 终点不在起点之后（含 `<input type=time>` 填 00:00 想表达 24:00 的情况）→ 当 24:00。
  if (endMin <= startMin) endMin = MINUTES_PER_DAY;
  const stepMin = Math.min(MINUTES_PER_DAY, Math.max(MIN_HOURLY_STEP, num(raw?.stepMin, DEFAULT_HOURLY_RANGE.stepMin)));
  return { startMin, endMin, stepMin };
}

/**
 * 小时模式的行：从 `startMin` 起每 `stepMin` 一行，**首尾相接、没有空档**
 * （用户：「没有休息时间」）。范围除不尽时最后一行短一点，绝不越过 `endMin`。
 *
 * 行仍然是 `ScheduleRow`，所以归属（K4 重叠最多者胜）、当前行高亮、色块、明细卡
 * 全部和课表模式走同一套代码——两种模式只是**行从哪来**不同。
 */
export function hourlyRows(range: HourlyRange): ScheduleRow[] {
  const { startMin, endMin, stepMin } = normaliseHourlyRange(range);
  const rows: ScheduleRow[] = [];
  for (let m = startMin; m < endMin; m += stepMin) {
    rows.push({ key: `hour:${m}`, type: 'hour', startMin: m, durationMin: Math.min(stepMin, endMin - m) });
  }
  return rows;
}

/** 此刻（当天第 `nowMin` 分钟）正处在哪一行里（含空档）；都不在返回 null。 */
export function rowAtMinute(rows: ScheduleRow[], nowMin: number): ScheduleRow | null {
  for (const r of rows) {
    const end = r.startMin + r.durationMin;
    if (nowMin >= r.startMin && nowMin < end) return r;
    // 跨零点的那一行，凌晨那一半。
    if (end > MINUTES_PER_DAY && nowMin < end - MINUTES_PER_DAY) return r;
  }
  return null;
}

/**
 * 一条自然语言记录落在哪一行：**和它重叠最多的那一行**（节次和空档一起参赛）。
 * 一分钟都不重叠 → null（视图把它收到「表外」行，绝不丢）。并列时排在前面的
 * 那一行赢（行的顺序由 `scheduleRows` 定死，所以这个结果是确定的）。
 */
export function rowForRange(
  rows: ScheduleRow[],
  startMin: number,
  endMin: number,
): ScheduleRow | null {
  const from = startMin;
  const to = endMin > startMin ? endMin : endMin + MINUTES_PER_DAY;
  let best: ScheduleRow | null = null;
  let bestOverlap = 0;
  for (const r of rows) {
    const rEnd = r.startMin + r.durationMin;
    const overlap = Math.min(to, rEnd) - Math.max(from, r.startMin);
    if (overlap > bestOverlap) {
      bestOverlap = overlap;
      best = r;
    }
  }
  // 零长度的记录（理论上不该有）也得有个家：用起点所在的行兜底。
  if (best === null && to === from) return rowAtMinute(rows, from);
  return best;
}

/** 一条记录：哪一天、当天的第几分钟到第几分钟、写了什么。 */
export interface ScheduleLogLike {
  id: string;
  day: number;
  startMin: number;
  endMin: number;
  /** 用户拖着排过的顺序键；没有就用 `createdAt`（见 `logOrderKey`）。 */
  order?: number;
  createdAt: number;
}

/** 一条记录在格子里的顺序键：用户拖过就用拖出来的，没拖过就是写下的时刻（V0）。 */
export const logOrderKey = (log: { order?: number; createdAt: number }): number =>
  log.order ?? log.createdAt;

/**
 * 把一块拖进一格、插在第 `index` 个位置时，它该拿的顺序键（K8）。`siblings` 是那
 * 一格**已排好序、且不含被拖那块**的记录。取两边邻居的中点——只改被拖的这一条，
 * 别的记录一个字节都不动。浮点中点要对半切五十多次才会撞上，实际用不到。
 */
export function orderKeyForInsert(
  siblings: Array<{ order?: number; createdAt: number }>,
  index: number,
): number | undefined {
  const prev = index > 0 ? siblings[index - 1] : undefined;
  const next = index < siblings.length ? siblings[index] : undefined;
  if (prev && next) return (logOrderKey(prev) + logOrderKey(next)) / 2;
  // 一步 = 一分钟的毫秒数：和 `createdAt` 同一个量纲，排在任何邻居外侧都够宽。
  if (prev) return logOrderKey(prev) + 60_000;
  if (next) return logOrderKey(next) - 60_000;
  return undefined;
}

/**
 * 把一天的记录按**行**归组。key 是 `ScheduleRow.key`，`null` 这一档是「表外」
 * （没有任何行覆盖它）。每组内部按 `startMin` 再按 `logOrderKey`（用户拖过的顺序，
 * 没拖过就是 `createdAt`）升序——**写下的顺序就是显示的顺序，只有用户的手能改
 * 它，机器永不当面重排**（V0 / K8）。
 *
 * ⚠️ 传进来的应该是 `writableRows(rows)`（只有节次行）：空档行不收字，落在空档
 * 时间里的记录要进「表外」而不是进一个看不见的桶。
 */
export function groupLogsByRow<T extends ScheduleLogLike>(
  logs: T[],
  rows: ScheduleRow[],
): Map<string | null, T[]> {
  const out = new Map<string | null, T[]>();
  for (const log of logs) {
    const row = rowForRange(rows, log.startMin, log.endMin);
    const key = row?.key ?? null;
    const bucket = out.get(key);
    if (bucket) bucket.push(log);
    else out.set(key, [log]);
  }
  for (const bucket of out.values()) {
    bucket.sort((a, b) => a.startMin - b.startMin || logOrderKey(a) - logOrderKey(b));
  }
  return out;
}

/**
 * 小时模式上线的时刻（commit `0aefb1f`，2026-10-10 19:12 +11:00）。在它之前
 * 根本没有小时模式，所以那之前写下的记录一定是课表模式的。
 */
export const HOURLY_LAYOUT_SINCE_MS = Date.parse('2026-10-10T19:12:33+11:00');

/**
 * 一条记录属于哪个模式（K7.1：记录只在写下它的那个模式里显示）。
 *
 * 新记录自带 `layout`。2026-10-12 以前写的没有，就从它的**时间窗**推——格子
 * 新建记录时存的正是那一行的窗口，所以：
 *   1. 和某一节课的起止**一字不差** → 课表模式；
 *   2. 和小时模式的某一行一字不差 → 小时模式；
 *   3. 都对不上（「表外」写的 0–24 点，或者课表/小时范围后来改过）→ 看写下的
 *      时间：小时模式上线之前只可能是课表，之后算小时。
 * 只是读的时候推，**不回写**用户的数据。
 */
export function logLayoutOf(
  log: ScheduleLogLike & { layout?: 'timetable' | 'hourly' },
  slots: ScheduleSlot[],
  hourly: HourlyRange,
): 'timetable' | 'hourly' {
  if (log.layout) return log.layout;
  const same = (s: number, e: number) => s === log.startMin && e % MINUTES_PER_DAY === log.endMin % MINUTES_PER_DAY;
  if (slots.some((s) => same(s.startMin, s.endMin))) return 'timetable';
  if (hourlyRows(hourly).some((r) => same(r.startMin, r.startMin + r.durationMin))) return 'hourly';
  return log.createdAt < HOURLY_LAYOUT_SINCE_MS ? 'timetable' : 'hourly';
}

/**
 * 一个时间窗里真的投入了多少毫秒（含正在跑的计时，按 `nowMs` 截断）。
 *
 * 走 `clipBlocksToWindow` 而不是自己再写一遍相交，是因为「一个窗口只拿走重叠的
 * 那一段」这件事全 app 只能有一份实现（见 `lib/sessions.ts` 的头注）。
 */
export function windowTrackedMs(
  blocks: TimeBlock[],
  startMs: number,
  endMs: number,
  nowMs: number,
): number {
  let total = 0;
  for (const b of clipBlocksToWindow(blocks, startMs, endMs, nowMs)) {
    total += (b.endedAt ?? nowMs) - b.startedAt;
  }
  return total;
}

/**
 * 一格的利用率（0–1，夹住上界）：这一格投入 ÷ 这一节多长。
 *
 * **每一节都算，休息和课间不例外**（K1.1，用户 2026-09-19：「休息时间也可以有
 * 进度条，因为我高中课间能利用 60% 的时间」）。它是个**事实**不是判定——没有
 * 合格线，60% 就显示 60%，视图不会因此说任何一格好或不好。
 */
export function slotUtilisation(trackedMs: number, durationMs: number): number {
  if (durationMs <= 0) return 0;
  return Math.min(1, Math.max(0, trackedMs / durationMs));
}
