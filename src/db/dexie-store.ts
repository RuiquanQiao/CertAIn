import Dexie, { type Table } from 'dexie';
import { nanoid } from 'nanoid';
import type {
  DelayRecord,
  EstimateRecord,
  Goal,
  JournalEntry,
  ManualGame,
  SessionKda,
  SessionResult,
  StackEvent,
  Task,
  TaskRelation,
  TimeBlock,
  ScheduleLog,
  TokenUsageRecord,
} from '@/types/domain';
import type { TaskStore } from './store';
import { activeLibrary } from '@/lib/library/registry';
import { TABLE_KEYS, TABLE_NAMES, encodeTable, type LibraryDump, type Row } from '@/lib/library/format';
import { notifyDeadlineMoved } from '@/lib/deadlineEvents';

/** Anything stored in the `delays` table prior to v2: the previous/new
 *  deadline timestamps were named after the now-defunct `scheduledEnd`. */
type LegacyDelay = DelayRecord & {
  previousScheduledEnd?: number;
  newScheduledEnd?: number;
};

/** A single key-value row. Used for arbitrary opaque blobs (e.g. the agent
 *  chat transcript) that don't deserve their own typed table but outgrew
 *  localStorage's 5 MB quota — image data URLs and extracted PDF/Word text
 *  can fill that in a single long thread. */
interface KVRow {
  key: string;
  value: unknown;
}

class CertainDb extends Dexie {
  tasks!: Table<Task, string>;
  relations!: Table<TaskRelation, string>;
  estimates!: Table<EstimateRecord, string>;
  delays!: Table<DelayRecord, string>;
  timeBlocks!: Table<TimeBlock, string>;
  journals!: Table<JournalEntry, string>;
  scheduleLogs!: Table<ScheduleLog, string>;
  tokenUsage!: Table<TokenUsageRecord, string>;
  sessionResults!: Table<SessionResult, string>;
  sessionKda!: Table<SessionKda, string>;
  manualGames!: Table<ManualGame, string>;
  stackEvents!: Table<StackEvent, string>;
  kv!: Table<KVRow, string>;

  constructor(name: string) {
    super(name);
    this.version(1).stores({
      tasks: 'id, status, scheduledStart, scheduledEnd, createdAt, updatedAt',
      relations: 'id, fromTaskId, toTaskId, type',
      estimates: 'id, taskId, createdAt',
      delays: 'id, taskId, createdAt',
      timeBlocks: 'id, taskId, startedAt, endedAt',
    });
    // v3: tasks gain `plannedFor` — the Calendar's planning slot (start
    // timestamp of a 5-hour block). Index so calendar week queries are
    // cheap. No data migration: the field is optional, undefined by default.
    this.version(3).stores({
      tasks: 'id, status, deadline, plannedFor, type, createdAt, updatedAt',
      relations: 'id, fromTaskId, toTaskId, type',
      estimates: 'id, taskId, createdAt',
      delays: 'id, taskId, createdAt',
      timeBlocks: 'id, taskId, startedAt, endedAt',
    });
    // v2: `scheduledStart` / `scheduledEnd` retired in favour of a single
    // `deadline` timestamp; tasks gain a `type` discriminator (mission /
    // grind / forge / job). DelayRecord field names follow.
    this.version(2)
      .stores({
        tasks: 'id, status, deadline, type, createdAt, updatedAt',
        relations: 'id, fromTaskId, toTaskId, type',
        estimates: 'id, taskId, createdAt',
        delays: 'id, taskId, createdAt',
        timeBlocks: 'id, taskId, startedAt, endedAt',
      })
      .upgrade(async (tx) => {
        // Migrate Task.scheduledEnd → Task.deadline (preserve user's data).
        await tx
          .table<Task>('tasks')
          .toCollection()
          .modify((task) => {
            if (task.deadline === undefined && task.scheduledEnd !== undefined) {
              task.deadline = task.scheduledEnd;
            }
            // Drop the old fields so they don't linger forever.
            delete task.scheduledStart;
            delete task.scheduledEnd;
          });
        // Migrate DelayRecord field renames.
        await tx
          .table<LegacyDelay>('delays')
          .toCollection()
          .modify((d) => {
            if (d.previousDeadline === undefined && d.previousScheduledEnd !== undefined) {
              d.previousDeadline = d.previousScheduledEnd;
            }
            if (d.newDeadline === undefined && d.newScheduledEnd !== undefined) {
              d.newDeadline = d.newScheduledEnd;
            }
            delete d.previousScheduledEnd;
            delete d.newScheduledEnd;
          });
      });
    // v4: daily reflection journal (the agent's daily reviews). New table
    // only — no data migration. Indexed by day for date-grouped reads.
    this.version(4).stores({
      tasks: 'id, status, deadline, plannedFor, type, createdAt, updatedAt',
      relations: 'id, fromTaskId, toTaskId, type',
      estimates: 'id, taskId, createdAt',
      delays: 'id, taskId, createdAt',
      timeBlocks: 'id, taskId, startedAt, endedAt',
      journals: 'id, day, createdAt',
    });
    // v5: anchor goals (see Goal in types/domain.ts). New table only — no
    // data migration. Indexed by targetAt for the upcoming "next deadline"
    // surface; taskIds is not indexed (multiEntry queries are rare and we
    // already filter goals in memory).
    this.version(5).stores({
      tasks: 'id, status, deadline, plannedFor, type, createdAt, updatedAt',
      relations: 'id, fromTaskId, toTaskId, type',
      estimates: 'id, taskId, createdAt',
      delays: 'id, taskId, createdAt',
      timeBlocks: 'id, taskId, startedAt, endedAt',
      journals: 'id, day, createdAt',
      goals: 'id, targetAt, createdAt, updatedAt',
    });
    // v6: per-call AI token usage log. New table only — no data migration.
    // `at` is indexed so the analytics chart can range-query the last N days
    // cheaply.
    this.version(6).stores({
      tasks: 'id, status, deadline, plannedFor, type, createdAt, updatedAt',
      relations: 'id, fromTaskId, toTaskId, type',
      estimates: 'id, taskId, createdAt',
      delays: 'id, taskId, createdAt',
      timeBlocks: 'id, taskId, startedAt, endedAt',
      journals: 'id, day, createdAt',
      goals: 'id, targetAt, createdAt, updatedAt',
      tokenUsage: 'id, at',
    });
    // v7: arbitrary key-value blobs (currently the agent chat transcript +
    // rolling summary). New table only — no data migration. Lives in
    // IndexedDB so large attachments (images, extracted PDF text) don't push
    // against localStorage's 5 MB cap.
    this.version(7).stores({
      tasks: 'id, status, deadline, plannedFor, type, createdAt, updatedAt',
      relations: 'id, fromTaskId, toTaskId, type',
      estimates: 'id, taskId, createdAt',
      delays: 'id, taskId, createdAt',
      timeBlocks: 'id, taskId, startedAt, endedAt',
      journals: 'id, day, createdAt',
      goals: 'id, targetAt, createdAt, updatedAt',
      tokenUsage: 'id, at',
      kv: '&key',
    });
    // v8: retire `plannedFor`. The Calendar now places tasks by `deadline`
    // alone — no parallel "when I'll work on it" field. Drop the index and
    // strip the field from existing rows so the model is honest.
    this.version(8)
      .stores({
        tasks: 'id, status, deadline, type, createdAt, updatedAt',
        relations: 'id, fromTaskId, toTaskId, type',
        estimates: 'id, taskId, createdAt',
        delays: 'id, taskId, createdAt',
        timeBlocks: 'id, taskId, startedAt, endedAt',
        journals: 'id, day, createdAt',
        goals: 'id, targetAt, createdAt, updatedAt',
        tokenUsage: 'id, at',
        kv: '&key',
      })
      .upgrade(async (tx) => {
        await tx
          .table<Task & { plannedFor?: number }>('tasks')
          .toCollection()
          .modify((task) => {
            delete task.plannedFor;
          });
      });
    // v9: retire the `blocked` status (replaced by `onhold` + `dropped`). No
    // schema change — remap existing rows so no task is left on a status value
    // the UI no longer knows how to render. `blocked` ("stuck / can't proceed")
    // maps most naturally to `onhold` ("parked for now"); the user can flip any
    // that were really abandoned to `dropped` by hand.
    this.version(9)
      .stores({
        tasks: 'id, status, deadline, type, createdAt, updatedAt',
        relations: 'id, fromTaskId, toTaskId, type',
        estimates: 'id, taskId, createdAt',
        delays: 'id, taskId, createdAt',
        timeBlocks: 'id, taskId, startedAt, endedAt',
        journals: 'id, day, createdAt',
        goals: 'id, targetAt, createdAt, updatedAt',
        tokenUsage: 'id, at',
        kv: '&key',
      })
      .upgrade(async (tx) => {
        await tx
          .table<Task>('tasks')
          .toCollection()
          .modify((task) => {
            if ((task.status as string) === 'blocked') task.status = 'onhold';
          });
      });
    // v10: 「目标即任务」(docs/ai-agent.md X1) — fold the standalone `goals`
    // table into Tasks. Each Goal becomes a real Task (isGoal=true, its
    // targetAt lands on `deadline`, feasibility carries over), and the old
    // `taskIds` links become `contains` relations so the goal-task's subtree
    // IS the goal's scope. A linked task that already has a parent keeps it
    // (the tree index is single-parent; the goal-task simply doesn't adopt
    // it) — losing a link beats corrupting the hierarchy. Schema unchanged
    // (`isGoal` is non-indexed); v11 then drops the empty `goals` table.
    this.version(10)
      .stores({
        tasks: 'id, status, deadline, type, createdAt, updatedAt',
        relations: 'id, fromTaskId, toTaskId, type',
        estimates: 'id, taskId, createdAt',
        delays: 'id, taskId, createdAt',
        timeBlocks: 'id, taskId, startedAt, endedAt',
        journals: 'id, day, createdAt',
        goals: 'id, targetAt, createdAt, updatedAt',
        tokenUsage: 'id, at',
        kv: '&key',
      })
      .upgrade(async (tx) => {
        const goalTable = tx.table<Goal>('goals');
        const taskTable = tx.table<Task>('tasks');
        const relTable = tx.table<TaskRelation>('relations');
        const goals = await goalTable.toArray();
        if (goals.length === 0) return;
        const rels = await relTable.toArray();
        const hasParent = new Set(
          rels.filter((r) => r.type === 'contains').map((r) => r.toTaskId),
        );
        const nowMs = Date.now();
        for (const g of goals) {
          const goalTask: Task = {
            id: nanoid(),
            title: g.title,
            description: g.description,
            status: 'todo',
            deadline: g.targetAt,
            isGoal: true,
            goalFeasibility: g.feasibility,
            createdAt: g.createdAt,
            updatedAt: nowMs,
          };
          await taskTable.add(goalTask);
          for (const tid of g.taskIds) {
            if (!(await taskTable.get(tid))) continue; // stale link
            if (hasParent.has(tid)) continue; // keep single-parent invariant
            await relTable.add({
              id: nanoid(),
              fromTaskId: goalTask.id,
              toTaskId: tid,
              type: 'contains',
              createdAt: nowMs,
            });
            hasParent.add(tid);
          }
        }
        await goalTable.clear();
      });
    // v11: drop the now-empty `goals` table for good.
    this.version(11).stores({
      tasks: 'id, status, deadline, type, createdAt, updatedAt',
      relations: 'id, fromTaskId, toTaskId, type',
      estimates: 'id, taskId, createdAt',
      delays: 'id, taskId, createdAt',
      timeBlocks: 'id, taskId, startedAt, endedAt',
      journals: 'id, day, createdAt',
      goals: null,
      tokenUsage: 'id, at',
      kv: '&key',
    });
    // v12: wipe every stored rebar vector (`railDx/railDy`, non-indexed — no
    // schema change). The 2026-07-10 builds between the vector-storage
    // feature and the capture-timing fix could capture vectors from a
    // TRANSIENT layout (backwards-pointing garbage the enforcement then
    // faithfully preserved). One-time reset: the fixed at-rest capture
    // re-derives every vector from the settled, on-screen geometry on the
    // next pass — no user action needed.
    this.version(12)
      .stores({
        tasks: 'id, status, deadline, type, createdAt, updatedAt',
        relations: 'id, fromTaskId, toTaskId, type',
        estimates: 'id, taskId, createdAt',
        delays: 'id, taskId, createdAt',
        timeBlocks: 'id, taskId, startedAt, endedAt',
        journals: 'id, day, createdAt',
        tokenUsage: 'id, at',
        kv: '&key',
      })
      .upgrade(async (tx) => {
        await tx
          .table('relations')
          .toCollection()
          .modify((r: TaskRelation & { railDx?: number; railDy?: number }) => {
            delete r.railDx;
            delete r.railDy;
          });
      });
    // v13: the ranked ladder's only persisted input — one win/loss/skip verdict
    // per work session (`SessionResult`, primary key = the session's first
    // TimeBlock id). New table only, no data migration: every existing session
    // simply starts out unrated and shows up in the Analytics block's
    // "waiting to be judged" queue. `startedAt` is indexed so the LP curve can
    // be replayed in chronological order without a full sort.
    this.version(13).stores({
      tasks: 'id, status, deadline, type, createdAt, updatedAt',
      relations: 'id, fromTaskId, toTaskId, type',
      estimates: 'id, taskId, createdAt',
      delays: 'id, taskId, createdAt',
      timeBlocks: 'id, taskId, startedAt, endedAt',
      journals: 'id, day, createdAt',
      tokenUsage: 'id, at',
      sessionResults: 'sessionId, startedAt',
      kv: '&key',
    });
    // v14: the stack's event stream (`StackEvent`) — push / pop / drop / close.
    // New table only, no data migration: an install with no events simply has no
    // legs yet, and the first task picked up opens 26.1. `at` is indexed because
    // every read is a chronological replay (docs/views/stack.md); `taskId` is
    // indexed so deleting a task can sweep its events without a table scan.
    this.version(14).stores({
      tasks: 'id, status, deadline, type, createdAt, updatedAt',
      relations: 'id, fromTaskId, toTaskId, type',
      estimates: 'id, taskId, createdAt',
      delays: 'id, taskId, createdAt',
      timeBlocks: 'id, taskId, startedAt, endedAt',
      journals: 'id, day, createdAt',
      tokenUsage: 'id, at',
      sessionResults: 'sessionId, startedAt',
      stackEvents: 'id, at, taskId',
      kv: '&key',
    });
    // v15: `sessionKda` — the user's own K/D/A per sitting. Its own table
    // rather than columns on `sessionResults`, because a session can be scored
    // long before (or without ever) being judged win/loss, and a row invented
    // just to hold a score would show up in the "not yet rated" queue as a
    // decision the user never made.
    this.version(15).stores({
      tasks: 'id, status, deadline, type, createdAt, updatedAt',
      relations: 'id, fromTaskId, toTaskId, type',
      estimates: 'id, taskId, createdAt',
      delays: 'id, taskId, createdAt',
      timeBlocks: 'id, taskId, startedAt, endedAt',
      journals: 'id, day, createdAt',
      tokenUsage: 'id, at',
      sessionResults: 'sessionId, startedAt',
      sessionKda: 'sessionId, startedAt',
      stackEvents: 'id, at, taskId',
      kv: '&key',
    });
    // v16: notes the user WROTE in a schedule cell (see `ScheduleLog`). New
    // table only, no data migration. A note is the user's own sentence, so it
    // gets a real table rather than a KV blob: it is queried by day, edited in
    // place and deleted individually. `day` is indexed because every read is
    // "the days this window covers"; the minute offsets are not — a day holds a
    // couple of dozen notes at most, filtered in memory.
    //
    // ⚠️ The store is named `timetableLogs` here because that is the name it was
    // CREATED with (the view was called Timetable for one day, 2026-09-18). A
    // past version's `stores()` must describe what actually happened on disk —
    // rewriting it would leave any database already at v16 without the new name
    // and with no upgrade left to run. The rename happens in v17/v18 below.
    this.version(16).stores({
      tasks: 'id, status, deadline, type, createdAt, updatedAt',
      relations: 'id, fromTaskId, toTaskId, type',
      estimates: 'id, taskId, createdAt',
      delays: 'id, taskId, createdAt',
      timeBlocks: 'id, taskId, startedAt, endedAt',
      journals: 'id, day, createdAt',
      timetableLogs: 'id, day, createdAt',
      tokenUsage: 'id, at',
      sessionResults: 'sessionId, startedAt',
      sessionKda: 'sessionId, startedAt',
      stackEvents: 'id, at, taskId',
      kv: '&key',
    });
    // v17: 「timetable 改名 schedule」(2026-09-19). Creates `scheduleLogs`
    // and COPIES every note over, keeping ids so nothing is re-keyed. The old
    // store is still declared here on purpose: Dexie runs the upgrade callback
    // after the schema change, so a table deleted in this same version could not
    // be read — v18 drops it (same two-step the goals → tasks fold used at
    // v10/v11).
    this.version(17)
      .stores({
        tasks: 'id, status, deadline, type, createdAt, updatedAt',
        relations: 'id, fromTaskId, toTaskId, type',
        estimates: 'id, taskId, createdAt',
        delays: 'id, taskId, createdAt',
        timeBlocks: 'id, taskId, startedAt, endedAt',
        journals: 'id, day, createdAt',
        timetableLogs: 'id, day, createdAt',
        scheduleLogs: 'id, day, createdAt',
        tokenUsage: 'id, at',
        sessionResults: 'sessionId, startedAt',
        sessionKda: 'sessionId, startedAt',
        stackEvents: 'id, at, taskId',
        kv: '&key',
      })
      .upgrade(async (tx) => {
        const old = await tx.table<ScheduleLog>('timetableLogs').toArray();
        if (old.length > 0) await tx.table<ScheduleLog>('scheduleLogs').bulkAdd(old);
      });
    // v18: drop the now-copied `timetableLogs` for good.
    this.version(18).stores({
      tasks: 'id, status, deadline, type, createdAt, updatedAt',
      relations: 'id, fromTaskId, toTaskId, type',
      estimates: 'id, taskId, createdAt',
      delays: 'id, taskId, createdAt',
      timeBlocks: 'id, taskId, startedAt, endedAt',
      journals: 'id, day, createdAt',
      timetableLogs: null,
      scheduleLogs: 'id, day, createdAt',
      tokenUsage: 'id, at',
      sessionResults: 'sessionId, startedAt',
      sessionKda: 'sessionId, startedAt',
      stackEvents: 'id, at, taskId',
      kv: '&key',
    });
    // v19: games added by hand to the ranked record (`ManualGame`) — the ones
    // played away from the desk, with no timer behind them. New table only, no
    // data migration. Verdicts and K/D/A for them reuse `sessionResults` /
    // `sessionKda` keyed by the game's id, so only the game itself lives here.
    this.version(19).stores({
      tasks: 'id, status, deadline, type, createdAt, updatedAt',
      relations: 'id, fromTaskId, toTaskId, type',
      estimates: 'id, taskId, createdAt',
      delays: 'id, taskId, createdAt',
      timeBlocks: 'id, taskId, startedAt, endedAt',
      journals: 'id, day, createdAt',
      scheduleLogs: 'id, day, createdAt',
      tokenUsage: 'id, at',
      sessionResults: 'sessionId, startedAt',
      sessionKda: 'sessionId, startedAt',
      manualGames: 'id, playedAt',
      stackEvents: 'id, at, taskId',
      kv: '&key',
    });
  }
}

/** The open library's database. Each library has its own (`lib/library`);
 *  switching reloads the page, so this never changes while the app runs. */
const db = new CertainDb(activeLibrary().db);
/** Once its content has been replaced, this window still holds the old one in
 *  memory until it is loaded anew: nothing of that is written over the new. */
let replaced = false;
db.use({
  stack: 'dbcore',
  name: 'replaced',
  create: (core) => ({
    ...core,
    table: (name) => {
      const table = core.table(name);
      return { ...table, mutate: (req) => (replaced ? Promise.reject(new Error('the library was replaced; the window is about to be loaded anew')) : table.mutate(req)) };
    },
  }),
});

const mismatch = db.tables.map((t) => `${t.name}:${t.schema.primKey.name}`).sort().join() !==
  TABLE_NAMES.map((t) => `${t}:${TABLE_KEYS[t]}`).sort().join();
if (mismatch) throw new Error('lib/library/format.ts TABLE_KEYS does not match the database schema');

/** Every record of every table, read at one instant. */
async function dump(from: CertainDb): Promise<LibraryDump> {
  return from.transaction('r', from.tables, async () => {
    const out = {} as LibraryDump;
    await Promise.all(TABLE_NAMES.map(async (t) => void (out[t] = await from.table<Row>(t).toArray())));
    return out;
  });
}
export const dumpLibrary = () => dump(db);

/** Replace the whole content of the database `name` in one transaction, then
 *  read it back and compare. All of it lands or none of it does. When it is the
 *  open library, the window has to be loaded anew afterwards. */
export async function loadLibrary(name: string, data: LibraryDump): Promise<void> {
  const target = new CertainDb(name);
  const own = name === db.name;
  try {
    replaced ||= own;
    await target.transaction('rw', target.tables, async () => {
      for (const t of TABLE_NAMES) {
        await target.table(t).clear();
        await target.table(t).bulkAdd(data[t]);
      }
    });
    const back = await dump(target);
    for (const t of TABLE_NAMES)
      if (encodeTable(t, back[t]) !== encodeTable(t, data[t])) throw new Error(`verification failed: ${t}`);
  } catch (e) {
    if (own) replaced = false;
    throw e;
  } finally {
    target.close();
  }
}

/** Call `cb` after any write to the open library. */
export function onLibraryChange(cb: () => void): () => void {
  const listener = (parts: Record<string, unknown>) => {
    if (Object.keys(parts).some((k) => k.startsWith(`idb://${db.name}/`))) cb();
  };
  Dexie.on('storagemutated', listener);
  return () => Dexie.on('storagemutated').unsubscribe(listener);
}

const now = () => Date.now();

export const dexieStore: TaskStore = {
  async listTasks() {
    return db.tasks.orderBy('createdAt').reverse().toArray();
  },
  async getTask(id) {
    return db.tasks.get(id);
  },
  async createTask(input) {
    const task: Task = { ...input, id: nanoid(), createdAt: now(), updatedAt: now() };
    await db.tasks.add(task);
    return task;
  },
  async updateTask(id, patch) {
    const existing = await db.tasks.get(id);
    if (!existing) throw new Error(`Task ${id} not found`);
    const next: Task = { ...existing, ...patch, id, updatedAt: now() };
    // Written by hand: no longer the app's guess, nor the app's to move.
    if (existing.auto && !('auto' in patch)) {
      const { ...auto } = existing.auto;
      if ('estimateMinutes' in patch) delete auto.estimate;
      if ('doneWhen' in patch) delete auto.doneWhen;
      if ('project' in patch) delete auto.project;
      if ('deadline' in patch) delete auto.deadline;
      next.auto = auto;
    }
    await db.tasks.put(next);
    return next;
  },
  async movePlanned(moves) {
    return db.transaction('rw', db.tasks, async () => {
      const moved = new Set<string>();
      for (const m of moves) {
        const t = await db.tasks.get(m.taskId);
        // Given a date by hand in the meantime: that one stands.
        if (!t || t.deadline !== m.from || (t.deadline !== undefined && !t.auto?.deadline)) continue;
        await db.tasks.put({ ...t, deadline: m.to, auto: { ...t.auto, deadline: true }, updatedAt: now() });
        moved.add(t.id);
      }
      return moved;
    });
  },
  async setArchived(ids, at) {
    await db.transaction('rw', db.tasks, async () => {
      const found = (await db.tasks.bulkGet(ids)).filter((t): t is Task => t !== undefined);
      await db.tasks.bulkPut(
        found.map((t) => {
          const next = { ...t };
          if (at === undefined) delete next.archivedAt;
          else next.archivedAt = at;
          return next;
        }),
      );
    });
  },
  async deleteTask(id) {
    await db.transaction(
      'rw',
      [db.tasks, db.relations, db.estimates, db.delays, db.timeBlocks, db.stackEvents],
      async () => {
        await db.tasks.delete(id);
        await db.relations.where('fromTaskId').equals(id).delete();
        await db.relations.where('toTaskId').equals(id).delete();
        await db.estimates.where('taskId').equals(id).delete();
        await db.delays.where('taskId').equals(id).delete();
        await db.timeBlocks.where('taskId').equals(id).delete();
        // Sweep its stack history too, exactly like its time blocks: a deleted
        // task must not leave a weight behind on a past leg's burn-down that
        // nothing on screen can account for.
        await db.stackEvents.where('taskId').equals(id).delete();
      },
    );
  },

  async listRelations() {
    return db.relations.toArray();
  },
  async createRelation(input) {
    const rel: TaskRelation = { ...input, id: nanoid(), createdAt: now() };
    await db.relations.add(rel);
    return rel;
  },
  async updateRelation(id, patch) {
    await db.relations.update(id, patch);
  },
  async deleteRelation(id) {
    await db.relations.delete(id);
  },

  async listEstimates(taskId) {
    return db.estimates.where('taskId').equals(taskId).reverse().sortBy('createdAt');
  },
  async listAllEstimates() {
    return db.estimates.orderBy('createdAt').toArray();
  },
  async recordEstimate(input) {
    const rec: EstimateRecord = { ...input, id: nanoid(), createdAt: now() };
    await db.estimates.add(rec);
    return rec;
  },
  async deleteEstimate(id) {
    await db.estimates.delete(id);
  },

  async listDelays(taskId) {
    return db.delays.where('taskId').equals(taskId).reverse().sortBy('createdAt');
  },
  async listAllDelays() {
    return db.delays.orderBy('createdAt').toArray();
  },
  async recordDelay(input) {
    const rec: DelayRecord = { ...input, id: nanoid(), createdAt: now() };
    await db.delays.add(rec);
    // Every deadline move in the app lands here (detail panel, table, swimlane,
    // the agent) — so this is where "the tasks after it may now be late" is
    // noticed (docs/ai-agent.md C5, lib/deadlineEvents.ts).
    notifyDeadlineMoved(input.taskId);
    return rec;
  },
  async deleteDelay(id) {
    await db.delays.delete(id);
  },

  async listTimeBlocks(opts) {
    let coll = opts?.taskId
      ? db.timeBlocks.where('taskId').equals(opts.taskId)
      : db.timeBlocks.toCollection();
    const all = await coll.toArray();
    return all.filter((b) => {
      if (opts?.from !== undefined && b.startedAt < opts.from) return false;
      if (opts?.to !== undefined && b.startedAt > opts.to) return false;
      return true;
    });
  },
  async startTimeBlock(taskId) {
    const blk: TimeBlock = {
      id: nanoid(),
      taskId,
      startedAt: now(),
      source: 'manual',
      createdAt: now(),
    };
    await db.timeBlocks.add(blk);
    return blk;
  },
  async stopTimeBlock(id, endedAt) {
    const existing = await db.timeBlocks.get(id);
    if (!existing) throw new Error(`TimeBlock ${id} not found`);
    const next: TimeBlock = { ...existing, endedAt: endedAt ?? now() };
    await db.timeBlocks.put(next);
    return next;
  },
  async deleteTimeBlock(id) {
    await db.timeBlocks.delete(id);
  },
  async updateTimeBlock(id, patch) {
    const existing = await db.timeBlocks.get(id);
    if (!existing) throw new Error(`TimeBlock ${id} not found`);
    const next: TimeBlock = { ...existing, ...patch };
    await db.timeBlocks.put(next);
    return next;
  },

  async listSessionResults() {
    return db.sessionResults.orderBy('startedAt').toArray();
  },
  async putSessionResult(input) {
    const rec: SessionResult = { ...input, ratedAt: now() };
    await db.sessionResults.put(rec);
    return rec;
  },
  async deleteSessionResult(sessionId) {
    await db.sessionResults.delete(sessionId);
  },

  async listSessionKda() {
    return db.sessionKda.orderBy('startedAt').toArray();
  },
  async getSessionKda(sessionId) {
    return db.sessionKda.get(sessionId);
  },
  async putSessionKda(input) {
    const rec: SessionKda = { ...input, updatedAt: now() };
    await db.sessionKda.put(rec);
    return rec;
  },

  async listManualGames() {
    return db.manualGames.orderBy('playedAt').toArray();
  },
  async createManualGame(input) {
    const game: ManualGame = { ...input, id: nanoid(), createdAt: now(), updatedAt: now() };
    await db.manualGames.add(game);
    return game;
  },
  async updateManualGame(id, patch) {
    const existing = await db.manualGames.get(id);
    if (!existing) throw new Error(`ManualGame ${id} not found`);
    const next: ManualGame = { ...existing, ...patch, id, updatedAt: now() };
    await db.manualGames.put(next);
    // Its verdict and K/D/A carry `startedAt` so the ladder can order them;
    // a game moved in time must take them along.
    if (patch.playedAt !== undefined && patch.playedAt !== existing.playedAt) {
      await db.sessionResults.update(id, { startedAt: patch.playedAt });
      await db.sessionKda.update(id, { startedAt: patch.playedAt });
    }
    return next;
  },
  async deleteManualGame(id) {
    await db.transaction('rw', [db.manualGames, db.sessionResults, db.sessionKda], async () => {
      await db.manualGames.delete(id);
      await db.sessionResults.delete(id);
      await db.sessionKda.delete(id);
    });
  },

  async listStackEvents() {
    return db.stackEvents.orderBy('at').toArray();
  },
  async appendStackEvent(kind, taskId, at, name) {
    const rec: StackEvent = {
      id: nanoid(),
      at: at ?? now(),
      kind,
      ...(taskId ? { taskId } : {}),
      ...(name ? { name } : {}),
    };
    await db.stackEvents.add(rec);
    return rec;
  },
  async updateStackEvent(id, patch) {
    // An empty name clears the field rather than storing '' — "unnamed" is one
    // state, not two.
    const name = patch.name?.trim();
    await db.stackEvents.update(id, { name: name ? name : undefined });
  },
  async deleteStackEvent(id) {
    await db.stackEvents.delete(id);
  },

  async listScheduleLogs(opts) {
    let coll = db.scheduleLogs.orderBy('day');
    if (opts?.from !== undefined) coll = coll.filter((r) => r.day >= opts.from!);
    if (opts?.to !== undefined) coll = coll.filter((r) => r.day <= opts.to!);
    return coll.toArray();
  },
  async createScheduleLog(input) {
    const at = now();
    const log: ScheduleLog = { ...input, id: nanoid(), createdAt: at, updatedAt: at };
    await db.scheduleLogs.add(log);
    return log;
  },
  async updateScheduleLog(id, patch) {
    const existing = await db.scheduleLogs.get(id);
    if (!existing) throw new Error(`ScheduleLog ${id} not found`);
    const next: ScheduleLog = { ...existing, ...patch, id, updatedAt: now() };
    await db.scheduleLogs.put(next);
    return next;
  },
  async deleteScheduleLog(id) {
    await db.scheduleLogs.delete(id);
  },

  async listJournals() {
    return db.journals.orderBy('createdAt').reverse().toArray();
  },
  async createJournal(input) {
    const entry: JournalEntry = { ...input, id: nanoid(), createdAt: now() };
    await db.journals.add(entry);
    return entry;
  },
  async deleteJournal(id) {
    await db.journals.delete(id);
  },

  async recordTokenUsage(input) {
    const rec: TokenUsageRecord = { ...input, id: nanoid() };
    await db.tokenUsage.add(rec);
    return rec;
  },
  async listTokenUsage(opts) {
    let coll = db.tokenUsage.orderBy('at');
    if (opts?.from !== undefined) coll = coll.filter((r) => r.at >= opts.from!);
    if (opts?.to !== undefined) coll = coll.filter((r) => r.at <= opts.to!);
    return coll.reverse().toArray();
  },

  async getKV<T = unknown>(key: string): Promise<T | undefined> {
    const row = await db.kv.get(key);
    return row?.value as T | undefined;
  },
  async listKV(prefix) {
    return db.kv.where('key').startsWith(prefix).toArray();
  },
  async setKV<T = unknown>(key: string, value: T | undefined): Promise<void> {
    if (value === undefined) {
      await db.kv.delete(key);
      return;
    }
    await db.kv.put({ key, value });
  },
};
