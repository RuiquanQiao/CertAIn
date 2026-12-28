import type { Task, TaskRelation } from '@/types/domain';

/** A library used for years: 40 goals, 1,640 tasks, none folded away (each
 *  branch has something open), in every state. */
export function bigLibrary(): { tasks: Task[]; relations: TaskRelation[] } {
  const at = new Date(2026, 0, 1).getTime();
  const tasks: Task[] = [];
  const relations: TaskRelation[] = [];
  const add = (id: string, title: string, status: string, parent?: string) => {
    tasks.push({ id, title, status, createdAt: at, updatedAt: at, ...(tasks.length % 3 ? { estimateMinutes: 30 } : {}), ...(tasks.length % 2 ? { type: 'grind' } : {}) });
    if (parent) relations.push({ id: `r-${id}`, fromTaskId: parent, toTaskId: id, type: 'contains', createdAt: at });
  };
  const states = ['done', 'todo', 'done', 'doing', 'done', 'dropped', 'todo', 'onhold'];
  for (let g = 0; g < 40; g++) {
    add(`g${g}`, `目标 ${g}`, g === 39 ? 'done' : 'doing');
    for (let m = 0; m < 5; m++) {
      add(`g${g}m${m}`, `目标 ${g} 的阶段 ${m}`, 'todo', `g${g}`);
      for (let l = 0; l < 7; l++) add(`g${g}m${m}l${l}`, `步骤 ${g}-${m}-${l}`, states[(g + m + l) % states.length]!, `g${g}m${m}`);
    }
  }
  return { tasks, relations };
}
