/** Status stored on a Task is just the option's ID — a free-form string, same
 *  as `TaskType`, so the user can add / rename / recolour / delete status
 *  options from the table header menu. See `TaskStatusOption` and the
 *  `useTaskStatuses` hook. The four ids below are seeded on first launch and
 *  carry behaviour (see the STATUS_* constants); renaming an option keeps its
 *  id so behaviour survives, deleting one just disables that one behaviour. */
export type TaskStatus = string;

/** Well-known status ids that drive behaviour beyond a coloured label:
 *   - TODO / ONHOLD  → starting a timer flips the task to DOING
 *   - DOING          → the flip target
 *   - DONE / DROPPED → terminal states (see `isTerminalStatus`); DONE also
 *                      stamps `completedAt` and feeds the stats
 *  They're plain ids (not a closed union) so custom statuses coexist. */
export const STATUS_TODO = 'todo';
export const STATUS_DOING = 'doing';
export const STATUS_ONHOLD = 'onhold';
export const STATUS_DONE = 'done';
export const STATUS_DROPPED = 'dropped';

/** Terminal statuses — the task is finished with, whether shipped (DONE) or
 *  abandoned (DROPPED). They share a visual language (dimmed + struck through)
 *  the same way TODO / ONHOLD are both "still live". Kept as one predicate so
 *  that tiering stays consistent across views instead of scattering
 *  `=== 'done'` checks that silently forget DROPPED. */
export function isTerminalStatus(status: TaskStatus | undefined): boolean {
  return status === STATUS_DONE || status === STATUS_DROPPED;
}

/** Nothing left to plan here: finished, or put away by the user. */
export function isOutOfPlay(task: { status: TaskStatus; archivedAt?: number }): boolean {
  return isTerminalStatus(task.status) || task.archivedAt !== undefined;
}

/** User-editable status option (Notion "status" style). Same shape as
 *  `TaskTypeOption`; persisted via `useTaskStatuses` in localStorage. */
export interface TaskStatusOption {
  id: string;
  label: string;
  color: string;
}

/** Task type stored on a Task is just the option's ID — a free-form string
 *  so the user can rename / add / remove options from the table header menu
 *  without breaking existing references. See `TaskTypeOption` below. */
export type TaskType = string;

/** User-editable type option (Notion "select" style). Persisted via the
 *  `useTaskTypes` hook in localStorage; seeded with 4 defaults on first use
 *  (mission red, grind yellow, forge sky, job orange). IDs are stable —
 *  renaming an option keeps its tasks linked; only deletion strands them. */
export interface TaskTypeOption {
  id: string;
  label: string;
  /** Any CSS colour string (hex / rgb / etc). Stored directly on the option
   *  rather than through a CSS variable so the user can pick any colour, not
   *  just preset slots. */
  color: string;
  /** Deadlines of this type come from outside and are never moved by the app
   *  (lib/lockedDates.ts). Absent: only for Mission. */
  fixedDeadline?: boolean;
}

/** Agent's cached verdict on whether a goal can land by its deadline.
 *  Meaningful only on goals — i.e. parentless top-level tasks. */
export interface TaskFeasibility {
  /** 'ok' = on track, 'tight' = doable but no slack, 'overdue' = needs
   *  scope cut or deadline shift, 'unknown' = never evaluated. */
  verdict: 'ok' | 'tight' | 'overdue' | 'unknown';
  /** One-line rationale shown to the user. */
  note?: string;
  /** When this verdict was computed (ms). */
  at: number;
}

export interface Task {
  id: string;
  title: string;
  description?: string;
  status: TaskStatus;
  type?: TaskType;
  /**
   * @deprecated 目标已改为**结构性推导**：没有 contains 父任务的顶层任务就
   * 是目标。不采用手动勾选：多一列、多一步操作。此字段
   * 仅作旧数据残留，任何代码不得再读写。
   */
  isGoal?: boolean;
  /** Agent's last feasibility verdict — meaningful only on goals (parentless
   *  top-level tasks); set via the update_task tool or the Analytics
   *  evaluate button. */
  goalFeasibility?: TaskFeasibility;
  /**
   * Swimlane planning: the SUBJECTIVE "when I start seriously working on
   * this" moment — the left edge of the goal's bar in the swimlane view.
   * Deliberately NOT the recorded first-timer moment (detail page's
   * "Started" — that's history, system-written); this is a planning knob
   * the user drags freely. The swimlane plans, it doesn't record.
   * Undefined → the view falls back to the task's creation day.
   * Non-indexed — no Dexie migration.
   */
  planStartAt?: number;
  /**
   * Swimlane row index the user parked this goal's bar in. Multiple bars
   * share a row as long as their spans don't overlap. Undefined → the view
   * first-fit packs the bar into the topmost collision-free row.
   * Non-indexed — no Dexie migration.
   */
  swimLane?: number;
  /**
   * Target completion moment — a single timestamp, not a range. User can
   * shift it freely; every change is logged to `DelayRecord` so the history
   * of slips is preserved.
   */
  deadline?: number;
  /** What has to be true for this to count as finished, in the user's words
   *  ("week 1 exercises done and checked"). Non-indexed — no Dexie migration. */
  doneWhen?: string;
  /** The days this was chosen for in the Today view (`lib/today.ts`): `day` is a
   *  `toDayKey`, `at` when it was chosen. Kept after the day has passed: it is
   *  the record of what was promised. Non-indexed — no Dexie migration. */
  plannedFor?: Array<{
    day: number;
    at: number;
    /** The app put it there; nothing was promised. */
    auto?: true;
  }>;
  /**
   * What the app filled in by itself (docs/ai-agent.md 3.2). A field marked
   * here is the app's guess: `deadline` marks a planned date, which the app may
   * move when a day does not go as planned, while an unmarked one is fixed.
   * Changing a field by hand takes its mark off (dexie-store `updateTask`).
   * Non-indexed — no Dexie migration.
   */
  auto?: {
    estimate?: boolean;
    doneWhen?: boolean;
    deadline?: boolean;
    /** Its date comes from the steps under it. */
    parts?: boolean;
    /** When it was looked at, and the title it then had. */
    at?: number;
    title?: string;
  };
  /** @deprecated kept for one-shot migration to `deadline`; not written. */
  scheduledStart?: number;
  /** @deprecated kept for one-shot migration to `deadline`; not written. */
  scheduledEnd?: number;
  estimateMinutes?: number;
  /** What it was given beforehand, once the work ran over and the estimate was
   *  raised (lib/overrun.ts): the measure of how well the user estimates.
   *  Non-indexed — no Dexie migration. */
  estimateWas?: number;
  createdAt: number;
  updatedAt: number;
  completedAt?: number;
  /** When the user archived this task; absent = current. Orthogonal to `status`
   *  on purpose: archiving something unfinished must not claim it was done.
   *  Set on every task of an archived subtree, never inherited, so deleting a
   *  parent cannot change where its children are (docs/views/principles.md V6).
   *  Non-indexed — no Dexie migration. */
  archivedAt?: number;
  /**
   * Stack membership: the moment the user picked this task UP for the current
   * 任务栈 (`docs/views/stack.md`). Set = the task is on the stack right now;
   * undefined = it isn't. Deliberately NOT a deadline — a deadline is a promise
   * to the world (and every change of it writes a `DelayRecord` that feeds the
   * estimate calibration), whereas this is a promise to yourself about the next
   * few days. Mixing the two would pour noise into that calibration.
   *
   * This field is only the CURRENT state; the history lives in the `StackEvent`
   * stream, which is what legs and version numbers are replayed from.
   * Non-indexed — no Dexie migration.
   */
  stackedAt?: number;
  /**
   * What the user said about how a finished task went against its estimate
   * (docs/ai-agent.md C2 完成时结算问答). Asked passively — a one-line strip
   * in the detail panel of a done task, never a popup at the moment of
   * finishing — and skippable forever by simply ignoring it. Feeds the
   * assistant's calibration (`get_task`, `get_calibration`) as the "why" behind
   * the numbers. Non-indexed — no Dexie migration.
   */
  completionNote?: {
    pace: 'faster' | 'asExpected' | 'slower';
    /** Optional one line: why. */
    note?: string;
    at: number;
  };
  /**
   * Position on the relationship-graph canvas. For root tasks these are
   * absolute canvas coordinates; for child tasks they are relative to the
   * parent container's content origin. Undefined until first laid out
   * (seeded lazily when the graph mounts). Non-indexed — no Dexie migration.
   */
  graphX?: number;
  graphY?: number;
  /**
   * User-set size on the relationship-graph canvas. Acts as a desired size for
   * both leaves and containers: the rendered box is `max(graphW/graphH,
   * content-min)`, so a leaf/container can be dragged larger in either axis but
   * never shrinks past its content (a container past its children, a leaf past
   * its wrapped title). `graphW`/`graphH` are each written only by a drag that
   * actually changes that axis (see commitResize) — a width-only resize no
   * longer freezes the height, which was the real cause of "two 2-line titles,
   * different heights". Undefined = auto-sized. Non-indexed — no Dexie migration.
   */
  graphW?: number;
  graphH?: number;
  /** What of its place on the graph the user has settled, which the app then
   *  leaves alone (docs/views/graph.md P6): where its children stand, its own
   *  height on the canvas, its size. `inside: false`: given back to the app. */
  graphHand?: { inside?: boolean; at?: boolean; size?: boolean };
}

export type RelationType = 'contains' | 'precedes';

/** Which edge of a box a precedence arrow leaves from / arrives at. */
export type RelationSide = 'top' | 'bottom' | 'left' | 'right';

export interface TaskRelation {
  id: string;
  fromTaskId: string;
  toTaskId: string;
  type: RelationType;
  createdAt: number;
  /** For `precedes`: the box edge the user dragged the arrow OUT of / dropped
   *  it ON. Honoured by the router so the arrow keeps the shape you drew it
   *  with. Undefined on older relations → the router auto-picks the cleanest
   *  non-crossing sides. */
  fromSide?: RelationSide;
  toSide?: RelationSide;
  /**
   * For `precedes`: the rebar's STORED geometry — the vector from the resolved
   * source port (edge midpoint) to the resolved target port, in world px.
   * 钢筋存库即真理：only user actions may rewrite it — dragging an endpoint
   * task's POSITION (rebased on drop) or creating the line (captured on
   * connect). A size change of either endpoint (resize / new child / title
   * wrap) must instead be absorbed by translating the other endpoint's root so
   * this vector is preserved (docs/views/graph.md P0). Undefined = not yet
   * captured (legacy line, or created outside the graph) → captured from
   * current geometry at the next layout pass. Non-indexed — no Dexie migration.
   */
  railDx?: number;
  railDy?: number;
}

export type EstimateSource = 'manual' | 'ai';

export interface EstimateRecord {
  id: string;
  taskId: string;
  estimateMinutes: number;
  source: EstimateSource;
  rationale?: string;
  createdAt: number;
}

export interface DelayRecord {
  id: string;
  taskId: string;
  /** Previous deadline (timestamp). Was historically named
   *  `previousScheduledEnd` — the field-name change is purely cosmetic; the
   *  underlying Dexie column shape is the same. */
  previousDeadline: number;
  newDeadline: number;
  reason?: string;
  createdAt: number;
}

export type TimeBlockSource = 'manual' | 'auto';

export interface TimeBlock {
  id: string;
  taskId: string;
  startedAt: number;
  endedAt?: number;
  source: TimeBlockSource;
  createdAt: number;
}

/**
 * The user's own verdict on one continuous work session — "did I win that
 * game?" — which is the only input the ranked ladder takes (`src/lib/rank.ts`,
 * Analytics `rankClimb` block).
 *
 * Sessions themselves stay DERIVED (a maximal run of near-contiguous
 * TimeBlocks, see `lib/sessions.ts`); this table only pins a judgement to one.
 * `sessionId` is the session's id = the id of its FIRST TimeBlock, so deleting
 * that block orphans the verdict — acceptable, because the alternative (a
 * stored session entity) would let session boundaries and blocks disagree.
 *
 * No LP is stored anywhere: the whole curve is replayed from these verdicts in
 * chronological order, so re-judging an old session redraws history instead of
 * leaving a stale total behind.
 */
export type SessionVerdictValue = 'win' | 'loss' | 'skip';

export interface SessionResult {
  /** Session id — the id of the session's first TimeBlock. */
  sessionId: string;
  verdict: SessionVerdictValue;
  /** Session start, denormalised so the ladder can order games without
   *  re-deriving every session from blocks first. */
  startedAt: number;
  /** When the user made the call (not when the session ran). */
  ratedAt: number;
}

/**
 * A session's KDA — the user's own scoring of how a sitting went, in the shape
 * the ranked ladder already borrows from (`docs/views/timer.md` M0–M7).
 *
 * Three rules, all the user's (2026-08-23):
 *
 *  1. **Nothing is bound to a lap.** A kill / death / assist is a subjective
 *     call about the sitting as a whole — "that was a good push", "I lost that
 *     stretch" — not an attribute of whichever task the clock happened to be
 *     on. So it lives on the session, keyed by the session's first block id,
 *     exactly like `SessionResult`.
 *  2. **The verdict is never derived from it.** Win/loss stays a decision the
 *     user makes; a 9/1/4 does not make a session a win, and 0/0/0 does not
 *     make it a loss.
 *  3. **0/0/0 is a normal outcome, not an empty one.** Scoring
 *     is optional every time. Nothing anywhere may
 *     nag about an unscored session or treat it as incomplete.
 */
export interface SessionKda {
  /** Session id — the id of the session's first TimeBlock, as `SessionResult`. */
  sessionId: string;
  kills: number;
  deaths: number;
  assists: number;
  /** Session start, denormalised so a list can order sittings without
   *  re-deriving every session from blocks first. */
  startedAt: number;
  updatedAt: number;
}

/**
 * A game the user added BY HAND to the ranked record — one that happened away
 * from the desk, so no timer ever ran for it (2026-10-29: effort away from the desk
 * can be won or lost just as clearly).
 *
 * It is a session in every way the ladder cares about except where it came
 * from: its `id` plays the role of a session id, so its verdict and K/D/A live
 * in the SAME `sessionResults` / `sessionKda` tables keyed by it, and the
 * record list judges it with the same three buttons. What a timed session
 * derives, this one states:
 *
 *  - `title` instead of "the goal it spent most minutes on" — there are no
 *    minutes, so the user names it.
 *  - `mode` instead of classifying by duration — there is no duration, so the
 *    user picks ranked (full LP) or ARAM (`aramWeight`). Never a remake: a game
 *    you bothered to write down is a game.
 *  - `playedAt` instead of the first block's start — where it sits in the
 *    ladder's chronological replay.
 */
export interface ManualGame {
  id: string;
  title: string;
  mode: 'ranked' | 'aram';
  playedAt: number;
  createdAt: number;
  updatedAt: number;
}

/**
 * One thing that happened to the stack. See `src/lib/stack.ts` for the engine
 * that replays these into legs (任务栈) and version numbers, and
 * `docs/views/stack.md` for why the stack exists at all.
 *
 *   - `push`  the user picked a task up
 *   - `pop`   a task left the stack because it was FINISHED (auto-recorded when
 *             a stacked task reaches a terminal status)
 *   - `drop`  the user put a task back down unfinished
 *   - `close` closing — the user declared this leg over. The ONLY thing that ends a
 *             leg: an empty stack does not, because a leg's length must never be
 *             decided by anything but the user (a preset length would make it a
 *             sentence to serve, not a campaign). Members still on the stack are
 *             carried into the next leg.
 *   - `name`  the name the user gave a leg that is STILL RUNNING (clicking its
 *             version number). Carries no task and changes nothing about scope;
 *             there is at most one per leg — renaming patches it. At closing the
 *             leg's current name is copied onto the `close` event, which is where
 *             a closed leg's name lives from then on (2026-10-01: nameable from the
 *             start, so it is clear what this stack is for).
 *
 * The whole history is replayed from this stream every time, so nothing derived
 * (a leg's span, its version numbers, its cleared count) is ever stored and can
 * never go stale — the same rule the ranked ladder follows with `SessionResult`.
 */
export type StackEventKind = 'push' | 'pop' | 'drop' | 'close' | 'name';

export interface StackEvent {
  id: string;
  /** When it happened (ms). Replay order. */
  at: number;
  kind: StackEventKind;
  /** Absent on `close` and `name`, which are about the leg rather than any one task. */
  taskId?: string;
  /**
   * The leg's name — set on a `name` event while the leg runs, and on the
   * `close` event once it has been called (copied over at closing).
   *
   * It lives on the event rather than on any derived record because a leg IS a
   * replay (S4): the stream is the only thing persisted, so the one piece of a
   * leg the user authors has to be a fact in the stream too. Optional, and
   * empty means unnamed — a name is a thing you get to give, never a toll you
   * have to pay to end a campaign. Non-indexed — no Dexie migration.
   */
  name?: string;
}

/** Daily reflection. The agent turns a spoken recap into a dated
 *  entry that gives the day's fragmented time blocks meaning. */
export type JournalPeriod = 'morning' | 'afternoon' | 'evening';

export interface JournalEntry {
  id: string;
  /** The date the entry belongs to: a `toDayKey` (zone-independent), or the
   *  local-midnight timestamp entries held before 2026-10-05. Read it only
   *  through `fromDayKey` (docs/views/principles.md V4). */
  day: number;
  period?: JournalPeriod;
  text: string;
  /** Tasks this reflection touched (optional links for context). */
  taskIds?: string[];
  createdAt: number;
}

/**
 * 课表视图里用户自己写下的一条记录（`docs/views/schedule.md` 第八部分 K0–K8）。
 *
 * 和 `TimeBlock` 是两种东西，别混：TimeBlock 是**机器记下的事实**（计时键按下
 * 到松开），这一条是**用户自己写的一句话**——「这一节我在干什么」。两者在同一
 * 格里并排显示，互不推导（K2）。
 *
 * 锚在时间上，不锚在节次 id 上：`day` + `startMin/endMin` 就是它的全部位置信息，
 * 落在哪一行由 `lib/schedule.ts` 的 `slotForRange` 算（重叠最多者胜）。理由见
 * 那个模块的头注——课表本身是用户资产、随时会改，存 slotId 就等于给自己留两个
 * 真理源。
 */
export interface ScheduleLog {
  id: string;
  /** 这条记录属于哪一天。已索引。新写入的是 `toDayKey`（那个日期的 UTC 零点，
   *  任何时区都是同一个数）；2026-10-05 以前写的是当时的本地零点。两种都只能经
   *  `fromDayKey` 读——`useScheduleLogs` 在边界上统一换算（docs/views/principles.md V4）。 */
  day: number;
  /** 当天零点起算的**钟面**分钟数（夏令时那天 08:00 仍是 480，不是"零点后 8 小时"）。写下时取的是那一格的窗口，之后用户可以改。 */
  startMin: number;
  /** 同上；`<= startMin` 表示跨过零点。 */
  endMin: number;
  /** 自然语言，随便写。空字符串不存——一条没有字的记录就是不存在。 */
  text: string;
  /**
   * 这条是在哪个模式下写的，**只在那个模式里显示**（K7.1，2026-10-12 定：
   * 在一个模式里写的记录不出现在另一个模式里，这样回顾时才看得出那天用的是
   * 哪个模式）。不建索引，不需要 Dexie 迁移。
   * 2026-10-12 以前写的记录没有这个字段，由 `lib/schedule.ts` 的 `logLayoutOf`
   * 从时间窗推出来（只读推断，不回写用户数据）。
   */
  layout?: ScheduleLayout;
  /**
   * 这一条是不是一个**勾选块**（Notion 的 to-do，K8，2026-10-12 定：能勾选、
   * 能拖到别的小时上，课表就可以用来做短时计划）。
   * 新写的默认是；`undefined` = 2026-10-12 以前写的纯文字记录（那时
   * 它们是「我干了什么」的回顾，不是计划），读的时候照旧当纯文字，不回写。
   * 编辑器里能来回切。不建索引，不需要 Dexie 迁移。
   */
  todo?: boolean;
  /** 勾选块勾上了没有。只由用户自己点，视图不推导、不催、不统计（K2）。 */
  checked?: boolean;
  /**
   * 格子里的显示顺序键。没有时退回 `createdAt`——写下的顺序就是显示顺序（V0）；
   * 用户拖着一块插到两块之间时，取两边顺序键的中点写进来。只有用户的手会改它。
   */
  order?: number;
  createdAt: number;
  updatedAt: number;
}

/** 一条记录能被改的部分：字、时间窗（拖到别的格子）、模式、勾选、顺序键。 */
export type ScheduleLogPatch = Partial<
  Pick<ScheduleLog, 'text' | 'startMin' | 'endMin' | 'day' | 'layout' | 'todo' | 'checked' | 'order'>
>;

/** 课表视图的两种切法（K7）。 */
export type ScheduleLayout = 'timetable' | 'hourly';

/**
 * @deprecated 「目标即任务」(docs/ai-agent.md X1) 判定独立 Goal 模型违宪：
 * 目标必须是 table/graph 里点得到的真实 Task（`Task.isGoal`）。此接口仅供
 * dexie-store 的 v10 一次性迁移（goals 表 → isGoal 任务 + contains 关系）
 * 读取旧数据用，任何新代码不得引用。v11 已删除 goals 表。
 */
export interface Goal {
  id: string;
  /** Short user-facing label, e.g. "Pass finals + ace internship interviews". */
  title: string;
  /** Optional long-form rationale / scope, markdown. */
  description?: string;
  /** Target completion timestamp — the date by which the user wants
   *  every linked task to be done. The agent measures distance to here. */
  targetAt: number;
  /** Tasks the user has placed under this goal. Many goals can share a
   *  task; the agent uses union semantics when scoring "all done by
   *  targetAt". */
  taskIds: string[];
  /** Cached feasibility verdict from the last agent evaluation. */
  feasibility?: {
    /** 'ok' = on track, 'tight' = doable but no slack, 'overdue' = needs
     *  scope cut or deadline shift, 'unknown' = never evaluated. */
    verdict: 'ok' | 'tight' | 'overdue' | 'unknown';
    /** One-line rationale shown to the user. */
    note?: string;
    /** When this verdict was computed (ms). */
    at: number;
  };
  createdAt: number;
  updatedAt: number;
}

/**
 * One model call's token cost — written by the AI provider wrapper on every
 * `chat()` return and aggregated into the Analytics daily-token chart.
 *
 * Persisted (rather than just kept in chat-message memory) so the chart sees
 * every call, including: intermediate tool-calling steps inside a run, the
 * rolling-summary calls, AI-estimate runs from the task detail panel,
 * deadline-shift / feasibility runs, the once-per-day analytics action-state
 * suggestion — none of which surface in the agent transcript.
 */
export interface TokenUsageRecord {
  id: string;
  /** Wall-clock ms when the call returned. */
  at: number;
  /** Tokens in the request (prompt + history + tools). */
  prompt: number;
  /** Tokens in the model's response. */
  completion: number;
  /** Sum of the two — what the user pays for. */
  total: number;
  /** Of `prompt`, the tokens the provider served from its prefix cache (billed
   *  at a discount). Absent on records written before 2026-10-22 and on
   *  backends that don't report it. Not indexed — no schema change. */
  cached?: number;
  /** Short human-readable tag for what initiated this call (e.g. `agent`,
   *  `estimate`, `summary`, `feasibility`). Optional; absent on calls from
   *  paths that don't bother tagging. Surfaced as the bar segment's tooltip
   *  in the Analytics chart. */
  source?: string;
  /** Model name string from the provider at call time. Stored so a future
   *  per-model breakdown can be added without backfilling. Optional because
   *  not every wrapper sets it. */
  model?: string;
}

export type ViewKey =
  | 'today'
  | 'checklist'
  | 'table'
  | 'calendar'
  | 'kanban'
  | 'graph'
  | 'stack'
  | 'swimlane'
  | 'timeline'
  | 'timeBlocks'
  | 'schedule'
  | 'diary'
  | 'analytics'
  | 'agent';
