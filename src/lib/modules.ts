import type { ViewKey } from '@/types/domain';
import type { Language } from '@/types/prefs';

/**
 * The feature catalog — what a user can have in their copy of CertAIn
 * (docs/ai-agent.md §C0 and §1 C0).
 *
 * A feature is either a view (MODULES: a tab above the workspace) or something
 * that is not a page of its own (EXTRAS: the timer, the match clock, …). Each
 * is ticked on or off in Settings → 功能, or by the assistant with the user's
 * consent (`list_modules` / `propose_setup` in agent/tools.ts). Every place
 * that offers something belonging to a feature asks here first: a feature that
 * is off is not on any menu. Off only hides — the data stays.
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
      zh: '打开即知今天做什么：按期限和每日投入排好，并显示照此进行与今天不做各会怎样；接下来几天可拖动调整。',
      en: 'Open it and know what to do: the day is laid out by dates and pace, with what comes of doing it and of not; drag to rearrange the days ahead.',
    },
    forWhom: '几乎所有人；尤其是同时推进几件事、不知道每天先做哪件的人。',
  },
  {
    key: 'checklist',
    labelKey: 'view.checklist',
    pitch: {
      zh: '可逐层展开的勾选清单：大任务下列出子任务，完成一项勾选一项。',
      en: 'A checklist that unfolds level by level: smaller tasks sit under larger ones, and each is ticked off when done.',
    },
    forWhom: '只需要一份简单清单的人。',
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
      zh: '按截止日期把任务放进月历，查看截止日期集中在哪几天。',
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
      zh: '把近几天要完成的任务放入栈中，查看剩余工作量和预计天数。',
      en: 'Put the tasks for the next few days on a stack, and see the work and the days left.',
    },
    forWhom: '按几天为一个阶段推进工作的人。',
  },
  {
    key: 'swimlane',
    labelKey: 'view.swimlane',
    pitch: {
      zh: '大目标的时间轴：每个目标一条，拖动即可规划起止日期。',
      en: 'A timeline of large goals, one lane each: drag a goal to plan when it starts and ends.',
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
      zh: '将一天按节次或小时划分，记录每个时段的安排，并查看其中实际投入的时间。',
      en: 'The day divided into periods or hours: note what each one is for, and see how much of it was actually spent working.',
    },
    forWhom: '需要自己安排作息、按时段工作或学习的人。',
  },
  {
    key: 'diary',
    labelKey: 'view.diary',
    pitch: {
      zh: '随时写下所想，可用密码加密；AI 从中整理人生编年史，并对照任务记录指出反复出现的问题。',
      en: 'Write down whatever comes to mind, under a password if you like; the AI makes a chronicle of it and, checked against your tasks, names the problems that keep coming back.',
    },
    forWhom: '想写日记、回顾经历的人。助手可以按用户说的写入，但读不到已有的日记；整理由此功能自己进行。',
  },
  {
    key: 'analytics',
    labelKey: 'view.analytics',
    pitch: {
      zh: '可自选的统计图表：时间分布、完成回顾、估时准确度、目标进度。',
      en: 'Configurable charts: time distribution, completed work, estimate accuracy and goal progress.',
    },
    forWhom: '习惯用数据回顾的人。',
  },
  {
    key: 'desk',
    labelKey: 'view.desk',
    pitch: {
      zh: '计划的全貌：各目标预计何时完成，哪些变化使日期提前或推迟。',
      en: 'The plan as a whole: when each goal is likely to be done, and what moved those days.',
    },
    forWhom: '想知道照现在的进度各目标哪天能完成、延期会影响什么的人。',
  },
  {
    key: 'agent',
    labelKey: 'view.agent',
    pitch: {
      zh: 'AI 助手的页面：倾听并整理用户说的事，拆任务、估时、排计划；另有每日外界简报、工作记录、对用户的了解和消息源。',
      en: 'The AI assistant breaks tasks down, estimates them and plans in conversation; no change takes effect without approval.',
    },
    forWhom: '所有人（始终开启）。',
  },
];

export const ALL_VIEWS: ViewKey[] = MODULES.map((m) => m.key);

/** What is not a page of its own. `game` is stored as `AppPrefs.gamification`
 *  (older than this catalog), the rest in `AppPrefs.extras`. */
export type ExtraKey = 'timer' | 'estimate' | 'pace' | 'journal' | 'preside' | 'game';
export type FeatureKey = ViewKey | ExtraKey;

export interface FeatureInfo extends Omit<ModuleInfo, 'key'> {
  key: FeatureKey;
  /** Useless without this one: switching it on brings the other along, and
   *  switching the other off takes this with it. */
  needs?: ExtraKey;
}

export const EXTRAS: (FeatureInfo & { key: ExtraKey })[] = [
  {
    key: 'timer',
    labelKey: 'feature.timer',
    pitch: {
      zh: '在任务旁开始计时，记录实际投入；统计中可查看每日投入与时间分布。',
      en: 'Start a timer beside any task to record the time spent; Analytics can then show daily hours and where time went.',
    },
    forWhom: '想知道时间花在哪里、用番茄钟或计时器工作的人。容易以时长衡量努力的人不要主动推荐。',
  },
  {
    key: 'estimate',
    labelKey: 'feature.estimate',
    needs: 'timer',
    pitch: {
      zh: '比较预估时长与实际用时，了解自己的估计偏差。',
      en: 'Compare estimated with actual time to learn how far your estimates tend to be off.',
    },
    forWhom: '希望计划更准确的人。',
  },
  {
    key: 'pace',
    labelKey: 'feature.pace',
    pitch: {
      zh: '设定作息时段，显示在今天页；统计中可查看工作与休息的进度和投入变化。',
      en: 'Set working and resting hours, shown on the Today page; Analytics compares work and rest with them.',
    },
    forWhom: '作息固定、想按节奏工作，或一坐很久、想知道何时该休息的人。',
  },
  {
    key: 'journal',
    labelKey: 'feature.journal',
    pitch: {
      zh: '在统计中按日期查看助手整理的每日回顾。',
      en: 'Read the daily reviews the assistant drafts, by date, in Analytics.',
    },
    forWhom: '想让助手每天总结做了什么、日后能翻看的人。自己写日记用 diary。',
  },
  {
    key: 'preside',
    labelKey: 'feature.preside',
    pitch: {
      zh: '每天安排几场由本人主持的活动，显示在今天页：走访公司官网、听访谈、听取前沿人物的动态、视察手上的工作，各附一个与目标有关、需要定下结论的问题。',
      en: 'A few engagements a day for you to preside over, shown on Today: visit a company site, hear an interview, take reports from people in the field, inspect your own work. Each comes with one question to settle that bears on a goal.',
    },
    forWhom: '长期觉得事情不由自己、提不起劲、日子没有分量的人：有场面要主持、有人汇报、有事等他拍板，才有干劲。从他的话里看出来就提议一次，只讲这项功能做什么，不点破他「缺乏力量感」；他不感兴趣就不再提。',
  },
  {
    key: 'game',
    labelKey: 'feature.game',
    needs: 'timer',
    pitch: {
      zh: '将每次专注视为一局，由本人评定胜负，累积为段位；课桌外的活动可作为单独的一局记录，不计时，告诉助手即可记入。采用《英雄联盟》的段位与对局时钟。',
      en: 'Each focus session is a game you mark as won or lost, and the results add up to a rank. Time away from the desk can be added as a game of its own, without a timer, by telling the assistant. Tiers and match clock follow League of Legends.',
    },
    forWhom: '喜欢竞技游戏、希望用胜负和段位激励自己的人。没有提到游戏就不要推荐。',
  },
];

export const ALL_EXTRAS: ExtraKey[] = EXTRAS.map((x) => x.key);
/** Off for everyone until asked for, however long they have been here. */
export const ASKED_FOR: ReadonlySet<ExtraKey> = new Set<ExtraKey>(['preside', 'game']);
/** The catalog as Settings lays it out: by the question a page answers
 *  (docs/views/principles.md) — what to do and where it leads, how the tasks hang
 *  together, what happened, and what to learn from it. */
export const FEATURE_GROUPS: { labelKey: string; keys: FeatureKey[] }[] = [
  { labelKey: 'features.group.ahead', keys: ['today', 'desk'] },
  { labelKey: 'features.group.plan', keys: ['table', 'graph', 'checklist', 'kanban', 'calendar', 'swimlane', 'stack'] },
  { labelKey: 'features.group.time', keys: ['timer', 'timeBlocks', 'timeline', 'schedule', 'pace', 'diary'] },
  { labelKey: 'features.group.review', keys: ['analytics', 'estimate', 'journal'] },
  { labelKey: 'features.group.personal', keys: ['preside', 'game'] },
];

const FEATURES = new Map<FeatureKey, FeatureInfo>([
  ...MODULES.map((m) => [m.key, m] as const),
  ...EXTRAS.map((x) => [x.key, x] as const),
]);
export const featureInfo = (k: FeatureKey): FeatureInfo => FEATURES.get(k)!;
export const isFeatureKey = (k: unknown): k is FeatureKey => typeof k === 'string' && FEATURES.has(k as FeatureKey);
export const FEATURE_KEYS: FeatureKey[] = FEATURE_GROUPS.flatMap((g) => g.keys);

/** Where the switches are kept. */
export interface FeatureState {
  modules: { views: ViewKey[] };
  extras: ExtraKey[];
  gamification: boolean;
}
export function featuresOf(p: FeatureState): Set<FeatureKey> {
  return new Set<FeatureKey>([...p.modules.views, ...p.extras, ...(p.gamification ? (['game'] as const) : [])]);
}
export const featureOn = (p: FeatureState, k: FeatureKey): boolean => featuresOf(p).has(k);

/** The same preferences with some features switched on and off. What a feature
 *  needs comes with it; what cannot work without one leaves with it. */
export function switchFeatures(p: FeatureState, add: readonly FeatureKey[], remove: readonly FeatureKey[] = []): FeatureState {
  const on = featuresOf(p);
  for (const k of remove) {
    if (ALWAYS_ON.has(k as ViewKey)) continue;
    on.delete(k);
    for (const [other, f] of FEATURES) if (f.needs === k) on.delete(other);
  }
  for (const k of add) {
    on.add(k);
    const needs = featureInfo(k).needs;
    if (needs) on.add(needs);
  }
  return {
    modules: { views: normaliseViews([...on]) },
    extras: ALL_EXTRAS.filter((k) => k !== 'game' && on.has(k)),
    gamification: on.has('game'),
  };
}
export const normaliseExtras = (list: readonly unknown[]): ExtraKey[] =>
  ALL_EXTRAS.filter((k) => k !== 'game' && list.includes(k));

/** Modules that can't be switched off: the assistant is the way in. */
export const ALWAYS_ON: ReadonlySet<ViewKey> = new Set<ViewKey>(['agent']);

/** What is there the first time the app opens (docs/users.md §3): enough to
 *  start working at once, few enough to take in at a glance. */
export const BASIC_VIEWS: ViewKey[] = ['today', 'table', 'graph', 'desk', 'agent'];
/** What stays in the bar for someone who has had every page since before pages
 *  could be chosen, and so never chose. The other pages are for particular
 *  needs: kept in the app, a click away, and out of sight until asked for. */
export const EVERYDAY_VIEWS: ViewKey[] = ['today', 'table', 'graph', 'timeBlocks', 'diary', 'analytics', 'desk', 'agent'];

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
export function describeModules(enabled: Iterable<FeatureKey>, label: (key: string) => string): string {
  const on = new Set(enabled);
  return FEATURE_GROUPS.map((g) =>
    [
      `## ${label(g.labelKey)}`,
      ...g.keys.map((k) => {
        const f = featureInfo(k);
        const needs = f.needs ? `（需要 ${f.needs}）` : '';
        return `- ${k}（${label(f.labelKey)}）${on.has(k) ? '【已开启】' : ''}${needs}：${f.pitch.zh} 适合：${f.forWhom}`;
      }),
    ].join('\n'),
  ).join('\n');
}

/** What is on and off right now, for the system prompt: told, not left to a
 *  tool call, because the model otherwise states it from imagination. */
export function featureNote(enabled: Iterable<FeatureKey>, label: (key: string) => string): string {
  const on = new Set(enabled);
  const all = FEATURE_GROUPS.flatMap((g) => g.keys);
  const name = (k: FeatureKey) => label(featureInfo(k).labelKey);
  const off = all.filter((k) => !on.has(k));
  return [
    '=== 功能开关（此刻的真实状态，以此为准）===',
    `已开启：${all.filter((k) => on.has(k)).map(name).join('、') || '（无）'}`,
    ...(off.length ? ['未开启，用户现在看不到；需要时用 propose_setup 提议：', ...off.map((k) => `- ${name(k)}（key: ${k}）：${featureInfo(k).pitch.zh} 适合：${featureInfo(k).forWhom}`)] : []),
  ].join('\n');
}

/** A module's one-line pitch in the interface language. */
export function modulePitch(m: Pick<ModuleInfo, 'pitch'>, lang: Language): string {
  return m.pitch[lang] ?? m.pitch.zh;
}
