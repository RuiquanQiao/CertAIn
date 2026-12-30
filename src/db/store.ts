import type {
  DelayRecord,
  EstimateRecord,
  JournalEntry,
  ManualGame,
  SessionKda,
  SessionResult,
  StackEvent,
  StackEventKind,
  Task,
  TaskRelation,
  TimeBlock,
  ScheduleLog,
  ScheduleLogPatch,
  TokenUsageRecord,
} from '@/types/domain';

export interface TaskStore {
  listTasks(): Promise<Task[]>;
  getTask(id: string): Promise<Task | undefined>;
  createTask(input: Omit<Task, 'id' | 'createdAt' | 'updatedAt'>): Promise<Task>;
  updateTask(id: string, patch: Partial<Task>): Promise<Task>;
  deleteTask(id: string): Promise<void>;
  /** Archive (`at` = when) or bring back (`undefined`) many tasks at once, in
   *  one transaction. Leaves `updatedAt` alone: nothing about them was edited. */
  setArchived(ids: string[], at: number | undefined): Promise<void>;
  /** Write planned dates, all or none: closed halfway, a half-moved plan would
   *  look finished. A task whose date is no longer `from` keeps it. Returns the
   *  ids that moved. */
  movePlanned(moves: Array<{ taskId: string; from?: number; to: number }>): Promise<Set<string>>;

  listRelations(): Promise<TaskRelation[]>;
  createRelation(input: Omit<TaskRelation, 'id' | 'createdAt'>): Promise<TaskRelation>;
  /** Patch a relation's non-identity fields (ports, stored rebar vector). */
  updateRelation(id: string, patch: Partial<Omit<TaskRelation, 'id' | 'createdAt'>>): Promise<void>;
  deleteRelation(id: string): Promise<void>;

  listEstimates(taskId: string): Promise<EstimateRecord[]>;
  /** Every estimate ever recorded, for every task, oldest-first.
   *
   *  This is the estimate's HISTORY, and it is what lets a closed campaign show
   *  the numbers it had at closing instead of the ones you believe today — "what
   *  did I think this weighed back then?" is answered by replaying this list up
   *  to that moment, so nothing has to be snapshotted (`lib/estimateHistory`).
   *  One row per estimate change; a few thousand over years. */
  listAllEstimates(): Promise<EstimateRecord[]>;
  /** Log an estimate change. `estimateMinutes: 0` means CLEARED — the task went
   *  back to having no estimate. Recording the clear matters as much as
   *  recording a value: without it, "the estimate as of last Tuesday" would
   *  keep reporting a number the task no longer had. */
  recordEstimate(input: Omit<EstimateRecord, 'id' | 'createdAt'>): Promise<EstimateRecord>;
  /** Remove one estimate row — only for undoing an accepted agent proposal
   *  (`agent/undo.ts`): an estimate the user took back must not stay in the
   *  calibration history as if they had believed it. */
  deleteEstimate(id: string): Promise<void>;

  listDelays(taskId: string): Promise<DelayRecord[]>;
  /** Every deadline move, oldest first (the agent's "how often does this slip"). */
  listAllDelays(): Promise<DelayRecord[]>;
  recordDelay(input: Omit<DelayRecord, 'id' | 'createdAt'>): Promise<DelayRecord>;
  /** Same reason as `deleteEstimate`: an undone deadline move is not a slip. */
  deleteDelay(id: string): Promise<void>;

  listTimeBlocks(opts?: { taskId?: string; from?: number; to?: number }): Promise<TimeBlock[]>;
  startTimeBlock(taskId: string): Promise<TimeBlock>;
  /** Stop a TimeBlock; defaults to Date.now() if endedAt is omitted. */
  stopTimeBlock(id: string, endedAt?: number): Promise<TimeBlock>;
  /** Hard-delete a TimeBlock. Used by the raw-data inspector to nuke
   *  stray / accidental blocks. */
  deleteTimeBlock(id: string): Promise<void>;
  /** Correct a recorded block after the fact — which task it belongs to, when
   *  it started, when it ended. Used by the raw-data inspector's row editor. */
  updateTimeBlock(
    id: string,
    patch: Partial<Pick<TimeBlock, 'taskId' | 'startedAt' | 'endedAt'>>,
  ): Promise<TimeBlock>;

  /** Every session the user has judged, oldest-first. The ranked ladder
   *  (`lib/rank.ts`) replays this list, so order is part of the contract.
   *  Cheap — one row per work session, a few thousand over years. */
  listSessionResults(): Promise<SessionResult[]>;
  /** Upsert one session's verdict; `ratedAt` is stamped here. */
  putSessionResult(input: Omit<SessionResult, 'ratedAt'>): Promise<SessionResult>;
  /** Un-judge a session — it goes back to the "not yet rated" queue. */
  deleteSessionResult(sessionId: string): Promise<void>;

  /** Every sitting the user has scored, oldest-first. Absent = never scored,
   *  which reads as 0/0/0 and is never nagged about (see `SessionKda`). */
  listSessionKda(): Promise<SessionKda[]>;
  getSessionKda(sessionId: string): Promise<SessionKda | undefined>;
  /** Upsert one sitting's K/D/A; `updatedAt` is stamped here. */
  putSessionKda(input: Omit<SessionKda, 'updatedAt'>): Promise<SessionKda>;

  /** Every game the user added by hand to the ranked record, oldest-first (see
   *  `ManualGame`). Their verdicts and K/D/A sit in the two tables above, keyed
   *  by the game's id. */
  listManualGames(): Promise<ManualGame[]>;
  createManualGame(
    input: Omit<ManualGame, 'id' | 'createdAt' | 'updatedAt'>,
  ): Promise<ManualGame>;
  /** Rename it, switch its mode, or move it in time; `updatedAt` is re-stamped. */
  updateManualGame(
    id: string,
    patch: Partial<Pick<ManualGame, 'title' | 'mode' | 'playedAt'>>,
  ): Promise<ManualGame>;
  /** Delete the game together with its verdict and K/D/A — a deleted game must
   *  not leave a result behind for the ladder to replay. */
  deleteManualGame(id: string): Promise<void>;

  /** Everything that ever happened to the stack, oldest-first — the only thing
   *  persisted about legs (任务栈). `lib/stack.ts` replays it into legs, version
   *  numbers and the burn-down every time, so nothing derived can go stale.
   *  Cheap: a handful of rows per leg. */
  listStackEvents(): Promise<StackEvent[]>;
  /** Append one event; `at` is stamped here unless the caller supplies it.
   *  `name` is only meaningful on a `close` — the name given at closing. */
  appendStackEvent(
    kind: StackEventKind,
    taskId?: string,
    at?: number,
    name?: string,
  ): Promise<StackEvent>;
  /** Patch one event in place. Today only the `close` event's name, so a leg
   *  can be renamed after the fact — a name typed once at closing must not be a
   *  trap you can never correct. */
  updateStackEvent(id: string, patch: Partial<Pick<StackEvent, 'name'>>): Promise<void>;
  /** Erase one event. Only for repairing history (a mis-click), which is
   *  meaningful precisely because the whole curve is replayed from the stream. */
  deleteStackEvent(id: string): Promise<void>;

  /** Every schedule note ever written, oldest-first by `day`. Cheap: a handful
   *  of short strings per day. Optional `from`/`to` bound it by day timestamp so
   *  the view can load just the window it is showing plus a margin. */
  listScheduleLogs(opts?: { from?: number; to?: number }): Promise<ScheduleLog[]>;
  /** Write one note. `createdAt`/`updatedAt` are stamped here. */
  createScheduleLog(
    input: Omit<ScheduleLog, 'id' | 'createdAt' | 'updatedAt'>,
  ): Promise<ScheduleLog>;
  /** Patch a note's text, its window (a drag to another cell), its checkbox or
   *  its order key; `updatedAt` is re-stamped. */
  updateScheduleLog(id: string, patch: ScheduleLogPatch): Promise<ScheduleLog>;
  deleteScheduleLog(id: string): Promise<void>;

  listJournals(): Promise<JournalEntry[]>;
  createJournal(input: Omit<JournalEntry, 'id' | 'createdAt'>): Promise<JournalEntry>;
  deleteJournal(id: string): Promise<void>;

  /** Append one model-call's token cost. The `at` timestamp is set by the
   *  caller (so the wrapper can use the moment the response arrived). */
  recordTokenUsage(input: Omit<TokenUsageRecord, 'id'>): Promise<TokenUsageRecord>;
  /** All token usage records, newest-first. Inexpensive — a typical app
   *  accumulates a few hundred per week, not enough to need pagination. */
  listTokenUsage(opts?: { from?: number; to?: number }): Promise<TokenUsageRecord[]>;

  /** Read a raw value previously written via `setKV`. Returns `undefined`
   *  when the key has never been written. Values are JSON-serialisable
   *  objects/strings; storage size is bounded only by IndexedDB's quota, so
   *  this is the right home for things that used to live in localStorage
   *  (chat transcripts with image data URLs and extracted file text). */
  getKV<T = unknown>(key: string): Promise<T | undefined>;
  /** Upsert a raw value. Passing `undefined` deletes the row. */
  setKV<T = unknown>(key: string, value: T | undefined): Promise<void>;
  /** Every raw value whose key starts with `prefix`. */
  listKV(prefix: string): Promise<{ key: string; value: unknown }[]>;
}
