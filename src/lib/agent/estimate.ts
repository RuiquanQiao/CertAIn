import type { AIProvider, ChatMessage, TokenUsage } from '@/lib/ai/provider';
import type { Task, TaskTypeOption } from '@/types/domain';
import type { TaskTreeIndex } from '@/lib/taskTree';
import { runAgent } from './loop';
import { TOOL_DEFS, createToolContext } from './tools';
import { getRules, rulesNote } from './rules';
import { extractProgressBlock, type ChangeOp } from './changeset';

/** Local estimation may inspect, set estimates, and propose new sub-tasks /
 *  prerequisites — but never journal or touch long-term memory. The rationale:
 *  the most common reason a user can't estimate is that they haven't broken
 *  the task down yet. Letting the agent propose sub-structure (with the user
 *  still gating it via the review card) closes that loop. The agent decides
 *  which side of the granularity line each step lives on:
 *    - lightweight step → write into the task's NOTES `# Progress` checklist
 *      via update_task(description)
 *    - genuine sub-task → create_task + link_subtask
 */
const ESTIMATE_TOOLS = TOOL_DEFS.filter((d) =>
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

export { formatCalibration, formatTypeAcceleration } from './estimateText';

/**
 * Drive the agent to estimate a task *and its neighborhood* (parents, children,
 * predecessors, successors), proposing an estimate for every involved task as a
 * reviewable changeset — never applied here. Reuses the agent loop + tools, but
 * constrains it to estimation only (update_task / estimateMinutes), and injects
 * the user's calibration so the numbers stay honest.
 */
export async function proposeNeighborhoodEstimates(opts: {
  provider: AIProvider;
  task: Task;
  tasks: Task[];
  index: TaskTreeIndex;
  typeOptions: TaskTypeOption[];
  calibration: string;
  signal?: AbortSignal;
}): Promise<{ ops: ChangeOp[]; text: string; usage?: TokenUsage }> {
  const { provider, task, tasks, index, typeOptions, calibration, signal } = opts;
  // Goals (parentless top-level tasks) travel inside `tasks` — list_tasks
  // flags them with ⭐, so no separate goal snapshot is needed (X1).
  const ctx = createToolContext({ tasks, index, typeOptions });

  // Extract the existing `# Progress` block from the task's NOTES — that's
  // the user's source of truth about what's already done. The agent re-reads
  // it on a re-estimate so a half-finished task isn't estimated as if from
  // scratch. Falls back to "(尚无)" so the AI knows it's a first pass.
  const existingProgress = extractProgressBlock(task.description ?? '') || '（尚无）';

  const system: ChatMessage = {
    role: 'system',
    content: [
      '你是 CertAIn 的「局部 AI 估时」助手。',
      '本次任务有限定的工具集：可以读现状、提议估时（update_task）、必要时把任务拆成 sub-task 或前置/后续任务（create_task / link_subtask / link_precedes）。',
      '禁止：journal / remember。',
      '',
      '工作原则：',
      '1. 先用 get_task 看目标任务及其父/子/前置/后续，注意其 description（笔记）里的「# Progress」段。Progress 是用户的真实进度,**已勾选的 checkbox = 已完成的步骤**,你估时时要扣掉它们对应的工作。',
      '2. 估时的同时,把任务拆成有结构的进度清单。粒度判断:',
      '   - 轻量步骤（半小时以内的子步骤、阅读、写一段代码）→ 用 **update_progress** 工具往任务的「# Progress」段加 checkbox。已存在的同名 checkbox 不要重复加,新条目用 `checked: false`(让用户来勾)。',
      '   - 真正的独立子任务（值得占一行表格、有自己 deadline 的）→ 用 create_task + link_subtask 提议。',
      '3. **像人一样估时:先拆，再估最细的那一层,合计交给 app。** 一个估时字段只代表**这个任务自己那部分活**——有子任务的话,子任务的时间由 app 自动累加(`get_task` 的 estimateTotalMin 就是算好的合计)。所以:先把大任务拆成子任务,给**每个子任务**一个现实的估时;纯统领的父任务(自己没活、全靠子任务完成)**估时留空**;父任务自己还有活(汇总、收尾、它自己 Progress 里没被子任务覆盖的部分)才给它一个数,而且只算那部分。',
      '4. **严禁把子任务的时间加进父任务,也严禁为了让父任务"对上"子任务之和而去改父任务估时**——那是重复计算(表格/详情页/任务栈视图都按「自己的 + 全部子孙的」显示)。你要操心的只有:每个任务自己那份估得准不准。',
      '5. 对每个需要估时的任务，用 update_task 提议 estimateMinutes;已有合理估时的可不动。',
      '6. 用 markdown 小结你的判断依据(支持标题、列表),必须说明你如何用到下面的「估算校准」和现有 Progress。不要输出 JSON。',
      '',
      '所有提议会进入用户审批卡,逐条确认后才生效。',
      '',
      '=== 用户估算校准 ===',
      calibration,
      '',
      '=== 目标任务的现有 Progress(从 description 提取) ===',
      existingProgress,
      '',
      rulesNote(getRules()),
    ].join('\n'),
  };
  const user: ChatMessage = {
    role: 'user',
    content: `请估算任务「${task.title}」(id=${task.id})。结合上方的现有 Progress 判断剩余工作量,必要时拆分子任务、补充 Progress 清单。`,
  };

  const result = await runAgent({
    provider,
    messages: [system, user],
    ctx,
    tools: ESTIMATE_TOOLS,
    signal,
  });
  // ESTIMATE_TOOLS structurally constrains the agent; trust whatever ops it
  // pushed (estimates / progress / sub-structure).
  return { ops: ctx.ops, text: result.text, usage: result.usage };
}
