import type { Task } from '@/types/domain';
import { goalOf } from '@/lib/taskTree';
import type { TaskTreeIndex } from '@/lib/taskTree';

const COLOURS = 8;
/** One colour a goal, the same wherever a page draws its work, so that a day
 *  can be read for what it goes into (docs/views/today.md D2). By age: a goal
 *  keeps its own when others come and go after it. A task that belongs to none
 *  has none. */
export function goalColors(tasks: readonly Task[], index: TaskTreeIndex, goals: ReadonlySet<string>): (taskId: string) => string | undefined {
  const order = tasks.filter((t) => goals.has(t.id)).sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
  const of = new Map(order.map((t, i) => [t.id, `var(--data-${(i % COLOURS) + 1})`] as const));
  return (id) => of.get(goalOf(id, index));
}
