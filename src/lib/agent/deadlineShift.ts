import type { AIProvider, ChatMessage } from '@/lib/ai/provider';
import type { Task, TaskTypeOption, TimeBlock } from '@/types/domain';
import { descendantsOf, type TaskTreeIndex } from '@/lib/taskTree';
import { personalBuffer } from '@/lib/estimateStats';
import { runAgent } from './loop';
import { TOOL_DEFS, createToolContext, digestOf, quantilesOf } from './tools';
import { getRules, rulesNote } from './rules';
import type { ChangeOp } from './changeset';
import { localDateString } from '@/lib/calendarDays';

/**
 * Propose a deadline shift for an overdue / at-risk goal (a parentless
 * top-level task, docs/ai-agent.md C5) — the embodiment of the product's promise:
 * a date moved openly gives more certainty than silence. The agent walks the goal
 * subtree's remaining
 * estimates, picks a new `deadline` that's actually achievable, and ships the
 * verdict back to `ok` via update_task.
 *
 * Sibling of `proposeGoalFeasibility` — same wiring, narrower goal.
 */
const SHIFT_TOOLS = TOOL_DEFS.filter((d) =>
  ['list_tasks', 'search_tasks', 'get_task', 'update_task', 'plan_cascade'].includes(d.name),
);

export async function proposeDeadlineShift(opts: {
  provider: AIProvider;
  /** The goal (a parentless top-level task) whose deadline needs to move. */
  goal: Task;
  tasks: Task[];
  index: TaskTreeIndex;
  typeOptions: TaskTypeOption[];
  /** Time blocks — the user's own pace and over-run factor come from them. */
  blocks?: TimeBlock[];
  /** The user's "hours of real work a day" (`AppPrefs.stackTuning.dailyHours`). */
  dailyHours?: number;
  signal?: AbortSignal;
}): Promise<{ ops: ChangeOp[]; text: string }> {
  const { provider, goal, tasks, index, typeOptions, signal } = opts;
  const ctx = createToolContext({
    tasks,
    index,
    typeOptions,
    blocks: opts.blocks,
    // The user pressed the button for exactly this.
    dateAsked: goal.id,
    tuning: opts.dailyHours ? { dailyHours: opts.dailyHours } : undefined,
  });
  // The pad is the user's own median over-run, not a fixed × 1.2 (2.2).
  const buffer = personalBuffer(quantilesOf(ctx));
  const dailyHours = ctx.tuning.dailyHours;
  // What the code already knows about this goal's pace — so the model starts
  // from the numbers instead of guessing a cadence.
  const g = digestOf(ctx).goals.find((x) => x.goalId === goal.id);
  const paceLine = g
    ? `app 算好的：剩余 ${Math.round(g.remainingMin)} 分钟；最近 ${ctx.tuning.paceDays} 天在它上面平均每天 ${Math.round(g.recentPerDayMin)} 分钟${g.suggestedDeadline ? `；按这个节奏 × 缓冲，建议截止 ${localDateString(g.suggestedDeadline)}` : ''}。`
    : '';

  // The LOCAL date — `toISOString` is UTC, i.e. yesterday every Sydney morning.
  const today = localDateString();

  const system: ChatMessage = {
    role: 'system',
    content: [
      '你是 CertAIn 的「目标 deadline 后挪」助手。',
      '本次任务：这个⭐目标（无父任务的顶层任务）按现在的节奏完成不了，请提议把它的 deadline 后挪到一个**切实可行**的日期。',
      'CertAIn 的核心承诺是「确定性」——后挪 = 预测更新，不是失败；不要害怕把 deadline 往后调，但要给出依据。',
      '',
      '步骤：',
      '1. 用 get_task 看这个目标任务的整个子树（children 可递归展开），算每个任务的「剩余工作量」（剩余 ≈ estimateMinutes - 已完成部分）。状态 done/dropped 的剩余为 0。',
      '2. 累加得到「剩余总估时」（分钟）。',
      `3. 推算需要 N 天：优先按用户最近在这个目标上的实际节奏（下面给了）；没有近期记录时，按每天 ${dailyHours} 小时有效工作、分给同时在推的几个目标。再乘这个用户自己的缓冲系数 ×${buffer.toFixed(2)}（他的历史中位超时，不是固定的 1.2）。`,
      `4. 用 plan_cascade(taskId=目标任务, newDeadlineIso=今天往后推 N 天的日期) 提议新日期（今天是 ${today}）——app 会把后面受影响的任务一起顺延；再用 update_task(taskId=目标任务) 把 feasibilityVerdict 设为 'ok'，feasibilityNote 写一句话说明依据（剩余总估时 + 每天节奏 + 缓冲 → 天数）。`,
      '5. 如果发现某些子任务的估时明显不合理（比如用户最近实际比估时慢一倍），也可以同时 update_task 提议调整估时，让数字落到地。',
      '',
      '禁用：journals / 长期记忆 / 改其他目标 / 新建任务。',
      '6. 用一两句 markdown 小结你的算法（剩余总估时 → 天数 → 新日期）。',
      paceLine,
      '',
      rulesNote(getRules()),
    ].join('\n'),
  };

  const daysLeft = goal.deadline
    ? Math.ceil((goal.deadline - Date.now()) / 86_400_000)
    : null;
  const targetDate = goal.deadline
    ? localDateString(goal.deadline)
    : null;
  const statusLine =
    daysLeft === null || targetDate === null
      ? '该目标尚未设目标日期，请直接按剩余工作量推算一个。'
      : daysLeft < 0
        ? `目前已超期 ${-daysLeft} 天（原目标 ${targetDate}）。`
        : `目前剩余 ${daysLeft} 天（原目标 ${targetDate}），按现在的节奏看起来赶不上。`;
  const subtreeCount = descendantsOf(goal.id, index).size;
  const linkedSummary =
    subtreeCount > 0
      ? `其子树内有 ${subtreeCount} 个任务。`
      : '子树为空（如果是这种情况，请只调整 deadline 并指出子树为空）。';

  const user: ChatMessage = {
    role: 'user',
    content: `请为目标「${goal.title}」(id=${goal.id}) 提议新的 deadline。${statusLine} ${linkedSummary}`,
  };

  const result = await runAgent({
    provider,
    messages: [system, user],
    ctx,
    tools: SHIFT_TOOLS,
    signal,
  });
  return { ops: ctx.ops, text: result.text };
}
