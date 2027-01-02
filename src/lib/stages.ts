import { store } from '@/db';
import { isOutOfPlay, type Task, type TaskRelation, type TimeBlock } from '@/types/domain';
import { addDays } from 'date-fns';
import { fromDayKey, localDateString } from '@/lib/calendarDays';
import { absorb } from '@/lib/agent/noticed';
import { descendantsOf, type TaskTreeIndex } from '@/lib/taskTree';

/**
 * What takes months is a goal like any other, at the top, and what it is worked
 * through in are its stages: its children, each about thirty hours and with an
 * end of its own (docs/ai-agent.md 2.6). `doneWhen` and `deadline` of the goal
 * say what it is to come to and by when. Which goals have stages follows from
 * the tree (`staged` in lib/taskTree.ts); nobody has to mark them.
 */
export interface StagedGoal {
  task: Task;
  /** Minutes put into it, by everything under it, ever. */
  spentMin: number;
  /** Its stages still open. */
  open: Task[];
}
export function stagedGoals(tasks: readonly Task[], index: TaskTreeIndex, blocks: readonly TimeBlock[], now: number): StagedGoal[] {
  const byId = new Map(tasks.map((t) => [t.id, t] as const));
  const spent = new Map<string, number>();
  for (const b of blocks) spent.set(b.taskId, (spent.get(b.taskId) ?? 0) + Math.max(0, (b.endedAt ?? now) - b.startedAt) / 60_000);
  return index.rootIds.flatMap((id) => {
    const task = byId.get(id);
    if (!task || !index.staged?.has(id) || isOutOfPlay(task) || task.archivedAt !== undefined) return [];
    const open = (index.childrenOf.get(id) ?? []).flatMap((c) => { const t = byId.get(c); return t && !isOutOfPlay(t) && t.archivedAt === undefined ? [t] : []; });
    return [{ task, spentMin: [id, ...descendantsOf(id, index)].reduce((n, x) => n + (spent.get(x) ?? 0), 0), open }];
  });
}
/** The same for the assistant. */
export function stagedNote(list: readonly StagedGoal[]): string {
  return list.length
    ? `=== 分阶段进行的目标 ===\n${list.map(({ task, spentMin, open }) => `- 「${task.title}」(id ${task.id})：${task.doneWhen ? `最终要「${task.doneWhen}」` : '最终结果未写明'}${task.deadline ? `（${localDateString(task.deadline)} 前）` : ''}；已投入 ${Math.round(spentMin / 6) / 10} 小时；在办的阶段：${open.map((t) => `「${t.title}」`).join('、') || '无，宜与他商定下一段'}`).join('\n')}`
    : '';
}

// ── Projects, as they were kept before ────────────────────────────────────
/** A project used to be a name written on tasks, with its aim kept elsewhere. */
const AIMS = 'certain.projects.v1';
/** What was made of them, enough to take it back. */
const FOLDED = 'certain.projects.folded.v1';
interface Folded {
  at: number;
  aims: Record<string, { aim: string; by?: number }>;
  /** Project → the goal made of it. */
  goals: Record<string, string>;
  /** Task → the project written on it. */
  named: Record<string, string>;
}
const nameOf = (t: Task) => (t as Task & { project?: string }).project?.trim() || undefined;
export const hasProjects = (tasks: readonly Task[]): boolean => tasks.some(nameOf);

let folding: Promise<boolean> | null = null;
/** Make each project a goal, and its goals the stages of it. Done once for a
 *  library; broken off half way, it goes on where it stopped. */
export const foldProjects = (): Promise<boolean> => (folding ??= absorb(fold).finally(() => (folding = null)));
async function fold(): Promise<boolean> {
  const tasks = await store.listTasks();
  const named = tasks.filter(nameOf);
  if (!named.length) return false;
  const relations: TaskRelation[] = await store.listRelations();
  const held = new Set(relations.filter((r) => r.type === 'contains').map((r) => r.toTaskId));
  const raw = await store.getKV<Folded['aims']>(AIMS);
  const was = await store.getKV<Folded>(FOLDED);
  const aims = raw && typeof raw === 'object' ? raw : {};
  const done: Folded = { at: Date.now(), aims, goals: { ...was?.goals }, named: { ...was?.named, ...Object.fromEntries(named.map((t) => [t.id, nameOf(t)!])) } };
  await store.setKV(FOLDED, done);
  const names = [...new Set([...named.map((t) => nameOf(t)!), ...Object.keys(aims)])];
  for (const name of names) {
    const parts = named.filter((t) => nameOf(t) === name && !held.has(t.id));
    const aim = aims[name];
    let id = done.goals[name];
    if (!id || !tasks.some((t) => t.id === id)) {
      if (!parts.length && !aim?.aim) continue;
      const types = parts.map((t) => t.type);
      const type = types.length && types.every((x) => x === types[0]) ? types[0] : undefined;
      const over = parts.length > 0 && !aim?.aim && parts.every(isOutOfPlay);
      const made = await store.createTask({
        title: name,
        status: over ? 'done' : 'todo',
        ...(over ? { completedAt: Math.max(...parts.map((t) => t.completedAt ?? t.updatedAt)) } : {}),
        ...(type ? { type } : {}),
        ...(aim?.aim ? { doneWhen: aim.aim } : {}),
        // To the end of that day.
        ...(aim?.by ? { deadline: addDays(fromDayKey(aim.by), 1).getTime() - 60_000 } : {}),
      });
      id = made.id;
      done.goals[name] = id;
      await store.setKV(FOLDED, done);
    }
    for (const t of parts) {
      await store.createRelation({ fromTaskId: id, toTaskId: t.id, type: 'contains' });
      // Where it stood on the canvas is not where it stands within its goal.
      await store.updateTask(t.id, { graphX: undefined, graphY: undefined });
    }
  }
  // Last, since it is by these that it is known whether all is done.
  for (const t of named) await store.updateTask(t.id, { project: undefined } as Partial<Task>);
  return true;
}
