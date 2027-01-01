import { dateLocked, saidByUser, typeLocks } from '@/lib/lockedDates';
import { learn } from './learn';
import { MEMORY_SECTIONS, factsOf, getMemory } from './memory';
import { PRINCIPLES, type Principle, type Rule, ASPECTS, isAspect } from './rules';
import { addDays, startOfDay } from 'date-fns';
import { fromDayKey, localDateString, toDayKey } from '@/lib/calendarDays';
import type {
  JournalEntry,
  JournalPeriod,
  ScheduleLog,
  StackEvent,
  Task,
  TaskStatus,
  TaskStatusOption,
  TaskTypeOption,
  TimeBlock,
} from '@/types/domain';
import { isOutOfPlay, isTerminalStatus } from '@/types/domain';
import { isGoalTask, rollupSum, type TaskTreeIndex } from '@/lib/taskTree';
import type { ToolCall, ToolDef } from '@/lib/ai/provider';
import { makeRefTitleResolver, type ChangeOp, type SetupOp } from './changeset';
import { fetchUrl, webSearch } from './webTools';
import { addNote, closeNote, dropNote, editNote, noteLine, theNotes, type NotePatch } from './notebook';
import { follow, loadSources, sourcesNote, theSources, unfollow } from './sources';
import { FEATURE_KEYS, describeModules, featureInfo, isFeatureKey, type FeatureKey } from '@/lib/modules';
import { canLink, linkedAt, loadLinked, lookInFolder, noteHow, noteWhat, readLinkedByName } from './linked';
import { setRhythm } from './rhythm';
import { RECORD_TOOLS, isRecordTool, runRecordTool } from './recordTools';
import { outlook, roomToSpare } from '@/lib/blueprint';
import { hasAim, loadProjects, projectNames, projectOf, setProjectAim, tidyProject } from '@/lib/projects';
import { computeDayDigest, computeMorningBrief, goalOf, type DayDigest } from '@/lib/daily';
import { LONG_PICK_MIN, MAX_PICKS, carriedOver, dayResult, isPicked, picksOf, planDayOf } from '@/lib/today';
import { planCascade } from '@/lib/cascade';
import { statusName, subtreeIds, tally, tallyText } from './taskStats';
import {
  MIN_SAMPLES_FOR_RANGE,
  buildEstimationProfile,
  computeAccelerationByType,
  estimateRange,
  personalBuffer,
  ratioQuantiles,
  type EstimationProfile,
  type RatioQuantiles,
} from '@/lib/estimateStats';
import { formatCalibration, formatSpread, formatTypeAcceleration } from './estimateText';
import {
  DEFAULT_VERSION_GAP_MS,
  computeStackWeight,
  currentLeg,
  deriveLegs,
  expandStackMembers,
  projectDays,
} from '@/lib/stack';
import { HABITS, type HabitKey } from '@/lib/habits';
import type { ScheduleSlot } from '@/lib/schedule';
import { minutesToHHMM, slotWindowMs } from '@/lib/schedule';

/** Most lines `list_tasks` prints. */
const LIST_LINES = 300;
const STATUSES: TaskStatus[] = ['todo', 'doing', 'onhold', 'done', 'dropped'];
const PERIODS: JournalPeriod[] = ['morning', 'afternoon', 'evening'];
const DAY_MS = 86_400_000;

/** Knobs the daily numbers use — all the user's, from Settings. */
export interface ToolTuning {
  /** Hours of work a day holds (`dayCapacity`): the number every page uses. */
  dailyHours: number;
  /** Stand-in estimate for a task with none. */
  fallbackEstimateMin: number;
  /** Stack scope changes this close together are one version. */
  versionGapMs: number;
  /** Days "recent pace" averages over (`AppPrefs.daily`). */
  paceDays: number;
  /** Short days in a row before a goal counts as falling behind. */
  deviationDays: number;
  /** The hour a new day begins (`AppPrefs.dayStartHour`). */
  dayStartHour: number;
}

export const DEFAULT_TOOL_TUNING: ToolTuning = {
  dailyHours: 7,
  fallbackEstimateMin: 60,
  versionGapMs: DEFAULT_VERSION_GAP_MS,
  paceDays: 7,
  deviationDays: 3,
  dayStartHour: 5,
};

/** Mutable per-run context the tools read from and write proposals into. */
const OPENED = '错误：本轮已打开过用户自己的文件，不能再上网，以免其中的内容外传。先据现有信息回答；还需要查的，告诉用户，下一轮先查再看文件';

export interface ToolContext {
  tasks: Task[];
  index: TaskTreeIndex;
  typeOptions: TaskTypeOption[];
  /** The user's statuses, for the names they gave them. */
  statusOptions: TaskStatusOption[];
  /** Time blocks — powers `get_today_blocks` for the daily reflection. */
  blocks: TimeBlock[];
  /** taskId → task, built once per run (tools look up titles a lot). */
  byId: Map<string, Task>;
  /** taskId → that task's OWN estimate (absent when unset). Feeds
   *  `totalEstimateMin`, which rolls a subtree up for the model. */
  ownEstimate: Map<string, number>;
  /** Accumulated proposed changes (write tools push here; nothing is applied). */
  ops: ChangeOp[];
  /** Monotonic temp-id source for created tasks within this run. */
  tempCounter: { n: number };
  /** The features the user has on right now — `list_modules` marks them. */
  modules: FeatureKey[];
  /** The user's own requirements, numbered as in this run's prompt. */
  rules: Rule[];
  /** Sidebar label of a module, in the user's language. */
  moduleLabel: (labelKey: string) => string;
  /** The stack's event stream (任务栈, docs/views/stack.md). */
  stackEvents: StackEvent[];
  tuning: ToolTuning;
  /** The user's periods (课表视图) and how to name one. */
  scheduleSlots: ScheduleSlot[];
  slotLabel: (slot: ScheduleSlot) => string;
  /** The user's own schedule notes in [from, to) — the store by default. */
  loadScheduleLogs: (from: number, to: number) => Promise<ScheduleLog[]>;
  /** Journal entries — the store by default. */
  loadJournals: () => Promise<JournalEntry[]>;
  now: () => number;
  /** One-tap answers offered at the end of this turn (`suggest_replies`). */
  replies: string[];
  /** How often it has written to its own notebook or memory this turn: done at
   *  once, so there is no proposal to show for it. */
  wrote: number;
  /** One of the user's own files has been read in this run: from here on it
   *  does not go online, so nothing in a file can send the rest anywhere. */
  opened: boolean;
  /** What the user wrote in this conversation: a locked date may be changed
   *  only on words found here (lib/lockedDates.ts). */
  said: readonly string[];
  /** The task whose date the user asked to have moved, by a button. */
  dateAsked?: string;
  /** Told of every call before it runs, so the chat can show it. */
  onTool?: (name: string, args: Record<string, unknown>) => void;
  /** The service's own search, where it has one; otherwise webTools.ts. */
  search?: (query: string) => Promise<string>;
  /** Told when a web search has come back with results. */
  onFound?: (found: string) => void;
  /** Which addresses may be opened; without it, any public one. */
  mayOpen?: (url: string) => boolean;
  /** A page has been read. */
  onPage?: (url: string, text: string) => void;
  /** Only for tests: in place of the web. */
  readPage?: (url: string) => Promise<string>;
  /** Computed once per run on first use. */
  memo: { profile?: EstimationProfile; quantiles?: RatioQuantiles; ownSpentMin?: Map<string, number> };
}

/** A locked date (Mission, by default) moves only on the user's own words. */
const mayMoveDate = (ctx: ToolContext, t: Task, quote: unknown): boolean =>
  !dateLocked(t) || ctx.dateAsked === t.id || saidByUser(quote, ctx.said);
const LOCKED = (title: string) =>
  `错误：「${title}」的截止日期由外界规定，不能调整。只有用户在对话中明确要求改这个日期时才可以改，此时用 userSaid 逐字引用他要求改期的那句话。否则改为减少内容、提前开始或挪开其他任务。`;

export function createToolContext(init: {
  tasks: Task[];
  index: TaskTreeIndex;
  typeOptions: TaskTypeOption[];
  statusOptions?: TaskStatusOption[];
  blocks?: TimeBlock[];
  modules?: FeatureKey[];
  moduleLabel?: (labelKey: string) => string;
  rules?: Rule[];
  stackEvents?: StackEvent[];
  tuning?: Partial<ToolTuning>;
  scheduleSlots?: ScheduleSlot[];
  slotLabel?: (slot: ScheduleSlot) => string;
  loadScheduleLogs?: (from: number, to: number) => Promise<ScheduleLog[]>;
  loadJournals?: () => Promise<JournalEntry[]>;
  now?: () => number;
  said?: readonly string[];
  dateAsked?: string;
}): ToolContext {
  const ownEstimate = new Map<string, number>();
  for (const t of init.tasks) {
    if (t.estimateMinutes !== undefined) ownEstimate.set(t.id, t.estimateMinutes);
  }
  return {
    tasks: init.tasks,
    index: init.index,
    typeOptions: init.typeOptions,
    statusOptions: init.statusOptions ?? [],
    blocks: init.blocks ?? [],
    byId: new Map(init.tasks.map((t) => [t.id, t] as const)),
    ownEstimate,
    ops: [],
    tempCounter: { n: 0 },
    modules: init.modules ?? [],
    rules: init.rules ?? [],
    moduleLabel: init.moduleLabel ?? ((k) => k),
    stackEvents: init.stackEvents ?? [],
    tuning: { ...DEFAULT_TOOL_TUNING, ...(init.tuning ?? {}) },
    scheduleSlots: init.scheduleSlots ?? [],
    slotLabel: init.slotLabel ?? ((s) => s.label ?? s.id),
    loadScheduleLogs:
      init.loadScheduleLogs ??
      (async (from, to) => (await import('@/db')).store.listScheduleLogs({ from, to })),
    loadJournals: init.loadJournals ?? (async () => (await import('@/db')).store.listJournals()),
    now: init.now ?? (() => Date.now()),
    replies: [],
    wrote: 0,
    opened: false,
    said: init.said ?? [],
    dateAsked: init.dateAsked,
    memo: {},
  };
}

/** Own minutes tracked per task, all time. */
function ownSpentMin(ctx: ToolContext): Map<string, number> {
  if (ctx.memo.ownSpentMin) return ctx.memo.ownSpentMin;
  const now = ctx.now();
  const out = new Map<string, number>();
  for (const b of ctx.blocks) {
    const end = b.endedAt ?? now;
    if (end > b.startedAt) out.set(b.taskId, (out.get(b.taskId) ?? 0) + (end - b.startedAt) / 60_000);
  }
  ctx.memo.ownSpentMin = out;
  return out;
}

function profileOf(ctx: ToolContext): EstimationProfile {
  if (ctx.memo.profile) return ctx.memo.profile;
  const ms = new Map([...ownSpentMin(ctx)].map(([k, v]) => [k, v * 60_000] as const));
  ctx.memo.profile = buildEstimationProfile({ allTasks: ctx.tasks, index: ctx.index, ownElapsedByTaskId: ms });
  return ctx.memo.profile;
}

/** How the user's actual time spreads around their estimates (P50 / P90). */
export function quantilesOf(ctx: ToolContext): RatioQuantiles {
  if (!ctx.memo.quantiles) ctx.memo.quantiles = ratioQuantiles(profileOf(ctx).samples);
  return ctx.memo.quantiles;
}

/** Everything on the stack right now: members and what's under them. */
function onStackIds(ctx: ToolContext): Set<string> {
  const members = ctx.tasks.filter((t) => t.stackedAt !== undefined).map((t) => t.id);
  return expandStackMembers(members, ctx.index);
}

export function digestOf(ctx: ToolContext, day?: number): DayDigest {
  return computeDayDigest({
    tasks: ctx.tasks,
    index: ctx.index,
    blocks: ctx.blocks,
    now: ctx.now(),
    day,
    paceDays: ctx.tuning.paceDays,
    deviationDays: ctx.tuning.deviationDays,
    dailyHours: ctx.tuning.dailyHours,
    buffer: personalBuffer(quantilesOf(ctx)),
  });
}

/** The day argument most tools take: "2026-10-20", "today", "yesterday", or empty = today. */
function parseDay(raw: unknown, now: number): number | null {
  if (raw === undefined || raw === null || raw === '' || raw === 'today' || raw === '今天') return startOfDay(now).getTime();
  if (raw === 'yesterday' || raw === '昨天') return addDays(startOfDay(now), -1).getTime();
  if (typeof raw !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
  if (!m) return null;
  return new Date(+m[1]!, +m[2]! - 1, +m[3]!).getTime();
}

const r0 = (n: number) => Math.round(n);

/** The stack as the assistant reads it: the leg running now (or the last one). */
function describeStack(ctx: ToolContext, version?: string) {
  const legs = deriveLegs(ctx.stackEvents, ctx.tuning.versionGapMs);
  const wanted = version ? legs.find((l) => l.version === version || l.versions.some((v) => v.version === version)) : undefined;
  if (version && !wanted) return { running: false, note: `没有版本号为 ${version} 的阶段。有：${legs.map((l) => l.version).join('、') || '（无）'}` };
  const leg = wanted ?? currentLeg(legs) ?? legs[legs.length - 1];
  if (!leg) return { running: false, note: '用户还没用过任务栈（stack）。' };
  const running = leg.closedAt === undefined;
  const spent = ownSpentMin(ctx);
  const estimateOf = (id: string) => rollupSum(id, ctx.ownEstimate, ctx.index) || undefined;
  const spentOf = (id: string) => rollupSum(id, spent, ctx.index);
  const cleared = new Set(leg.clearedIds);
  const members = leg.memberIds.filter((id) => ctx.byId.has(id));
  const w = computeStackWeight(members, estimateOf, spentOf, ctx.tuning.fallbackEstimateMin, (id) => cleared.has(id));
  // Today's pace on the stack — "at today's speed, N more days".
  const day = startOfDay(ctx.now()).getTime();
  const under = expandStackMembers(members, ctx.index);
  let todayMin = 0;
  for (const b of ctx.blocks) {
    if (!under.has(b.taskId)) continue;
    const s = Math.max(b.startedAt, day);
    const e = Math.min(b.endedAt ?? ctx.now(), ctx.now());
    if (e > s) todayMin += (e - s) / 60_000;
  }
  return {
    running,
    version: leg.version,
    name: leg.name ?? null,
    startedAt: localDateString(leg.startedAt),
    closedAt: leg.closedAt ? localDateString(leg.closedAt) : null,
    daysOpen: Math.round(((leg.closedAt ?? ctx.now()) - leg.startedAt) / DAY_MS * 10) / 10,
    members: members.map((id) => {
      const t = ctx.byId.get(id)!;
      return {
        id,
        title: t.title,
        status: t.status,
        cleared: cleared.has(id),
        estimateMin: estimateOf(id) ?? null,
        spentMin: r0(spentOf(id)),
        goal: ctx.byId.get(goalOf(id, ctx.index))?.title,
      };
    }),
    versions: leg.versions.map((v) => ({ version: v.version, at: localDateString(v.at), members: v.memberIds.length })),
    droppedUnfinished: leg.droppedIds.map((id) => ctx.byId.get(id)?.title ?? id),
    totalMin: r0(w.totalMin),
    remainingMin: r0(w.remainingMin),
    unestimated: w.imputedIds.map((id) => ctx.byId.get(id)?.title ?? id),
    projectedDaysAtDailyHours: Math.round(projectDays(w.remainingMin, ctx.tuning.dailyHours) * 10) / 10,
    dailyHours: ctx.tuning.dailyHours,
    todayMinOnStack: r0(todayMin),
    projectedDaysAtTodaysPace: todayMin > 0 ? Math.round((w.remainingMin / todayMin) * 10) / 10 : null,
    note: running
      ? '任务栈规则：完成不出栈、天数是从重量算出来的预告、只有用户手动「结束阶段」才结束一个阶段——绝不替用户结束阶段或催促。'
      : '最近的阶段已结束，眼下没有进行中的阶段。',
  };
}

/** A day's picks in the Today view, as the assistant reads them. */
function picksJson(ctx: ToolContext, day: number) {
  const r = dayResult(ctx.tasks, day, ctx.tuning.dayStartHour);
  return {
    items: r.picks.map((t) => ({ id: t.id, title: t.title, status: t.status, doneWhen: t.doneWhen ?? null })),
    done: r.done,
    total: r.total,
    allDone: r.complete,
  };
}

/** A goal's day as plain JSON for the model. */
function goalJson(ctx: ToolContext, g: DayDigest['goals'][number]) {
  return {
    goalId: g.goalId,
    title: g.title,
    deadline: g.deadline ? localDateString(g.deadline) : null,
    estimateMin: r0(g.estimateMin),
    progressMin: r0(g.doneMin),
    progressPct: g.estimateMin > 0 ? Math.round((g.doneMin / g.estimateMin) * 100) : null,
    remainingMin: r0(g.remainingMin),
    todayMin: r0(g.todayMin),
    daysLeft: g.daysLeft ?? null,
    neededPerDayMin: g.neededPerDayMin !== undefined ? r0(g.neededPerDayMin) : null,
    recentPerDayMin: r0(g.recentPerDayMin),
    shortDaysInARow: g.shortDays,
    state: g.state,
    suggestedDeadline: g.suggestedDeadline ? localDateString(g.suggestedDeadline) : null,
    suggestedFromPerDayMin: g.suggestedPerDayMin !== undefined ? r0(g.suggestedPerDayMin) : null,
    feasibility: ctx.byId.get(g.goalId)?.goalFeasibility?.verdict ?? 'unknown',
  };
}

/** The shared `why` argument every write tool takes (X2). */
const USER_SAID = {
  type: 'string',
  description: '仅当任务的截止日期由外界规定（如 Mission）时需要：逐字引用用户在对话中明确要求改这个日期的那句话。用户没有说过就不要改。',
} as const;
const WHY = {
  type: 'string',
  description: '一句话：为什么提这个改动（用户在审批卡上会看到，帮他对上你的思路）。',
} as const;

/**
 * A task's own estimate plus every descendant's — **the app's job, not the
 * model's**. Handing this to the agent is what lets the estimating rule be
 * "estimate only the piece in front of you": it never has to add a subtree up,
 * and it never has to keep a parent's number in sync with its children.
 */
export function totalEstimateMin(ctx: ToolContext, taskId: string): number {
  return rollupSum(taskId, ctx.ownEstimate, ctx.index);
}

/** How a task is named, for every prompt that may name one. */
export const TITLE_RULE =
  '短，中文约 12 个字以内，读一眼就懂，让人觉得这是一段时间内做得完的一件事，做完会松一口气。从用户的角度说他要了结的是什么，用他自己的说法，如「赶上第一周的进度」「补完落下的习题」「交掉操作系统报告」。最好带时间感：哪一周、哪一次、到哪个节点为止。工作量、期限、做到什么程度由估时、日期、doneWhen 表达，不写进标题；不用编号、冒号、括号补充说明，不把几个动作连成一句（反例：「第2章：读完并手推收敛性证明」）。';
/** Wide characters count one, others about half. */
const titleWidth = (s: string) => [...s].reduce((n, c) => n + (c.charCodeAt(0) > 0x2e80 ? 1 : 0.45), 0);
const LONG_TITLE = 18;

/** Static schemas advertised to the model. Read tools answer immediately;
 *  write tools only *queue* a proposal for the user to review. */
export const TOOL_DEFS: ToolDef[] = [
  {
    name: 'list_tasks',
    description:
      '列出当前所有任务（精简：id/标题/状态/类型/估时/父任务），按父子层级缩进。估时有两个数：`估Nm` = 叶子任务自己的估时；有子任务的写成 `自估Nm·合计Mm`——**合计是 app 替你加好的（自己 + 全部子孙），不用你算**。整棵都已完成/放弃的子树默认折叠成一行（标明折叠了几个子任务）；需要看里面时传 rootId 只列那一棵，或 expandDone=true 全部展开。带「⭐目标」的是含子任务的顶层任务，其余顶层任务是独立任务，属正常情况。第一行的各状态数量由 app 统计，始终准确；任务很多时下层会收起并注明数量，**不要自己数行数**。先用它了解现状再做改动。',
    parameters: {
      type: 'object',
      properties: {
        rootId: { type: 'string', description: '只列这个任务及其子孙（可空=列全部）' },
        expandDone: { type: 'boolean', description: 'true = 已完成的子树也逐个展开（默认折叠）' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_task_stats',
    description:
      '任务数量统计，由 app 对全库准确计数（与列表是否截断无关）：各状态数量、未完成数、过期未完成、7 天内到期、没估时、按⭐目标和按类型的分布。凡是「有几个 / 还剩多少 / 完成了几成」的问题都用它（或 list_tasks 第一行的数字），**绝不自己数**。默认只算当前任务，已归档的单独给出。',
    parameters: {
      type: 'object',
      properties: {
        rootId: { type: 'string', description: '只统计这个任务及其子孙（可空=全部）' },
        typeLabel: { type: 'string', description: '只统计这个类型（可空）' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'search_tasks',
    description: '按标题关键字搜索任务。total 是匹配总数；items 最多 50 条，未完成的在前。',
    parameters: {
      type: 'object',
      properties: { query: { type: 'string', description: '关键字' } },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_task',
    description: '查看某个任务的详情及其邻域（父任务、子任务、前置、后续）——估时前务必看一圈相关任务。',
    parameters: {
      type: 'object',
      properties: { taskId: { type: 'string' } },
      required: ['taskId'],
      additionalProperties: false,
    },
  },
  {
    name: 'create_task',
    description:
      '提议新建一个任务。返回它的 tempId，可作为后续 create_task 的 parentRef 或 link_* 的引用，从而一次性搭出任务树。几小时内能做完的一件事就建一个独立任务，不需要父任务；确实需要多步的项目才先建统领性父任务，再把各步骤用 parentRef 挂为子任务。不要用名字前缀（如「【X】」）假装分组。注意：这只是提议，需用户采纳后才真正创建。',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: TITLE_RULE },
        doneWhen: {
          type: 'string',
          description: '完成标准：做到什么就算完，一句话、能检查（如「习题全部做完并核对答案」）。凡是真正要动手做的任务都填；纯统领的父任务可空。',
        },
        project: { type: 'string', description: '长期项目的名称（一个产品、一个仓库、一份持续更新的作品），与目标无关，子任务自动沿用。只在任务确实属于某个长期项目时填，写法与已有项目一致；不确定就不填。' },
        status: { type: 'string', enum: STATUSES },
        type: { type: 'string', description: '类型标签（见系统提示里的可用类型），可空' },
        estimateMinutes: {
          type: 'number',
          description:
            '估时（分钟），可空。**只填这个任务自己那部分活**——有子任务的话，子任务的时间由 app 自动累加，别加进来。一个纯粹的统领父任务（自己没活，全靠子任务完成）就留空。',
        },
        deadlineIso: {
          type: 'string',
          description: '必填。截止时间，ISO 8601（如 2026-06-15 或 2026-06-15T09:00）。外界没有定日期的，由你按先后和他的速度定一个，并加 flexible=true。',
        },
        flexible: {
          type: 'boolean',
          description: '截止日期是你安排出来的、外界并没有规定时为 true：没做完时 app 会自动顺延。用户说的日期、交作业、考试、别人等着要的，一律不填。',
        },
        parentRef: {
          type: 'string',
          description:
            '父任务的 id 或另一个 create_task 返回的 tempId，可空：独立任务不填。确实属于某个已有目标或本次新建的项目时才填，不要为了归类而新建父任务。',
        },
        description: { type: 'string' },
        ref: {
          type: 'string',
          description:
            '可选：你给这个新任务起的短名字（英文/数字/下划线，如 lg、lg_basics），会直接成为它的 tempId。同一步里后面的 create_task 的 parentRef、link_* 的引用都可以直接写这个名字——**不用等这一步返回，就能在一步里发完整棵树**。不填则由 app 分配 tmp_N。',
        },
        why: WHY,
      },
      required: ['title', 'deadlineIso'],
      additionalProperties: false,
    },
  },
  {
    name: 'set_project',
    description: '写明一个长期项目最终要达到的结果，立即生效。项目不是任务：它的各个阶段才建成任务，并填同名的 project。',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: '与任务上的 project 一致' },
        aim: { type: 'string', description: '最终的结果，可检验，如「月活跃用户过万」；空字符串为删除' },
        byIso: { type: 'string', description: '希望哪天前达到，可空' },
      },
      required: ['name', 'aim'],
      additionalProperties: false,
    },
  },
  {
    name: 'outline_plan',
    description:
      '一次要建八件以上任务时，先把打算怎么拆写成缩进大纲（父任务 + 有序子任务 + 估时 + 依赖），它会回一份自检清单，照着修订后再用 create_task / link_* 落成。任务不多时不必用。',
    parameters: {
      type: 'object',
      properties: {
        outline: {
          type: 'string',
          description:
            '缩进大纲：第一行是统领父任务，下面缩进列出各子任务（**估时标在子任务上**，父任务自己没活就不标——合计由 app 自动算），如「通过机器学习期末考试\\n  - 做完近三年真题 (估240m, 完成标准：全部作答并核对答案)\\n  - 重做错题 (估120m, 在真题之后)」',
        },
      },
      required: ['outline'],
      additionalProperties: false,
    },
  },
  {
    name: 'link_subtask',
    description: '提议把一个任务设为另一个任务的子任务（contains 关系）。',
    parameters: {
      type: 'object',
      properties: {
        parentRef: { type: 'string', description: '父任务 id 或 tempId' },
        childRef: { type: 'string', description: '子任务 id 或 tempId' },
        why: WHY,
      },
      required: ['parentRef', 'childRef'],
      additionalProperties: false,
    },
  },
  {
    name: 'link_precedes',
    description: '提议建立前置依赖：fromRef 必须先于 toRef 完成（precedes 关系）。',
    parameters: {
      type: 'object',
      properties: {
        fromRef: { type: 'string', description: '前置任务 id 或 tempId' },
        toRef: { type: 'string', description: '后续任务 id 或 tempId' },
        why: WHY,
      },
      required: ['fromRef', 'toRef'],
      additionalProperties: false,
    },
  },
  {
    name: 'update_task',
    description:
      '提议修改一个已存在任务的字段（标题/状态/类型/估时/截止/描述/可行性）。仅传需要改的字段。注意：如果只是想往任务里加进度清单（轻量步骤的 checkbox），请用 update_progress 而不是 description，避免覆盖用户笔记的其它部分。对「⭐目标」（有子任务的顶层任务）评估或调整 deadline 后，**必须**同回合用 feasibilityVerdict + feasibilityNote 给出/更新可行性判断——目标不能停留在 unknown。',
    parameters: {
      type: 'object',
      properties: {
        taskId: { type: 'string' },
        title: { type: 'string' },
        doneWhen: {
          type: 'string',
          description: '完成标准，同 create_task',
        },
        project: { type: 'string', description: '所属长期项目，同 create_task；传空字符串清除' },
        status: { type: 'string', enum: STATUSES },
        type: { type: 'string' },
        estimateMinutes: {
          type: 'number',
          description:
            '估时（分钟），只填这个任务自己那部分活。**不要**为了让父任务的数字对上子任务之和而改它，合计由 app 加好（get_task 的 estimateTotalMin）。',
        },
        deadlineIso: {
          type: 'string',
          description:
            '新截止时间，ISO 8601（如 2026-06-15 或 2026-06-15T09:00）。传 "clear" 或空字符串清除截止。对目标任务而言这就是目标日期。',
        },
        description: { type: 'string' },
        feasibilityVerdict: {
          type: 'string',
          enum: ['ok', 'tight', 'overdue'],
          description:
            '目标的可行性判断（仅对无父任务的顶层目标有意义）：ok=节奏正常 / tight=偏紧 / overdue=按现在的节奏会超期。判断方法见规则 3。',
        },
        feasibilityNote: {
          type: 'string',
          description: '一句话解释 verdict 的依据（剩余估时 vs 剩余天数）',
        },
        planStartIso: {
          type: 'string',
          description:
            '可选：用户打算「认真着手」的日期（目标泳道里这条的左缘），ISO 8601 日期。只在用户说了什么时候开始、或你在排目标时间轴时用。',
        },
        userSaid: USER_SAID,
        why: WHY,
      },
      required: ['taskId'],
      additionalProperties: false,
    },
  },
  {
    name: 'update_progress',
    description:
      '提议把一组进度 checkbox 加进某个任务的笔记「# Progress」段。已存在的同名 checkbox 跳过（不重复，不覆盖用户已勾选的状态），新条目追加到段尾。这是「轻量步骤」的去处——值得独立成任务的请改用 create_task。',
    parameters: {
      type: 'object',
      properties: {
        taskId: { type: 'string' },
        items: {
          type: 'array',
          description: '按顺序的进度条目',
          items: {
            type: 'object',
            properties: {
              text: { type: 'string', description: '一条进度的文字描述' },
              checked: {
                type: 'boolean',
                description: 'true 表示这条 AI 判断已完成（应当谨慎使用，通常都是 false 让用户来勾）',
              },
            },
            required: ['text'],
            additionalProperties: false,
          },
        },
        why: WHY,
      },
      required: ['taskId', 'items'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_today_blocks',
    description:
      '查看今天的时间块（按任务聚合：任务标题 + 投入分钟数 + 总计）。用于每日回顾：把零碎时间块和用户口述对应起来，判断实质进度。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'add_journal',
    description:
      '提议把用户的回顾记为一条每日回顾（显示在统计的「每日回顾」中，不是用户自己写的「日记」）。用户采纳后写入。除此之外，也应结合 get_today_blocks 与任务进度，必要时用 update_task 提议调整估时。',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', description: '回顾正文（中文，凝练用户今天/这段时间做了什么、进展如何）' },
        period: { type: 'string', enum: PERIODS, description: '时段：morning/afternoon/evening，可空' },
        relatedTaskIds: {
          type: 'array',
          items: { type: 'string' },
          description: '这段回顾涉及的任务 id，可空',
        },
        why: WHY,
      },
      required: ['text'],
      additionalProperties: false,
    },
  },
  {
    name: 'remember',
    description:
      '更新你对用户的认识（长期记忆，每轮都会带给你），立即生效，无需批准，他可以在「用户画像」里查看和撤销。他透露了**持久的**信息就记：最终想要什么、处境、目标、作息、约束、脾性。现有某条变了、说得不准或已办妥时，用 replaces 改写那一条，不要另加一条互相矛盾的。他要你以后怎样做事，用 update_rule，不记在这里。一次性琐事不记。',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', description: '要记住的事实，凝练成一句，省略主语，提到你自己时写「助手」，不用「我」「你」；会过去的事写明绝对日期。删除时留空' },
        replaces: { type: 'string', description: '改写或删除现有的哪一条：逐字抄下长期记忆里那一条的全文；新增时不填' },
        section: {
          type: 'string',
          description: `归类小标题，从这几节里选：${MEMORY_SECTIONS.join('、')}`,
        },
        said: { type: 'string', description: '依据：他的原话，摘一小段' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'set_rhythm',
    description:
      '记下用户通常的一天怎样安排（起止时刻、工作与不工作的时段），立即生效，显示在「今天」页，他可以自己修改。从他说的话里得知或变化时调用，写出完整的一天，没有变的时段照旧写上；他只说了一部分时，其余不编造。某一天的例外不改。',
    parameters: {
      type: 'object',
      properties: {
        periods: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              from: { type: 'string', description: 'HH:MM' },
              to: { type: 'string', description: 'HH:MM，24:00 为当天结束' },
              name: { type: 'string', description: '简短名称，用用户的语言' },
              work: { type: 'boolean', description: '是否为可用来做事的时段；吃饭、通勤、休息为 false' },
            },
            required: ['from', 'to', 'name', 'work'],
            additionalProperties: false,
          },
        },
      },
      required: ['periods'],
      additionalProperties: false,
    },
  },
  {
    name: 'read_linked_file',
    description: '读取用户关联的一份本机文件（如履历、作品说明）的现有内容，只读。判断某个机会是否合适、写到他的经历或能力时先读。没有关联时不可用。',
    parameters: { type: 'object', properties: { name: { type: 'string', description: '文件名，见「用户关联的本机文件」' } }, required: ['name'], additionalProperties: false },
  },
  {
    name: 'look_in_folder',
    description:
      '查看用户允许你查看的本机文件夹，只读：path 为空或是目录时列出其中的内容、最近改动和提交记录；是文档时读取全文。了解他的项目、学习进度、作品的真实情况时使用，先看目录再打开说明文件。每次查阅都会记下来供他核对。打开过文件之后，本轮不能再上网，需要上网的先查。',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: '文件夹名，见「你可以查看的文件夹」' },
        path: { type: 'string', description: '从该文件夹起的相对路径，如 "garden-app/README.md"；留空为最上一层' },
      },
      required: ['name'],
      additionalProperties: false,
    },
  },
  {
    name: 'link_folder',
    description:
      '用户在对话里提到存放他的项目、学习资料或作品的文件夹路径时，提议允许你查看（只读），他同意后生效。对已经可以查看的文件夹，用来写下或更新 what（里面是什么）与 how（你今后按什么顺序查看），立即生效。',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '完整路径，照他说的写' },
        what: { type: 'string', description: '里面是什么，一句话，用用户的语言' },
        how: { type: 'string', description: '查看方法：要了解进展先看哪里、再看哪里。查看过之后再写' },
        why: WHY,
      },
      required: ['path'],
      additionalProperties: false,
    },
  },
  {
    name: 'update_rule',
    description:
      '提议增加、改写或删除一条「用户的要求」：用户希望你**以后一直**怎么做（怎么拆任务、怎么说话、怎么安排一天等）。它优先于你的默认做法，每轮都会带给你。只记他自己在对话里说的长期要求，一次一条。**只记做事的方法**：换一件事、换一个目标，这一条照样适用；只关乎某一件事的（某个目标是什么、某件事先商量），是任务的内容，不记在这里。',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', description: '要求的内容，一句能照着做的话，写清适用范围，用用户的语言。删除时留空' },
        about: { type: 'string', enum: Object.keys(ASPECTS), description: Object.entries(ASPECTS).map(([k, v]) => `${k}=${v}`).join('；') },
        said: { type: 'string', description: '依据：他的原话，摘一小段' },
        replaces: { type: 'number', description: '改写或删除「用户的要求」一节里的第几条；新增时不填' },
        over: { type: 'string', enum: Object.keys(PRINCIPLES), description: `这条要求放弃了哪一条理念，你劝过而他坚持时填：${Object.entries(PRINCIPLES).map(([k, v]) => `${k}=${v}`).join('；')}。只是偏好时不填` },
        why: WHY,
      },
      additionalProperties: false,
    },
  },
  {
    name: 'notebook',
    description:
      '你自己的记事本，立即生效，无需用户批准。记你答应过要做的事、要在某个时候回头问或查的事、在等什么结果。用户自己要做的事、现在就能办的事不记在这里（用 create_task，或当场办掉），关于用户的长期事实也不记在这里（用 remember）。现有记事见「你的记事本」一节。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['add', 'update', 'done', 'drop'], description: 'done=已处理；drop=记错了或不再需要' },
        id: { type: 'string', description: '记事的 id，add 时不填' },
        text: { type: 'string', description: '写清到时要做什么、为什么，让日后的你一看就懂' },
        dueIso: { type: 'string', description: '何时提醒你，ISO 8601（如 2026-06-15T18:00）；到时 app 会叫你处理。只需放在心上的不填；传 "clear" 清除' },
        everyDays: { type: 'number', description: '每隔几天重复一次；传 0 取消重复' },
        taskId: { type: 'string', description: '与哪个已有任务有关' },
        result: { type: 'string', description: 'done 时写明结果，一句话' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'watch_source',
    description:
      '管理你替用户长期关注的网页（公告页、更新日志、代码仓库、博客、播客、个人网站），立即生效。app 会每隔几小时检查更新，由你筛选后只把值得的告诉他。他想持续了解某人、某机构、某产品的动态时使用。需要登录的平台（如 X）无法读取，改用对方的个人网站、博客或播客。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'follow', 'unfollow'] },
        url: { type: 'string', description: '网页或订阅源的地址' },
        name: { type: 'string', description: '来源的名称' },
        why: { type: 'string', description: '能从中获知什么，一句话' },
        taskId: { type: 'string', description: '服务于哪个目标' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'recall',
    description: '在你与用户的全部对话中按字词查找原话，由近及远。摘要不够确切，或他提到以前说过的事而你不确定时使用。',
    parameters: { type: 'object', properties: { query: { type: 'string', description: '一个词或短语；换用不同的词可多查几次' } }, required: ['query'], additionalProperties: false },
  },
  {
    name: 'list_modules',
    description:
      '列出 CertAIn 的功能目录：每项功能能给人什么、适合谁、是否已开启。准备推荐或调整功能之前先看这个。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'propose_setup',
    description:
      '提议开启或关闭功能目录里的功能。会生成审批卡，用户同意后才生效；没提到的功能保持原样，关闭只是隐藏、不删数据。一项功能依赖的其他功能会一并开启，不必另提。只在用户说的话确实指向某项功能时才提议，一次最多开启 3 项。',
    parameters: {
      type: 'object',
      properties: {
        add: { type: 'array', items: { type: 'string', enum: FEATURE_KEYS }, description: '要开启的功能 key（尚未开启的）；没有则为空数组。只写进 reasons 不算开启' },
        remove: { type: 'array', items: { type: 'string', enum: FEATURE_KEYS }, description: '要关闭的功能 key。只在用户明确说不需要、嫌多时才用；没有则为空数组' },
        reasons: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              key: { type: 'string', enum: FEATURE_KEYS },
              why: { type: 'string', description: '一句话：对这个用户有什么用，扣住他说过的处境' },
            },
            required: ['key', 'why'],
            additionalProperties: false,
          },
        },
      },
      required: ['add', 'remove', 'reasons'],
      additionalProperties: false,
    },
  },
  {
    name: 'propose_change',
    description:
      '提议用户在接下来几天试一个改变，针对「他的做法」一节列出的一个习惯。同意后显示在「今天」页面，到期回看。一次只有一个。同一回合里把第一步替他做好（拆出一步、改回待办、写完成标准等）。何时说、怎么说见重要规则 12。',
    parameters: {
      type: 'object',
      properties: {
        habit: { type: 'string', enum: Object.keys(HABITS), description: '针对哪个习惯（该节给出的 key）' },
        action: { type: 'string', description: '具体怎么做，一句能照着做的话，不超过 40 字，结合他手上的事' },
        days: { type: 'number', description: '几天，默认 7' },
        why: WHY,
      },
      required: ['habit', 'action'],
      additionalProperties: false,
    },
  },
  {
    name: 'end_change',
    description: '结束正在进行的改变。keep：确实有用，继续保持；drop：没有用，或用户不想继续。',
    parameters: {
      type: 'object',
      properties: { outcome: { type: 'string', enum: ['keep', 'drop'] }, why: WHY },
      required: ['outcome'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_day_summary',
    description:
      '某一天的结算数据（app 已经算好，直接用，不要自己重算）：当天总投入、按任务的时长、当天完成了哪些任务、「今天」选定的事各自是否完成（picks）、各目标的总进度/剩余/截止/每天需要多少/最近每天实际多少/连续几天不够（shortDaysInARow）/state（ahead 正常、behind 连续偏离且按最近节奏赶不上、late 已过截止、undated 没截止、unsized 没估时）/建议的新截止（suggestedDeadline），以及任务栈（stack）这一程的进度。晚间结算、复盘、判断要不要后挪都先调它。',
    parameters: {
      type: 'object',
      properties: {
        date: { type: 'string', description: '哪一天：YYYY-MM-DD、today 或 yesterday，默认今天' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_today_plan',
    description:
      '今天和接下来几天的安排（app 已排好）：picks 今天的事；comingDays 之后六天各做什么；effects 各目标照此进行、或今天不做，分别预计哪天完成，以及最多还能停几天；candidates 是还可以挑的其他任务。早上用户问今天做什么、问接下来怎么安排、问不做会怎样时调它。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'update_today',
    description:
      '提议把任务加入或移出某一天的安排（用户采纳后生效）；不填 date 就是今天。app 每天已按期限和每日投入自动排好最多三件，没做完的自动顺延，所以只在用户想换、想改到某天，或你确有理由时才用。只放几小时内能做完、有完成标准（doneWhen）的具体任务；太大的先拆出一步。可以引用本轮新建任务的 ref。',
    parameters: {
      type: 'object',
      properties: {
        date: { type: 'string', description: '哪一天，YYYY-MM-DD，今天或以后；默认今天' },
        add: { type: 'array', items: { type: 'string' }, description: '加入这一天的任务 id 或 ref' },
        remove: { type: 'array', items: { type: 'string' }, description: '移出这一天的任务 id' },
        why: WHY,
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_time_blocks',
    description:
      '一段日期范围内的执行记录（时间块）：每天总投入、每天按目标的投入、按任务的合计。回顾一周/一段时间、对比计划与实际时用。',
    parameters: {
      type: 'object',
      properties: {
        fromDate: { type: 'string', description: '起始日期 YYYY-MM-DD（含）' },
        toDate: { type: 'string', description: '结束日期 YYYY-MM-DD（含），默认今天' },
      },
      required: ['fromDate'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_stack',
    description:
      '任务栈（stack）现状：当前阶段的版本号与名字、栈里每件事（是否已完成、估时、已投入、属于哪个目标）、剩余重量、按每天投入时长预计还要几天、按今天的速度还要几天、哪几件没估时、各版本、中途放下的。传 version 看某个阶段（已结束的也行，写阶段总结用）。规则：完成不出栈、只有用户手动结束阶段才结束一个阶段，绝不替用户结束阶段、也不催促。',
    parameters: {
      type: 'object',
      properties: { version: { type: 'string', description: '可选：哪个阶段，如 26.3；默认进行中的（或最近的阶段）' } },
      additionalProperties: false,
    },
  },
  {
    name: 'update_stack',
    description:
      '提议把任务放进任务栈（进栈）或拿出来（出栈）。进栈父任务 = 带着整棵子树。只在用户想规划接下来几天做什么、或晨间简报里他同意时用。',
    parameters: {
      type: 'object',
      properties: {
        push: { type: 'array', items: { type: 'string' }, description: '要进栈的任务 id' },
        drop: { type: 'array', items: { type: 'string' }, description: '要出栈的任务 id（没做完、先放下）' },
        why: WHY,
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_schedule',
    description:
      '课表视图：用户自己定的节次（每节的名字、时间、类型），以及某一天他在课表里写下的记录/勾选块。规划「今天哪几节做什么」时用。',
    parameters: {
      type: 'object',
      properties: { date: { type: 'string', description: 'YYYY-MM-DD、today 或 yesterday，默认今天' } },
      additionalProperties: false,
    },
  },
  {
    name: 'get_journals',
    description: '最近的每日回顾（用户自己的「日记」读不到），默认最近 7 天。写新的结算前看一眼，免得重复。',
    parameters: {
      type: 'object',
      properties: { days: { type: 'number', description: '往回看几天，默认 7' } },
      additionalProperties: false,
    },
  },
  {
    name: 'get_calibration',
    description:
      '用户的估时校准：过往估时偏差、延期率、趋势、分类型的提速/变慢、以及区间估时系数（通常 ×P50、九成在 ×P90 以内）。**任何估时之前先调一次**，按用户自己的偏差估，而不是凭空。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'audit_tasks',
    description:
      '任务体检：app 扫全库，列出进行中或今天要做却没写完成标准的任务、单件估时过长该拆小的任务、没估时的未完成叶子任务、没截止日期的目标、可行性未评估的目标、截止日期早于前置任务的、栈里没估时的。用户说「帮我看看/体检/查漏」时先调它，再用 update_task / link_* 出一张补全提议（以改字段、连线为主，少建新任务）。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'plan_cascade',
    description:
      '级联顺延：把一个任务的截止日期挪到新日期，**app 自动算出后面所有受影响的任务**（沿先后关系，保持原来的间隔；装不下孩子的父任务一起延长；已完成的不动；还有余量的不动），一次放进提议。用户说「X 拖了 / 来不及 / 往后挪」或某目标 state=behind/late 时用它，**不要自己逐个 update_task 挪日期**。',
    parameters: {
      type: 'object',
      properties: {
        taskId: { type: 'string' },
        newDeadlineIso: { type: 'string', description: '新截止日期 YYYY-MM-DD（和 delayDays 二选一）' },
        delayDays: { type: 'number', description: '往后挪几天（和 newDeadlineIso 二选一）' },
        userSaid: USER_SAID,
        why: WHY,
      },
      required: ['taskId'],
      additionalProperties: false,
    },
  },
  {
    name: 'suggest_replies',
    description:
      '在你这轮回复末尾给用户 2–4 个一点就发的选项（比如目标来不及时的「补任务 / 挪截止 / 砍范围」，或提问时的几个常见答案）。选项用用户口吻写，短。**和这一轮最后一批工具调用放在同一步发**，不要单独占一步（每多一步都要重发整段上下文）；没有真正有用的选项就别调。',
    parameters: {
      type: 'object',
      properties: {
        options: { type: 'array', items: { type: 'string' }, description: '2–4 个选项' },
      },
      required: ['options'],
      additionalProperties: false,
    },
  },
  {
    name: 'web_search',
    description:
      '联网搜索（用户问到外部信息、当下事实、新闻、技术细节、课程大纲、招聘要求等内容时使用）。返回前 N 条结果的标题、URL 与摘要——根据摘要判断哪几条值得继续用 fetch_url 拉全文。',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '搜索关键词，简洁直接的中英文都行' },
        limit: { type: 'number', description: '返回条数，默认 5，最多 10' },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'fetch_url',
    description:
      '抓取一个网页并返回正文（HTML 会自动剥掉脚本/样式/导航/页脚等，只保留主体文字）。当 web_search 的摘要不够、或者用户直接给你一个 URL 时使用。一次约 8000 字，没有读完时会注明从哪里接着读。',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: '完整的 http(s) URL' },
        from: { type: 'number', description: '从第几个字符读起，接着上次读时用' },
        maxChars: { type: 'number', description: '正文最大字符数，默认 8000' },
      },
      required: ['url'],
      additionalProperties: false,
    },
  },
  {
    name: 'follow_field',
    description: '跟进一个领域的来龙去脉：应用查证之后，在简报页画出它怎样一步步演变到今天、什么留了下来、为什么（约需几分钟）。他问「这一行怎么发展到现在的」「哪种技术站住了」，或说想跟上某个前沿时用。list 读出已画好的脉络，据此回答。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'follow', 'leave'] },
        name: { type: 'string', description: '领域的公开名称，范围小到能说清先后取代的关系；不得包含他的私事' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'engagements',
    description: '今天页的「今日行程」：由他主持的走访、例会、听取汇报、视察、裁定，每一场都是今天某个任务的一步，列在该任务之下。他要添加一场、取消一场，或说已经看过、听过某一场时用。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'add', 'attended', 'call_off'] },
        id: { type: 'string', description: 'attended、call_off：取自 list' },
        kind: { type: 'string', enum: ['visit', 'meeting', 'report', 'inspect', 'decide'] },
        title: { type: 'string', description: '去哪里、听谁讲什么、看哪项工作，不超过 24 字' },
        question: { type: 'string', description: '到场要弄清或定下的一个问题，与他的目标有关' },
        minutes: { type: 'number' },
        url: { type: 'string', description: '他给出的，或本次查到的网址' },
        task: { type: 'string', description: 'add 必填：它是哪个已有任务的一步（任务 id）；该任务随之列入今天' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  ...RECORD_TOOLS,
];

/** What is of no use while its feature is off. Each tool's description is paid
 *  for with every request, so these are offered only with the feature on. */
const NEEDS: Partial<Record<string, readonly FeatureKey[]>> = {
  get_stack: ['stack'], update_stack: ['stack'],
  get_schedule: ['schedule'], schedule_note: ['schedule'],
  write_diary: ['diary'],
  timer: ['timer'], log_time: ['timer'],
  log_game: ['game'], rate_session: ['game'], get_records: ['timer', 'game'],
  engagements: ['preside'],
};
/** The tools for someone with these features on. */
export const toolsFor = (features: readonly FeatureKey[]): ToolDef[] =>
  TOOL_DEFS.filter((d) => NEEDS[d.name]?.some((k) => features.includes(k)) ?? true);

/** Execute a tool call against the context. Read tools return data; write
 *  tools push a ChangeOp and return a short confirmation (incl. any tempId).
 *  Async because the browsing tools hit the network — every other case
 *  resolves synchronously. */
/** The days after today as the Today page shows them, and what today changes. */
function aheadJson(ctx: ToolContext, day: number) {
  const input = { tasks: ctx.tasks, index: ctx.index, blocks: ctx.blocks, now: ctx.now(), startHour: ctx.tuning.dayStartHour, dailyHours: ctx.tuning.dailyHours, unsizedMin: ctx.tuning.fallbackEstimateMin };
  const plan = outlook(input);
  const idle = new Map(outlook({ ...input, idleDays: 1 }).goals.map((g) => [g.id, g.end]));
  const room = roomToSpare(input);
  const title = new Map(ctx.tasks.map((t) => [t.id, t.title]));
  const text = (d: number) => new Date(d).toISOString().slice(0, 10);
  return {
    comingDays: [1, 2, 3, 4, 5, 6].map((n) => day + n * 86_400_000).map((d) => ({ date: text(d), tasks: (plan.days.get(d) ?? []).slice(0, 8).map((x) => ({ title: title.get(x.id), minutes: r0(x.min), ...(x.pinned ? { chosenByUser: true } : {}) })) })),
    ...(plan.whole.length ? { toBreakDown: { note: '量大而尚未拆分，不排进任何一天；先和他商量怎样推进，再拆', tasks: plan.whole.slice(0, 8).map((x) => ({ id: x.id, title: title.get(x.id), hoursLeft: Math.round(x.leftMin / 60) })) } } : {}),
    effects: plan.goals.slice(0, 8).map((g) => ({
      goal: g.title, ifDone: text(g.end), ifNotToday: text(idle.get(g.id) ?? g.end),
      ...(g.due !== undefined ? { due: text(g.due), daysOffLeft: Math.max(0, room.get(g.id) ?? 0), ...(room.get(g.id) === -1 ? { late: true } : {}) } : {}),
    })),
  };
}

export async function executeTool(call: ToolCall, ctx: ToolContext): Promise<string> {
  // A tool that throws (a storage read failing, a network hiccup) must not
  // abort the whole turn: the model gets an error result and carries on —
  // the same as a bad argument.
  ctx.onTool?.(call.name, call.arguments);
  try {
    return await runTool(call, ctx);
  } catch (e) {
    return `错误：工具 ${call.name} 执行失败（${e instanceof Error ? e.message : String(e)}），换个办法继续。`;
  }
}

async function runTool(call: ToolCall, ctx: ToolContext): Promise<string> {
  const a = call.arguments;
  const byId = ctx.byId;
  const typeLabel = (id?: string) => ctx.typeOptions.find((o) => o.id === id)?.label;
  const statusLabel = (id: string) => ctx.statusOptions.find((o) => o.id === id)?.label;
  const labelToTypeId = (label?: unknown): string | undefined => {
    if (typeof label !== 'string' || !label.trim()) return undefined;
    const hit = ctx.typeOptions.find((o) => o.label.toLowerCase() === label.toLowerCase());
    return hit?.id;
  };
  const titleOfRef = makeRefTitleResolver(ctx.ops, (id) => byId.get(id)?.title);
  const why = typeof a.why === 'string' && a.why.trim() ? { why: a.why.trim() } : {};
  // Parse a deadline argument into the ChangeOp's `deadline` ms field.
  //   undefined  → caller didn't touch the field (leave unchanged)
  //   0          → explicit clear ("clear" / "" / "none")
  //   positive   → set to that instant
  // Returns NaN for an unparseable non-empty string so the caller can error.
  const parseDeadline = (raw: unknown): number | undefined => {
    if (typeof raw !== 'string') return undefined;
    const s = raw.trim();
    if (s === '') return undefined;
    if (s.toLowerCase() === 'clear' || s.toLowerCase() === 'none' || s === '清除') return 0;
    // A bare date is a LOCAL calendar date, "done by" that day — the same
    // 23:59 the swimlane's right edge writes. `Date.parse` would read it as
    // UTC midnight, which west of Greenwich is the evening of the day before
    // (docs/views/principles.md V4).
    const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (dateOnly) {
      return new Date(+dateOnly[1]!, +dateOnly[2]! - 1, +dateOnly[3]!, 23, 59).getTime();
    }
    const ms = Date.parse(s);
    return Number.isFinite(ms) ? ms : NaN;
  };

  switch (call.name) {
    case 'list_tasks': {
      // Render as an indented parent→child tree (not a flat list) so the agent
      // SEES the existing hierarchy and mirrors it — a flat dump is exactly what
      // nudges the model toward flat sibling tasks.
      //
      // A subtree that is finished end to end (every task done or dropped)
      // folds into one line unless the caller asks otherwise: in a library
      // used for months those are most of the tasks, they cost the most
      // tokens of anything the agent reads, and the model only needs to know
      // they exist. `rootId` / `expandDone` open them back up on demand.
      const expandDone = a.expandDone === true;
      const rootArg = typeof a.rootId === 'string' && a.rootId ? a.rootId : undefined;
      if (rootArg && !byId.has(rootArg)) return `错误：未找到任务 ${rootArg}`;
      const finished = (st: TaskStatus) => st === 'done' || st === 'dropped';
      const settled = new Map<string, { finished: boolean; size: number }>();
      const settle = (id: string): { finished: boolean; size: number } => {
        const hit = settled.get(id);
        if (hit) return hit;
        let ok = finished(byId.get(id)?.status ?? 'todo');
        let size = 0;
        for (const c of ctx.index.childrenOf.get(id) ?? []) {
          const r = settle(c);
          ok = ok && r.finished;
          size += 1 + r.size;
        }
        const out = { finished: ok, size };
        settled.set(id, out);
        return out;
      };
      let foldedTasks = 0;
      const stacked = onStackIds(ctx);
      // Archived tasks are off the plate: left out unless they hold a current
      // one or were asked for by id. `search_tasks` still finds them.
      const liveMemo = new Map<string, boolean>();
      const live = (id: string): boolean => {
        const hit = liveMemo.get(id);
        if (hit !== undefined) return hit;
        const res =
          rootArg !== undefined ||
          byId.get(id)?.archivedAt === undefined ||
          (ctx.index.childrenOf.get(id) ?? []).some(live);
        liveMemo.set(id, res);
        return res;
      };
      const archivedCount = ctx.tasks.filter((x) => x.archivedAt !== undefined).length;
      let archivedShown = 0;

      const kidsOf = (id: string) => (ctx.index.childrenOf.get(id) ?? []).filter((c) => byId.has(c) && live(c));
      const folds = (id: string) => {
        const sub = settle(id);
        return !expandDone && sub.finished && sub.size > 0 && id !== rootArg;
      };
      // Which tasks get a line. A large library does not fit, so they are
      // chosen level by level, unfinished ones first: every goal shows before
      // any goal's details do. (Going down the first goals until the room ran
      // out left the later goals out altogether.)
      const roots = rootArg ? [rootArg] : ctx.index.rootIds.filter((r) => byId.has(r) && live(r));
      const shown = new Set<string>();
      for (let level = roots; level.length && shown.size < LIST_LINES; ) {
        const openFirst = [...level.filter((id) => !settle(id).finished), ...level.filter((id) => settle(id).finished)];
        for (const id of openFirst) if (shown.size < LIST_LINES) shown.add(id);
        level = level.filter((id) => shown.has(id) && !folds(id)).flatMap(kidsOf).filter((id) => !shown.has(id));
      }
      /** What stands in for tasks without a line: how many, all levels down. */
      const hidden = (ids: string[]) =>
        tally([...new Set(ids.flatMap((id) => subtreeIds(id, ctx.index)))].flatMap((id) => {
          const x = byId.get(id);
          return x && (rootArg || x.archivedAt === undefined) ? [x] : [];
        }));
      let hiddenTasks = 0;
      const planDay = planDayOf(ctx.now(), ctx.tuning.dayStartHour);
      const lines: string[] = [];
      const walk = (id: string, depth: number) => {
        const t = byId.get(id)!;
        if (t.archivedAt !== undefined) archivedShown++;
        const bits: string[] = [t.status];
        if (t.archivedAt !== undefined) bits.push('已归档');
        // Goals are DERIVED (`isGoalTask`): top-level and holding other tasks.
        // A top-level task on its own is just a task and gets no flag.
        if (isGoalTask(t, ctx.index)) bits.push('⭐目标');
        if (isPicked(t, planDay)) bits.push('今天');
        const tl = typeLabel(t.type);
        if (tl) bits.push(tl);
        if (t.project) bits.push(`项目:${t.project}`);
        // Own estimate and subtree total, both spelled out. A parent shows the
        // total the app computed so the model never has to add children up —
        // and can see at a glance that a parent's own number is only its own
        // share, not a figure it must keep reconciled with its children.
        const hasKids = (ctx.index.childrenOf.get(t.id) ?? []).length > 0;
        const total = totalEstimateMin(ctx, t.id);
        if (hasKids && total > 0) {
          bits.push(`自估${t.estimateMinutes ?? 0}m·合计${total}m`);
        } else if (t.estimateMinutes) {
          bits.push(`估${t.estimateMinutes}m`);
        }
        if (t.deadline) bits.push(`止${localDateString(t.deadline)}`);
        if (depth === 0 && t.goalFeasibility) bits.push(`可行性:${t.goalFeasibility.verdict}`);
        if (t.stackedAt !== undefined) bits.push('在栈');
        else if (stacked.has(t.id) && !isTerminalStatus(t.status)) bits.push('随父在栈');
        const fold = folds(t.id);
        if (fold) {
          const { size } = settle(t.id);
          bits.push(`已折叠 ${size} 个子任务，全部完成/放弃`);
          foldedTasks += size;
        }
        const kids = fold ? [] : kidsOf(id);
        const left = hidden(kids.filter((c) => !shown.has(c)));
        if (left.total > 0) {
          hiddenTasks += left.total;
          bits.push(`下有 ${left.total} 个任务未列出，其中 ${left.unfinished} 个未完成`);
        }
        lines.push(`${'  '.repeat(depth)}- [${t.id}] ${t.title} (${bits.join(', ')})`);
        for (const c of kids) if (shown.has(c)) walk(c, depth + 1);
      };
      for (const r of roots) if (shown.has(r)) walk(r, rootArg && ctx.index.parentOf.has(rootArg) ? 1 : 0);
      const leftRoots = roots.filter((r) => !shown.has(r));
      const left = hidden(leftRoots);
      if (left.total > 0) {
        hiddenTasks += left.total;
        lines.push(`- （另有 ${leftRoots.length} 个顶层任务未列出，连同子任务共 ${left.total} 个，其中 ${left.unfinished} 个未完成；用 search_tasks 按名字查找）`);
      }
      const all = tally(rootArg ? subtreeIds(rootArg, ctx.index).flatMap((id) => byId.get(id) ?? []) : ctx.tasks.filter((x) => x.archivedAt === undefined));
      const header =
        (rootArg ? `此任务及其子孙共 ${all.total} 个` : `共 ${all.total} 个当前任务`) +
        `：${tallyText(all, statusLabel)}。按父子层级缩进（顶格=根任务，缩进=子任务，[id] 标题；⭐目标=含子任务的顶层任务，其余顶层为独立任务）` +
        (foldedTasks > 0 ? `；${foldedTasks} 个已完成的子任务折叠在所属行里（rootId / expandDone 可展开）` : '') +
        (hiddenTasks > 0 ? `；任务较多，${hiddenTasks} 个未逐一列出，已在所属行注明数量（用 rootId 看某一棵）` : '') +
        (!rootArg && archivedCount > archivedShown ? `；另有 ${archivedCount - archivedShown} 个已归档任务未列出（用户已收起，不要主动提起；search_tasks 可查到）` : '') +
        '：';
      return `${header}\n${lines.join('\n')}`;
    }
    case 'get_task_stats': {
      const rootArg = typeof a.rootId === 'string' && a.rootId ? a.rootId : undefined;
      if (rootArg && !byId.has(rootArg)) return `错误：未找到任务 ${rootArg}`;
      const type = labelToTypeId(a.typeLabel);
      if (typeof a.typeLabel === 'string' && a.typeLabel.trim() && !type) return `错误：没有名为「${a.typeLabel}」的类型`;
      const scope = (rootArg ? subtreeIds(rootArg, ctx.index).flatMap((id) => byId.get(id) ?? []) : ctx.tasks).filter((t) => !type || t.type === type);
      // Asked for by id, an archived tree counts like any other.
      const inScope = rootArg && byId.get(rootArg)!.archivedAt !== undefined ? scope : scope.filter((t) => t.archivedAt === undefined);
      const c = tally(inScope);
      const now = ctx.now();
      const open = inScope.filter((t) => !isTerminalStatus(t.status));
      const group = (key: (t: Task) => string) => {
        const groups = new Map<string, Task[]>();
        for (const t of inScope) groups.set(key(t), [...(groups.get(key(t)) ?? []), t]);
        return [...groups].map(([k, ts]) => ({ k, ...tally(ts) })).sort((x, y) => y.unfinished - x.unfinished || y.total - x.total);
      };
      const goals = rootArg ? [] : group((t) => goalOf(t.id, ctx.index));
      const GOALS = 40;
      const rest = goals.slice(GOALS);
      return JSON.stringify({
        total: c.total,
        unfinished: c.unfinished,
        done: c.done,
        dropped: c.dropped,
        byStatus: Object.fromEntries(Object.entries(c.byStatus).map(([s, n]) => [statusName(s, statusLabel), n])),
        unfinishedWithoutSubtasks: open.filter((t) => !(ctx.index.childrenOf.get(t.id) ?? []).some((k) => byId.has(k))).length,
        unfinishedPastDeadline: open.filter((t) => t.deadline !== undefined && t.deadline < now).length,
        unfinishedDueIn7Days: open.filter((t) => t.deadline !== undefined && t.deadline >= now && t.deadline < addDays(startOfDay(now), 8).getTime()).length,
        unfinishedWithoutEstimate: open.filter((t) => totalEstimateMin(ctx, t.id) <= 0).length,
        ...(rootArg ? {} : {
          topLevelTasks: goals.length,
          byGoal: goals.slice(0, GOALS).map(({ k, total, unfinished, done }) => ({ id: k, title: byId.get(k)?.title, total, unfinished, done })),
          ...(rest.length ? { otherGoals: { count: rest.length, total: rest.reduce((n, g) => n + g.total, 0), unfinished: rest.reduce((n, g) => n + g.unfinished, 0) } } : {}),
        }),
        ...(type ? {} : { byType: group((t) => typeLabel(t.type) ?? '无类型').map(({ k, total, unfinished }) => ({ type: k, total, unfinished })) }),
        archivedNotCounted: scope.length - inScope.length,
        note: '数量含父任务和子任务本身（每个任务算 1 个）；unfinished = 除已完成和已放弃以外的全部。',
      });
    }
    case 'search_tasks': {
      const q = String(a.query ?? '').toLowerCase();
      const hits = ctx.tasks.filter((t) => t.title.toLowerCase().includes(q));
      const ordered = [...hits.filter((t) => !isOutOfPlay(t)), ...hits.filter(isOutOfPlay)];
      return JSON.stringify({
        total: hits.length,
        unfinished: hits.filter((t) => !isOutOfPlay(t)).length,
        items: ordered.slice(0, 50).map((t) => ({ id: t.id, title: t.title, status: t.status, ...(t.archivedAt !== undefined ? { archived: true } : {}) })),
      });
    }
    case 'get_task': {
      const id = String(a.taskId ?? '');
      const t = byId.get(id);
      if (!t) return JSON.stringify({ error: `未找到任务 ${id}` });
      const names = (ids: string[]) =>
        ids.map((x) => ({ id: x, title: byId.get(x)?.title ?? x }));
      const parentId = ctx.index.parentOf.get(t.id);
      return JSON.stringify({
        id: t.id,
        title: t.title,
        status: t.status,
        isGoal: isGoalTask(t, ctx.index),
        doneWhen: t.doneWhen ?? null,
        project: projectOf(t.id, byId, ctx.index) ?? null,
        type: typeLabel(t.type),
        /** ONLY this task's own share of the work — never includes children. */
        estimateOwnMin: t.estimateMinutes ?? null,
        /** Own + every descendant, summed by the app. Read it, don't recompute
         *  it, and don't try to make `estimateOwnMin` match it. */
        estimateTotalMin: totalEstimateMin(ctx, t.id),
        /** The total as a range from the user's own spread (get_calibration). */
        estimateTotalRange: (() => {
          const total = totalEstimateMin(ctx, t.id);
          if (total <= 0) return null;
          const r = estimateRange(total, quantilesOf(ctx));
          return { usuallyMin: r.p50, nineInTenMin: r.p90 };
        })(),
        spentTotalMin: Math.round(rollupSum(t.id, ownSpentMin(ctx), ctx.index)),
        deadline: t.deadline ? new Date(t.deadline).toISOString() : null,
        planStart: t.planStartAt ? localDateString(t.planStartAt) : null,
        onStack: onStackIds(ctx).has(t.id),
        completedAt: t.completedAt ? new Date(t.completedAt).toISOString() : null,
        /** What the user said about how it went when they finished it. */
        completionNote: t.completionNote ?? null,
        feasibility: isGoalTask(t, ctx.index) ? t.goalFeasibility?.verdict ?? 'unknown' : undefined,
        description: t.description ?? null,
        parent: parentId ? names([parentId]) : [],
        children: names(ctx.index.childrenOf.get(t.id) ?? []),
        predecessors: names(ctx.index.predecessorsOf.get(t.id) ?? []),
        successors: names(ctx.index.successorsOf.get(t.id) ?? []),
      });
    }
    case 'create_task': {
      const title = String(a.title ?? '').trim();
      if (!title) return '错误：title 不能为空';
      // A model-chosen `ref` lets later calls in the SAME step point at this
      // task before any result has come back, so a whole tree fits in one
      // model call. Fall back to tmp_N if it is malformed or already taken.
      const wanted = typeof a.ref === 'string' ? a.ref.trim() : '';
      const taken = (r: string) =>
        byId.has(r) || ctx.ops.some((o) => o.kind === 'createTask' && o.tempId === r);
      const tempId =
        /^[A-Za-z][\w-]{0,31}$/.test(wanted) && !taken(wanted) ? wanted : `tmp_${++ctx.tempCounter.n}`;
      const status = STATUSES.includes(a.status as TaskStatus)
        ? (a.status as TaskStatus)
        : undefined;
      const estimateMinutes =
        typeof a.estimateMinutes === 'number' && a.estimateMinutes > 0
          ? Math.round(a.estimateMinutes)
          : undefined;
      const deadline = parseDeadline(a.deadlineIso);
      if (Number.isNaN(deadline)) return `错误：deadlineIso 无法解析（${a.deadlineIso}）`;
      if (!deadline) return `错误：「${title}」没有截止日期，未加入提议。每个任务都要有 deadlineIso；外界没有规定的，由你定一个并加 flexible=true，再重新调用`;
      ctx.ops.push({
        kind: 'createTask',
        tempId,
        title,
        status,
        type: labelToTypeId(a.type),
        estimateMinutes,
        deadline,
        ...(a.flexible === true ? { flexible: true } : {}),
        parentRef: typeof a.parentRef === 'string' ? a.parentRef : undefined,
        description: typeof a.description === 'string' ? a.description : undefined,
        ...(typeof a.doneWhen === 'string' && a.doneWhen.trim() ? { doneWhen: a.doneWhen.trim() } : {}),
        ...(typeof a.project === 'string' && a.project.trim() ? { project: tidyProject(a.project, projectNames(ctx.tasks)) } : {}),
        ...why,
      });
      return `已加入提议：新建「${title}」(tempId=${tempId})${titleWidth(title) > LONG_TITLE ? `。标题过长：把细节移进 doneWhen，用 update_task(taskId=${tempId}, title, doneWhen) 改短；用户指定要这个标题时除外` : ''}`;
    }
    case 'set_project': {
      const name = tidyProject(String(a.name ?? ''), projectNames(ctx.tasks));
      if (!name) return '错误：name 不能为空';
      const by = parseDeadline(a.byIso);
      if (Number.isNaN(by)) return `错误：byIso 无法解析（${a.byIso}）`;
      await loadProjects();
      const had = hasAim(name);
      await setProjectAim(name, { aim: String(a.aim ?? ''), ...(by ? { by: toDayKey(by) } : {}) });
      ctx.wrote++;
      return !String(a.aim ?? '').trim() ? `已删除项目「${name}」的长远结果` : had ? `已改写项目「${name}」的长远结果` : `已新建项目「${name}」并写明长远结果（向用户说明时，写明是这次新建的）`;
    }
    case 'outline_plan': {
      // No state change — the value is forcing the model to articulate the
      // structure first, then handing back a critique rubric it must apply
      // before materialising. This is the draft→self-critique→revise loop,
      // mediated through the tool result so it fits the existing agent loop.
      const outline = String(a.outline ?? '').trim();
      if (!outline) return '错误：outline 不能为空。先写出缩进大纲再提交。';
      return [
        '已收到草稿。落成 create_task 之前，对照下面逐条自检并修订：',
        '1. 有没有一个统领性的父任务（名字就是这个主题本身）？所有步骤都要用 parentRef 挂在它下面。',
        '2. 名字里有没有用前缀（如「【AI Agent】」）假装分组？有就删掉——分组只靠父子层级。',
        '3. 逐个读标题：短吗、一眼能懂吗、像一件做得完的事吗？有没有他没提过、目标也不需要的作业？有就删。粒度对吗？半小时内的小步骤（读一节、写一段）应进父/子任务的 Progress（update_progress），值得独立成行的才 create_task。每个子任务是「做完能检查的结果」吗？如果是章节或知识点，改写成结果，并给 doneWhen（用户坚持按章节拆的除外：保留章节，给每章一个做完能检查的标准）。',
        '3.1 想象他刚勾掉其中一件：是「总算了结了」，还是「后面还有四个」？后者说明切得太碎：接下来几天要连着做完的内容合成一件，各小节写进它的 doneWhen 或进度清单。',
        '4. 子任务之间该有的先后，都用 link_precedes 串起来了吗？',
        '5. 每个**子任务**给了现实的估时吗？（参考系统提示里的估算校准，别盲目乐观）估时要落在最细的那一层——拆到位了，每个数才好估。',
        '6. 父任务的估时**只写它自己那部分活**了吗？纯统领的父任务（自己没活，全靠子任务完成）应当留空。**别把子任务的时间加进父任务**——合计由 app 自动累加，你不必也不该操这个心。',
        '',
        '修订后**在同一步里一次发完**：create_task 建父任务并给它起 ref（估时留空或只写它自身那部分）+ 各子任务的 create_task（parentRef = 父任务的 ref、各自起 ref、带各自的估时）+ link_precedes 用 ref 串先后。'
      ].join('\n');
    }
    case 'link_subtask': {
      const parentRef = String(a.parentRef ?? '');
      const childRef = String(a.childRef ?? '');
      if (!parentRef || !childRef) return '错误：parentRef 与 childRef 必填';
      ctx.ops.push({ kind: 'linkContains', parentRef, childRef, ...why });
      return `已加入提议：「${titleOfRef(parentRef)}」➜ 子任务「${titleOfRef(childRef)}」`;
    }
    case 'link_precedes': {
      const fromRef = String(a.fromRef ?? '');
      const toRef = String(a.toRef ?? '');
      if (!fromRef || !toRef) return '错误：fromRef 与 toRef 必填';
      ctx.ops.push({ kind: 'linkPrecedes', fromRef, toRef, ...why });
      return `已加入提议：「${titleOfRef(fromRef)}」→ 前置于「${titleOfRef(toRef)}」`;
    }
    case 'update_task': {
      const taskId = String(a.taskId ?? '');
      // Allow targeting a task created in the same batch via its tempId
      // (e.g. a parentless create_task followed by update_task(feasibility) in
      // one turn). `applyChangeSet` resolves the ref at apply time.
      const isInBatchTempId = ctx.ops.some(
        (o) => o.kind === 'createTask' && o.tempId === taskId,
      );
      if (!byId.has(taskId) && !isInBatchTempId) return `错误：未找到任务 ${taskId}`;
      const op: Extract<ChangeOp, { kind: 'updateTask' }> = { kind: 'updateTask', taskId, ...why };
      if (typeof a.planStartIso === 'string' && a.planStartIso.trim()) {
        const ps = parseDeadline(a.planStartIso);
        if (ps === undefined || Number.isNaN(ps) || ps === 0) return `错误：planStartIso 无法解析（${a.planStartIso}）`;
        // The swimlane's left edge is a day, not a moment: start of that day.
        op.planStartAt = startOfDay(ps).getTime();
      }
      // A new task's title is corrected where it stands, not as a second line on the card.
      const fresh = ctx.ops.find((o) => o.kind === 'createTask' && o.tempId === taskId) as Extract<ChangeOp, { kind: 'createTask' }> | undefined;
      const renamed = !!fresh && typeof a.title === 'string' && !!a.title.trim();
      if (fresh && renamed) {
        fresh.title = String(a.title).trim();
        if (typeof a.doneWhen === 'string' && a.doneWhen.trim()) fresh.doneWhen = a.doneWhen.trim();
        const rest = Object.keys(a).filter((k) => !['taskId', 'title', 'doneWhen', 'why'].includes(k));
        if (!rest.length) return `已改为「${fresh.title}」`;
      }
      if (!renamed && typeof a.title === 'string') op.title = a.title;
      if (STATUSES.includes(a.status as TaskStatus)) op.status = a.status as TaskStatus;
      if (typeof a.estimateMinutes === 'number' && a.estimateMinutes > 0)
        op.estimateMinutes = Math.round(a.estimateMinutes);
      if (typeof a.description === 'string') op.description = a.description;
      if (!renamed && typeof a.doneWhen === 'string') op.doneWhen = a.doneWhen.trim();
      if (typeof a.project === 'string') op.project = tidyProject(a.project, projectNames(ctx.tasks));
      const deadline = parseDeadline(a.deadlineIso);
      if (Number.isNaN(deadline)) return `错误：deadlineIso 无法解析（${a.deadlineIso}）`;
      const typeId = labelToTypeId(a.type);
      const was = byId.get(taskId);
      if (was && ((deadline !== undefined && was.deadline !== undefined) || (typeId && !typeLocks(typeId))) && !mayMoveDate(ctx, was, a.userSaid))
        return LOCKED(was.title);
      if (deadline !== undefined) op.deadline = deadline; // 0 = clear, >0 = set
      if (typeId) op.type = typeId;
      if (
        typeof a.feasibilityVerdict === 'string' &&
        ['ok', 'tight', 'overdue'].includes(a.feasibilityVerdict)
      ) {
        op.goalFeasibility = {
          verdict: a.feasibilityVerdict as 'ok' | 'tight' | 'overdue',
          note: typeof a.feasibilityNote === 'string' ? a.feasibilityNote : undefined,
        };
      }
      ctx.ops.push(op);
      return `已加入提议：更新「${titleOfRef(taskId)}」`;
    }
    case 'update_progress': {
      const taskId = String(a.taskId ?? '');
      if (!byId.has(taskId)) return `错误：未找到任务 ${taskId}`;
      const rawItems = Array.isArray(a.items) ? a.items : [];
      const items: Array<{ text: string; checked?: boolean }> = [];
      for (const raw of rawItems) {
        if (!raw || typeof raw !== 'object') continue;
        const text = typeof (raw as { text?: unknown }).text === 'string' ? (raw as { text: string }).text.trim() : '';
        if (!text) continue;
        const checked = (raw as { checked?: unknown }).checked === true ? true : undefined;
        items.push({ text, checked });
      }
      if (items.length === 0) return '错误：items 不能为空';
      ctx.ops.push({ kind: 'updateProgress', taskId, items, ...why });
      return `已加入提议：为「${titleOfRef(taskId)}」追加进度清单（${items.length} 项）`;
    }
    case 'get_today_blocks': {
      const now = Date.now();
      const dayStart = startOfDay(now).getTime();
      const hhmm = (ms: number) => {
        const d = new Date(ms);
        return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      };
      // Individual sessions today, with absolute start/end times so the agent
      // can reason about "今天下午/晚上" instead of guessing. Sorted by start.
      const sessions = ctx.blocks
        .map((b) => {
          const start = Math.max(b.startedAt, dayStart);
          const end = Math.min(b.endedAt ?? now, now);
          return { b, start, end };
        })
        .filter((s) => s.end > s.start)
        .sort((a, b) => a.start - b.start)
        .map(({ b, start, end }) => ({
          taskId: b.taskId,
          title: byId.get(b.taskId)?.title ?? b.taskId,
          start: hhmm(start),
          end: b.endedAt === undefined ? '进行中' : hhmm(end),
          minutes: Math.round((end - start) / 60000),
        }));
      // Per-task rollup for a quick "where did the day go" view.
      const perTask = new Map<string, number>();
      for (const s of sessions) perTask.set(s.taskId, (perTask.get(s.taskId) ?? 0) + s.minutes);
      const rows = [...perTask.entries()]
        .map(([id, minutes]) => ({ taskId: id, title: byId.get(id)?.title ?? id, minutes }))
        .sort((a, b) => b.minutes - a.minutes);
      const totalMin = rows.reduce((s, r) => s + r.minutes, 0);
      return JSON.stringify({
        nowTime: hhmm(now),
        totalMin,
        sessions,
        blocks: rows,
        note:
          sessions.length === 0
            ? '今天暂无任何执行记录（时间块为空）。'
            : undefined,
      });
    }
    case 'add_journal': {
      const text = String(a.text ?? '').trim();
      if (!text) return '错误：text 不能为空';
      const period = PERIODS.includes(a.period as JournalPeriod)
        ? (a.period as JournalPeriod)
        : undefined;
      const taskRefs = Array.isArray(a.relatedTaskIds)
        ? a.relatedTaskIds.filter((x): x is string => typeof x === 'string')
        : undefined;
      ctx.ops.push({
        kind: 'addJournal',
        day: toDayKey(ctx.now()), // zone-independent — lib/calendarDays.ts
        period,
        text,
        taskRefs,
        ...why,
      });
      return `已加入提议：记入每日回顾（${text.slice(0, 30)}…）`;
    }
    case 'remember': {
      const now = String(a.text ?? '').trim() || undefined;
      const was = typeof a.replaces === 'string' ? a.replaces.replace(/^\s*(?:[-*•]|\d+\.)\s+/, '').trim() || undefined : undefined;
      if (!now && !was) return '错误：text 不能为空';
      if (was && !factsOf(getMemory()).some((f) => f.text === was)) return '错误：长期记忆里没有这一条，replaces 须逐字抄写现有条目的全文';
      const section = typeof a.section === 'string' && a.section.trim() ? a.section.trim() : undefined;
      const said = typeof a.said === 'string' ? a.said.trim().slice(0, 200) || undefined : undefined;
      const done = await learn([{ was, now, section, said }], ctx.now());
      ctx.wrote++;
      return done.length ? `已${was ? (now ? '改写' : '删除') : '记住'}：「${(now ?? was)!.slice(0, 60)}」` : '这一条已经记着，无需再记';
    }
    case 'set_rhythm': {
      const said = setRhythm(a.periods);
      if (!said.startsWith('错误')) ctx.wrote++;
      return said;
    }
    case 'read_linked_file':
      ctx.opened = true;
      return readLinkedByName(String(a.name ?? ''));
    case 'look_in_folder':
      ctx.opened = true;
      return lookInFolder(String(a.name ?? ''), String(a.path ?? ''), ctx.now());
    case 'link_folder': {
      const path = String(a.path ?? '').trim();
      const what = String(a.what ?? '').replace(/\s+/g, ' ').trim().slice(0, 200) || undefined;
      const how = String(a.how ?? '').trim() || undefined;
      await loadLinked();
      const had = linkedAt(path);
      if (had) {
        if (what) await noteWhat(had.id, what);
        if (how) await noteHow(had.id, how);
        ctx.wrote++;
        return `「${had.name}」已经可以查看${what || how ? '，说明已更新' : ''}`;
      }
      if (!canLink(path)) return '错误：需要文件夹的完整路径，且不能是整个磁盘';
      const plain = (s: string) => s.replace(/[\\/]+/g, '/').toLowerCase();
      if (!ctx.said.some((s) => plain(s).includes(plain(path).replace(/\/$/, '')))) return '错误：只能提议他自己说过的路径，先问他放在哪里';
      if (!ctx.ops.some((o) => o.kind === 'linkFolder' && plain(o.path) === plain(path))) ctx.ops.push({ kind: 'linkFolder', path, ...(what ? { what } : {}), ...(how ? { how } : {}), ...why });
      return '已加入提议。他同意后，应用会叫你去看一遍，本轮还看不到其中的内容';
    }
    case 'update_rule': {
      const text = String(a.text ?? '').replace(/\s+/g, ' ').trim();
      const { rules } = ctx;
      const n = a.replaces === undefined || a.replaces === null ? undefined : Number(a.replaces);
      const old = n === undefined ? undefined : rules[n - 1]?.text;
      const over = typeof a.over === 'string' && Object.hasOwn(PRINCIPLES, a.over) ? (a.over as Principle) : undefined;
      if (n !== undefined && old === undefined) return `错误：没有第 ${n} 条要求。现有 ${rules.length} 条`;
      if (!text && !old) return '错误：新增时 text 不能为空';
      if (text && rules.some((r) => r.text === text && (!over || r.over === over))) return '这条要求已经记着，不必重复提议';
      // The same one again this turn replaces the earlier proposal.
      const at = ctx.ops.findIndex((o) => o.kind === 'setRule' && (old !== undefined ? o.old === old : o.text === text));
      if (at >= 0) ctx.ops.splice(at, 1);
      ctx.ops.push({ kind: 'setRule', ...(text ? { text } : {}), ...(old !== undefined ? { old } : {}), ...(text && over ? { over } : {}), ...(text && isAspect(a.about) ? { about: a.about } : {}), ...(text && typeof a.said === 'string' && a.said.trim() ? { said: a.said.trim().slice(0, 200) } : {}), ...why });
      return `已加入提议：${text ? `以后「${text}」` : `删除要求「${old}」`}。本轮就按它做`;
    }
    case 'propose_change': {
      const habit = String(a.habit ?? '') as HabitKey;
      if (!(habit in HABITS)) return `错误：没有这个习惯。可用：${Object.keys(HABITS).join('、')}`;
      const action = String(a.action ?? '').trim().slice(0, 120);
      if (!action) return '错误：action 不能为空';
      const days = Math.min(30, Math.max(1, Math.round(Number(a.days)) || 7));
      // One at a time: a second call this turn replaces the first.
      const at = ctx.ops.findIndex((o) => o.kind === 'startChange');
      if (at >= 0) ctx.ops.splice(at, 1);
      ctx.ops.push({ kind: 'startChange', habit, action, days, ...why });
      return `已加入提议：未来 ${days} 天，${action}`;
    }
    case 'end_change': {
      const outcome = a.outcome === 'keep' ? 'keep' : 'drop';
      if (!ctx.ops.some((o) => o.kind === 'endChange')) ctx.ops.push({ kind: 'endChange', outcome, ...why });
      return '已加入提议：结束本次改变';
    }
    case 'list_modules':
      return describeModules(ctx.modules, ctx.moduleLabel);
    case 'propose_setup': {
      const keys = (v: unknown) => (Array.isArray(v) ? v : []);
      const unknown = [...keys(a.add), ...keys(a.remove)].filter((k) => !isFeatureKey(k));
      if (unknown.length) return `错误：没有这些功能：${unknown.join('、')}。先用 list_modules 看目录`;
      // Reasons alone say neither open nor close; "already so" would have the model tell the user it was done.
      if (!keys(a.add).length && !keys(a.remove).length) return '错误：add 与 remove 都为空，**尚未提议任何功能，没有生成审批卡**。把要开启的写进 add、要关闭的写进 remove，重新调用一次';
      const on = new Set(ctx.modules);
      const add = [...new Set(keys(a.add) as FeatureKey[])].filter((k) => !on.has(k));
      const remove = [...new Set(keys(a.remove) as FeatureKey[])].filter((k) => on.has(k) && k !== 'agent');
      if (!add.length && !remove.length) return '无需提议：这些功能已经是这个状态';
      const reasons = keys(a.reasons).flatMap((r) => {
        const o = r as { key?: unknown; why?: unknown };
        return isFeatureKey(o.key) && typeof o.why === 'string' && o.why.trim() ? [{ key: o.key, why: o.why.trim() }] : [];
      });
      // One card per reply. Models name features over several calls, so calls add
      // up; of two that disagree about a feature the later one holds.
      const at = ctx.ops.findIndex((o) => o.kind === 'setModules');
      const prev = at >= 0 ? (ctx.ops.splice(at, 1)[0] as SetupOp) : undefined;
      const join = (old: FeatureKey[] = [], now: FeatureKey[], against: FeatureKey[]) => [...new Set([...old.filter((k) => !against.includes(k)), ...now])];
      const allAdd = join(prev?.add, add, remove);
      const allRemove = join(prev?.remove, remove, add);
      const allReasons = [...(prev?.reasons ?? []).filter((o) => !reasons.some((r) => r.key === o.key)), ...reasons]
        .filter((r) => (allAdd as string[]).includes(r.key) || (allRemove as string[]).includes(r.key));
      ctx.ops.push({ kind: 'setModules', ...(allAdd.length ? { add: allAdd } : {}), ...(allRemove.length ? { remove: allRemove } : {}), reasons: allReasons });
      const names = (list: FeatureKey[]) => list.map((k) => ctx.moduleLabel(featureInfo(k).labelKey)).join('、');
      return `已加入提议：${[add.length ? `开启 ${names(add)}` : '', remove.length ? `关闭 ${names(remove)}` : ''].filter(Boolean).join('；')}`;
    }
    case 'get_day_summary': {
      const now = ctx.now();
      const day = parseDay(a.date, now);
      if (day === null) return `错误：date 无法解析（${String(a.date)}），用 YYYY-MM-DD`;
      if (day > now) return '错误：那一天还没到';
      const d = digestOf(ctx, day);
      const goalTitle = (id?: string) => (id ? byId.get(id)?.title : undefined);
      return JSON.stringify({
        date: localDateString(day),
        isToday: day === startOfDay(now).getTime(),
        totalMin: r0(d.totalMin),
        picks: picksJson(ctx, toDayKey(day)),
        completed: d.completed.map((c) => ({ id: c.taskId, title: c.title, goal: goalTitle(c.goalId) })),
        perTask: d.perTask.slice(0, 20).map((p) => ({ id: p.taskId, title: p.title, minutes: r0(p.minutes), goal: goalTitle(p.goalId) })),
        goals: d.goals.filter((g) => g.state !== 'unsized' || g.todayMin > 0).map((g) => goalJson(ctx, g)),
        stack: describeStack(ctx),
        note:
          d.totalMin === 0
            ? '这一天没有计时记录。没有计时不等于没做事：以 picks 和 completed 为准，别编造。'
            : '先说完成了哪些具体的事（completed、picks）；时长只是记录，不用它评价这一天，也不折算成推进了多少。延期 = 预测更新，不是失败，不要用「落后/逾期/失败」这类字眼。',
      });
    }
    case 'update_today': {
      const today = planDayOf(ctx.now(), ctx.tuning.dayStartHour);
      const on = typeof a.date === 'string' && a.date.trim() ? parseDay(a.date, ctx.now()) : null;
      if (on === null && typeof a.date === 'string' && a.date.trim()) return '错误：日期用 YYYY-MM-DD';
      const day = on === null ? today : toDayKey(on);
      if (day < today) return '错误：只能安排今天或以后的日子';
      const later = day > today ? { later: true as const } : {};
      const ids = (k: string) => (Array.isArray(a[k]) ? [...new Set((a[k] as unknown[]).filter((x): x is string => typeof x === 'string'))] : []);
      const isNew = (id: string) => ctx.ops.some((o) => o.kind === 'createTask' && o.tempId === id);
      const missing = [...ids('add'), ...ids('remove')].filter((id) => !byId.has(id) && !isNew(id));
      if (missing.length) return `错误：未找到任务 ${missing.join('、')}`;
      // What today would hold with everything proposed so far this turn.
      const held = new Set(picksOf(ctx.tasks, day).map((x) => x.id));
      for (const o of ctx.ops) {
        if (o.kind === 'todayAdd' && o.day === day) held.add(o.taskId);
        if (o.kind === 'todayRemove' && o.day === day) held.delete(o.taskId);
      }
      const remove = ids('remove').filter((id) => held.has(id));
      for (const id of remove) held.delete(id);
      const add = ids('add').filter((id) => !held.has(id));
      if (add.length + remove.length === 0) return '无需改动：这些任务已是所要求的状态。';
      const ended = add.filter((id) => byId.has(id) && isOutOfPlay(byId.get(id)!));
      if (ended.length) return `错误：已完成、已放弃或已归档的任务不能加入今天：${ended.map(titleOfRef).join('、')}`;
      for (const id of remove) ctx.ops.push({ kind: 'todayRemove', taskId: id, day, ...why });
      for (const id of add) ctx.ops.push({ kind: 'todayAdd', taskId: id, day, ...later, ...why });
      const many = held.size + add.length;
      return `已加入提议：${later.later ? localDateString(on!) : '今天'} 加入 ${add.map(titleOfRef).join('、') || '无'}；移出 ${remove.map(titleOfRef).join('、') || '无'}${many > MAX_PICKS ? `。这一天将有 ${many} 件，多于默认的 ${MAX_PICKS} 件：除非用户要求全部放在这一天，把次要的移出或改到以后` : ''}`;
    }
    case 'get_today_plan': {
      const now = ctx.now();
      const planDay = planDayOf(now, ctx.tuning.dayStartHour);
      const d = digestOf(ctx);
      const brief = computeMorningBrief({
        tasks: ctx.tasks,
        index: ctx.index,
        digest: d,
        blocks: ctx.blocks,
        now,
        onStack: onStackIds(ctx),
        fallbackMin: ctx.tuning.fallbackEstimateMin,
      });
      return JSON.stringify({
        date: localDateString(now),
        picks: picksJson(ctx, planDay),
        ...aheadJson(ctx, planDay),
        unfinishedLastTime: carriedOver(ctx.tasks, planDay).map((x) => ({ id: x.id, title: x.title, doneWhen: x.doneWhen ?? null })),
        candidates: brief.items.filter((i) => !isPicked(byId.get(i.taskId)!, planDay)).map((i) => ({
          id: i.taskId,
          title: i.title,
          goal: i.goalId === i.taskId ? undefined : byId.get(i.goalId)?.title,
          doneWhen: byId.get(i.taskId)?.doneWhen ?? null,
          minutes: r0(i.minutes),
          minutesIsGuess: i.imputed,
          because: { stack: '在栈里', doing: '上次做到一半', deadline: '目标为按期完成今天要推进' }[i.because],
        })),
        fallingBehind: d.goals.filter((g) => g.state === 'behind' || g.state === 'late').map((g) => goalJson(ctx, g)),
        stack: describeStack(ctx),
        note:
          (dayResult(ctx.tasks, planDay, ctx.tuning.dayStartHour).complete
            ? '今天选定的事已全部完成：告诉他今日已完成、其余时间自由安排，不要再推荐任务，除非他主动要求。'
            : '今天的事已排好，直接说这几件，不要另起炉灶；只有用户想换，或排好的明显不合适时，才用 update_today 调整。') + 'minutesIsGuess=true 的是没估时、按默认值算的。',
      });
    }
    case 'get_time_blocks': {
      const now = ctx.now();
      const from = parseDay(a.fromDate, now);
      const to = parseDay(a.toDate ?? 'today', now);
      if (from === null || to === null) return '错误：日期用 YYYY-MM-DD';
      if (to < from) return '错误：toDate 早于 fromDate';
      const end = addDays(to, 1).getTime();
      const days = new Map<number, { total: number; byGoal: Map<string, number> }>();
      const byTask = new Map<string, number>();
      for (const b of ctx.blocks) {
        let s = Math.max(b.startedAt, from);
        const e0 = Math.min(b.endedAt ?? now, end, now);
        while (s < e0) {
          const d = startOfDay(s).getTime();
          const e = Math.min(e0, addDays(d, 1).getTime());
          const m = (e - s) / 60_000;
          const row = days.get(d) ?? { total: 0, byGoal: new Map<string, number>() };
          row.total += m;
          const g = goalOf(b.taskId, ctx.index);
          row.byGoal.set(g, (row.byGoal.get(g) ?? 0) + m);
          days.set(d, row);
          byTask.set(b.taskId, (byTask.get(b.taskId) ?? 0) + m);
          s = e;
        }
      }
      const title = (id: string) => byId.get(id)?.title ?? id;
      return JSON.stringify({
        from: localDateString(from),
        to: localDateString(to),
        totalMin: r0([...days.values()].reduce((s, r) => s + r.total, 0)),
        days: [...days.entries()]
          .sort((x, y) => x[0] - y[0])
          .map(([d, r]) => ({
            date: localDateString(d),
            totalMin: r0(r.total),
            byGoal: [...r.byGoal.entries()].sort((x, y) => y[1] - x[1]).map(([g, m]) => ({ goal: title(g), minutes: r0(m) })),
          })),
        topTasks: [...byTask.entries()]
          .sort((x, y) => y[1] - x[1])
          .slice(0, 25)
          .map(([id, m]) => ({ id, title: title(id), minutes: r0(m) })),
        note: days.size === 0 ? '这段时间没有任何执行记录。' : undefined,
      });
    }
    case 'get_stack':
      return JSON.stringify(describeStack(ctx, typeof a.version === 'string' && a.version.trim() ? a.version.trim() : undefined));
    case 'update_stack': {
      const ids = (k: string) => (Array.isArray(a[k]) ? (a[k] as unknown[]).filter((x): x is string => typeof x === 'string') : []);
      const push = ids('push');
      const drop = ids('drop');
      if (push.length + drop.length === 0) return '错误：push 和 drop 至少给一个';
      const missing = [...push, ...drop].filter((id) => !byId.has(id) && !ctx.ops.some((o) => o.kind === 'createTask' && o.tempId === id));
      if (missing.length) return `错误：未找到任务 ${missing.join('、')}`;
      for (const id of push) ctx.ops.push({ kind: 'stackPush', taskId: id, ...why });
      for (const id of drop) ctx.ops.push({ kind: 'stackDrop', taskId: id, ...why });
      return `已加入提议：进栈 ${push.map(titleOfRef).join('、') || '无'}；出栈 ${drop.map(titleOfRef).join('、') || '无'}`;
    }
    case 'get_schedule': {
      const now = ctx.now();
      const day = parseDay(a.date, now);
      if (day === null) return '错误：date 用 YYYY-MM-DD';
      const logs = await ctx.loadScheduleLogs(addDays(day, -1).getTime(), addDays(day, 1).getTime());
      const mine = logs.filter((l) => fromDayKey(l.day) === day);
      return JSON.stringify({
        date: localDateString(day),
        periods: ctx.scheduleSlots.map((s) => {
          const { startMs: ws, endMs: we } = slotWindowMs(day, s);
          return {
            name: ctx.slotLabel(s),
            kind: s.kind,
            from: minutesToHHMM(s.startMin),
            to: minutesToHHMM(s.endMin),
            now: now >= ws && now < we,
          };
        }),
        notes: mine
          .sort((x, y) => x.startMin - y.startMin)
          .map((l) => ({
            id: l.id,
            from: minutesToHHMM(l.startMin),
            to: minutesToHHMM(l.endMin),
            text: l.text,
            ...(l.todo ? { checkbox: true, checked: !!l.checked } : {}),
          })),
        note: ctx.scheduleSlots.length === 0 ? '用户没有设置课表节次。' : undefined,
      });
    }
    case 'get_journals': {
      const days = typeof a.days === 'number' && a.days > 0 ? Math.round(a.days) : 7;
      const since = addDays(startOfDay(ctx.now()), -days + 1).getTime();
      const all = await ctx.loadJournals();
      const rows = all
        .filter((j) => fromDayKey(j.day) >= since)
        .sort((x, y) => x.createdAt - y.createdAt)
        .map((j) => ({ date: localDateString(fromDayKey(j.day)), period: j.period ?? null, text: j.text }));
      return JSON.stringify({ days, entries: rows, note: rows.length === 0 ? '这段时间没有每日回顾。' : undefined });
    }
    case 'get_calibration': {
      const profile = profileOf(ctx);
      const history = profile.samples.slice(0, 8).map(({ title, estimateMin, actualMin }) => ({ title, estimateMin, actualMin }));
      const cal = formatCalibration({
        task: { title: '' },
        history,
        bias: { recent: profile.recent, lifetime: profile.lifetime, trend: profile.trend },
      });
      const ms = new Map([...ownSpentMin(ctx)].map(([k, v]) => [k, v * 60_000] as const));
      const accel = formatTypeAcceleration(
        computeAccelerationByType({ allTasks: ctx.tasks, index: ctx.index, ownElapsedByTaskId: ms }),
        typeLabel,
      );
      const q = quantilesOf(ctx);
      const notes = ctx.tasks
        .filter((t) => t.completionNote)
        .sort((x, y) => (y.completionNote!.at ?? 0) - (x.completionNote!.at ?? 0))
        .slice(0, 8)
        .map((t) => `「${t.title}」${{ faster: '比预想快', asExpected: '和预想差不多', slower: '比预想慢' }[t.completionNote!.pace]}${t.completionNote!.note ? `：${t.completionNote!.note}` : ''}`);
      const few =
        profile.lifetime.sampleCount > 0 && profile.lifetime.sampleCount < MIN_SAMPLES_FOR_RANGE
          ? `⚠ 只有 ${profile.lifetime.sampleCount} 个「估过时又计过时」的已完成任务，上面的偏差数字还不可靠：不要只凭它去改用户已有的估时，最多在新估时里稍作参考。`
          : '';
      return [
        '=== 估时校准 ===',
        cal,
        few,
        accel,
        formatSpread(q),
        `截止日期缓冲系数（按用户自己的中位超时算）：×${personalBuffer(q).toFixed(2)}`,
        notes.length ? `用户完成时自己说的：${notes.join('；')}` : '',
      ]
        .filter(Boolean)
        .join('\n');
    }
    case 'audit_tasks': {
      const t0 = ctx.now();
      const open = (t: Task) => !isOutOfPlay(t);
      const kids = (id: string) => ctx.index.childrenOf.get(id) ?? [];
      const goals = ctx.index.rootIds.map((id) => byId.get(id)!).filter((t) => t && open(t));
      const realGoals = goals.filter((g) => isGoalTask(g, ctx.index));
      const leaf = (t: Task) => open(t) && kids(t.id).every((k) => !open(byId.get(k)!));
      const planDay = planDayOf(t0, ctx.tuning.dayStartHour);
      const noDoneWhen = ctx.tasks.filter((t) => leaf(t) && !t.doneWhen && (t.status === 'doing' || isPicked(t, planDay)));
      const used = new Map<string, number>();
      for (const b of ctx.blocks) used.set(b.taskId, (used.get(b.taskId) ?? 0) + ((b.endedAt ?? t0) - b.startedAt) / 60_000);
      const tooLong = ctx.tasks.filter((t) => leaf(t) && (t.estimateMinutes ?? 0) - (used.get(t.id) ?? 0) > LONG_PICK_MIN);
      const leavesNoEstimate = ctx.tasks.filter(
        (t) => open(t) && kids(t.id).every((k) => !open(byId.get(k)!)) && !(t.estimateMinutes && t.estimateMinutes > 0) && rollupSum(t.id, ctx.ownEstimate, ctx.index) === 0,
      );
      const noDeadline = realGoals.filter((g) => g.deadline === undefined);
      const unjudged = realGoals.filter((g) => g.deadline !== undefined && (!g.goalFeasibility || g.goalFeasibility.verdict === 'unknown'));
      const staleJudged = realGoals.filter((g) => g.goalFeasibility && g.goalFeasibility.at < t0 - 14 * DAY_MS);
      const orderClash: string[] = [];
      for (const t of ctx.tasks) {
        if (!open(t) || t.deadline === undefined) continue;
        for (const p of ctx.index.predecessorsOf.get(t.id) ?? []) {
          const pt = byId.get(p);
          if (pt && open(pt) && pt.deadline !== undefined && pt.deadline > t.deadline) {
            orderClash.push(`「${pt.title}」(止${localDateString(pt.deadline)}) 应先于「${t.title}」(止${localDateString(t.deadline)})，但截止更晚`);
          }
        }
      }
      const overdueOpen = ctx.tasks.filter((t) => open(t) && t.deadline !== undefined && t.deadline < t0);
      const stack = describeStack(ctx);
      const list = (arr: Task[], extra?: (t: Task) => string) =>
        arr.slice(0, 40).map((t) => `[${t.id}] ${t.title}${extra ? extra(t) : ''}`);
      return JSON.stringify({
        note: 'items 只列前面一部分，count 才是总数。',
underwayWithoutDoneWhen: { hint: '进行中或今天要做、但没写完成标准的任务——问他做到什么算完，用 update_task 的 doneWhen 补上', items: list(noDoneWhen), count: noDoneWhen.length },
        tooLongForOneSitting: { hint: '单件估时超过 5 小时、又没有拆开的任务——拆成几小时内能做完的具体任务', items: list(tooLong, (t) => `（估${t.estimateMinutes}m）`), count: tooLong.length },
        leavesWithoutEstimate: {
          hint: '没估时的未完成任务——先 get_calibration 再按用户偏差补估时',
          items: list(leavesNoEstimate, (t) => {
            const g = goalOf(t.id, ctx.index);
            return g !== t.id ? `（属于 ${byId.get(g)?.title}）` : '';
          }),
          count: leavesNoEstimate.length,
        },
        goalsWithoutDeadline: { hint: '没截止日期的目标——问他想什么时候完成', items: list(noDeadline), count: noDeadline.length },
        goalsNotJudged: { hint: '有截止但没评估可行性的目标', items: list(unjudged), count: unjudged.length },
        goalsJudgedLongAgo: { hint: '可行性两周以上没更新', items: list(staleJudged), count: staleJudged.length },
        orderClashes: { hint: '先后顺序和截止日期矛盾——用 plan_cascade 顺延后者，或问他哪个对', items: orderClash.slice(0, 20), count: orderClash.length },
        pastDeadline: { hint: '已过截止还没完成——用 plan_cascade 给新日期（预测更新，不是失败）', items: list(overdueOpen, (t) => `（止${localDateString(t.deadline!)}）`), count: overdueOpen.length },
        stackUnestimated: 'unestimated' in stack ? stack.unestimated : [],
        descendantsChecked: ctx.tasks.length,
      });
    }
    case 'plan_cascade': {
      const taskId = String(a.taskId ?? '');
      const t = byId.get(taskId);
      if (!t) return `错误：未找到任务 ${taskId}`;
      let target: number | undefined;
      if (typeof a.newDeadlineIso === 'string' && a.newDeadlineIso.trim()) {
        const ms = parseDeadline(a.newDeadlineIso);
        if (ms === undefined || Number.isNaN(ms) || ms === 0) return `错误：newDeadlineIso 无法解析（${a.newDeadlineIso}）`;
        target = ms;
      } else if (typeof a.delayDays === 'number' && a.delayDays !== 0) {
        if (t.deadline === undefined) return '错误：这个任务还没有截止日期，用 newDeadlineIso 直接给一个';
        target = addDays(t.deadline, Math.round(a.delayDays)).getTime();
      } else {
        return '错误：给 newDeadlineIso 或 delayDays';
      }
      if (t.deadline !== undefined && !mayMoveDate(ctx, t, a.userSaid)) return LOCKED(t.title);
      const held = new Set<string>();
      const shifts = planCascade({
        onLocked: (id) => held.add(id),
        tasks: ctx.tasks,
        index: ctx.index,
        changes: [{ taskId, newDeadline: target }],
        dailyHours: ctx.tuning.dailyHours,
        spentMin: (id) => ownSpentMin(ctx).get(id) ?? 0,
      });
      // Re-planning the same task again replaces the earlier chain.
      for (let i = ctx.ops.length - 1; i >= 0; i--) {
        const o = ctx.ops[i]!;
        if (o.kind === 'updateTask' && o.cascadeOf === taskId) ctx.ops.splice(i, 1);
      }
      const lines: string[] = [];
      for (const s of shifts) {
        const tt = byId.get(s.taskId)!;
        const reason =
          s.reason === 'origin'
            ? (why.why ?? undefined)
            : s.reason === 'after'
              ? `接在「${byId.get(s.causeId!)?.title}」之后，保持原来的 ${s.gapDays} 天间隔`
              : `装下子任务「${byId.get(s.causeId!)?.title}」的新日期`;
        ctx.ops.push({
          kind: 'updateTask',
          taskId: s.taskId,
          deadline: s.to,
          cascadeOf: taskId,
          ...(s.from !== undefined ? { deadlineBefore: s.from } : {}),
          ...(reason ? { why: reason } : {}),
        });
        lines.push(`「${tt.title}」${s.from ? localDateString(s.from) : '无'} → ${localDateString(s.to)}${s.reason === 'origin' ? '' : `（${reason}）`}`);
      }
      const isGoal = !ctx.index.parentOf.has(taskId);
      return [
        `已加入提议：级联顺延 ${shifts.length} 个任务（审批卡里归成一组）：`,
        ...lines,
        shifts.length === 1 ? '后面没有需要跟着挪的任务（都还有余量，或没有后续）。' : '',
        held.size ? `以下任务的截止日期由外界规定，不会移动，按新日期会来不及：${[...held].map((id) => `「${byId.get(id)?.title}」`).join('、')}。向用户说明，并给出减少内容、挪开其他事的办法。` : '',
        isGoal ? '这是目标：同一步用 update_task 更新它的 feasibilityVerdict/Note。' : '',
      ]
        .filter(Boolean)
        .join('\n');
    }
    case 'suggest_replies': {
      const opts = (Array.isArray(a.options) ? a.options : [])
        .filter((x): x is string => typeof x === 'string' && !!x.trim())
        .map((x) => x.trim())
        .slice(0, 4);
      if (opts.length < 2) return '错误：至少给 2 个选项';
      ctx.replies.splice(0, ctx.replies.length, ...opts);
      return `已附上 ${opts.length} 个快捷回复`;
    }
    case 'notebook': {
      const id = String(a.id ?? '');
      const titleOf = (x: string) => ctx.byId.get(x)?.title;
      const has = theNotes().some((e) => e.id === id);
      if (a.action !== 'add' && !has) return `错误：没有 id 为 ${id || '（空）'} 的记事`;
      if (a.action === 'done') return (await closeNote(id, String(a.result ?? ''), ctx.now())) ? '已了结' : '这条此前已了结';
      if (a.action === 'drop') return await dropNote(id), '已删除';
      const due = a.dueIso === undefined || a.dueIso === null || a.dueIso === '' ? undefined : a.dueIso === 'clear' ? null : Date.parse(String(a.dueIso));
      if (typeof due === 'number' && Number.isNaN(due)) return `错误：dueIso 无法解析（${a.dueIso}）`;
      if (typeof due === 'number' && due <= ctx.now()) return '错误：提醒时间已经过去';
      if (a.taskId && !titleOf(String(a.taskId))) return '错误：没有这个任务。新提议的任务要等用户同意后才能关联';
      const every = a.everyDays === undefined || a.everyDays === null ? undefined : Math.round(Number(a.everyDays)) || null;
      const patch: NotePatch = { due, everyDays: every && every > 0 ? Math.min(366, every) : every === undefined ? undefined : null, taskId: a.taskId ? String(a.taskId) : undefined };
      const e = a.action === 'add' ? await addNote({ ...patch, text: String(a.text ?? '') }, ctx.now()) : await editNote(id, { ...patch, ...(a.text ? { text: String(a.text) } : {}) });
      if (!e) return '错误：text 不能为空';
      ctx.wrote++;
      return `已记下：${noteLine(e, titleOf)}${e.everyDays && !e.due ? '。未写 dueIso，不会重复提醒' : ''}`;
    }
    case 'watch_source': {
      await loadSources();
      if (a.action === 'list') return theSources().length ? sourcesNote(theSources()) : '目前没有关注任何来源';
      const url = String(a.url ?? '').trim();
      if (!url) return '错误：url 不能为空';
      if (a.action === 'unfollow') {
        const s = theSources().find((x) => x.url === url || x.feed === url);
        return s ? (await unfollow(s.id), `已停止关注「${s.name}」`) : '错误：没有关注这个地址，先用 list 查看';
      }
      const goal = a.taskId && ctx.byId.has(String(a.taskId)) ? String(a.taskId) : undefined;
      const r = await follow({ url, name: a.name ? String(a.name) : undefined, why: a.why ? String(a.why) : undefined, goal, by: 'assistant' }, ctx.now());
      if ('failed' in r)
        return { address: '错误：地址无效', unreadable: '无法关注：读不到这个网页，或其中没有可供比较的条目。换用该站点的公告页、博客首页或订阅源', full: '错误：关注的来源已达上限，先停止关注没有价值的' }[r.failed];
      return r.already ? `已经在关注「${r.source.name}」` : `已开始关注「${r.source.name}」（${r.source.feed ? '订阅源' : '比较网页上的链接'}），今后的更新才算新消息`;
    }
    case 'engagements': {
      if (!ctx.modules?.includes('preside' as never)) return '错误：「今日行程」没有开启，用 propose_setup 提议开启';
      const agenda = await import('./agenda');
      await agenda.loadAgenda();
      const day = planDayOf(ctx.now?.() ?? Date.now(), ctx.tuning?.dayStartHour ?? 0);
      const items = agenda.theAgenda().day === day ? agenda.theAgenda().items : [];
      if (a.action === 'list') return items.map((x) => `- [${x.id}] ${x.doneAt ? '（已出席）' : ''}${x.title}：${x.question}`).join('\n') || '今天没有行程';
      if (a.action === 'add') {
        if (!ctx.byId.has(String(a.task))) return '错误：task 须是已有的任务；本轮新提议的，等他采纳后再安排';
        const added = await agenda.arrange(day, a);
        if (!added) return '错误：kind、title、question 都要写明';
        ctx.wrote++;
        return '已列入今日行程';
      }
      if (!items.some((x) => x.id === a.id)) return '错误：没有这一场，先用 list 查看';
      if (a.action === 'attended') await agenda.attend(String(a.id), true);
      else await agenda.callOff(String(a.id));
      ctx.wrote++;
      return a.action === 'attended' ? '已标为出席' : '已取消';
    }
    case 'follow_field': {
      const lineage = await import('./lineage');
      await lineage.loadLineage();
      if (a.action === 'list') return lineage.lineageNote() || (lineage.theFields().length ? '已在跟进，尚未画好' : '尚未跟进任何领域');
      const name = String(a.name ?? '').trim();
      if (!name) return '错误：name 不能为空';
      if (a.action === 'leave') return (await lineage.leaveField(name)) ? '已不再跟进' : '错误：没有跟进这个领域';
      const added = await lineage.follow([name], true);
      if (added.length) ctx.wrote++;
      return added.length ? '已开始查证，几分钟后显示在简报页的「领域脉络」' : '已在跟进';
    }
    case 'recall': {
      const { findSaid } = await import('./chats');
      const found = findSaid(String(a.query ?? ''), 12);
      if (!found.length) return '没有找到，可换一个词再查';
      return found.map(({ m }) => {
        const at = m.content.toLowerCase().indexOf(String(a.query).trim().toLowerCase());
        return `- ${m.at ? localDateString(m.at) : ''} ${m.role === 'user' ? '用户' : '你'}：${m.content.slice(Math.max(0, at - 120), at + 280).replace(/\s+/g, ' ')}`;
      }).join('\n');
    }
    case 'web_search': {
      if (ctx.opened) return OPENED;
      const query = String(a.query ?? '').trim();
      if (!query) return '错误：query 不能为空';
      const limit = typeof a.limit === 'number' && a.limit > 0 ? Math.round(a.limit) : 5;
      const found = (await ctx.search?.(query).catch((e: unknown) => (console.warn('[search]', e), ''))) || (await webSearch(query, limit));
      if (!found.startsWith('[web_search]')) ctx.onFound?.(found);
      return found;
    }
    case 'fetch_url': {
      if (ctx.opened) return OPENED;
      const url = String(a.url ?? '').trim();
      if (!url) return '错误：url 不能为空';
      const maxChars =
        typeof a.maxChars === 'number' && a.maxChars > 0 ? Math.round(a.maxChars) : undefined;
      if (ctx.mayOpen && !ctx.mayOpen(url)) return '错误：只能打开列出的或搜索到的网址';
      const from = typeof a.from === 'number' && a.from > 0 ? Math.round(a.from) : 0;
      const page = await (ctx.readPage?.(url) ?? fetchUrl(url, maxChars, from));
      if (page && !page.startsWith('[fetch_url]')) ctx.onPage?.(url, page);
      return page || '[fetch_url] empty page';
    }
    default:
      if (isRecordTool(call.name)) return runRecordTool(call.name, a, ctx);
      return `错误：未知工具 ${call.name}`;
  }
}
