import { STATUS_DOING, STATUS_DONE, STATUS_DROPPED, STATUS_ONHOLD, STATUS_TODO, isTerminalStatus, type Task } from '@/types/domain';
import type { TaskTreeIndex } from '@/lib/taskTree';

/**
 * Counting tasks is the app's job, not the model's (docs/ai-agent.md X1): a
 * list it reads may be cut short, and it miscounts long ones even when not.
 */
const NAMES: Record<string, string> = {
  [STATUS_TODO]: '待办', [STATUS_DOING]: '进行中', [STATUS_ONHOLD]: '搁置', [STATUS_DONE]: '已完成', [STATUS_DROPPED]: '已放弃',
};

export interface Tally {
  total: number;
  /** Neither done nor dropped, whatever the status is called. */
  unfinished: number;
  done: number;
  dropped: number;
  byStatus: Record<string, number>;
}

export function tally(tasks: Iterable<Task>): Tally {
  const out: Tally = { total: 0, unfinished: 0, done: 0, dropped: 0, byStatus: {} };
  for (const t of tasks) {
    out.total++;
    if (t.status === STATUS_DONE) out.done++;
    else if (t.status === STATUS_DROPPED) out.dropped++;
    else out.unfinished++;
    out.byStatus[t.status] = (out.byStatus[t.status] ?? 0) + 1;
  }
  return out;
}

/** "未完成 7（进行中 2、待办 5）、已完成 3、已放弃 1" */
export function tallyText(c: Tally, label: (status: string) => string | undefined): string {
  const open = Object.entries(c.byStatus).filter(([s]) => !isTerminalStatus(s)).sort((a, b) => b[1] - a[1]);
  const split = open.length ? `（${open.map(([s, n]) => `${statusName(s, label)} ${n}`).join('、')}）` : '';
  return `未完成 ${c.unfinished}${split}、已完成 ${c.done}、已放弃 ${c.dropped}`;
}

/** The user's own name for a status, else the usual one. */
export const statusName = (s: string, label: (status: string) => string | undefined): string => label(s) || NAMES[s] || s;

/** A task and everything under it. Safe on a cycle. */
export function subtreeIds(rootId: string, index: TaskTreeIndex): string[] {
  const seen = new Set([rootId]);
  for (const id of seen) for (const c of index.childrenOf.get(id) ?? []) seen.add(c);
  return [...seen];
}
