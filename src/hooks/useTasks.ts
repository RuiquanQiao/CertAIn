import { useCallback, useEffect, useMemo, useState } from 'react';
import { store } from '@/db';
import { foldProjects, hasProjects } from '@/lib/stages';
import { buildTaskTreeIndex, type TaskTreeIndex } from '@/lib/taskTree';
import type { Task, TaskRelation } from '@/types/domain';

export interface UseTasksResult {
  tasks: Task[];
  relations: TaskRelation[];
  index: TaskTreeIndex;
  loading: boolean;
  refresh: () => Promise<void>;
}

export function useTasks(): UseTasksResult {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [relations, setRelations] = useState<TaskRelation[]>([]);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    const read = () => Promise.all([store.listTasks(), store.listRelations()]);
    let [t, r] = await read();
    // A library from before projects became goals, whichever way it got here.
    if (hasProjects(t) && (await foldProjects().catch((e) => (console.warn('projects', e), false)))) [t, r] = await read();
    setTasks(t);
    setRelations(r);
    setLoading(false);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const index = useMemo(() => buildTaskTreeIndex(tasks, relations), [tasks, relations]);

  return { tasks, relations, index, loading, refresh };
}
