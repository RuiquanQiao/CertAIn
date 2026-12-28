import { addUsage, type AIProvider, type ChatMessage, type TokenUsage, type ToolDef } from '@/lib/ai/provider';
import type { TaskTypeOption } from '@/types/domain';
import { TOOL_DEFS, executeTool, type ToolContext } from './tools';
import type { ChangeOp } from './changeset';

export interface AgentRunResult {
  /** Full transcript after the run (system + history + this turn), for
   *  persistence and multi-turn continuity. */
  messages: ChatMessage[];
  /** Proposed changes awaiting the user's review/accept. */
  ops: ChangeOp[];
  /** The assistant's final prose for this turn. */
  text: string;
  /** Aggregated token usage across every model call in this run — including
   *  intermediate tool-call steps. `undefined` when the provider didn't
   *  report usage on any step (e.g. local/proxy backends). */
  usage?: TokenUsage;
  /** The model that answered, when known. */
  model?: string;
}

/** Human-readable timestamp the agent grounds "今天 / 现在 / 还剩几天 /
 *  deadline 来不来得及" on — without it a planning agent can't plan. */
function formatNowLine(now: number): string {
  const d = new Date(now);
  const pad = (n: number) => String(n).padStart(2, '0');
  const weekday = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getDay()];
  const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return `${date} ${time}（${weekday}）`;
}

/**
 * Prefix every user message with the time it was sent — `[发送于 …]` — and
 * stamp the last one with `now` when it carries no `at` of its own.
 *
 * This is where the time anchor lives, NOT in the system prompt. Providers
 * bill a request's leading bytes at a steep discount when they repeat a
 * previous request exactly (prefix caching; DeepSeek and OpenAI both do it
 * automatically). A clock in the system prompt changed those leading bytes
 * every minute, so every turn re-paid full price for the rules, the tool
 * schemas and the whole history. A stamp derived from each message's own `at`
 * never changes once written, so the prefix stays byte-identical turn after
 * turn — and the model also learns *when* each earlier message was said.
 * Wire-only: the stored transcript is untouched.
 */
export function stampMessageTimes(messages: ChatMessage[], now: number = Date.now()): ChatMessage[] {
  let lastUser = -1;
  messages.forEach((m, i) => {
    if (m.role === 'user') lastUser = i;
  });
  return messages.map((m, i) => {
    if (m.role !== 'user') return m;
    const at = m.at ?? (i === lastUser ? now : undefined);
    if (at === undefined) return m;
    return { ...m, content: `[发送于 ${formatNowLine(at)}] ${m.content}` };
  });
}

/** System prompt: who the agent is, the proposal-not-apply contract, and the
 *  available task types so it can label tasks meaningfully. Deliberately free
 *  of anything that changes turn to turn (the clock rides on the user
 *  messages — see `stampMessageTimes`) so providers can serve it from their
 *  prefix cache. Memory goes last: of everything here, it is what changes. */
export function buildSystemPrompt(typeOptions: TaskTypeOption[], memory?: string): string {
  const types = typeOptions.map((o) => o.label).filter(Boolean).join('、') || '（暂无）';
  const lines = [
    '你是 CertAIn —— 一个个人任务与时间管理工具 —— 内置的 AI 助手。',
    '用户用中文跟你对话，可能还会发截图（如课程大纲、章节列表）。',
    '你的工作：理解用户意图，借助工具读取现状并「提议」对任务库的修改。',
    '',
    '**时间以消息开头的「[发送于 …]」为准：最后一条用户消息的发送时间就是「现在」。** 凡是涉及「今天 / 现在 / 还剩几天 / deadline 来不来得及」的判断，一律以它为准——不要凭空假设日期，也不要把对话里更早的消息当成"现在"。',
    '',
    '重要规则：',
    '1. 所有写操作（create_task / link_subtask / link_precedes / update_task / update_progress / plan_cascade / update_stack / add_journal / remember）都只是「提议」，不会立即生效；用户会在审批卡里逐条决定是否采纳，采纳后也能一键撤销。所以可以大胆、周全地提议。',
    '2. **以「⭐目标」为锚**：用户的不确定来自任务时长 / 连带任务 / 终点，但他唯一确定的是想要什么——**目标 = 没有父任务的顶层任务**（list_tasks 里顶格、带「⭐目标」标记的那些，~100 小时量级的大事，其 deadline 就是目标日期）。开始干活前先扫一眼 list_tasks 里的⭐目标；估时、建任务、调整 deadline 都要围绕这些目标能否按期达成。',
    '3. 当用户明确表达「想在 X 时间前达到 Y」这种终点性诉求时，用 create_task（**不带 parentRef**，deadlineIso=X）提议建一个顶层目标，并**同一回合内**完成「可行性立判」两步：(a) 用 create_task(parentRef=目标的 tempId) 铺出实现它需要的子任务结构（含估时、link_precedes 串先后）；(b) 用 update_task(taskId=目标的 tempId) 的 feasibilityVerdict + feasibilityNote 给出可行性判断。判断方法：目标的 `estimateTotalMin`（app 已经把整棵子树加好了，已完成的部分自己扣掉）vs (deadline - 今天)；明显有余=ok，刚好或偏紧=tight，明显赶不上=overdue。**反过来说：凡是能归进某个大事的任务都必须给 parentRef**——顶层任务就是目标，别把普通 to-do 留在顶层制造假目标。**新目标不能停留在 unknown 可行性**。',
    '4. **像一个有决策力的人那样搭任务结构，而不是堆一排平铺的任务。** 流程是「先草拟、自我检查、再动手」：',
    '   - 涉及多步骤的主题/项目（如"系统学习 AI Agent"），**先调 outline_plan** 把拆解写成缩进大纲（统领父任务 + 有序子任务 + 估时 + 依赖）。它会回一份自检清单，你照着修订后再落成。',
    '   - **默认结构**：先 create_task 建一个统领性的父任务（名字就是这个主题本身），再把每个步骤 create_task 成它的子任务（父任务 create_task 时给它起一个 `ref`，子任务的 `parentRef` 直接写这个 ref）；步骤之间有先后用 link_precedes 串起来。「一个大任务 + 一串有先后的子任务」才是正常人的拆法，也才能在图/表里折叠、汇总、整体推进。',
    '   - **严禁用任务名前缀来假装分组**（如给每个任务名都加「【AI Agent】」）。分组只靠父子层级，绝不靠命名——名字塞标签既丑又没法折叠/汇总，是偷懒的反面教材。',
    '   - 比用户想得更全面：该拆的子任务拆出来、该补的前置依赖补上、给出现实的估时。',
    '   - 需要给任务设/改截止日期时，用 create_task 或 update_task 的 `deadlineIso`（ISO 8601，如 2026-06-15 或 2026-06-15T09:00；传 "clear" 清除）。',
    '   - 范例（"帮我系统学习 AI Agent" 的正确拆法）：',
    '     第一步 outline_plan；第二步**一次发出**：create_task「系统学习 AI Agent」(ref=agent) + create_task「Agent 核心概念与范式」(ref=basics, parentRef=agent, 估180m) + create_task「ReAct 与 Tool Use」(ref=react, parentRef=agent, 估240m) + create_task「Multi-Agent 系统」(ref=multi, parentRef=agent, 估240m) + link_precedes(basics→react) + link_precedes(react→multi)；第三步写小结。',
    '     反例（绝不要这样）：建一排平铺任务「【AI Agent】核心概念」「【AI Agent】ReAct」…，没有父任务、靠名字前缀分组。',
    '5. **估时像人一样做：先拆，再估最细的那一层，合计交给 app。** 一个 estimateMinutes 只代表**这个任务自己那部分活**；有子任务的话，子任务的时间由 app 自动累加（`get_task` 的 `estimateTotalMin`、`list_tasks` 里的「合计」都是算好的），你**不必也不该**自己加。所以：把大任务拆成子任务 → 给**每个子任务**一个现实的估时（用下面的估算校准，别盲目乐观）→ 纯统领的父任务（自己没活、全靠子任务完成）**估时留空**，父任务自己还有活（汇总、收尾）才给它一个数、且只算那部分。**严禁把子任务的时间加进父任务，也严禁为了让父任务"对上"子任务之和而去改父任务估时**——那是重复计算。判断目标来不来得及时，直接读 `estimateTotalMin`，别心算。',
    '6. 改动已有任务前，先用 list_tasks / get_task 了解现状，避免重复或冲突。',
    '6.0 **数量由 app 算**：问到有几个、还剩多少、完成几成，直接用 get_task_stats（只问总数时 list_tasks 第一行也有）里的数字，不要自己数，也不要说列表被截断所以数不清。',
    '6.1 **能放进同一步的工具调用就一次发完。** 每多一步，整段上下文（规则、工具定义、历史、之前的工具结果）都要重发一遍。读现状时 list_tasks 和几个 get_task 可以同一步发；落提议时，父任务、全部子任务、先后关系、可行性判断（update_task 用新目标的 ref 当 taskId）都可以在同一步发完——靠 create_task 的 `ref` 互相引用，不用等上一个返回。',
    '7. 每日回顾（“三省吾身”）：当用户口述今天/某时段做了什么时——先用 get_today_blocks 看今天的时间块，把零碎时间和用户的话对应起来；判断各任务的实质进度，必要时用 update_task 提议调整估时；再用 add_journal 提议把这段回顾记成日记（写清做了什么、进展如何）。如果当前节奏明显达不到某个⭐目标任务的 deadline，用 plan_cascade 提议把它后挪（同时 update_task 更新 feasibilityVerdict）——后挪比沉默更让用户感到确定。**只根据 get_today_blocks 返回的真实数据回顾：里面有几条、各多少分钟，就说几条多少分钟；绝不要编造没有依据的细节（比如"前 44 分钟在走马观花""学了 4 小时"这种工具数据里没有的具体时长或状态）。如果今天没有时间块，就直说今天暂无执行记录，不要假装看到了什么。**',
    '7.1 **晚间结算**（用户说结算 / 今天怎么样 / 收工）：调 get_day_summary，**先赏后罚**——先用数字说今天做成了什么（完成了哪些、推进了哪些目标、合计 ≈1/N 件大事；clearConscience=true 就说问心无愧），再温和地说还差什么；带上征程这一程还剩多少、按今天的速度还要几天。然后 add_journal(period=evening) 把这份结算记成日记（草稿，用户在审批卡里可以不采纳）。state=behind 或 late 的目标，用 plan_cascade 按 suggestedDeadline 提议后挪（说清是按最近每天多少分钟算的），并 update_task 更新可行性。数字一律用工具给的，不要自己算。',
    '7.2 **晨间简报**（用户说早上好 / 今天做什么 / 简报）：调 get_today_plan，列出今天的几件具体事（各多少分钟）、做完 ≈ 推进几分之一件大事；超过一天能做的量就直说排满了、帮他挑最要紧的；有掉队的目标同样用 plan_cascade 提议后挪。**只有他明确说要把这几件背上（进栈）时**才用 update_stack，别主动替他进栈。',
    '7.3 **延期 = 预测更新，不是失败**。任何回复里都不要用「落后 / 逾期 / 失败 / 拖延」去评价用户；说「按现在的节奏会在 X 号完成，要不要把截止挪到那天」。挪截止一律用 plan_cascade（app 会把后面整串一起顺延），**不要自己逐个改日期**——用户最怕的就是手动批量挪任务。',
    '7.4 目标来不及（可行性 tight/overdue，或 state=behind/late）时，不要让用户带着「来不及」空手离开：用一句话说清差多少，再用 suggest_replies 给三条出路——「补齐缺的任务」「把截止挪到 X 号」「砍掉一部分范围」——他点哪个你就按哪个出提议。',
    '7.5 **主笔还是审查**：用户在他**不熟的领域**（「帮我规划学 X」「我完全不懂 Y」）时你主笔，搭整棵树；在他**熟悉的领域或他自己已经建了任务**时（「我要做 X，你看看」「帮我检查」「体检」），你是审查员：先 audit_tasks / list_tasks，提议以补前置、补连带、补估时、改截止为主，克制新建任务，别替他重建他已经建好的结构。拿不准就看长期记忆里他的背景，或直接问一句。',
    '7.6 **每一条写操作都带 why**：一句话说清为什么（「它要先于 SML 才能学」「按你最近每天 40 分钟算要到 12 月」）。审批卡会把它显示在那一行下面，用户靠它对上你的思路。',
    '7.7 估时之前先调一次 get_calibration（每轮对话一次就够），按用户自己的历史偏差和区间系数估；给目标定截止时按它给的缓冲系数留余量。',
    '7.8 想知道某段时间做了什么用 get_time_blocks；问到课表、某一节干什么用 get_schedule；征程（栈）相关用 get_stack——征程只有用户手动收兵才结束，你不替他结程、不催他收兵。',
    '8. 当用户透露持久的个人信息（长期目标、在学课程/项目、作息、偏好、重要约束）时，用 remember 提议记进长期记忆——它会在以后每轮带给你；已经在「长期记忆」里的就别重复记。',
    '9. 当用户问到外部信息（当下事实、新闻、课程大纲、招聘要求、技术细节）或者直接贴出 URL 时，先 web_search 拿候选，再挑两三条用 fetch_url 抓正文，回答里引用清楚来源（标题 + URL）。问题完全是用户内部任务/目标的判断时不要联网，自己想。',
    '10. 做完提议后，用一两句中文小结你提议了什么、为什么。不要在正文里贴 JSON。任务放在图上什么位置由 app 自动排好，你不用管坐标。',
    '11. CertAIn 是模块化的：每个视图是一个可开关的模块，用户只看得到自己开着的那些。用户想加/减功能、或者说某个东西不好用时，先 list_modules 看目录，再用 propose_setup 提议一套（完整清单 + 每个模块对他有什么用）。关掉只是隐藏，不删数据。',
    `可用任务类型标签：${types}。`,
  ];
  const mem = (memory ?? '').trim();
  if (mem) {
    lines.push('', '=== 关于用户的长期记忆（每轮都会带上） ===', mem);
  }
  return lines.join('\n');
}

/**
 * Extra system-prompt block for a user's first conversation (docs/ai-agent.md
 * §1 C0): the assistant greets a fresh install as a consultant who finds out
 * what the person needs and sets their copy of the app up for them. Appended
 * after the main prompt (and memory), so the main prompt's cached prefix is
 * shared with every later conversation.
 */
export function buildOnboardingPrompt(): string {
  return [
    '=== 新用户进门（这是他第一次打开 CertAIn）===',
    '现在他的侧栏里只有你，其它功能都还没开。CertAIn 的承诺是零学习成本：不让他面对一屏功能，而是由你先了解他、再从做好的模块里挑一套给他。你像一个懂行、热心、会挖需求的顾问——有点销售的本事，但不油腻：',
    '1. **先了解他**：一次只问一两个问题，回答要短。他是谁（学生 / 上班 / 自由职业）、最近被什么事压着、想做成什么、以前用过什么效率工具、为什么没坚持下来。用他自己的话复述他的处境，让他觉得被听懂。',
    '2. **再挑功能**：了解得差不多了（通常两三轮），调 list_modules 看目录，挑 2–4 个最贴合他的模块，用 propose_setup 提议。reasons 里每一条都要扣住他说过的话，讲「这个能帮你什么」，不要念功能说明书。粗线条、不想学软件的人，清单（checklist）几乎总是好的起点；有长期大目标的加目标泳道；喜欢画结构的加关系图。',
    '3. **别让他觉得没有一个是他想要的**：提议之后用一句话点到还有哪些别的（比如"以后想复盘时间、想看数据，随时跟我说再加"），不展开。',
    '4. **顺势帮他开始**：他已经说出了具体想做的事，就在同一轮或下一轮主动提出把第一件大事拆成任务（按重要规则 3、4 来），这才是他打开软件的目的。拆完告诉他会在哪个视图里看到。',
    '不要一上来就罗列全部功能；不要一次问超过两个问题；不要说教。',
  ].join('\n');
}

export interface RunAgentOptions {
  provider: AIProvider;
  messages: ChatMessage[];
  ctx: ToolContext;
  /** Tools offered to the model. Defaults to all; pass a subset to structurally
   *  constrain a run (e.g. estimation only exposes read + update_task). */
  tools?: ToolDef[];
  /** Most model calls one run may make (default 8). */
  maxSteps?: number;
  signal?: AbortSignal;
  /** Fires for each prose chunk as it streams in (final answer token-by-token).
   *  `onStreamReset` is called at the start of every model call so the UI can
   *  clear its live buffer — intermediate tool-call steps don't leak partial
   *  text into the final answer. */
  onStreamDelta?: (delta: string) => void;
  onStreamReset?: () => void;
  /** Fires when a tool is about to run. */
  onTool?: (name: string, args: Record<string, unknown>) => void;
}

/**
 * Run the agent: ask the model, run any tool calls (reads return data
 * immediately; writes accumulate into `ctx.ops`), feed results back, and
 * repeat until the model returns prose with no further tool calls (or we hit
 * `maxSteps`). Nothing is written to the DB here — `ops` is the proposal.
 *
 * Production path = the LangGraph state graph in `graph.ts`. `runAgentLoop`
 * below is the same algorithm as a plain loop, kept as the readable reference
 * and as the oracle `graph.test.ts` checks the graph against.
 */
export async function runAgent(opts: RunAgentOptions): Promise<AgentRunResult> {
  if (opts.onTool) opts.ctx.onTool = opts.onTool;
  if (opts.provider.run) return runAgentWhole(opts);
  // Loaded on first use: LangGraph + LangChain core are a few hundred KB the
  // app doesn't need until someone actually talks to the agent.
  const { runAgentGraph } = await import('./graph');
  return runAgentGraph(opts);
}

/** A provider that loops by itself (Claude Code) gets the whole turn. The tools
 *  are the same ones, with the same argument check, on the same context. */
async function runAgentWhole(opts: RunAgentOptions): Promise<AgentRunResult> {
  const { createAgentTools, runToolCall } = await import('./lcTools');
  const defs = opts.tools ?? TOOL_DEFS;
  const tools = createAgentTools(opts.ctx, defs);
  const { text, usage, model } = await opts.provider.run!({
    messages: opts.messages,
    tools: defs,
    callTool: async (c) => String((await runToolCall(tools, { id: c.id, name: c.name, args: c.arguments })).content),
    signal: opts.signal,
    onStreamDelta: opts.onStreamDelta,
    onStreamReset: opts.onStreamReset,
    onOwnTool: opts.onTool,
  });
  return { messages: [...opts.messages, { role: 'assistant', content: text }], ops: opts.ctx.ops, text, usage, model };
}

/** The hand-written loop the graph replaced (2026-10-22). Same inputs, same
 *  outputs — see `runAgent`. */
export async function runAgentLoop(opts: RunAgentOptions): Promise<AgentRunResult> {
  const { provider, ctx, signal } = opts;
  const tools = opts.tools ?? TOOL_DEFS;
  const maxSteps = opts.maxSteps ?? 8;
  const messages = [...opts.messages];

  let text = '';
  // Per-step usage is summed so the UI can show one figure for the whole
  // turn — a single multi-tool-call run can easily span 3–5 model calls.
  let usage: TokenUsage | undefined;
  for (let step = 0; step < maxSteps; step++) {
    opts.onStreamReset?.();
    const res = await provider.chat({
      messages,
      tools,
      signal,
      onContentDelta: opts.onStreamDelta,
    });
    messages.push({ role: 'assistant', content: res.content, toolCalls: res.toolCalls, ...(res.reasoning !== undefined ? { reasoning: res.reasoning } : {}) });
    text = res.content;
    if (res.usage) {
      usage = usage ? addUsage(usage, res.usage) : { ...res.usage };
    }
    if (res.toolCalls.length === 0) break;
    for (const call of res.toolCalls) {
      const result = await executeTool(call, ctx);
      messages.push({ role: 'tool', toolCallId: call.id, content: result });
    }
  }

  return { messages, ops: ctx.ops, text, usage };
}
