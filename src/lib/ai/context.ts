import type { Task } from '@/types/domain';
import { type TaskTreeIndex } from '@/lib/taskTree';
import { buildEstimationProfile } from '@/lib/estimateStats';
import type { EstimateContext, HistoryItem } from './types';

const HISTORY_LIMIT = 8;

/**
 * Gather a task + the user's estimation history into the shape the estimator
 * expects. Delegates heavy lifting (bias windows + trend) to
 * `buildEstimationProfile` so the AI sees the same numbers the User Profile
 * panel does.
 */
export function buildEstimateContext({
  task,
  allTasks,
  index,
  ownElapsedByTaskId,
}: {
  task: Task;
  allTasks: Task[];
  index: TaskTreeIndex;
  ownElapsedByTaskId: Map<string, number>;
}): EstimateContext {
  const profile = buildEstimationProfile({ allTasks, index, ownElapsedByTaskId });
  // Exclude the task itself from the sampled history (defensive — usually
  // not 'done' anyway, but worth being explicit since we may estimate
  // mid-stream on partially-completed tasks in the future).
  const samples = profile.samples.filter((s) => s.taskId !== task.id);
  const history: HistoryItem[] = samples
    .slice(0, HISTORY_LIMIT)
    .map(({ title, estimateMin, actualMin }) => ({ title, estimateMin, actualMin }));

  return {
    task: {
      title: task.title,
      description: task.description,
      currentEstimateMin: task.estimateMinutes,
    },
    history,
    bias: {
      recent: profile.recent,
      lifetime: profile.lifetime,
      trend: profile.trend,
    },
  };
}
