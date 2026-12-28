import type { ViewKey } from '@/types/domain';
import type { Language } from '@/types/prefs';

/**
 * The module catalog — what a user can have in their copy of CertAIn
 * (docs/ai-agent.md §1 C0: modular, prebuilt, tailored).
 *
 * Every view is a module the user can switch on or off; the sidebar shows only
 * the ones that are on. A new user starts with the AI assistant alone and the
 * agent picks a set for them in the first conversation (`list_modules` /
 * `propose_setup` in agent/tools.ts); Settings → 功能模块 switches any of them
 * at any time. Switching a module off only hides it — its data stays.
 *
 * `pitch` and `forWhom` are what the agent reads to match modules to what the
 * user said, so they describe the benefit in plain words, not the mechanics.
 * `pitch` is also shown to the user (Settings, the setup proposal), so it has
 * an English version; the agent reads the Chinese one.
 */

export interface ModuleInfo {
  key: ViewKey;
  /** i18n key of the sidebar label. */
  labelKey: string;
  /** What it gives you, one sentence, in each interface language (Settings shows it on hover). */
  pitch: { zh: string; en: string };
  /** Who tends to want it. Only the agent reads this, so it is Chinese only. */
  forWhom: string;
}

/** Catalog order — the sidebar's order until the user drags it (`AppPrefs.sidebarOrder`). */
export const MODULES: ModuleInfo[] = [
  {
    key: 'today',
    labelKey: 'view.today',
    pitch: {
      zh: '每天选定最多三件具体的事，全部做完即为今日已完成，其余时间自由安排。',
      en: 'Up to three concrete things a day; once they are done, so is the day, and the rest of it is free.',
    },
    forWhom: '每天很忙却说不出做成了什么、靠坐够时间换心安、做完了也不敢休息的人。',
  },
  {
    key: 'checklist',
    labelKey: 'view.checklist',
    pitch: {
      zh: '可逐层展开的勾选清单：大任务下列出子任务，完成一项勾选一项。',
      en: 'A checklist that unfolds level by level: smaller tasks sit under larger ones, and each is ticked off when done.',
    },
    forWhom: '不想学软件、只想知道"今天该做什么、做完了没有"的人；粗线条的人的首选。',
  },
  {
    key: 'table',
    labelKey: 'view.table',
    pitch: {
      zh: '所有任务一张表：状态、估时、截止、父子关系一目了然，可排序筛选。',
      en: 'Every task in one table, with status, estimate, deadline and parent task at a glance; sortable and filterable.',
    },
    forWhom: '习惯 Excel / Notion 数据库、喜欢一眼扫全部的人。',
  },
  {
    key: 'calendar',
    labelKey: 'view.calendar',
    pitch: {
      zh: '按截止日期把任务放进月历，看哪天扎堆。',
      en: 'Tasks placed on a monthly calendar by deadline, showing which days are crowded.',
    },
    forWhom: '有很多 deadline（作业、考试、面试）要盯的人。',
  },
  {
    key: 'kanban',
    labelKey: 'view.kanban',
    pitch: {
      zh: '待办 / 进行中 / 完成三列看板，拖卡片换状态。',
      en: 'A board with three columns (To do, Doing, Done); drag a card to change its status.',
    },
    forWhom: '同时推进好几件事、想看清"手上在做什么"的人。',
  },
  {
    key: 'graph',
    labelKey: 'view.graph',
    pitch: {
      zh: '自由画布：大任务套小任务，箭头连出先后，把一件复杂的事的结构画出来。',
      en: 'A free canvas: nest smaller tasks inside larger ones and draw arrows for what comes first, laying out the structure of a complex piece of work.',
    },
    forWhom: '喜欢画思维导图、想看清"做成 X 还缺哪些、先做哪个"的人。',
  },
  {
    key: 'stack',
    labelKey: 'view.stack',
    pitch: {
      zh: '挑几件事"背上"作为接下来几天的一程，看着它们一件件被清掉。',
      en: 'Pick a few tasks to carry as the next leg of a few days, and watch them cleared one by one.',
    },
    forWhom: '总觉得每天做不成什么、需要几天一个小里程碑来获得成就感的人。',
  },
  {
    key: 'swimlane',
    labelKey: 'view.swimlane',
    pitch: {
      zh: '大目标的时间轴：每个目标一条，拖动即可规划起止日期。',
      en: 'A timeline of large goals only, one lane per goal: dragging a goal plans it, and the view shows what share of each goal today moved forward.',
    },
    forWhom: '有几个月级别的大目标（学一门技术、做一个项目、备考）的人。',
  },
  {
    key: 'timeline',
    labelKey: 'view.timeline',
    pitch: {
      zh: '计时记录按时间铺开，看一天的时间都花在哪个任务上。',
      en: 'Timer records laid out in time, showing which task each part of the day went to.',
    },
    forWhom: '会给任务计时、想复盘时间去向的人。',
  },
  {
    key: 'timeBlocks',
    labelKey: 'view.timeBlocks',
    pitch: {
      zh: '日历格子里的计时块和连续专注时段，看一周的投入节奏。',
      en: 'Timer blocks and continuous focus sessions in a calendar grid, showing the rhythm of a week of work.',
    },
    forWhom: '用番茄钟 / 计时器工作、在意专注时长的人。',
  },
  {
    key: 'schedule',
    labelKey: 'view.schedule',
    pitch: {
      zh: '像学校课表一样的作息表，每一节写下自己做了什么，看每一节利用了多少。',
      en: 'A daily timetable in the style of a school timetable: record what each period was spent on and see how much of each period was used.',
    },
    forWhom: '想给自己定作息、按"节"安排一天的学生。',
  },
  {
    key: 'analytics',
    labelKey: 'view.analytics',
    pitch: {
      zh: '可自选的统计图表：时间分布、完成回顾、估时准不准、目标进度。',
      en: 'Configurable charts: time distribution, completed work, estimate accuracy and goal progress.',
    },
    forWhom: '喜欢看数据复盘、想知道自己是不是在进步的人。',
  },
  {
    key: 'agent',
    labelKey: 'view.agent',
    pitch: {
      zh: 'AI 助手：聊天拆任务、估时、排计划，所有改动经你同意才生效。',
      en: 'The AI assistant breaks tasks down, estimates them and plans in conversation; no change takes effect without approval.',
    },
    forWhom: '所有人（一直开着，关不掉）。',
  },
];

export const ALL_VIEWS: ViewKey[] = MODULES.map((m) => m.key);

/** Modules that can't be switched off: the assistant is the way in. */
export const ALWAYS_ON: ReadonlySet<ViewKey> = new Set<ViewKey>(['agent']);

/** What a user who skips the first conversation gets: the simplest channels. */
export const BASIC_VIEWS: ViewKey[] = ['today', 'checklist', 'table', 'calendar', 'agent'];

export function isViewKey(v: unknown): v is ViewKey {
  return typeof v === 'string' && (ALL_VIEWS as string[]).includes(v);
}

/** Known keys only, always-on ones included, in sidebar order. */
export function normaliseViews(views: readonly unknown[]): ViewKey[] {
  const on = new Set<ViewKey>(views.filter(isViewKey));
  for (const k of ALWAYS_ON) on.add(k);
  return ALL_VIEWS.filter((k) => on.has(k));
}

/**
 * The user's sidebar order: known keys once each, in the order given, then any
 * module missing from it (one added to the catalog later) in catalog order.
 * Covers every module, on or off, so one switched off and back on returns to
 * the slot the user dragged it to.
 */
export function normaliseOrder(order: readonly unknown[]): ViewKey[] {
  const out: ViewKey[] = [];
  for (const k of order) if (isViewKey(k) && !out.includes(k)) out.push(k);
  for (const k of ALL_VIEWS) if (!out.includes(k)) out.push(k);
  return out;
}

/** The enabled views as the sidebar lists them, in the user's order. */
export function orderViews(views: readonly ViewKey[], order: readonly ViewKey[]): ViewKey[] {
  const on = new Set(views);
  return normaliseOrder(order).filter((k) => on.has(k));
}

/**
 * Drop `from` onto `to` in the sidebar: the full order with `from` moved to
 * `to`'s slot. Only the visible (enabled) views can be dragged, so hidden ones
 * keep their places relative to their neighbours.
 */
export function moveInOrder(order: readonly ViewKey[], from: ViewKey, to: ViewKey): ViewKey[] {
  const full = normaliseOrder(order);
  const i = full.indexOf(from);
  const j = full.indexOf(to);
  if (i < 0 || j < 0 || i === j) return full;
  full.splice(i, 1);
  full.splice(j, 0, from);
  return full;
}

/** The catalog as the agent reads it (`list_modules`). */
export function describeModules(enabled: readonly ViewKey[], label: (key: string) => string): string {
  const on = new Set(enabled);
  return MODULES.map(
    (m) => `- ${m.key}（${label(m.labelKey)}）${on.has(m.key) ? '【已开启】' : ''}：${m.pitch.zh} 适合：${m.forWhom}`,
  ).join('\n');
}

/** A module's one-line pitch in the interface language. */
export function modulePitch(m: ModuleInfo, lang: Language): string {
  return m.pitch[lang] ?? m.pitch.zh;
}
