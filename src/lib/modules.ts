import type { ViewKey } from '@/types/domain';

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
 */

export interface ModuleInfo {
  key: ViewKey;
  /** i18n key of the sidebar label. */
  labelKey: string;
  /** What it gives you, one sentence. */
  pitch: string;
  /** Who tends to want it. */
  forWhom: string;
}

/** Catalog order — the sidebar's order until the user drags it (`AppPrefs.sidebarOrder`). */
export const MODULES: ModuleInfo[] = [
  {
    key: 'checklist',
    labelKey: 'view.checklist',
    pitch: '一张可以层层展开的勾选清单：大事下面挂着小事，做完一件勾一件。',
    forWhom: '不想学软件、只想知道"今天该做什么、做完了没有"的人；粗线条的人的首选。',
  },
  {
    key: 'table',
    labelKey: 'view.table',
    pitch: '所有任务一张表：状态、估时、截止、父子关系一目了然，可排序筛选。',
    forWhom: '习惯 Excel / Notion 数据库、喜欢一眼扫全部的人。',
  },
  {
    key: 'calendar',
    labelKey: 'view.calendar',
    pitch: '按截止日期把任务放进月历，看哪天扎堆。',
    forWhom: '有很多 deadline（作业、考试、面试）要盯的人。',
  },
  {
    key: 'kanban',
    labelKey: 'view.kanban',
    pitch: '待办 / 进行中 / 完成三列看板，拖卡片换状态。',
    forWhom: '同时推进好几件事、想看清"手上在做什么"的人。',
  },
  {
    key: 'graph',
    labelKey: 'view.graph',
    pitch: '自由画布：大任务套小任务，箭头连出先后，把一件复杂的事的结构画出来。',
    forWhom: '喜欢画思维导图、想看清"做成 X 还缺哪些、先做哪个"的人。',
  },
  {
    key: 'stack',
    labelKey: 'view.stack',
    pitch: '挑几件事"背上"作为接下来几天的一程，看着它们一件件被清掉。',
    forWhom: '总觉得每天做不成什么、需要几天一个小里程碑来获得成就感的人。',
  },
  {
    key: 'swimlane',
    labelKey: 'view.swimlane',
    pitch: '只放大目标的时间轴：每个目标一条，拖动就是规划，还告诉你今天推进了几分之一件大事。',
    forWhom: '有几个月级别的大目标（学一门技术、做一个项目、备考）的人。',
  },
  {
    key: 'timeline',
    labelKey: 'view.timeline',
    pitch: '计时记录按时间铺开，看一天的时间都花在哪个任务上。',
    forWhom: '会给任务计时、想复盘时间去向的人。',
  },
  {
    key: 'timeBlocks',
    labelKey: 'view.timeBlocks',
    pitch: '日历格子里的计时块和连续专注时段，看一周的投入节奏。',
    forWhom: '用番茄钟 / 计时器工作、在意专注时长的人。',
  },
  {
    key: 'schedule',
    labelKey: 'view.schedule',
    pitch: '像学校课表一样的作息表，每一节写下自己做了什么，看每一节利用了多少。',
    forWhom: '想给自己定作息、按"节"安排一天的学生。',
  },
  {
    key: 'analytics',
    labelKey: 'view.analytics',
    pitch: '可自选的统计图表：时间分布、完成回顾、估时准不准、目标进度。',
    forWhom: '喜欢看数据复盘、想知道自己是不是在进步的人。',
  },
  {
    key: 'agent',
    labelKey: 'view.agent',
    pitch: 'AI 助手：聊天拆任务、估时、排计划，所有改动经你同意才生效。',
    forWhom: '所有人（一直开着，关不掉）。',
  },
];

export const ALL_VIEWS: ViewKey[] = MODULES.map((m) => m.key);

/** Modules that can't be switched off: the assistant is the way in. */
export const ALWAYS_ON: ReadonlySet<ViewKey> = new Set<ViewKey>(['agent']);

/** What a user who skips the first conversation gets: the simplest channels. */
export const BASIC_VIEWS: ViewKey[] = ['checklist', 'table', 'calendar', 'agent'];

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
    (m) => `- ${m.key}（${label(m.labelKey)}）${on.has(m.key) ? '【已开启】' : ''}：${m.pitch} 适合：${m.forWhom}`,
  ).join('\n');
}
