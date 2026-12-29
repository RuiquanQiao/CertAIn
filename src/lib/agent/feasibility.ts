import type { AIProvider, ChatMessage } from '@/lib/ai/provider';
import type { Task, TaskTypeOption } from '@/types/domain';
import { descendantsOf, type TaskTreeIndex } from '@/lib/taskTree';
import { runAgent } from './loop';
import { TOOL_DEFS, createToolContext } from './tools';
import { getRules, rulesNote } from './rules';
import type { ChangeOp } from './changeset';
import { localDateString } from '@/lib/calendarDays';

/**
 * Agent-side feasibility analysis for a single goal (a parentless top-level
 * task, docs/ai-agent.md C3/X1) — the entry point used by the Analytics goals
 * block's "立即评估 / Evaluate now" button, so a goal the user marked by
 * hand doesn't sit at `unknown` until they next open the chat.
 *
 * Symmetric with `proposeNeighborhoodEstimates`:
 *   - structurally constrains the tool set (no journals / memory — this run
 *     is about *this* goal only).
 *   - the agent's job is to look at the goal-task's subtree (and anything
 *     obviously related), propose any missing sub-tasks via create_task +
 *     link_subtask, then commit a verdict via update_task's
 *     feasibilityVerdict/feasibilityNote. Everything ships as one review card.
 */
const FEASIBILITY_TOOLS = TOOL_DEFS.filter((d) =>
  [
    'list_tasks',
    'search_tasks',
    'get_task',
    'update_task',
    'update_progress',
    'create_task',
    'link_subtask',
    'link_precedes',
  ].includes(d.name),
);

export async function proposeGoalFeasibility(opts: {
  provider: AIProvider;
  /** The goal (a parentless top-level task) to evaluate. */
  goal: Task;
  tasks: Task[];
  index: TaskTreeIndex;
  typeOptions: TaskTypeOption[];
  /** Accepted for symmetry with `proposeDeadlineShift`; unused here. */
  blocks?: unknown;
  dailyHours?: number;
  signal?: AbortSignal;
}): Promise<{ ops: ChangeOp[]; text: string }> {
  const { provider, goal, tasks, index, typeOptions, signal } = opts;
  const ctx = createToolContext({ tasks, index, typeOptions });

  const subtreeCount = descendantsOf(goal.id, index).size;
  const linkedSummary =
    subtreeCount > 0 ? `其子树内有 ${subtreeCount} 个任务。` : '尚无任何子任务。';

  const system: ChatMessage = {
    role: 'system',
    content: [
      '你是 CertAIn 的「目标可行性评估」助手。本次只评估一个特定的⭐目标（无父任务的顶层任务），不要扩散到别的目标。',
      '步骤：',
      '1. 用 get_task 看这个目标任务及其子任务（children 可递归 get_task 展开），以及 list_tasks 里标题明显相关、可能也属于这个目标的任务。',
      '2. 必要时用 create_task + link_subtask 把实现这个目标缺的任务补进它的子树。**估时只给最细的那一层子任务**——父任务的估时字段只代表它自己那部分活，子任务的时间由 app 自动累加，别自己加、也别为了"对上账"去改父任务的数。这些是提议，用户会审批。',
      '3. 用 `get_task` 的 `estimateTotalMin`（app 已经把整棵子树加好了）作为总量，扣掉已完成的任务、进行中的按 Progress 已勾比例扣，得到「剩余估时」，与目标剩余天数对比，给出 ok / tight / overdue 的判断。',
      '4. **必须**用 update_task(taskId=目标任务) 设 feasibilityVerdict + feasibilityNote（一句话写清剩余估时 vs 剩余天数）。',
      '5. 用一两句中文小结依据。不要输出 JSON。',
      '',
      '严禁：journals、长期记忆、改其他目标、改无关任务。',
      '',
      rulesNote(getRules()),
    ].join('\n'),
  };

  const deadlineLine = goal.deadline
    ? `目标日期 ${localDateString(goal.deadline)}（剩余 ${Math.ceil((goal.deadline - Date.now()) / 86_400_000)} 天）。`
    : '该目标尚未设目标日期——请一并用 update_task 的 deadlineIso 提议一个切实可行的日期。';
  const user: ChatMessage = {
    role: 'user',
    content: `请评估目标「${goal.title}」(id=${goal.id})。${deadlineLine}${linkedSummary}请按系统提示给出判断。`,
  };

  const result = await runAgent({
    provider,
    messages: [system, user],
    ctx,
    tools: FEASIBILITY_TOOLS,
    signal,
  });
  return { ops: ctx.ops, text: result.text };
}
