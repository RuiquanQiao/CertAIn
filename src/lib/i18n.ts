import { format as dfFormat, type Locale } from 'date-fns';
import { enUS, zhCN } from 'date-fns/locale';
import { useAppPrefs } from '@/hooks/useAppPrefs';
import type { Language } from '@/types/prefs';

/**
 * Bilingual string dictionary. Keys are dot-separated namespaces — keep them
 * stable so changing display text doesn't require touching code.
 *
 * Conventions:
 *   field.*     — task field labels (table headers / panel section headers)
 *   view.*      — sidebar view names
 *   sidebar.*   — sidebar bottom entries
 *   settings.*  — settings modal labels + options
 *   profile.*   — user profile modal headings + key labels
 */
type Entry = { zh: string; en: string };

export const DICT: Record<string, Entry> = {
  // Task fields
  'field.title': { zh: '标题', en: 'Title' },
  'field.estimate': { zh: '预估时长', en: 'Estimated' },
  'field.actual': { zh: '实际时长', en: 'Actual' },
  'field.deadline': { zh: '目标结束', en: 'Deadline' },
  'field.startedAt': { zh: '起始时间', en: 'Started' },
  'field.completedAt': { zh: '实际结束', en: 'Completed' },
  'field.type': { zh: '类型', en: 'Type' },
  'field.status': { zh: '状态', en: 'Status' },
  'field.parent': { zh: '父任务', en: 'Parent' },
  'field.subItems': { zh: '子任务', en: 'Sub-items' },
  'field.predecessor': { zh: '前序', en: 'Predecessor' },
  'field.successor': { zh: '后续', en: 'Successor' },
  'field.description': { zh: '笔记', en: 'Notes' },
  'field.createdAt': { zh: '创建于', en: 'Created' },
  'field.history': { zh: '历史', en: 'History' },

  // Task types
  'type.mission': { zh: '任务', en: 'Mission' },
  'type.grind': { zh: '学习', en: 'Grind' },
  'type.forge': { zh: '创业', en: 'Forge' },
  'type.job': { zh: '求职', en: 'Job' },
  'type.unset': { zh: '未分类', en: 'Unclassified' },

  // Deadline change history
  'deadline.history': { zh: '{n} 次变更', en: '{n} change(s)' },
  'deadline.empty': { zh: '未开始', en: 'Not started' },
  'deadline.notCompleted': { zh: '未完成', en: 'Not completed' },

  // Sidebar views
  'view.table': { zh: '表格', en: 'Table' },
  'view.calendar': { zh: '日历', en: 'Calendar' },
  'view.kanban': { zh: '看板', en: 'Board' },
  'view.graph': { zh: '关系图', en: 'Graph' },
  'view.stack': { zh: '征程', en: 'Stack' },
  'view.swimlane': { zh: '目标泳道', en: 'Goal lanes' },
  'view.timeline': { zh: '时间线', en: 'Timeline' },

  // Stack view — 一次征程 (docs/ai-agent.md 2.8). Wording discipline: a leg that
  // grows or runs long is a prediction updated, never a failure (C5).
  'stack.empty': {
    zh: '还没有开始任何征程。在任意视图里右击一个任务、或点任务左上角的「进栈」，把接下来几天要清掉的事扛上手——第一件任务落下，26.1 就开始了。',
    en: 'No campaign yet. Right-click a task in any view, or hit Push on its card, to take on what you mean to clear in the next few days — the first one starts 26.1.',
  },
  // 进栈 / 出栈 — the stack's own verbs. "背上 / 放下" (pick up / put down) was
  // the first wording and the user rejected it: the view is a STACK, so the
  // action is a push and a pop, and the icon has to look like one.
  'stack.push': { zh: '进栈', en: 'Push' },
  'stack.pushed': { zh: '已在栈中', en: 'On the stack' },
  'stack.pushTip': {
    zh: '进栈——把它划进这几天要清掉的那一批',
    en: 'Push it onto the stack — into the batch you mean to clear these few days',
  },
  'stack.expand': { zh: '展开它带进来的 {n} 个子任务', en: 'Show the {n} sub-tasks it brought in' },
  'stack.collapse': { zh: '收起子任务', en: 'Hide sub-tasks' },
  'stack.viaParent': { zh: '随父任务在栈中', en: 'In via its parent' },
  'stack.viaParentTip': {
    zh: '它的某个父任务进了栈，子任务跟着一起进——所以它本身没有单独的进出栈动作。要拿下来就把那个父任务出栈。',
    en: 'An ancestor was pushed, and a push takes the whole subtree — so this one has nothing of its own to pop. Pop that ancestor to take it out.',
  },
  'stack.drop': { zh: '出栈', en: 'Pop' },
  'stack.dropTip': { zh: '出栈——不计入完成，也不算失败', en: 'Pop it off — not finished, not a failure' },
  'stack.muster': { zh: '收兵', en: 'Call it' },
  'stack.callItTitle': { zh: '收兵', en: 'Call it' },
  'stack.callItSummary': {
    zh: '这一程跑了 {d} 天，清掉 {cleared} 件。收兵后栈会清空（还没做完的 {carrying} 件也一并放下，状态不动）。',
    en: 'It ran {d} days and cleared {cleared}. Calling it empties the stack — the {carrying} unfinished come off too, with their status untouched.',
  },
  'stack.namePlaceholder': { zh: '比如：第四次忍界大战', en: 'e.g. The Fourth Great Ninja War' },
  'stack.nameHint': {
    zh: '名字可以留空，也可以随时再改——点版本号或旁边的名字就行，收兵前后都能改。',
    en: 'You can leave it blank, or change it any time — click the version number or the name beside it, before or after calling it.',
  },
  'stack.nameIt': { zh: '取个名字', en: 'Name it' },
  'stack.renameTitle': { zh: '给这一程起名', en: 'Name this campaign' },
  'stack.renameSummary': {
    zh: '{v} · 收兵于 {date}。清空名字就是不取名。',
    en: '{v} · called on {date}. Clearing the field leaves it unnamed.',
  },
  'stack.renameSummaryLive': {
    zh: '{v} · 还在进行中。这一程是为了什么？清空名字就是不取名。',
    en: '{v} · still running. What is this stretch for? Clearing the field leaves it unnamed.',
  },
  'stack.renameTip': {
    zh: '点一下给这一程起名或改名——从开始到收兵之后，随时都行。',
    en: 'Click to name or rename this campaign — any time, from the start to long after calling it.',
  },
  // The one light line that says a closed campaign's numbers are a snapshot.
  'stack.frozenNote': { zh: '收兵时的样子', en: 'as it stood at 收兵' },
  'stack.frozenTip': {
    zh: '这一程已经收兵，所以下面每个数字都是收兵那一刻的：估时按当时的估时算，时间只算到收兵为止，完成状态就是当时的完成状态。后来改了估时、后来才做完的任务，都不会再动它。',
    en: 'This campaign has been called, so every number below is the one it had at 收兵: the estimates as they stood then, hours counted only up to that moment, and finished-or-not as it was then. Re-estimating something later, or finishing a leftover, no longer moves any of it.',
  },
  'common.save': { zh: '保存', en: 'Save' },
  'stack.musterTip': {
    zh: '宣布这一程结束，并一键清空栈——不管上面的任务是什么状态。没做完的只是被放下，状态一个字都不改。',
    en: "Declare this campaign over and empty the stack in one press, whatever state its tasks are in. The unfinished are simply put down — no status is touched.",
  },
  'stack.tuning': { zh: '征程参数', en: 'Campaign settings' },
  'stack.days': { zh: '{n} 天', en: '{n}d' },
  'stack.dayUnit': { zh: ' 天', en: 'd' },
  'stack.items': { zh: '{n} 件', en: '{n}' },
  'stack.clear': { zh: '已清空', en: 'clear' },
  'stack.daysAnd': { zh: '{n} 天 · {date}', en: '{n}d · {date}' },
  'stack.stat.running': { zh: '已经', en: 'Running' },
  'stack.stat.invested': { zh: '投入', en: 'Poured in' },
  'stack.investedTip': {
    zh: '这一程里真正投进去的时间——只算这一程期间、记在这一程背着的任务（含它们的子任务）上的。天数说的是它开了多久，这个数说的是你花了多少。',
    en: 'Time actually logged during this campaign, on what it was carrying (subtasks included). Days say how long it has been open; this says how much of you went into it.',
  },
  'stack.stat.carrying': { zh: '背着', en: 'Carrying' },
  'stack.stat.weight': { zh: '剩余重量', en: 'Weight left' },
  'stack.stat.cleared': { zh: '已清', en: 'Cleared' },
  'stack.stat.projected': { zh: '预计还要', en: 'Projected' },
  'stack.stat.took': { zh: '总共用了', en: 'Took' },
  'stack.projectedTip': {
    zh: '按每天 {h} 小时算出来的，不是定下的期限——背的东西一变它就跟着变。',
    en: 'Computed from {h} h a day. Not a deadline — it moves whenever what you carry does.',
  },
  'stack.prevLeg': { zh: '上一程', en: 'Previous campaign' },
  'stack.nextLeg': { zh: '下一程', en: 'Next campaign' },
  'stack.clearHint': {
    zh: '栈是空的。背上点什么，这一程就开始了。',
    en: 'The stack is empty. Pick something up and the campaign begins.',
  },
  'stack.legEnded': { zh: '这一程已经收兵。', en: 'This campaign was called.' },
  'stack.imputedTip': {
    zh: '这件连同它的子任务都没有估时，先按栈里其他任务的平均值算。只用来估天数，不会写进任务。',
    en: 'Neither this task nor anything under it is estimated — filled in with the average of the rest. Projection only; never written to the task.',
  },
  'stack.rolledUpTip': {
    zh: '自己的 + 全部子任务的（和表格、详情页同一个口径）。父任务进栈就是连它的子任务一起进栈。',
    en: 'Its own plus every sub-task’s — the same total the table and detail panel show. Picking a parent up means carrying its whole subtree.',
  },
  'stack.stat.unestimated': { zh: '未估时', en: 'Unestimated' },
  'stack.unestimatedTip': {
    zh: '这几件（含其子任务）一个估时都没有——预计天数里有这么多是猜的。点开看是哪几件。',
    en: 'These carry no estimate anywhere in their subtree — that much of the projection is guesswork. Click to see which.',
  },
  'stack.unestimatedNote': {
    zh: '下面每件都按 {w} 计入重量（栈里其他任务的平均）。点一件去补估时。',
    en: 'Each counts as {w} toward the weight (the average of the rest). Click one to give it a real estimate.',
  },
  'stack.openChildren': { zh: '{n} 个子任务未完', en: '{n} sub-tasks left' },
  'stack.openChildrenTip': {
    zh: '它下面还有这么多子任务没结束——这些也算在上面的重量里。',
    en: 'This many sub-tasks are still open under it — they’re part of the weight above.',
  },
  'stack.burndownHeading': { zh: '背包重量', en: 'What you’re carrying' },
  'stack.monthHeading': { zh: '月历上的这几程', en: 'Campaigns on the calendar' },
  'stack.monthPrev': { zh: '上个月', en: 'Previous month' },
  'stack.monthNext': { zh: '下个月', en: 'Next month' },
  'stack.monthToday': { zh: '回到本月', en: 'Back to this month' },
  'stack.monthEmpty': { zh: '这个月没有征程', en: 'No campaigns this month' },
  'stack.tide.pace': { zh: '推迟：那几天没投够', en: 'Later: the hours fell short' },
  'stack.tide.scope': { zh: '推迟：范围变大了', en: 'Later: the scope grew' },
  'stack.tide.earlier': { zh: '提前：干得比预计快', en: 'Earlier: ahead of the estimate' },
  'stack.legBarTip': {
    zh: '{v} · {from} 起，预计到 {to}。条上每一道竖线是一次改范围之后"当时以为会结束"的日子（共 {n} 次），颜色说的是为什么会动：红=那几天没投够、棕=范围变大、蓝=比预计快。虚线段是潮水曾经推到、后来又退回去的地方。点一下看这一程。',
    en: '{v} · from {from}, out to {to}. Each line on the bar is a date this campaign once expected to end ({n} of them); the colour says why it moved — red the hours fell short, brown the scope grew, blue ahead of estimate. The dashed stretch is sand the tide reached and pulled back from. Click to open it.',
  },
  'stack.dailyHeading': { zh: '每天到底投进去多少', en: 'What the days actually held' },
  'stack.dailyOnStack': { zh: '在这一程上', en: 'On the campaign' },
  'stack.dailyOffStack': { zh: '其它', en: 'Everything else' },
  'stack.dailyOlder': { zh: '更早', en: 'Earlier' },
  'stack.dailyNewer': { zh: '更近', en: 'Later' },
  'stack.dailyAvg': { zh: '这几天平均 {h}h / 天（假设 {assumed}h）', en: 'Averaging {h}h/day here (assumed {assumed}h)' },
  'stack.dailyAvgTip': {
    zh: '虚线是预测用的那个"每天投入"，柱子是真实发生的。两者差多少，预计完成日期就飘多少——所以每天早上瞄一眼这里，比事后怪自己有用。',
    en: 'The dashed line is the hours-per-day the projection assumes; the bars are what actually happened. The gap between them is exactly how far the finish date drifts.',
  },
  'stack.dailyAdopt': { zh: '改成 {h}h', en: 'Use {h}h' },
  'stack.dailyAdoptTip': {
    zh: '把预测用的"每天投入"改成这几天的实测平均。只有你按了才会改——机器不替你改设定。',
    en: "Set the projection's hours-per-day to what these days actually held. Only ever on your press — nothing here changes a setting by itself.",
  },
  'stack.dailyBarTip': {
    zh: '{date} · 在这一程上 {on} · 其它 {off}',
    en: '{date} · on the campaign {on} · everything else {off}',
  },
  'stack.versionsHeading': { zh: '版本', en: 'Versions' },
  'stack.versionScope': { zh: '{n} 件 · {w} · 约 {d} 天', en: '{n} items · {w} · ~{d}d' },
  'stack.versionLeft': { zh: '当时还剩 {w} · 约 {d} 天', en: '{w} left then · ~{d}d' },
  'stack.versionLeftTip': {
    zh: '签下这一版的那一刻，背上还剩多少（这一版的总量减去到那时为止已经投进去的）。左边那个总量不减已投入，否则历史会越读越小、分不清"当时范围就小"和"后来干掉了"。',
    en: 'What was still on your back the moment you signed this version — its scope minus the hours already in by then. The scope on the left never deducts them, or a row would shrink as you work and "small then" would look like "finished since".',
  },
  'stack.deltaTip': {
    zh: '这一版比上一版多出/少掉的天数。改了计划而已，不是欠账。',
    en: 'Days this version added or removed. A plan changed, not a debt.',
  },
  'stack.rollupHeading': { zh: '这一程推进了哪些大事', en: 'What it moved forward' },
  'stack.milestoneTip': { zh: '{title} · {date}', en: '{title} · {date}' },
  'stack.knob.dailyHours': { zh: '每天投入（小时）', en: 'Hours per day' },
  'stack.knob.dailyHoursHint': {
    zh: '算天数用的分母。默认 7 而不是 10——杂事总会插进来。',
    en: 'The divisor behind the projection. 7 rather than 10: odd jobs always land.',
  },
  'stack.knob.versionGap': { zh: '版本合并间隔（分钟）', en: 'Version window (min)' },
  'stack.knob.versionGapHint': {
    zh: '这段时间内的增减算同一次重新规划，合成一个版本号。',
    en: 'Scope changes this close together count as one act of re-planning.',
  },
  'stack.knob.fallback': { zh: '兜底估时（分钟）', en: 'Fallback estimate (min)' },
  'stack.knob.fallbackHint': {
    zh: '整个栈一个估时都没有时才会用到。',
    en: 'Only used when nothing on the stack is estimated at all.',
  },
  'stack.knob.paceLine': { zh: '画匀速参考线', en: 'Draw the even-pace line' },

  // Graph node title-row metrics (actual / estimate, both rolled up).
  'graph.actualTip': {
    zh: '实际投入：自己的 + 全部子任务的。正在计时时实时走。',
    en: 'Time spent: its own plus every sub-task’s. Ticks live while a timer runs.',
  },
  'graph.estimateTip': {
    zh: '预估时长：自己的 + 全部子任务的。「—」= 它和它的子任务都没估时。',
    en: 'Estimate: its own plus every sub-task’s. “—” means nothing in it is estimated.',
  },
  'swimlane.empty': {
    zh: '还没有目标。没有父任务的顶层任务就是目标——建一件大事（或把某个任务的父任务解除），它就会出现在泳道里。',
    en: 'No goals yet. A goal is any task without a parent — create a big top-level task and it will appear here.',
  },
  'swimlane.todayNone': {
    zh: '今天还没有向任何目标投入时间——开一个计时器，让今天有推进。',
    en: 'No goal time invested yet today — start a timer and move something.',
  },
  'swimlane.todaySummary': {
    zh: '今日已投入 {dur} · 推进 {pct}%',
    en: 'Invested {dur} today · +{pct}%',
  },
  'swimlane.bigThing': { zh: '≈ 1/{n} 件大事', en: '≈ 1/{n} of a big thing' },
  'swimlane.clearConscience': { zh: '✓ 问心无愧', en: '✓ earned tonight’s sleep' },
  'swimlane.noDeadline': { zh: '未设日期 · 拉右缘设定', en: 'no date — drag right edge' },
  'swimlane.dragHint': {
    zh: '单击条=详情 · 拖动条=平移（上下换行）· 拉两缘=改着手/截止 · 右移顶到后面的任务会一起顺延 · 右缘圆点拉线=前后关系',
    en: 'Click bar = detail · drag = move (rows too) · stretch edges = start / deadline · shove right into tasks behind = push them back · drag the ⚬ port = precedence',
  },
  'swimlane.edgesShow': { zh: '显示前后关系线', en: 'Show precedence lines' },
  'swimlane.edgesHide': { zh: '隐藏前后关系线', en: 'Hide precedence lines' },
  'swimlane.zoomIn': { zh: '放大（更宽的天）', en: 'Zoom in (wider days)' },
  'swimlane.zoomOut': { zh: '缩小（更窄的天）', en: 'Zoom out (narrower days)' },
  'swimlane.zoomSpan': { zh: '当前可见时间跨度 · Ctrl+滚轮缩放', en: 'Visible time span · Ctrl+wheel to zoom' },
  'swimlane.spanMonths': { zh: '≈{n} 个月', en: '≈{n} mo' },
  'swimlane.spanDays': { zh: '{n} 天', en: '{n} d' },
  'swimlane.depthNote': {
    zh: '条的颜色深度固定 = 内在进度（完成的子任务按原估时计费）',
    en: 'Bar colour depth is fixed to intrinsic progress (done subtasks count at their original estimate)',
  },
  'swimlane.barTip': {
    zh: '单击打开详情 · 拖动移动 · 拉伸两缘改起止 · 右移顶到后面的任务会把它们一起顺延',
    en: 'Click to open · drag to move · stretch edges to change start / deadline · shove right to push the tasks behind',
  },
  'swimlane.portTip': {
    zh: '拖到另一个目标：建立前后承接（precedes）',
    en: 'Drag onto another goal to create a precedes link',
  },
  'view.timeBlocks': { zh: '时间块', en: 'Time Blocks' },
  'view.schedule': { zh: '课表', en: 'Schedule' },
  'view.analytics': { zh: '统计', en: 'Analytics' },
  'view.agent': { zh: 'AI 助手', en: 'Agent' },
  'view.checklist': { zh: '清单', en: 'Checklist' },
  'checklist.addRootPlaceholder': { zh: '添加一件事…（回车）', en: 'Add something… (Enter)' },
  'checklist.addChildPlaceholder': { zh: '添加一个小步骤…（回车，Esc 取消）', en: 'Add a step… (Enter, Esc to cancel)' },
  'checklist.addChild': { zh: '在下面加一个小步骤', en: 'Add a step under this' },
  'checklist.hideDone': { zh: '隐藏已完成', en: 'Hide done' },
  'checklist.empty': { zh: '还没有任务。在上面写一件想做的事，或者去 AI 助手聊聊。', en: 'No tasks yet. Write one above, or talk it through with the assistant.' },
  'agent.welcome.title': { zh: '你好，先聊两句吧', en: "Hi — let's talk for a minute" },
  'agent.welcome.body': {
    zh: '告诉我你最近在忙什么、被什么事压着。我会从做好的功能里给你挑几样合用的，不用学，随时能换。',
    en: "Tell me what you're busy with and what's weighing on you. I'll pick a few ready-made tools that fit — nothing to learn, change them any time.",
  },
  'agent.welcome.starter.student': { zh: '我是学生，期末有好几门课要复习，不知道从哪开始', en: "I'm a student with several exams coming and don't know where to start" },
  'agent.welcome.starter.learn': { zh: '我想学一门新技术，但总是三分钟热度', en: 'I want to learn a new skill but never stick with it' },
  'agent.welcome.starter.procrastinate': { zh: '想做的事很多，可每天都拖着，睡前很焦虑', en: 'I have lots I want to do, but I keep putting it off and feel anxious at night' },
  'agent.welcome.restore': { zh: '不试了，回到我原来的侧栏', en: 'Never mind — put my sidebar back' },
  'agent.welcome.skip': { zh: '先跳过，给我一个基础版（清单 + 表格 + 日历）', en: 'Skip for now — give me the basics (checklist, table, calendar)' },
  'agent.setup.title': { zh: '给你开这些功能', en: 'Tools for you' },
  'agent.setup.note': { zh: '其它功能先不开，只是藏起来；以后随时跟我说，或在设置里打开。', en: 'Everything else stays hidden, not deleted — ask me or switch it on in Settings any time.' },
  'agent.setup.gameOn': { zh: '+ 打开游戏化（对局时钟、KDA、段位曲线）', en: '+ Turn on the game layer (match clock, KDA, ranked climb)' },
  'agent.setup.gameOff': { zh: '游戏化先不开', en: 'Game layer stays off' },
  'agent.plan.into': { zh: '放进', en: 'Into' },
  'agent.plan.newGoal': { zh: '新的大目标', en: 'New goal' },
  'agent.plan.after': { zh: '（接在「{t}」之后）', en: '(after "{t}")' },
  'agent.plan.due': { zh: '截止 {d}', en: 'due {d}' },
  'agent.plan.verdict.ok': { zh: '来得及', en: 'on track' },
  'agent.plan.verdict.tight': { zh: '时间偏紧', en: 'tight' },
  'agent.plan.verdict.overdue': { zh: '按现在节奏赶不上', en: "won't make it at this pace" },
  'agent.plan.verdict.unknown': { zh: '未评估', en: 'not assessed' },
  'agent.handoff.label': { zh: '去看看：', en: 'See it in:' },
  'agent.handoff.checklist': { zh: '清单', en: 'Checklist' },
  'agent.handoff.table': { zh: '表格', en: 'Table' },
  'agent.handoff.graph': { zh: '关系图', en: 'Graph' },
  'settings.modules': { zh: '功能模块', en: 'Modules' },
  'settings.modules.hint': {
    zh: '侧栏只显示勾选的视图。取消只是隐藏，数据都在，随时能再打开。AI 助手一直开着。',
    en: 'The sidebar shows only the ticked views. Unticking hides a view; its data stays. The assistant is always on.',
  },
  'settings.modules.ask': { zh: '让 AI 重新帮我挑', en: 'Ask the assistant to pick again' },
  'settings.modules.replay': { zh: '重新走一遍新手引导', en: 'Go through first-run setup again' },
  'settings.modules.replayHint': {
    zh: '像新用户一样：侧栏先只剩 AI 助手，由它重新帮你挑。聊天记录和任务都不动；不满意可以一键回到现在的侧栏。',
    en: 'Like a new user: the sidebar starts with just the assistant, which picks again. Chat and tasks are untouched; one click puts today’s sidebar back.',
  },
  'settings.modules.askText': { zh: '帮我重新挑一下功能模块，我现在的情况是：', en: 'Help me pick my modules again. Right now my situation is: ' },

  // 课表视图（docs/relation-graph.md 第八部分 K0–K7）。
  //
  // 节次名分两种（K3.1，用户 2026-09-19「语言要和当前设置的匹配」）：**种子**那
  // 17 节走下面的 `schedule.slot.*`，所以跟着界面语言变；用户**一改名**就变成他
  // 自己的字符串存在 `AppPrefs.scheduleView.slots[].label` 里，从此不再翻译
  // （和任务标题同理 —— 我改过的名字就是我的）。
  'schedule.prev': { zh: '往前 {n} 天', en: 'Back {n} day(s)' },
  'schedule.next': { zh: '往后 {n} 天', en: 'Forward {n} day(s)' },
  'schedule.days': { zh: '一屏 {n} 天', en: '{n} day(s) at a time' },
  'schedule.daysCustom': {
    zh: '自己填几天（{min}–{max}），更长的跨度用左右翻页',
    en: 'Any number of days ({min}–{max}); longer spans are a page away',
  },
  // 排列方式（K3，用户 2026-12-06）：今天居中是为了右侧详情面板打开时不挡住今天。
  'schedule.dayAlign.weekTip': {
    zh: '按周排列：从每周第一天开始向右排列，调整天数时只向右延伸',
    en: 'Week order: starts on the first day of the week; changing the day count extends it to the right',
  },
  'schedule.dayAlign.todayTip': {
    zh: '今天居中：今天位于中间偏左一列，打开右侧详情面板时不被遮挡',
    en: 'Today centered: today sits just left of the middle, clear of the detail panel on the right',
  },
  'schedule.rowScale.even': {
    zh: '等高：每一节一行，写字优先',
    en: 'Even rows — every period the same height, for writing',
  },
  'schedule.rowScale.duration': {
    zh: '按时长：行高 = 这一节多长，看这一天真实的形状',
    en: 'By duration — row height follows the period, for reading the day',
  },
  // 小时模式（K7，用户 2026-10-10：外出自习不按铃走，「每个小时一行」）。
  'schedule.layout.timetable': { zh: '课表', en: 'Timetable' },
  'schedule.layout.hourly': { zh: '小时', en: 'Hourly' },
  'schedule.layout.timetableTip': {
    zh: '课表模式：按你自己的节次和课间分行',
    en: 'Timetable: rows are your own periods and the breaks between them',
  },
  'schedule.layout.hourlyTip': {
    zh: '小时模式：没有课间，一个小时一行。写过的记录两种模式里都在（记录锚在时间上）',
    en: 'Hourly: no breaks, one row per hour. Your notes show in both modes (they are anchored in time)',
  },
  'schedule.hourly.rangeTip': {
    zh: '小时模式从几点到几点（终点填 00:00 = 24:00）；范围外的记录落到「表外」',
    en: 'Hourly range (an end of 00:00 means midnight); notes outside it go to the off-grid row',
  },
  'schedule.hourly.stepTip': {
    zh: '一行多少分钟（默认 60，最少 {min}）',
    en: 'Minutes per row (60 by default, at least {min})',
  },
  'schedule.hourly.stepSuffix': { zh: '分/行', en: 'min/row' },
  'schedule.hourPx': { zh: '按时长模式下每小时多少像素', en: 'Pixels per hour in duration mode' },
  'schedule.trackedToggle': {
    zh: '显示/隐藏每格实际投入的时间（计时记下的，不是你写的）',
    en: 'Show / hide the time actually tracked in each cell (recorded, not written)',
  },
  'schedule.trackedOpen': { zh: '按开：这一节的时间都去哪了', en: 'Press: where this period went' },
  'schedule.edit': { zh: '改课表', en: 'Edit' },
  'schedule.editTip': { zh: '改课表：节次名、起止、性质，能加能删', en: 'Edit the schedule: names, times, kinds' },
  'schedule.editTitle': { zh: '课表 · 每一节都是你的', en: 'Schedule — every period is yours' },
  'schedule.editHint': {
    zh: '改名、改时间、改性质、加一节、删一节，随时。删掉一节不会删掉你写过的记录——记录锚在时间上，找不到容身的行就落到「表外」那一行。',
    en: 'Rename, retime, re-kind, add, delete — any time. Deleting a period never deletes what you wrote: notes are anchored in time, and a note with no period to sit in shows up in the "off-grid" row.',
  },
  'schedule.addSlot': { zh: '加一节', en: 'Add a period' },
  'schedule.newSlot': { zh: '新的一节', en: 'New period' },
  'schedule.deleteSlot': { zh: '删掉这一节', en: 'Delete this period' },
  'schedule.deleteSlotConfirm': { zh: '删掉「{label}」？', en: 'Delete “{label}”?' },
  'schedule.deleteSlotDetail': {
    zh: '你写在这一节里的记录不会丢：它们锚在时间上，会落到覆盖那段时间的别的节次，或者「表外」那一行。',
    en: 'Nothing you wrote is lost: notes are anchored in time, so they move to whichever period covers that stretch — or to the off-grid row.',
  },
  'schedule.restoreDefault': { zh: '恢复默认课表', en: 'Restore the default' },
  'schedule.restoreConfirm': { zh: '恢复成默认那张课表？', en: 'Restore the default schedule?' },
  'schedule.restoreDetail': {
    zh: '会用那张高中作息表覆盖你现在改过的课表。写过的记录一条都不动。',
    en: 'Your edited schedule is replaced by the high-school one. Not a single note is touched.',
  },
  'schedule.slot.morningReading': { zh: '早读', en: 'Morning reading' },
  'schedule.slot.p1': { zh: '第 1 节课', en: 'Period 1' },
  'schedule.slot.bigBreak': { zh: '大课间（跑操 30min）', en: 'Long break (30 min run)' },
  'schedule.slot.p2': { zh: '第 2 节课', en: 'Period 2' },
  'schedule.slot.p3': { zh: '第 3 节课（含眼保健操）', en: 'Period 3 (incl. eye exercises)' },
  'schedule.slot.p4': { zh: '第 4 节课', en: 'Period 4' },
  'schedule.slot.lunch': { zh: '午餐', en: 'Lunch' },
  'schedule.slot.siesta': { zh: '午休', en: 'Midday rest' },
  'schedule.slot.p5': { zh: '第 5 节课', en: 'Period 5' },
  'schedule.slot.p6': { zh: '第 6 节课', en: 'Period 6' },
  'schedule.slot.p7': { zh: '第 7 节课', en: 'Period 7' },
  'schedule.slot.p8': { zh: '第 8 节课', en: 'Period 8' },
  'schedule.slot.drill': { zh: '小练', en: 'Short drill' },
  'schedule.slot.dinner': { zh: '晚餐', en: 'Dinner' },
  'schedule.slot.evening1': { zh: '晚自习 1', en: 'Evening study 1' },
  'schedule.slot.evening2': { zh: '晚自习 2', en: 'Evening study 2' },
  'schedule.slot.eveningExt': { zh: '晚延长', en: 'Late extension' },
  'schedule.kind.class': { zh: '上课', en: 'Class' },
  'schedule.kind.study': { zh: '自习', en: 'Study' },
  'schedule.kind.break': { zh: '课间', en: 'Break' },
  'schedule.kind.meal': { zh: '吃饭', en: 'Meal' },
  'schedule.kind.rest': { zh: '休息', en: 'Rest' },
  'schedule.util': { zh: '利用 {pct}%', en: '{pct}% used' },
  'schedule.unnamed': { zh: '未命名', en: 'Unnamed' },
  'schedule.min': { zh: '{n} 分', en: '{n} min' },
  'schedule.gap': { zh: '课间 {n} 分', en: '{n} min break' },
  'schedule.notes': { zh: '{n} 条记录', en: '{n} note(s)' },
  'schedule.addNote': { zh: '写一条：「{slot}」我干了什么', en: 'Write what you did in “{slot}”' },
  'schedule.noteEdit': { zh: '点一下就地改；清空即删除', en: 'Click to edit; clear it to delete' },
  'schedule.noteDelete': { zh: '删掉这条记录', en: 'Delete this note' },
  'schedule.notePlaceholder': {
    zh: '随便写：这一节干了什么，或打算干什么',
    en: 'In your own words: what you did here, or plan to',
  },
  'schedule.blockDrag': {
    zh: '按住拖到别的时段 / 别的一天，或在格子里换位置',
    en: 'Drag to another hour or day, or reorder within the cell',
  },
  'schedule.blockCheck': { zh: '勾上 / 取消', en: 'Check / uncheck' },
  'schedule.turnIntoText': { zh: '变成纯文字（去掉勾选框）', en: 'Turn into plain text (no checkbox)' },
  'schedule.turnIntoTodo': { zh: '变成勾选块', en: 'Turn into a to-do' },
  'schedule.noteHint': { zh: 'Enter 保存 · Shift+Enter 换行 · Esc 放弃', en: 'Enter save · Shift+Enter newline · Esc discard' },
  'schedule.micStart': { zh: '说出来（语音转文字，接在后面）', en: 'Speak it (appends the transcript)' },
  'schedule.micStop': { zh: '停止录音', en: 'Stop listening' },
  // 语音识别失败的原因（`useSpeechRecognition().error`）。不说出来，按钮就只会闪一下、像坏了。
  'speech.error.network': { zh: '语音识别连不上识别服务（桌面版的 WebView 可能不带这个服务）', en: 'Voice input could not reach a recognition service (the desktop WebView may not have one)' },
  'speech.error.not-allowed': { zh: '没有麦克风权限', en: 'Microphone access was denied' },
  'speech.error.audio-capture': { zh: '找不到麦克风', en: 'No microphone found' },
  'speech.error.no-speech': { zh: '没听到声音', en: 'No speech heard' },
  'speech.error.other': { zh: '语音识别失败：{code}', en: 'Voice input failed: {code}' },
  'schedule.offGrid': { zh: '表外', en: 'Off-grid' },
  'schedule.offGridHint': {
    zh: '不在任何节次窗口里的记录，一条都不丢',
    en: 'Notes no period covers — none of them get dropped',
  },
  'schedule.cardEmpty': { zh: '这段时间没有计时记录', en: 'No tracked time in this stretch' },
  'schedule.emptySlots': {
    zh: '课表是空的——你把所有节次都删掉了。加一节，或者把那张高中作息表恢复回来。',
    en: 'The schedule is empty — every period was deleted. Add one, or restore the high-school one.',
  },

  // Agent view
  'agent.title': { zh: 'AI 助手', en: 'AI Agent' },
  'agent.clear': { zh: '清空对话', en: 'Clear chat' },
  'agent.thinking': { zh: '思考中…', en: 'Thinking…' },
  'agent.send': { zh: '发送', en: 'Send' },
  'agent.attach': { zh: '添加文件 (也可粘贴 / 拖入)', en: 'Attach files (paste / drop also work)' },
  'agent.attach.remove': { zh: '移除附件', en: 'Remove attachment' },
  'agent.attach.binaryTag': { zh: '仅元信息', en: 'metadata only' },
  'agent.attach.binaryHint': {
    zh: '没能从这个文件里提取出文字 (可能是加密的 PDF、扫描件、或其他二进制格式)。文件已附在消息上,但 AI 看不到内容。',
    en: 'Could not extract text from this file (encrypted PDF, scanned-only page, or another binary format). The file is attached to the message, but its contents are not sent.',
  },
  'agent.attach.tooLarge': {
    zh: '"{name}" 超过 {cap} 的单文件上限,已跳过。',
    en: '"{name}" exceeds the {cap} per-file cap and was skipped.',
  },
  'agent.attach.readError': {
    zh: '读取 "{name}" 失败:{msg}',
    en: 'Could not read "{name}": {msg}',
  },
  'agent.placeholderDisabled': { zh: 'AI 未配置', en: 'AI not configured' },
  'agent.emptyReply': {
    zh: 'AI 没有给出可见的回复（可能在工具调用里耗尽了步数，或者模型返回了空内容）。请重试或换个说法。',
    en: 'The agent returned without prose or any proposed change (likely hit the tool-call step cap or returned empty content). Try again or rephrase.',
  },
  'agent.emptyTitle': { zh: '让 AI 帮你打理任务', en: 'Let the agent manage your tasks' },
  'agent.emptyHint': {
    zh: '例如：发一张课程大纲截图，让它把各章节建成任务树并补上前置依赖与估时——所有改动都由你逐条确认。',
    en: 'e.g. send a syllabus screenshot and it proposes a task tree with prerequisites and estimates — you confirm every change.',
  },
  'agent.notConfigured': {
    zh: 'AI 未配置：请在 .env.local 设置 VITE_AI_API_KEY（可选 VITE_AI_BASE_URL、VITE_AI_MODEL，任何 OpenAI 兼容的多模态端点均可）。',
    en: 'AI not configured: set VITE_AI_API_KEY in .env.local (optional VITE_AI_BASE_URL / VITE_AI_MODEL; any OpenAI-compatible multimodal endpoint works).',
  },
  'agent.proposedChanges': { zh: '建议的改动（{n}）', en: 'Proposed changes ({n})' },
  'agent.openTask': { zh: '打开任务详情', en: 'Open task detail' },
  'agent.accept': { zh: '采纳 {n} 项', en: 'Accept {n}' },
  'agent.reject': { zh: '全部拒绝', en: 'Reject all' },
  'agent.include': { zh: '加入此项', en: 'Include' },
  'agent.exclude': { zh: '排除此项', en: 'Exclude' },
  'agent.expand': { zh: '展开详情', en: 'Expand details' },
  'agent.collapse': { zh: '收起详情', en: 'Collapse details' },
  'agent.applied': { zh: '✓ 已采纳', en: '✓ Applied' },
  'agent.rejected': { zh: '已拒绝', en: 'Rejected' },
  'agent.applyFailed': { zh: '应用改动失败', en: 'Failed to apply changes' },
  'agent.tokensChip': { zh: '{n} tok', en: '{n} tok' },
  'agent.showInGraph': { zh: '在关系图里看', en: 'Review on the graph' },
  'graph.proposal.title': { zh: 'AI 提议', en: 'AI proposal' },
  'graph.proposal.creates': { zh: '新建 {n} 个任务', en: '{n} new tasks' },
  'graph.proposal.links': { zh: '{n} 条先后', en: '{n} orderings' },
  'graph.proposal.updates': { zh: '改 {n} 处', en: '{n} changes' },
  'graph.proposal.elsewhere': { zh: '另 {n} 项不在图上', en: '{n} more off the graph' },
  'graph.proposal.hint': { zh: '虚线卡片和虚线框是 AI 的提议，采纳前不会改动任何任务。点一张卡片可以去掉或加回它；不在图上的（日记、记忆、进度清单）在聊天的审批卡里看。', en: 'Dashed cards and outlines are the AI’s proposal; nothing changes until you accept. Click a card to leave it out or back in; items off the graph (journal, memory, checklists) are in the chat’s review card.' },
  'graph.proposal.focus': { zh: '定位', en: 'Show' },
  'graph.proposal.estimate': { zh: '估 {n}m', en: 'est {n}m' },
  'graph.proposal.deadline': { zh: '止 {d}', en: 'due {d}' },
  'graph.proposal.feasibility': { zh: '可行性 {v}', en: 'feasibility {v}' },
  'graph.proposal.include': { zh: '加回这一项', en: 'Put this back in' },
  'graph.proposal.exclude': { zh: '不要这一项（挂在它下面的也一起去掉）', en: 'Leave this out (and what hangs off it)' },
  'agent.tokensBreakdown': {
    zh: '输入 {p} · 输出 {c}',
    en: 'in {p} · out {c}',
  },
  'agent.tokensBreakdownCached': {
    zh: '输入 {p}（其中 {h} 命中缓存，按低价计费）· 输出 {c}',
    en: 'in {p} ({h} served from cache at a discount) · out {c}',
  },
  'agent.proposedSilent': {
    zh: '（已提议变更，等待你审批）',
    en: '(Proposed changes — review below)',
  },
  'agent.voice.start': { zh: '语音输入', en: 'Voice input' },
  'agent.voice.stop': { zh: '停止聆听', en: 'Stop listening' },
  'agent.voice.readOn': { zh: '朗读回复：开', en: 'Read replies aloud: on' },
  'agent.voice.readOff': { zh: '朗读回复：关', en: 'Read replies aloud: off' },
  'agent.reflect.label': { zh: '吾日三省：', en: 'Daily review:' },
  'agent.reflect.morningChip': { zh: '上午', en: 'Morning' },
  'agent.reflect.afternoonChip': { zh: '下午', en: 'Afternoon' },
  'agent.reflect.eveningChip': { zh: '晚上', en: 'Evening' },
  'agent.reflect.morning': { zh: '【上午回顾】我上午做了：', en: '[Morning review] This morning I: ' },
  'agent.reflect.afternoon': { zh: '【下午回顾】我下午做了：', en: '[Afternoon review] This afternoon I: ' },
  'agent.reflect.evening': { zh: '【晚上回顾】我今晚/今天做了：', en: '[Evening review] Tonight/today I: ' },
  'agent.minimise': { zh: '缩小为悬浮框', en: 'Dock to floating window' },
  'agent.maximise': { zh: '恢复全屏', en: 'Restore full screen' },
  'agent.dragHandle': { zh: '按住拖动', en: 'Drag to move' },
  'agent.reflect.globalChip': { zh: '全局估时', en: 'Global re-estimate' },
  'agent.reflect.global': {
    zh: '【AI 全局估时】请基于以下我自上次估时以来的进展，更新所有相关任务的 Progress 与估时：',
    en: '[AI global re-estimate] Based on my progress since the last estimate, update Progress + estimates across all relevant tasks: ',
  },
  'agent.reflect.globalApplied': {
    zh: '已自动应用全局估时的 {n} 项改动。',
    en: 'Auto-applied {n} change(s) from the global re-estimate.',
  },
  'agent.autoApplied': { zh: '✓ 已自动应用', en: '✓ Applied automatically' },
  'agent.undo': { zh: '撤销这次改动', en: 'Undo these changes' },
  'agent.undoHint': {
    zh: '把这张卡片改过的东西恢复原样：新建的任务和连线删掉，改过的字段改回去，记下的日记和记忆拿掉。',
    en: 'Put back everything this card changed: new tasks and links removed, edited fields restored, the journal entry and memory taken out.',
  },
  'agent.undone': { zh: '已撤销', en: 'Undone' },
  'agent.why': { zh: '为什么', en: 'Why' },
  'agent.stop': { zh: '停止', en: 'Stop' },
  'agent.stopped': { zh: '（已停止）', en: '(stopped)' },
  'agent.cascade.title': { zh: '整串顺延', en: 'Push the whole chain' },
  'agent.cascade.head': {
    zh: '「{t}」挪到 {d}，后面 {n} 个任务一起顺延',
    en: '“{t}” moves to {d}; {n} task(s) after it move with it',
  },
  'agent.cascade.headAlone': {
    zh: '「{t}」挪到 {d}（后面的任务都还有余量，不用动）',
    en: '“{t}” moves to {d} (everything after it still has room)',
  },
  'agent.plan.path': { zh: '{p}', en: '{p}' },
  'agent.chips.label': { zh: '今天：', en: 'Today:' },
  'agent.chips.morning': { zh: '晨间简报', en: 'Morning brief' },
  'agent.chips.evening': { zh: '晚间结算', en: 'Evening debrief' },
  'agent.chips.audit': { zh: '任务体检', en: 'Check my tasks' },
  'agent.ask.morning': {
    zh: '早上好，给我今天的晨间简报：今天做哪几件、做完能推进多少，有没有要往后挪的目标。',
    en: 'Good morning — give me today’s brief: what to do today, how far it moves my goals, and whether any goal should move later.',
  },
  'agent.ask.evening': {
    zh: '帮我做今天的晚间结算：先说做成了什么，再说还差什么，记成日记；该顺延的帮我整串顺延。',
    en: 'Do my evening debrief: what I got done first, then what’s left; save it as a journal entry, and push back anything that needs it.',
  },
  'agent.ask.audit': {
    zh: '帮我给任务做个体检：查漏补缺（散落的任务、没估时的、没截止的、顺序矛盾的），给我一张补全提议。',
    en: 'Give my tasks a check-up: loose tasks, missing estimates, goals without dates, order clashes — and propose fixes.',
  },
  'agent.ask.goalMore': { zh: '「{t}」来不及了，帮我把缺的任务补齐。', en: '“{t}” won’t make it — help me fill in the missing tasks.' },
  'agent.ask.goalLater': { zh: '「{t}」来不及了，帮我把截止日期挪到实际做得完的那天，后面的一起顺延。', en: '“{t}” won’t make it — move its date to when it can really be done, and push what follows.' },
  'agent.ask.goalCut': { zh: '「{t}」来不及了，帮我看看能砍掉哪些范围、保住截止日期。', en: '“{t}” won’t make it — help me cut scope so the date holds.' },
  'agent.ask.leg': {
    zh: '帮我写征程 {v}{name} 这一程的结算：干掉了哪些、推进了哪些大事、计划和实际差多少，记成日记。',
    en: 'Write the debrief for campaign {v}{name}: what got cleared, which big things moved, plan vs reality — save it as a journal entry.',
  },
  'stack.askDebrief': { zh: '让 AI 写这一程的结算', en: 'Ask the assistant for this campaign’s debrief' },
  'agent.ask.cascade': { zh: '「{t}」拖了，帮我把后面的任务整串顺延。', en: '“{t}” slipped — push the tasks after it back as a chain.' },

  // Cascade offer — after a hand move of a deadline (docs/ai-agent.md C5)
  'cascade.offer': {
    zh: '「{t}」挪到了 {d}，后面 {n} 个任务会来不及：',
    en: '“{t}” moved to {d}; {n} task(s) after it no longer fit:',
  },
  'cascade.apply': { zh: '一起顺延', en: 'Push them too' },
  'cascade.dismiss': { zh: '不用', en: 'No thanks' },
  'cascade.done': { zh: '✓ 已顺延 {n} 个任务', en: '✓ Moved {n} task(s)' },
  'cascade.undo': { zh: '撤销', en: 'Undo' },

  // Settings — the daily loop
  'settings.daily.title': { zh: '目标掉队判断', en: 'When a goal is falling behind' },
  'settings.daily.deviationDays': { zh: '连续几天不够，AI 才提议后挪', en: 'Days falling short before the AI offers a later date' },
  'settings.daily.paceDays': { zh: '「最近节奏」按几天平均', en: 'Days “recent pace” averages over' },

  // Detail panel — ranges, completion note, goal way-outs
  'detail.range': { zh: '通常 {a} · 九成在 {b} 内', en: 'usually {a} · 9 in 10 within {b}' },
  'detail.rangeDefault': { zh: '（经验值，完成 5 个估过时的任务后按你自己的）', en: '(rule of thumb until 5 estimated tasks are done)' },
  'detail.rangeMine': { zh: '（按你最近 {n} 个任务）', en: '(from your last {n} tasks)' },
  'detail.completion.ask': { zh: '比预想的？', en: 'Against your estimate?' },
  'detail.completion.faster': { zh: '快', en: 'Faster' },
  'detail.completion.asExpected': { zh: '差不多', en: 'About right' },
  'detail.completion.slower': { zh: '慢', en: 'Slower' },
  'detail.completion.why': { zh: '为什么（可不填）', en: 'Why (optional)' },
  'detail.goalProgress': { zh: '已完成 {a} / 共 {b}', en: '{a} of {b} done' },
  'detail.wayOut.title': { zh: '来不及了？三条出路：', en: 'Won’t make it? Three ways out:' },
  'detail.wayOut.more': { zh: '补齐缺的任务', en: 'Fill in missing tasks' },
  'detail.wayOut.later': { zh: '挪截止日期', en: 'Move the date' },
  'detail.wayOut.cut': { zh: '砍掉一部分', en: 'Cut scope' },

  // Analytics — accuracy over time (X4)
  'analytics.accuracy.title': { zh: '估时越来越准了吗', en: 'Are my estimates getting better?' },
  'analytics.accuracy.desc': {
    zh: '每个月完成的任务里，实际时间和估时通常差多少（中位数）。线往下走 = 你的计划越来越可信。',
    en: 'For tasks finished each month, how far actual time typically landed from the estimate (median). Going down = your plans are getting more trustworthy.',
  },
  'analytics.accuracy.empty': {
    zh: '还没有「估过时、又计过时」的已完成任务。完成几个之后这里会画出你估时的准确度。',
    en: 'No finished tasks with both an estimate and tracked time yet. A few of those and this charts your accuracy.',
  },
  'analytics.accuracy.point': { zh: '{m}：{n} 个任务，通常差 {e}（实际 ÷ 估时 ×{r}）', en: '{m}: {n} tasks, typically off by {e} (actual ÷ estimate ×{r})' },
  'analytics.accuracy.delta': { zh: '上个月通常差 {a}，这个月 {b}', en: 'Typically off by {a} last month, {b} this month' },
  'analytics.accuracy.spread': { zh: '现在的区间：通常 ×{a}，九成在 ×{b} 以内（最近 {n} 个任务）', en: 'Your range now: usually ×{a}, 9 in 10 within ×{b} (last {n} tasks)' },

  // Analytics view — daily pace dashboard
  'analytics.workCard.title': { zh: '工作时长', en: 'Work time' },
  'analytics.workCard.onTrack': {
    zh: '达标 · 此刻应有 {expected}，已工作 {actual}',
    en: 'On track · expected {expected} by now, worked {actual}',
  },
  'analytics.workCard.ahead': {
    zh: '领先 {aheadBy} · 此刻应有 {expected}，已工作 {actual}',
    en: 'Ahead by {aheadBy} · expected {expected} by now, worked {actual}',
  },
  'analytics.workCard.behind': {
    zh: '落后 {behindBy} · 此刻应有 {expected}，仅工作 {actual}',
    en: 'Behind by {behindBy} · expected {expected} by now, only {actual}',
  },
  'analytics.restCard.title': { zh: '休息时长', en: 'Rest time' },
  'analytics.restCard.ok': {
    zh: '进度合理 · 此刻应有 {expected}，已休 {actual}',
    en: 'On pace · expected {expected} by now, actual {actual}',
  },
  'analytics.restCard.under': {
    zh: '少休 {underBy} · 此刻应有 {expected}，已休 {actual}',
    en: 'Under by {underBy} · expected {expected} by now, actual {actual}',
  },
  'analytics.restCard.over': {
    zh: '超标 {excess} · 此刻应有 {expected}，已休 {actual}',
    en: 'Over by {excess} · expected {expected} by now, actual {actual}',
  },
  'analytics.typeBreakdown.title': { zh: '按类型分布', en: 'By type' },
  'analytics.goalBreakdown.title': { zh: '按目标分布', en: 'By goal' },
  'analytics.timeHistory.titleType': { zh: '每日投入 · 按类型', en: 'Daily time · by type' },
  'analytics.timeHistory.titleGoal': { zh: '每日投入 · 按目标', en: 'Daily time · by goal' },
  'analytics.timeHistory.titleTask': { zh: '每日投入 · 按任务', en: 'Daily time · by task' },
  'analytics.timeHistory.windowTotal': { zh: '近 {n} 天 {v}', en: 'Last {n}d · {v}' },
  'analytics.timeHistory.other': { zh: '其他', en: 'Other' },
  'analytics.completionHistory.timeHint': {
    zh: '本段区间内投入 · 总投入（都含子任务）',
    en: 'Time within this span · lifetime total (both incl. subtasks)',
  },
  'analytics.timeHistory.otherExpand': {
    zh: '其他 · 点开，逐条上色',
    en: 'Other · click to break out',
  },
  'analytics.timeHistory.otherHint': {
    zh: '点击展开：把这 {n} 条从"其他"里拆出来，各归各的类型色',
    en: 'Click to break these {n} series out of “other”, each in its own type colour',
  },
  'analytics.timeHistory.collapse': { zh: '收起到前 {n} 条', en: 'Collapse to top {n}' },
  'analytics.timeHistory.seriesLabel': { zh: '条目', en: 'Series' },
  'analytics.timeHistory.seriesAll': { zh: '全部', en: 'All' },
  'analytics.timeHistory.seriesHint': {
    zh: '单独上色的条目数 · 其余并进"其他"',
    en: 'How many series get their own colour · the rest merge into “other”',
  },
  'analytics.timeHistory.unknown': { zh: '未知任务', en: 'Unknown' },
  'analytics.timeHistory.dayUnit': { zh: '天', en: 'd' },
  'analytics.timeHistory.olderRange': { zh: '更早一段', en: 'Earlier' },
  'analytics.timeHistory.newerRange': { zh: '更晚一段', en: 'Later' },
  'analytics.timeHistory.emptyRange': {
    zh: '这段时间没有计时记录',
    en: 'No time tracked in this range',
  },
  'analytics.timeHistory.empty': {
    zh: '过去两周还没有计时记录',
    en: 'Nothing tracked in the last two weeks',
  },
  'analytics.completionHistory.title': { zh: '完成回顾', en: 'Completed' },
  'analytics.completionHistory.titleGoals': { zh: '目标完成回顾', en: 'Goals completed' },
  'analytics.completionHistory.count': {
    zh: '近 {d} · {n} 项（{g} 目标）',
    en: '{n} in {d} · {g} goals',
  },
  'analytics.completionHistory.countGoals': {
    zh: '近 {d} · {n} 个目标',
    en: '{n} goals in {d}',
  },
  'analytics.completionHistory.empty': {
    zh: '还没有完成的任务',
    en: 'Nothing finished yet',
  },
  // Page scale (day / week / month) — presets, summary horizons and the
  // month header's locale-appropriate format string.
  'analytics.completionHistory.scaleDay': { zh: '天', en: 'Day' },
  'analytics.completionHistory.scaleWeek': { zh: '周', en: 'Week' },
  'analytics.completionHistory.scaleMonth': { zh: '月', en: 'Month' },
  'analytics.completionHistory.spanDay': { zh: '30 天', en: '30d' },
  'analytics.completionHistory.spanWeek': { zh: '12 周', en: '12w' },
  'analytics.completionHistory.spanMonth': { zh: '12 个月', en: '12mo' },
  'analytics.completionHistory.monthFormat': { zh: 'yyyy 年 M 月', en: 'MMM yyyy' },
  'analytics.completionHistory.scaleHint': {
    zh: '每页覆盖的时间跨度 · 前后翻页只落在有完成记录的那些',
    en: 'How much time one page covers · paging skips spans with nothing finished',
  },
  'analytics.completionHistory.goalTag': { zh: '目标', en: 'Goal' },
  'analytics.completionHistory.byType': { zh: '按类型', en: 'By type' },
  'analytics.completionHistory.olderDay': { zh: '更早一段', en: 'Earlier' },
  'analytics.completionHistory.newerDay': { zh: '更晚一段', en: 'Later' },
  'analytics.todayTotal': { zh: '今日合计 {dur}', en: 'Today {dur}' },
  'analytics.todayTasks.title': { zh: '今日任务 · {n} 项', en: "Today's tasks · {n}" },
  'analytics.emptyToday': { zh: '今天还没有任务的执行记录', en: 'Nothing tracked today yet' },
  'analytics.schedule.title': { zh: '日程参考', en: 'Daily schedule' },
  'analytics.schedule.studyTag': { zh: '上桌', en: 'Desk' },
  'analytics.schedule.nondeskTag': { zh: '离桌', en: 'Away' },
  'analytics.schedule.now': { zh: '当前', en: 'NOW' },
  'analytics.schedule.edit': { zh: '调整', en: 'Edit' },
  'analytics.schedule.editTip': {
    zh: '调整作息：哪些时段完全无法利用，哪些是桌前时间、其中多少是严格学习',
    en: 'Edit the plan: which ranges are unusable, which are desk time and how much of it is strict work',
  },
  'analytics.schedule.summary': {
    zh: '{wake}–{sleep} · 桌前 {desk} → 工作目标 {work} · 休息额度 {rest}',
    en: '{wake}–{sleep} · desk {desk} → work target {work} · rest budget {rest}',
  },
  'analytics.schedule.strictOf': { zh: '严格 {pct}% = {work}', en: '{pct}% strict = {work}' },
  'analytics.schedule.strictTip': {
    zh: '这段桌前时间里，严格学习占的比例；其余算休息',
    en: 'Share of this desk time that is strict work; the rest counts as break',
  },
  'analytics.schedule.gap': {
    zh: '未安排的空档 · 按离桌算',
    en: 'Unplanned gap · counts as away',
  },
  'analytics.schedule.empty': {
    zh: '还没有作息时段。点「调整」加几段，工作/休息卡片就会按它算。',
    en: 'No ranges yet. Use Edit to add some; the work / rest cards are measured against them.',
  },
  'analytics.plan.title': { zh: '作息 · 工作/休息卡片按它算', en: 'Daily plan — what the work / rest cards measure against' },
  'analytics.plan.hint': {
    zh: '离桌 = 完全无法利用（吃饭、洗漱），不产生工作目标，全算休息。上桌 = 桌前时间，按百分比拆成严格学习和休息。第一段开始到最后一段结束是一天；段与段之间的空档按离桌算。改动立即生效。',
    en: 'Away = can’t be used at all (meals, grooming): no work expected, all of it counts as rest. Desk = time at the desk, split by the percentage into strict work and break. The day runs from the first range’s start to the last range’s end; a gap between ranges counts as away. Changes apply at once.',
  },
  'analytics.plan.newRange': { zh: '新的时段', en: 'New range' },
  'analytics.plan.add': { zh: '加一段', en: 'Add a range' },
  'analytics.plan.delete': { zh: '删掉这一段', en: 'Delete this range' },
  'analytics.plan.deleteConfirm': { zh: '删掉「{label}」？', en: 'Delete “{label}”?' },
  'analytics.plan.restore': { zh: '恢复默认作息', en: 'Restore the default plan' },
  'analytics.plan.restoreConfirm': { zh: '恢复成默认作息？', en: 'Restore the default plan?' },
  'analytics.plan.restoreDetail': {
    zh: '你改过的时段会被默认那张（06:00–22:00，桌前 12 小时，严格 83.3% = 10 小时）替换。',
    en: 'Your ranges are replaced by the default (06:00–22:00, 12h desk, 83.3% strict = 10h).',
  },
  'analytics.plan.deskTip': { zh: '桌前时间：按百分比拆成严格学习 + 休息', en: 'Desk time: split into strict work + break by the percentage' },
  'analytics.plan.awayTip': { zh: '完全无法利用：不产生工作目标，全算休息', en: 'Unusable: no work expected, all counts as rest' },
  'analytics.plan.awayNote': { zh: '全算休息', en: 'all rest' },

  // Analytics block menu (Notion-style block UI)
  'analytics.block.insert': { zh: '插入 block', en: 'Insert block' },
  'analytics.block.handle': { zh: '拖动移动 · 点击打开菜单', en: 'Drag to move · click to open menu' },
  'analytics.block.resize': {
    zh: '拖动调整左右宽度 · 双击复位均分',
    en: 'Drag to resize columns · double-click to reset',
  },
  'analytics.block.addBlock': { zh: '添加 block', en: 'Add block' },
  'analytics.block.variant': { zh: '图类型', en: 'Chart type' },
  'analytics.block.delete': { zh: '删除', en: 'Delete' },
  'analytics.block.paceCards': { zh: '工作/休息进度', en: 'Pace cards' },
  'analytics.block.typeBreakdown': { zh: '按类型分布', en: 'Type breakdown' },
  'analytics.block.goalBreakdown': { zh: '按目标分布', en: 'Goal breakdown' },
  'analytics.block.todayTasks': { zh: '今日任务', en: "Today's tasks" },
  'analytics.block.timeHistory': { zh: '每日投入回顾', en: 'Daily time history' },
  'analytics.block.completionHistory': { zh: '完成回顾', en: 'Completion history' },
  'analytics.block.rankClimb': { zh: '上分轨迹', en: 'Ranked climb' },

  // ── Ranked climb (lib/rank.ts) — a LoL ladder over work sessions ────────
  // Tier names are the CN-server ones the user actually thinks in; the English
  // side is Riot's own naming.
  'analytics.rank.title': { zh: '上分轨迹', en: 'Ranked climb' },
  'analytics.rank.tier.iron': { zh: '坚韧黑铁', en: 'Iron' },
  'analytics.rank.tier.bronze': { zh: '顽石青铜', en: 'Bronze' },
  'analytics.rank.tier.silver': { zh: '秩序白银', en: 'Silver' },
  'analytics.rank.tier.gold': { zh: '荣耀黄金', en: 'Gold' },
  'analytics.rank.tier.platinum': { zh: '华贵铂金', en: 'Platinum' },
  'analytics.rank.tier.emerald': { zh: '流光翡翠', en: 'Emerald' },
  'analytics.rank.tier.diamond': { zh: '璀璨钻石', en: 'Diamond' },
  'analytics.rank.tier.master': { zh: '超凡大师', en: 'Master' },
  'analytics.rank.tier.grandmaster': { zh: '傲世宗师', en: 'Grandmaster' },
  'analytics.rank.tier.challenger': { zh: '最强王者', en: 'Challenger' },
  // Axis-length names. Used where the full tier name would not fit (the LP
  // chart's in-plot band labels). NOT derived by slicing the full name — that
  // only ever worked for Chinese and turned "Iron" into "on".
  'analytics.rank.short.iron': { zh: '黑铁', en: 'IRON' },
  'analytics.rank.short.bronze': { zh: '青铜', en: 'BRNZ' },
  'analytics.rank.short.silver': { zh: '白银', en: 'SILV' },
  'analytics.rank.short.gold': { zh: '黄金', en: 'GOLD' },
  'analytics.rank.short.platinum': { zh: '铂金', en: 'PLAT' },
  'analytics.rank.short.emerald': { zh: '翡翠', en: 'EMER' },
  'analytics.rank.short.diamond': { zh: '钻石', en: 'DIAM' },
  'analytics.rank.short.master': { zh: '大师', en: 'MAST' },
  'analytics.rank.short.grandmaster': { zh: '宗师', en: 'GM' },
  'analytics.rank.short.challenger': { zh: '王者', en: 'CHAL' },
  'analytics.rank.modeRanked': { zh: '排位', en: 'Ranked' },
  'analytics.rank.modeAram': { zh: '大乱斗', en: 'ARAM' },
  'analytics.rank.modeRemake': { zh: '重开', en: 'Remake' },
  'analytics.rank.win': { zh: '胜', en: 'Win' },
  'analytics.rank.loss': { zh: '负', en: 'Loss' },
  'analytics.rank.skip': { zh: '不计', en: 'Void' },
  'analytics.rank.record': { zh: '{w} 胜 {l} 负', en: '{w}W {l}L' },
  // Compact W/L units, rendered beside fixed-width number columns so the by-type
  // split's records line up vertically (the whole-string `record` above can't —
  // its inner numbers drift when digit counts differ).
  'analytics.rank.wUnit': { zh: '胜', en: 'W' },
  'analytics.rank.lUnit': { zh: '负', en: 'L' },
  'analytics.rank.placements': { zh: '定级赛进行中', en: 'Placement games' },
  'analytics.rank.placementsLeft': { zh: '已打 {done}/{total} 局 · 只涨不跌', en: '{done}/{total} played · gains only' },
  'analytics.rank.placementGame': { zh: '定级赛', en: 'Placement' },
  'analytics.rank.toNext': { zh: '距 {tier} 还差 {lp} LP', en: '{lp} LP to {tier}' },
  'analytics.rank.atTop': { zh: '已在阶梯顶端', en: 'Top of the ladder' },
  'analytics.rank.peak': { zh: '最高 {rank}', en: 'peak {rank}' },
  'analytics.rank.winStreak': { zh: '{n} 连胜', en: '{n}-win streak' },
  'analytics.rank.lossStreak': { zh: '{n} 连败', en: '{n}-loss streak' },
  'analytics.rank.shielded': { zh: '降级保护', en: 'demotion shield' },
  'analytics.rank.gamesUnit': { zh: '{n} 局', en: '{n}g' },
  'analytics.rank.rangeLabel': { zh: '第 {from}–{to} 局 / 共 {total} 局', en: 'games {from}–{to} of {total}' },
  'analytics.rank.emptyCurve': {
    zh: '还没有评定过任何一局。下面把已结束的 session 判个胜负，曲线就开始了。',
    en: 'No games judged yet — call a win or a loss below and the curve begins.',
  },
  'analytics.rank.unknownGoal': { zh: '（任务已删除）', en: '(task deleted)' },
  'analytics.rank.pendingTitle': { zh: '待评定 · {n} 局', en: 'Awaiting a verdict · {n}' },
  'analytics.rank.kdaTip': {
    zh: '这一场你自己记的战绩（击杀/阵亡/助攻），在计时窗口里点出来的。它只是给你判胜负时看的证据，胜负永远由你自己定，不由它算。',
    en: "The K/D/A you scored this sitting in the timer. It's evidence for your own call — the verdict is never computed from it.",
  },
  'analytics.rank.todayTitle': { zh: '今日战绩', en: "Today's record" },
  'analytics.rank.thisWeekTitle': { zh: '本周战绩', en: "This week's record" },
  'analytics.rank.recordTitle': { zh: '战绩', en: 'Record' },
  'analytics.rank.winsShort': { zh: '{n} 胜', en: '{n}W' },
  'analytics.rank.lossesShort': { zh: '{n} 负', en: '{n}L' },
  'analytics.rank.recordOlder': { zh: '往前一格', en: 'Earlier' },
  'analytics.rank.recordNewer': { zh: '往后一格', en: 'Later' },
  'analytics.rank.recordNow': { zh: '回到现在', en: 'Back to now' },
  'analytics.rank.recordEmpty': {
    zh: '这一格里没有可评的一局。',
    en: 'Nothing to judge in this stretch.',
  },
  'analytics.rank.todayEmpty': {
    zh: '今天还没有可评的一局。计时满 10 分钟才算一局；课桌外打的局用右上角「添加一局」手动记。',
    en: 'No game to judge yet today. A sitting counts once it passes 10 minutes; games played away from the desk can be added by hand with "Add game" above.',
  },
  'analytics.rank.addGame': { zh: '添加一局', en: 'Add game' },
  'analytics.rank.addGameTip': {
    zh: '手动记一局课桌外的对局（不绑计时），起个名字，再判胜负',
    en: 'Log a game played away from the desk (no timer), name it, then judge it',
  },
  'analytics.rank.manualTag': { zh: '课桌外', en: 'Off-desk' },
  'analytics.rank.manualUntitled': { zh: '未命名的一局', en: 'Untitled game' },
  'analytics.rank.manualPlaceholder': { zh: '这一局是什么？', en: 'What was this game?' },
  'analytics.rank.manualRenameTip': { zh: '点击改名', en: 'Click to rename' },
  'analytics.rank.manualModeTip': {
    zh: '点击切换排位 / 大乱斗（大乱斗按设置折算 LP）',
    en: 'Click to switch Ranked / ARAM (ARAM LP is weighted per settings)',
  },
  'analytics.rank.manualDelete': {
    zh: '删除这一局（连同胜负和 KDA）',
    en: 'Delete this game (with its verdict and K/D/A)',
  },
  'analytics.rank.todayNote': {
    zh: '今天还有 {n} 局没评。没评的就不算——想补可以往前翻，但没有人会提醒你。',
    en: "{n} still unjudged today. Whatever you don't call, the ladder never saw — you can page back for it, but nobody will remind you.",
  },
  'analytics.rank.weekNote': {
    zh: '本周还有 {n} 局没评。没评的就不算——想补可以往前翻，但没有人会提醒你。',
    en: "{n} still unjudged this week. Whatever you don't call, the ladder never saw — you can page back for it, but nobody will remind you.",
  },
  'analytics.rank.pendingEmpty': { zh: '每一局都已评定。', en: 'Every game has been judged.' },
  'analytics.rank.activityTitle': { zh: '出勤热力图', en: 'Recent activity' },
  'analytics.rank.weeksUnit': { zh: '{n} 周', en: '{n}w' },
  'analytics.rank.activityTotals': {
    zh: '{n} 局 · 累计 {dur}',
    en: '{n} games · {dur} played',
  },
  'analytics.rank.noGames': { zh: '没有已评定的局', en: 'no judged games' },
  'analytics.rank.lossDay': { zh: '输多', en: 'losing' },
  'analytics.rank.winDay': { zh: '赢多', en: 'winning' },
  'analytics.rank.gamesPlus': { zh: '{n}+ 局', en: '{n}+ games' },
  'analytics.rank.typeSplitTitle': { zh: '按类型的胜负', en: 'By type' },
  'analytics.rank.typeSplitEmpty': {
    zh: '评定几局之后，这里会按任务类型拆开胜负。',
    en: 'Judge a few games and this splits them by task type.',
  },
  'analytics.rank.expandRow': { zh: '展开这一局的任务明细', en: 'Show this session’s tasks' },
  'analytics.rank.collapseRow': { zh: '收起', en: 'Collapse' },
  'analytics.rank.pendingScaleHint': {
    zh: '一次只评定一段时间的 session——按日 / 周 / 月翻页',
    en: 'Judge one span at a time — page by day / week / month',
  },
  'analytics.rank.backlogNote': {
    zh: '没评定的 session 不进阶梯。想从今天开始排位，把以前的留在原地不管就行。',
    en: 'An unjudged session never enters the ladder. To start ranked today, just leave the older spans alone.',
  },
  'analytics.rank.modeHint': {
    zh: '< {remake} 分钟 = 重开 · < {aram} 分钟 = 大乱斗',
    en: '< {remake} min = remake · < {aram} min = ARAM',
  },
  'analytics.rank.remakeCount': { zh: '{n} 局重开', en: '{n} remade' },
  'analytics.rank.skippedCount': { zh: '{n} 局不计', en: '{n} voided' },
  'analytics.block.schedule': { zh: '日程参考', en: 'Schedule reference' },
  'analytics.block.journal': { zh: '日记', en: 'Journal' },
  'analytics.block.goals': { zh: '锚目标', en: 'Anchor goals' },
  'analytics.goals.title': { zh: '锚目标 · 我想要什么', en: 'Anchor goals · what I want' },
  'analytics.goals.empty': {
    zh: '设一个目标，让 AI 围绕它给你确定性。',
    en: 'Set a goal — let the agent build certainty around it.',
  },
  'analytics.goals.titlePlaceholder': {
    zh: '我想要在 N 天内达到…',
    en: 'I want to reach… by',
  },
  'analytics.goals.add': { zh: '添加', en: 'Add' },
  'analytics.goals.daysLeft': { zh: '还有 {n} 天', en: '{n} days left' },
  'analytics.goals.overdue': { zh: '已超期 {n} 天', en: 'overdue by {n}d' },
  'analytics.goals.taskProgress': { zh: '任务 {done}/{total}', en: 'Tasks {done}/{total}' },
  'analytics.goals.noDeadline': { zh: '未设目标日期', en: 'no target date' },
  'analytics.goals.verdict.ok': { zh: '✓ 节奏正常', en: '✓ on track' },
  'analytics.goals.verdict.tight': { zh: '! 时间偏紧', en: '! tight' },
  'analytics.goals.verdict.overdue': { zh: '× 按当前节奏赶不上', en: '× will miss' },
  'analytics.goals.verdict.unknown': { zh: '· 尚未评估', en: '· unevaluated' },
  'analytics.goals.evaluate': { zh: 'AI 评估可行性', en: 'Evaluate feasibility with AI' },
  'analytics.goals.evaluating': { zh: 'AI 正在评估……', en: 'Agent is evaluating…' },
  'analytics.goals.evaluateTitle': {
    zh: '可行性评估「{title}」',
    en: 'Feasibility check · "{title}"',
  },
  'analytics.goals.shift': { zh: 'AI 建议后挪 deadline', en: 'Suggest a later deadline' },
  'analytics.goals.shifting': { zh: 'AI 正在推算……', en: 'Agent is computing…' },
  'analytics.goals.shiftTitle': {
    zh: '后挪 deadline「{title}」',
    en: 'Shift deadline · "{title}"',
  },
  'analytics.radar.label': { zh: '目标雷达', en: 'Goal radar' },
  'analytics.block.paceTrend': { zh: '加速度', en: 'Pace trend' },
  'analytics.block.accuracyTrend': { zh: '估时准确度', en: 'Estimate accuracy' },
  'analytics.block.tokenUsage': { zh: 'Token 消耗', en: 'Token usage' },
  'analytics.tokenUsage.title': {
    zh: '每日 AI Token 消耗',
    en: 'Daily AI token usage',
  },
  'analytics.tokenUsage.empty': {
    zh: '还没有 AI 调用记录。和 AI 助手聊两句或者点一下「AI 估时」就会有数据。',
    en: 'No AI calls logged yet. Chat with the agent or hit "AI estimate" and they’ll show up here.',
  },
  'analytics.tokenUsage.legendPrompt': { zh: '输入', en: 'Prompt' },
  'analytics.tokenUsage.legendCached': { zh: '输入·命中缓存', en: 'Prompt · cached' },
  'analytics.tokenUsage.legendCompletion': { zh: '输出', en: 'Completion' },
  'analytics.tokenUsage.emptyRange': {
    zh: '这段时间没有 AI 调用',
    en: 'No AI usage in this range',
  },
  'analytics.tokenUsage.windowTotal': {
    zh: '近 {n} 天 · {v}',
    en: 'Last {n} d · {v}',
  },
  'analytics.tokenUsage.windowHint': {
    zh: '柱状图覆盖的 {n} 天总消耗',
    en: 'Total tokens across the {n}-day window shown in the chart',
  },
  'analytics.tokenUsage.trailingTotal': {
    zh: '近 {n} 天 · {v}',
    en: 'Last {n} d · {v}',
  },
  'analytics.tokenUsage.trailingHint': {
    zh: '过去 {n} 天累计消耗（包含图外的更早数据）',
    en: 'Trailing {n}-day total (covers the days behind the chart too)',
  },
  'analytics.tokenUsage.barTooltip': {
    zh: '{d} · 共 {tot} tok（输入 {p}，其中 {h} 命中缓存 · 输出 {c}）',
    en: '{d} · {tot} tok (in {p}, {h} of it cached · out {c})',
  },
  'analytics.tokenUsage.barEmpty': { zh: '{d} · 0 tok', en: '{d} · 0 tok' },
  'analytics.paceTrend.title': {
    zh: '加速度 · 我是否在变快',
    en: 'Pace trend · am I getting faster',
  },
  'analytics.paceTrend.empty': {
    zh: '完成几个带估时的任务以后，这里会显示你每种任务类型的估算偏差变化。',
    en: 'Complete a few tasks with estimates and this will show how your estimation accuracy moves per type.',
  },
  'analytics.paceTrend.samples': { zh: '{n} 个', en: '{n} samples' },
  'analytics.paceTrend.uncategorised': { zh: '未分类', en: 'Uncategorised' },
  'analytics.paceTrend.needMore': {
    zh: '样本还不足以判断趋势',
    en: 'Need more samples for a trend signal',
  },
  'analytics.paceTrend.improvedTooltip': {
    zh: '最近 {recent} 个比过往整体明显更准 — 学习加速了',
    en: 'Recent {recent} tasks are markedly more accurate — learning is accelerating',
  },
  'analytics.paceTrend.worsenedTooltip': {
    zh: '最近 {recent} 个反而比过往更偏 — 任务变难或精力下滑',
    en: 'Recent {recent} tasks drifted further from estimate — harder tasks or fatigue',
  },
  'analytics.paceTrend.steadyTooltip': {
    zh: '最近 {recent} 个与过往相当',
    en: 'Recent {recent} tasks match the long-term baseline',
  },
  'analytics.journal.title': { zh: '日记 · 三省吾身', en: 'Journal · daily review' },
  'analytics.journal.empty': {
    zh: '还没有日记。去 AI 助手里做一次回顾，AI 会帮你记下来。',
    en: 'No entries yet. Do a review in the AI Agent and it will record one here.',
  },
  'analytics.journal.delete': { zh: '删除这条', en: 'Delete entry' },
  'analytics.variant.bar': { zh: '横条', en: 'Bar' },
  'analytics.variant.pie': { zh: '饼图', en: 'Pie' },
  'analytics.variant.byType': { zh: '按类型', en: 'By type' },
  'analytics.variant.byGoal': { zh: '按目标', en: 'By goal' },
  'analytics.variant.byTask': { zh: '按任务', en: 'By task' },
  'analytics.variant.allTasks': { zh: '全部任务', en: 'All tasks' },
  'analytics.variant.goalsOnly': { zh: '仅目标', en: 'Goals only' },
  'analytics.variant.list': { zh: '列表', en: 'List' },

  // Schedule segment labels
  'schedule.morningGrooming': { zh: '早晨洗漱', en: 'Morning grooming' },
  'schedule.breakfast': { zh: '早餐 + 洗碗', en: 'Breakfast + dishes' },
  'schedule.morningStudy': { zh: '上午学习', en: 'Morning study' },
  'schedule.lunch': { zh: '午餐 + 洗碗', en: 'Lunch + dishes' },
  'schedule.afternoonStudy': { zh: '下午学习', en: 'Afternoon study' },
  'schedule.dinner': { zh: '晚餐 + 洗碗', en: 'Dinner + dishes' },
  'schedule.eveningStudy': { zh: '晚间学习', en: 'Evening study' },
  'schedule.eveningGrooming': { zh: '晚间洗漱', en: 'Evening grooming' },

  // Archive (lib/taskScope.ts)
  'archive.archive': { zh: '归档', en: 'Archive' },
  'archive.restore': { zh: '取消归档', en: 'Unarchive' },
  'archive.archivedN': { zh: '已归档 {n} 项任务', en: 'Archived {n} tasks' },
  'archive.restoredN': { zh: '已取消归档 {n} 项任务', en: 'Unarchived {n} tasks' },
  'archive.undo': { zh: '撤销', en: 'Undo' },
  'archive.close': { zh: '关闭', en: 'Close' },
  'archive.state': { zh: '已归档', en: 'Archived' },
  'archive.stateTip': { zh: '此任务及其计时均已保留。点击取消归档', en: 'This task and its tracked time are kept. Click to unarchive' },
  'scope.label': { zh: '任务范围', en: 'Task scope' },
  'scope.current': { zh: '当前', en: 'Current' },
  'scope.archive': { zh: '归档', en: 'Archive' },
  'scope.all': { zh: '全部', en: 'All' },
  'scope.tip': { zh: '{s}：{n} 项任务', en: '{s}: {n} tasks' },

  // Sidebar bottom
  'sidebar.profile': { zh: '用户画像', en: 'Profile' },
  'sidebar.settings': { zh: '设置', en: 'Settings' },
  'sidebar.version': { zh: 'v{v} · {n} 任务', en: 'v{v} · {n} tasks' },
  'sidebar.collapse': { zh: '收起侧栏', en: 'Collapse sidebar' },
  'sidebar.expand': { zh: '展开侧栏', en: 'Expand sidebar' },

  // Settings
  'settings.title': { zh: '设置', en: 'Settings' },
  'settings.theme': { zh: '主题', en: 'Theme' },
  'settings.theme.light': { zh: '浅色', en: 'Light' },
  'settings.theme.dark': { zh: '深色', en: 'Dark' },
  'settings.theme.sepia': { zh: '护眼淡黄', en: 'Sepia' },
  'settings.theme.mint': { zh: '护眼淡绿', en: 'Mint' },
  'settings.theme.system': { zh: '跟随系统', en: 'System' },
  'settings.font': { zh: '字体', en: 'Font' },
  'settings.font.sans': { zh: '无衬线', en: 'Sans' },
  'settings.font.serif': { zh: '衬线', en: 'Serif' },
  'settings.font.mono': { zh: '等宽', en: 'Mono' },
  'settings.fontSize': { zh: '字号', en: 'Size' },
  'settings.fontSize.sm': { zh: '紧凑', en: 'Compact' },
  'settings.fontSize.md': { zh: '默认', en: 'Default' },
  'settings.fontSize.lg': { zh: '宽松', en: 'Comfortable' },
  'settings.language': { zh: '语言', en: 'Language' },
  'settings.language.zh': { zh: '中文', en: '中文' },
  'settings.language.en': { zh: 'English', en: 'English' },
  'settings.backup': { zh: '设置备份', en: 'Settings backup' },
  'settings.export': { zh: '导出设置', en: 'Export' },
  'settings.import': { zh: '导入设置', en: 'Import' },
  'settings.backupHint': {
    zh: '偏好同时存在数据库里，localStorage 丢了会自动补回。导出一份留底更保险。',
    en: 'Preferences are mirrored in the database and restored automatically if the browser copy is lost. An exported file is one more layer.',
  },
  'settings.importOk': { zh: '已导入 {n} 项设置，即将重载', en: 'Imported {n} setting(s); reloading' },
  'settings.importFail': { zh: '这个文件不是 CertAIn 的设置导出', en: 'That file is not a CertAIn settings export' },
  'settings.reset': { zh: '恢复默认', en: 'Reset to default' },
  'settings.weekStart': { zh: '一周从哪天开始', en: 'Week starts on' },
  'settings.weekStart.day': { zh: '周{d}', en: '{d}' },
  'settings.gamification': { zh: '游戏化（英雄联盟风格）', en: 'Game layer (League of Legends style)' },
  'settings.gamification.on': { zh: '开', en: 'On' },
  'settings.gamification.off': { zh: '关', en: 'Off' },
  'settings.gamification.hint': {
    zh: '计时器上的对局时钟和 K/D/A、分析页的「排位」块（每次专注记胜负、段位、LP）。关掉只是隐藏，记录都还在，重新打开就回来。',
    en: 'The match clock and K/D/A on the timer, and the ranked-climb block in Analytics (win/loss per session, tiers, LP). Off only hides them — the records stay and come back when you switch it on.',
  },

  // User profile
  'profile.title': { zh: '用户画像', en: 'User Profile' },
  'profile.totalFocus': { zh: '累计专注', en: 'Total focus' },
  'profile.totalFocusSub': { zh: '{n} 段记录', en: '{n} sessions' },
  'profile.totalTasks': { zh: '任务总数', en: 'Total tasks' },
  'profile.totalTasksSub': { zh: '{done} 完成 · {doing} 进行中', en: '{done} done · {doing} doing' },
  'profile.todoBlocked': { zh: '待办 / 搁置', en: 'Todo / On hold' },
  'profile.todoBlockedSub': { zh: '未启动 / 暂缓', en: 'Not started / Paused' },
  'profile.memory': { zh: '长期记忆', en: 'Long-term memory' },
  'profile.memoryHint': {
    zh: 'AI 每轮都会读这份记忆；它发现持久信息时会提议补充（需你确认）。可随时手动编辑。',
    en: 'The AI reads this every turn and proposes additions (with your approval). Edit freely.',
  },
  'profile.memoryPlaceholder': {
    zh: '关于你的长期事实，例如：\n## 目标\n- …\n## 在学课程 / 项目\n- …\n## 作息与偏好\n- …',
    en: 'Durable facts about you, e.g.\n## Goals\n- …\n## Courses / projects\n- …\n## Rhythm & preferences\n- …',
  },
  'profile.memoryConsolidate': { zh: '整理', en: 'Tidy up' },
  'profile.memoryConsolidateHint': {
    zh: '让 AI 合并重复、消解矛盾、精简这份记忆（结果需你确认）',
    en: 'Let AI merge duplicates, resolve contradictions and trim (you confirm the result)',
  },
  'profile.memoryCleanedPreview': { zh: '整理后（预览）', en: 'Tidied (preview)' },
  'profile.memoryApplyCleaned': { zh: '应用', en: 'Apply' },
  'profile.memoryDiscard': { zh: '放弃', en: 'Discard' },
  'profile.skill': { zh: '估算能力', en: 'Estimation skill' },
  'profile.rhythm': { zh: '节奏', en: 'Rhythm' },
  'profile.allHistory': { zh: '全部历史', en: 'All time' },
  'profile.recentN': { zh: '最近 {n} 个', en: 'Last {n}' },
  'profile.samples': { zh: '{n} 个', en: '{n} samples' },
  'profile.overrunRate': { zh: '延期率', en: 'Overrun rate' },
  'profile.overrunMag': { zh: '超时时平均超 {pct}', en: 'Avg overrun {pct}' },
  'profile.emptySkill': {
    zh: '至少完成一个带预估时间且有计时记录的任务，画像才会出现',
    en: 'Complete at least one estimated + tracked task to see your profile',
  },
  'profile.emptyRhythm': {
    zh: '开始用计时按钮记录工作后，这里会出现你的高效时段分析',
    en: 'Start tracking work with the timer to see your peak hours here',
  },
  'profile.peakHours': { zh: '最高效时段：{list}', en: 'Peak hours: {list}' },
  'profile.bias.underestimate': { zh: '低估', en: 'underestimating' },
  'profile.bias.overestimate': { zh: '高估', en: 'overestimating' },
  'profile.bias.unbiased': { zh: '基本无偏', en: 'on target' },
  'profile.notEnoughData': { zh: '暂无足够数据', en: 'Not enough data yet' },
  'profile.trend.improved': {
    zh: '最近 {n} 个任务的估算能力比过往整体明显进步；平均偏差 {lb}→{rb}；延期率 {lo}→{ro}',
    en: 'Your estimation over the last {n} tasks has clearly improved vs. all-time; avg bias {lb}→{rb}; overrun {lo}→{ro}',
  },
  'profile.trend.worsened': {
    zh: '最近 {n} 个任务比过往整体退步；平均偏差 {lb}→{rb}；延期率 {lo}→{ro}',
    en: 'Your estimation over the last {n} tasks has slipped vs. all-time; avg bias {lb}→{rb}; overrun {lo}→{ro}',
  },
  'profile.trend.steady': {
    zh: '最近 {n} 个任务的估算水平与过往整体相当（偏差 {rb}、延期率 {ro}）',
    en: 'Your estimation over the last {n} tasks is on par with all-time (bias {rb}, overrun {ro})',
  },

  // Shared / common
  'common.closeEsc': { zh: '关闭 (Esc)', en: 'Close (Esc)' },
  'common.today': { zh: '今天', en: 'Today' },
  'common.clear': { zh: '清除', en: 'Clear' },
  'common.inProgress': { zh: '进行中', en: 'In progress' },
  'common.deletedTask': { zh: '已删除的任务', en: 'Deleted task' },
  'common.setTime': { zh: '设置时间', en: 'Set time' },
  'common.minutes': { zh: '分钟', en: 'min' },
  'common.settings': { zh: '设置', en: 'Settings' },
  'common.on': { zh: '开', en: 'On' },
  'common.off': { zh: '关', en: 'Off' },
  'common.cancel': { zh: '取消', en: 'Cancel' },
  'common.confirm': { zh: '确定', en: 'OK' },
  'common.delete': { zh: '删除', en: 'Delete' },
  'confirm.title': { zh: '确认', en: 'Confirm' },
  'confirm.deleteTitle': { zh: '确认删除', en: 'Confirm delete' },

  // Task status
  'status.todo': { zh: '待办', en: 'To do' },
  'status.doing': { zh: '进行中', en: 'Doing' },
  'status.onhold': { zh: '搁置', en: 'On hold' },
  'status.done': { zh: '完成', en: 'Done' },
  'status.dropped': { zh: '放弃', en: 'Dropped' },

  // Detail panel
  'detail.actualRollup': { zh: '含子任务累计时长', en: 'Includes sub-task time' },
  'detail.estimateRollup': { zh: '含子任务累计估时', en: 'Includes sub-task estimate' },
  'detail.unset': { zh: '未设置', en: 'Not set' },
  'detail.descPlaceholder': { zh: '补充细节、链接、上下文…', en: 'Add details, links, context…' },
  'detail.titlePlaceholder': { zh: '无标题', en: 'Untitled' },
  'detail.menu': { zh: '更多', en: 'More' },
  'detail.collapse': { zh: '收起', en: 'Close' },
  'detail.block.add': { zh: '在下方插入块', en: 'Add block below' },
  'detail.block.drag': { zh: '拖动以移动；点击打开菜单', en: 'Drag to move' },
  'detail.block.menu.turnInto': { zh: '转换为', en: 'Turn into' },
  'detail.block.menu.duplicate': { zh: '复制', en: 'Duplicate' },
  'detail.block.menu.delete': { zh: '删除', en: 'Delete' },
  'detail.block.picker.placeholder': { zh: '输入以筛选…', en: 'Type to filter…' },
  'detail.block.picker.empty': { zh: '没有匹配的块类型', en: 'No matching block type' },
  'detail.block.picker.group': { zh: '基础块', en: 'Basic blocks' },
  'detail.block.type.text': { zh: '正文', en: 'Text' },
  'detail.block.type.h1': { zh: '标题 1', en: 'Heading 1' },
  'detail.block.type.h2': { zh: '标题 2', en: 'Heading 2' },
  'detail.block.type.h3': { zh: '标题 3', en: 'Heading 3' },
  'detail.block.type.h4': { zh: '标题 4', en: 'Heading 4' },
  'detail.block.type.todo': { zh: '待办清单', en: 'To-do list' },
  'detail.block.type.bulleted': { zh: '无序列表', en: 'Bulleted list' },
  'detail.block.type.numbered': { zh: '有序列表', en: 'Numbered list' },
  'detail.block.type.quote': { zh: '引用', en: 'Quote' },
  'detail.block.type.callout': { zh: '提示框', en: 'Callout' },
  'detail.block.type.code': { zh: '代码块', en: 'Code' },
  'detail.block.type.divider': { zh: '分隔线', en: 'Divider' },
  'detail.parentPlaceholder': { zh: '选择或新建父任务', en: 'Pick or create a parent task' },
  'detail.subItemPlaceholder': { zh: '选择或新建子任务', en: 'Pick or create a sub-task' },
  'detail.predPlaceholder': { zh: '选择或新建前序任务', en: 'Pick or create a predecessor' },
  'detail.succPlaceholder': { zh: '选择或新建后续任务', en: 'Pick or create a successor' },
  'detail.history.aiEstimate': { zh: 'AI 估时', en: 'AI estimate' },
  'detail.history.manualEstimate': { zh: '手动估时', en: 'Manual estimate' },
  'detail.history.reschedule': { zh: '重新排期 至', en: 'Rescheduled to' },
  'detail.history.rescheduleFrom': { zh: '（原 {from}）', en: ' (was {from})' },
  'detail.history.execute': { zh: '执行 {start}', en: 'Worked {start}' },
  'detail.history.empty': { zh: '暂无记录', en: 'No history yet' },
  'detail.resizeHandle': { zh: '拖动调整面板宽度', en: 'Drag to resize panel width' },
  'detail.ai.button': { zh: 'AI 估时', en: 'AI estimate' },
  'detail.ai.titleAvailable': {
    zh: '让 AI 看一遍相关任务（父/子/前后）后，对所有涉及的任务一起提议估时',
    en: 'Let AI scan related tasks (parents/children/deps) and propose estimates for all involved',
  },
  'detail.ai.titleUnavailable': {
    zh: '未配置 AI（设置 VITE_AI_API_KEY，或沿用 VITE_DEEPSEEK_API_KEY）',
    en: 'AI not configured (set VITE_AI_API_KEY, or reuse VITE_DEEPSEEK_API_KEY)',
  },
  'detail.ai.noProposal': {
    zh: 'AI 这次没有给出估时建议，可稍后再试。',
    en: 'The AI returned no estimate proposal — try again.',
  },

  // Timer widget
  'timer.stopSave': { zh: '停止并保存', en: 'Stop & save' },
  'timer.drag': { zh: '拖动移动计时器', en: 'Drag to move' },
  'timer.stop': { zh: '停止', en: 'Stop' },
  'timer.pomodoroLabel': { zh: '{n} 分钟番茄钟', en: '{n}-min Pomodoro' },
  'timer.countUp': { zh: '正计时', en: 'Stopwatch' },
  'timer.face': { zh: '表盘', en: 'Face' },
  'timer.face.digital': { zh: '数字', en: 'Digital' },
  'timer.face.analog': { zh: '表盘', en: 'Dial' },
  'timer.mode': { zh: '模式', en: 'Mode' },
  'timer.mode.stopwatch': { zh: '正计时', en: 'Count up' },
  'timer.mode.session': { zh: '连续', en: 'Session' },
  'timer.mode.pomodoro': { zh: '倒计时', en: 'Count down' },
  'timer.sessionTotal': { zh: '本次连续', en: 'Session' },
  'timer.kda.label': { zh: '战绩', en: 'KDA' },
  'timer.kda.kills': {
    zh: '击杀 — 这一场里你自己认的推进。左击 +1，右击 −1。不绑定任何一个 lap，胜负也不由它算。',
    en: 'Kills — pushes you count as yours this sitting. Left click +1, right click −1. Bound to no lap, and the verdict is never derived from it.',
  },
  'timer.kda.deaths': {
    zh: '阵亡 — 这一场里你自己认的失手。左击 +1，右击 −1。记不记、记多少全凭你。',
    en: 'Deaths — the ones you count as lost this sitting. Left click +1, right click −1. Whether you score it at all is up to you.',
  },
  'timer.kda.assists': {
    zh: '助攻 — 推进了但不算你独得的那些。左击 +1，右击 −1。全场 0/0/0 也是一种正常结果。',
    en: 'Assists — moved forward, but not all yours. Left click +1, right click −1. A whole sitting at 0/0/0 is a perfectly normal outcome.',
  },
  'timer.sessionLaps': { zh: '本次记录', en: 'Laps' },
  'timer.sessionHint': {
    zh: '同时显示本次连续在书桌前的总时长；无缝切换任务算作一次 lap，直到点 Stop 才结束本次。',
    en: 'Also shows the continuous desk-session total; switching tasks without stopping counts as a lap, until you hit Stop.',
  },
  'timer.duration': { zh: '时长', en: 'Duration' },
  'timer.custom': { zh: '自定义', en: 'Custom' },
  'timer.preset.pomodoro': { zh: '番茄钟', en: 'Pomodoro' },
  'timer.preset.shortBreak': { zh: '短休', en: 'Short break' },
  'timer.preset.longBreak': { zh: '长休', en: 'Long break' },
  'timer.preset.deep': { zh: '深度', en: 'Deep' },
  'timer.preset.sprint': { zh: '冲刺', en: 'Sprint' },
  'timerCell.start': { zh: '开始计时', en: 'Start timer' },
  'timerCell.stop': { zh: '停止计时', en: 'Stop timer' },

  // — 对局时间线（把 LOL 一局的节奏铺在本次 session 上，见 lib/matchTimeline.ts）
  'match.kind.queue': { zh: '排队匹配', en: 'In queue' },
  'match.kind.draft': { zh: '英雄选择 · BP', en: 'Champ select' },
  'match.kind.load': { zh: '载入对局', en: 'Loading screen' },
  'match.kind.customPre': { zh: '赛前环节', en: 'Pre-game step' },
  'match.kind.minions': { zh: '小兵出生', en: 'Minions spawn' },
  'match.kind.camps': { zh: '野怪刷新', en: 'Jungle camps' },
  'match.kind.scuttle': { zh: '河蟹刷新', en: 'Scuttle crab' },
  'match.kind.grubs': { zh: '虚空幼虫', en: 'Void grubs' },
  'match.kind.dragon': { zh: '小龙刷新', en: 'Dragon' },
  'match.kind.herald': { zh: '峡谷先锋', en: 'Rift Herald' },
  'match.kind.plating': { zh: '防御塔镀层脱落', en: 'Turret plating falls' },
  'match.kind.baron': { zh: '纳什男爵', en: 'Baron Nashor' },
  'match.kind.elder': { zh: '远古巨龙', en: 'Elder Dragon' },
  'match.kind.atakhan': { zh: '安塔基亚（已移除）', en: 'Atakhan (removed)' },
  'match.kind.custom': { zh: '自定义节点', en: 'Custom event' },
  'match.gameClock': { zh: '对局', en: 'Game' },
  'match.preGame': { zh: '赛前', en: 'Pre-game' },
  'match.next': { zh: '下一个', en: 'Next' },
  'match.inN': { zh: '{t} 后', en: 'in {t}' },
  'match.untilStart': { zh: '距开局', en: 'Kickoff in' },
  'match.now': { zh: '现在', en: 'Now' },
  'match.nth': { zh: '第 {n} 个', en: '#{n}' },
  'match.card.earlier': { zh: '更早还有 {n} 个', en: '{n} earlier' },
  'match.card.later': { zh: '之后还有更多', en: 'more after this' },
  'match.card.empty': { zh: '这条时间线是空的', en: 'This timeline is empty' },

  // 计时器设置里的时间线编辑器
  'match.settings.title': { zh: '对局时间线', en: 'Match timeline' },
  'match.settings.enable': { zh: '在计时窗口里显示', en: 'Show in the timer' },
  'match.settings.hint': {
    zh: 'LOL 每一分钟都有事发生；这里把同一套节奏铺在本次 session 上。它只是显示，不会响、不会弹窗、不会打断你。',
    en: 'A LoL game always tells you what minute it is. This lays the same beat over your session — display only: no sound, no popup, no interruption.',
  },
  'match.settings.patchHint': {
    zh: '拳头每个赛季都改这些时间，所以下面全都能改。',
    en: 'Riot moves these every season, so every row below is editable.',
  },
  'match.settings.preGame': { zh: '赛前阶段（时长）', en: 'Pre-game phases (duration)' },
  'match.settings.milestones': { zh: '对局节点（对局时刻）', en: 'Objectives (game clock)' },
  'match.settings.repeat': { zh: '重复', en: 'Repeat' },
  'match.settings.repeatEvery': { zh: '每 {t}', en: 'every {t}' },
  'match.settings.noRepeat': { zh: '不重复', en: 'once' },
  'match.settings.add': { zh: '加一行', en: 'Add row' },
  'match.settings.remove': { zh: '删掉这行', en: 'Remove this row' },
  'match.settings.reset': { zh: '恢复默认时间线', en: 'Reset timeline' },
  'match.settings.gameStart': { zh: '开局在第 {t}', en: 'Game starts at {t}' },
  'match.settings.labelPlaceholder': { zh: '名称', en: 'Label' },
  'match.settings.timeHint': { zh: '写成 m:ss 或纯秒数', en: 'Write m:ss, or plain seconds' },

  // Kanban
  'kanban.estimate': { zh: '预估 {dur}', en: 'Est. {dur}' },
  'kanban.dropHere': { zh: '拖入卡片', en: 'Drop cards here' },

  // Relation cell / chip
  'relation.add': { zh: '添加', en: 'Add' },
  'relation.searchPlaceholder': { zh: '搜索或键入新任务标题…', en: 'Search or type a new task title…' },
  'relation.noCandidates': { zh: '没有候选任务', en: 'No matching tasks' },
  'relation.create': { zh: '新建 “{title}”', en: 'Create “{title}”' },
  'relation.unlink': { zh: '解除关系', en: 'Remove link' },
  'relation.moreTooltip': {
    zh: '还有 {n} 个 · 点击查看任务详情',
    en: '{n} more · click to open details',
  },

  // Table view
  'table.empty': {
    zh: '还没有任务。在上面输入框里输入标题，按 Enter 新建。',
    en: 'No tasks yet. Type a title above and press Enter to create one.',
  },
  'table.dblEdit': { zh: '双击编辑', en: 'Double-click to edit' },
  'table.delete': { zh: '删除', en: 'Delete' },
  'table.parentPlaceholder': { zh: '父任务', en: 'Parent' },
  'table.subItemPlaceholder': { zh: '子任务', en: 'Sub-items' },
  'table.predPlaceholder': { zh: '前序', en: 'Predecessor' },
  'table.succPlaceholder': { zh: '后续', en: 'Successor' },
  'table.resizerTitle': { zh: '拖动调整列宽 · 双击重置', en: 'Drag to resize · double-click to reset' },
  'tree.expand': { zh: '展开', en: 'Expand' },
  'tree.collapse': { zh: '收起', en: 'Collapse' },

  // New task bar
  'newTask.placeholder': { zh: '新建任务，按 Enter 提交…', en: 'New task — press Enter to add…' },

  // Graph view
  'graph.emptyTitle': { zh: '还没有任务', en: 'No tasks yet' },
  'graph.emptyHint': {
    zh: '在表格里新建一些，再回到这里看它们的关系',
    en: 'Create some in the table, then come back to see how they relate',
  },
  'graph.precedesArrows': { zh: '前后箭头', en: 'Precedence' },
  'graph.fit': { zh: '自适应', en: 'Fit to view' },
  'graph.horizontal': { zh: '横向铺开', en: 'Lay out horizontally' },
  'graph.vertical': { zh: '纵向铺开', en: 'Lay out vertically' },
  'graph.zoomOut': { zh: '缩小', en: 'Zoom out' },
  'graph.zoomIn': { zh: '放大', en: 'Zoom in' },
  'graph.zoomReset': { zh: '重置缩放到 100%', en: 'Reset zoom to 100%' },
  'graph.zoomLock': { zh: '锁定缩放', en: 'Lock zoom' },
  'graph.zoomUnlock': { zh: '解锁缩放', en: 'Unlock zoom' },
  'graph.cursorPan': { zh: '小手（拖动平移）· 点此切换为框选', en: 'Hand (pan) · click to switch to select' },
  'graph.cursorSelect': { zh: '框选（圈选多个任务批量删除）· 点此切回小手', en: 'Select (marquee, batch delete) · click for hand' },
  'graph.batchDeleteConfirm': {
    zh: '删除选中的 {n} 个任务？子任务会保留并提升为根任务。',
    en: 'Delete {n} selected task(s)? Their subtasks are kept and become roots.',
  },
  'graph.legendNest': { zh: '嵌套 = 父子关系', en: 'Nesting = parent / child' },
  'graph.legendDashed': { zh: '虚线箭头 = 前后依赖', en: 'Dashed arrow = precedence' },
  'graph.toggleShow': { zh: '显示{label}', en: 'Show {label}' },
  'graph.toggleHide': { zh: '隐藏{label}', en: 'Hide {label}' },
  'graph.search': { zh: '搜索任务（Ctrl+F）', en: 'Search tasks (Ctrl+F)' },
  'graph.searchPlaceholder': { zh: '按标题搜索…', en: 'Search by title…' },
  'graph.searchNone': { zh: '无匹配', en: 'No match' },
  'graph.searchPrev': { zh: '上一个（↑ / Shift+Enter）', en: 'Previous (↑ / Shift+Enter)' },
  'graph.searchNext': { zh: '下一个（↓ / Enter）', en: 'Next (↓ / Enter)' },
  'graph.searchClose': { zh: '关闭（Esc）', en: 'Close (Esc)' },
  'graph.dayFocus': {
    zh: '当天投入聚焦（高亮当天投入过时间的任务，其余变淡）',
    en: 'Day focus (highlight tasks worked on the selected day; dim the rest)',
  },
  'graph.dayPrev': { zh: '前一天', en: 'Previous day' },
  'graph.dayNext': { zh: '后一天', en: 'Next day' },
  'graph.dayToday': { zh: '今天', en: 'Today' },
  'graph.dayCount': { zh: '当天有 {n} 个任务投入了时间', en: '{n} tasks worked this day' },
  'graph.stackFocus': {
    zh: '只亮起这一程栈里的任务，其余压暗。进栈的任务本身也会有一圈加粗的边框。',
    en: 'Light up only what this campaign is carrying, fade the rest. Anything on the stack also wears a heavier frame.',
  },
  'graph.stackCount': { zh: '栈里共 {n} 个任务（含子任务）', en: '{n} tasks on the stack (sub-tasks included)' },
  'graph.display': { zh: '显示', en: 'Display' },
  'graph.display.precedes': { zh: '前后箭头', en: 'Precedence arrows' },
  'graph.display.envelopes': { zh: '包络框（调试）', en: 'Envelope boxes (debug)' },
  'graph.envelopeLabel': { zh: '群 · {n} 个任务', en: 'Group · {n} tasks' },
  'graph.addChild': { zh: '加子任务', en: 'Add sub-task' },
  'graph.newChildPlaceholder': { zh: '子任务标题，回车创建', en: 'Sub-task title, Enter to create' },
  'graph.connectHandle': { zh: '拖出以连接前/后任务', en: 'Drag to link a predecessor / successor' },
  'graph.menu.open': { zh: '打开详情', en: 'Open details' },
  'graph.menu.detach': { zh: '移出父任务', en: 'Detach from parent' },
  'graph.menu.delete': { zh: '删除任务', en: 'Delete task' },
  'graph.weekLabel': { zh: '周', en: 'WK' },
  'graph.palette': { zh: '配色', en: 'Colour scheme' },
  'graph.palette.titleColor': { zh: '标题颜色', en: 'Title colour' },
  'graph.palette.blockColor': { zh: '块颜色', en: 'Block colour' },
  'graph.palette.blockDepth': { zh: '块深浅', en: 'Block intensity' },
  'graph.palette.depthRange': { zh: '深浅范围', en: 'Depth range' },
  'graph.palette.depthLightest': { zh: '最浅', en: 'Light' },
  'graph.palette.depthDeepest': { zh: '最深', en: 'Deep' },
  'graph.palette.opt.type': { zh: '类型', en: 'Type' },
  'graph.palette.opt.status': { zh: '状态', en: 'Status' },
  'graph.palette.opt.mono': { zh: '单色', en: 'Mono' },
  'graph.palette.opt.actual': { zh: '实际时长', en: 'Actual' },
  'graph.palette.opt.estimate': { zh: '预估时长', en: 'Estimate' },
  'graph.palette.opt.off': { zh: '关闭', en: 'Off' },
  'palette.unify': { zh: '统一两视图', en: 'Unify views' },
  'palette.unifyHint': {
    zh: '把当前视图的配色应用到另一个视图',
    en: 'Apply this view’s scheme to the other view',
  },
  'table.newSubtaskTitle': { zh: '新子任务', en: 'New sub-task' },
  'table.headerMenu.wrap': { zh: '换行显示', en: 'Wrap content' },
  'table.headerMenu.freeze': { zh: '冻结此列', en: 'Freeze column' },
  'table.headerMenu.options': { zh: '选项', en: 'Options' },
  'table.headerMenu.addOption': { zh: '加选项', en: 'Add option' },
  'table.headerMenu.optionPlaceholder': { zh: '名称', en: 'Label' },
  'table.headerMenu.deleteOption': { zh: '删除', en: 'Delete' },
  'table.headerMenu.pickColor': { zh: '颜色', en: 'Colour' },

  // Table footer summary / calculation bar
  'table.calc.calculate': { zh: '计算', en: 'Calculate' },
  'table.calc.none': { zh: '无', en: 'None' },
  'table.calc.sectionCount': { zh: '计数', en: 'Count' },
  'table.calc.sectionPercent': { zh: '百分比', en: 'Percent' },
  'table.calc.sectionNumber': { zh: '数值', en: 'Number' },
  // Full menu labels
  'table.calc.count_all': { zh: '全部计数', en: 'Count all' },
  'table.calc.count_values': { zh: '有值计数', en: 'Count values' },
  'table.calc.count_unique': { zh: '去重计数', en: 'Count unique values' },
  'table.calc.count_empty': { zh: '空值计数', en: 'Count empty' },
  'table.calc.count_not_empty': { zh: '非空计数', en: 'Count not empty' },
  'table.calc.percent_empty': { zh: '空值百分比', en: 'Percent empty' },
  'table.calc.percent_not_empty': { zh: '非空百分比', en: 'Percent not empty' },
  'table.calc.sum': { zh: '求和', en: 'Sum' },
  'table.calc.avg': { zh: '平均值', en: 'Average' },
  'table.calc.min': { zh: '最小值', en: 'Min' },
  'table.calc.max': { zh: '最大值', en: 'Max' },
  'table.calc.range': { zh: '极差', en: 'Range' },
  'table.calc.median': { zh: '中位数', en: 'Median' },
  // Short chip labels shown in the footer cell
  'table.calc.short.count_all': { zh: '计数', en: 'Count' },
  'table.calc.short.count_values': { zh: '有值', en: 'Values' },
  'table.calc.short.count_unique': { zh: '去重', en: 'Unique' },
  'table.calc.short.count_empty': { zh: '空', en: 'Empty' },
  'table.calc.short.count_not_empty': { zh: '非空', en: 'Not empty' },
  'table.calc.short.percent_empty': { zh: '空', en: 'Empty' },
  'table.calc.short.percent_not_empty': { zh: '非空', en: 'Not empty' },
  'table.calc.short.sum': { zh: '和', en: 'Sum' },
  'table.calc.short.avg': { zh: '均', en: 'Avg' },
  'table.calc.short.min': { zh: '最小', en: 'Min' },
  'table.calc.short.max': { zh: '最大', en: 'Max' },
  'table.calc.short.range': { zh: '极差', en: 'Range' },
  'table.calc.short.median': { zh: '中位', en: 'Median' },

  // Table toolbar (filter / sort / search)
  'table.toolbar.search': { zh: '搜索', en: 'Search' },
  'table.toolbar.searchPlaceholder': { zh: '搜索任务…', en: 'Search tasks…' },
  'table.toolbar.sort': { zh: '排序', en: 'Sort' },
  'table.toolbar.sortBy': { zh: '排序依据', en: 'Sort by' },
  'table.toolbar.sortRecent': { zh: '最近投入', en: 'Recently worked' },
  'table.toolbar.sortRecentHint': {
    zh: '按最近投入时间排序，整个任务组一起移动',
    en: 'By most recent time tracked — whole task groups move together',
  },
  'table.toolbar.addSort': { zh: '添加排序', en: 'Add sort' },
  'table.toolbar.deleteSort': { zh: '删除全部排序', en: 'Delete sort' },
  'table.toolbar.noSorts': { zh: '暂无排序', en: 'No sorts applied' },
  'table.toolbar.removeSort': { zh: '移除此排序', en: 'Remove sort' },
  'table.toolbar.reorderSort': { zh: '拖动调整优先级', en: 'Drag to reorder priority' },
  'table.toolbar.ascending': { zh: '升序', en: 'Ascending' },
  'table.toolbar.descending': { zh: '降序', en: 'Descending' },
  'table.toolbar.filter': { zh: '筛选', en: 'Filter' },
  'table.toolbar.filterStatus': { zh: '状态', en: 'Status' },
  'table.toolbar.filterType': { zh: '类型', en: 'Type' },
  'table.toolbar.clear': { zh: '清除', en: 'Clear' },
  'table.toolbar.none': { zh: '无', en: 'None' },

  // Timeline view
  'timeline.prev': { zh: '上一格', en: 'Previous' },
  'timeline.next': { zh: '下一格', en: 'Next' },
  'timeline.gotoCurrent': { zh: '回到现在', en: 'Jump to now' },
  'timeline.nowBadge': { zh: '现在', en: 'NOW' },
  'timeline.range.day': { zh: '今天', en: 'Day' },
  'timeline.range.week': { zh: '周', en: 'Week' },
  'timeline.range.month': { zh: '月', en: 'Month' },
  'timeline.range.3mo': { zh: '3 月', en: '3M' },
  'timeline.range.6mo': { zh: '半年', en: '6M' },
  'timeline.range.year': { zh: '年', en: 'Year' },
  'timeline.summary': {
    zh: '{n} 个任务有记录 · 半透明框 = 时间跨度，实色 = 实际执行块',
    en: '{n} tasks tracked · translucent = span, solid = work sessions',
  },
  'timeline.summaryGoals': {
    zh: '{n} 个目标有记录 · 子任务的执行块已归入所属目标',
    en: '{n} goals tracked · subtask sessions rolled up into their goal',
  },
  'timeline.collapseToGoals': {
    zh: '收拢到目标：只看目标行，子任务的执行块显示为目标的执行块（客观记录，非目标泳道的主观规划）',
    en: 'Collapse to goals: one row per goal, every subtask session shown on its goal (objective record — not Goal lanes’ subjective plan)',
  },
  'timeline.noRecords': { zh: '当天没有任务执行记录', en: 'No work tracked this day' },
  'timeline.empty': {
    zh: '当天还没有任何任务的执行记录。在表格里点 ▶ 计时按钮就开始记录。',
    en: 'No work tracked this day yet. Click the ▶ timer in the table to start.',
  },
  'timeline.rowSummary': { zh: '{n} 段 · 合计 {dur}', en: '{n} sessions · {dur} total' },
  'timeline.spanTitle': { zh: '时间跨度 {a} → {b}', en: 'Span {a} → {b}' },

  // Time blocks view
  'timeBlocks.summary': {
    zh: '本周合计 {dur} · 点击块跳转任务详情',
    en: 'This week {dur} · click a block to open the task',
  },
  // Sessions mode has a different click: it pins the session card open, and the
  // card's rows are the way to a task. The hint has to say so, or the view
  // advertises a behaviour it no longer has.
  'timeBlocks.summarySessions': {
    zh: '本周合计 {dur} · 点击 session 看明细（再点关闭），卡内任务可点开',
    en: 'This week {dur} · click a session for its card (click again to close); rows open tasks',
  },
  'timeBlocks.mode.blocks': { zh: '单块', en: 'Blocks' },
  'timeBlocks.mode.sessions': { zh: 'Session', en: 'Sessions' },
  'timeBlocks.mode.dayParts': { zh: '三段', en: 'Day parts' },

  // 三段模式（上午 / 下午 / 晚上），见 lib/dayParts.ts
  'dayParts.summary': {
    zh: '本周 {dur} · 点某一段看完整投入结构',
    en: 'This week {dur} · click a third for its full breakdown',
  },
  'dayParts.empty': { zh: '这一段没有记录', en: 'Nothing logged' },
  // Shown centered, in grey, when a part logged under an hour AND closed nothing
  // out — a muddled stretch with almost no progress.
  'dayParts.squandered': { zh: '一事无成', en: 'Squandered' },
  'dayParts.mainTasks': { zh: '主要任务', en: 'Main tasks' },
  'dayParts.more': { zh: '还有 {n} 个', en: '+{n} more' },
  'dayParts.noEstimate': { zh: '未估时', en: 'no estimate' },
  'dayParts.progressTip': {
    zh: '{title}\n这一段投入 {dur}，占该任务累计估时 {est} 的 {pct}',
    en: '{title}\n{dur} here — {pct} of its {est} rolled-up estimate',
  },
  'dayParts.noEstimateTip': {
    zh: '{title}\n这一段投入 {dur}。这个任务（含子任务）没有估时，所以说不出推进了百分之几。',
    en: '{title}\n{dur} here. This task and its sub-tasks carry no estimate, so there is no size to be a percentage of.',
  },
  'dayParts.cardTitle': { zh: '{day} · {part}', en: '{day} · {part}' },
  'dayParts.bounds': { zh: '三段分界', en: 'Day-part bounds' },
  'dayParts.boundsHint': {
    zh: '中间两个分界把一天切成三段并归账；外面两个只把清早和深夜的空白从面板上裁掉——那段时间照样算进对应的一段，只是不画出来。',
    en: 'The two inner bounds split and credit the day; the outer two just crop the empty early hours and late night off the panels — that time still counts toward its part, it just isn’t drawn.',
  },
  'dayParts.boundMorning': { zh: '上午从', en: 'Morning from' },
  'dayParts.boundAfternoon': { zh: '下午从', en: 'Afternoon from' },
  'dayParts.boundEvening': { zh: '晚上从', en: 'Evening from' },
  'dayParts.boundNightEnd': { zh: '晚上到', en: 'Evening to' },
  // 点日期表头 = 打开这一整天的投入卡片（和 session 卡片同一个组件，见 B4）
  'timeBlocks.day.open': {
    zh: '点击查看这一天的投入明细（再点关闭）',
    en: 'Click for this day’s breakdown (click again to close)',
  },
  'timeBlocks.day.sittings': {
    zh: '{n} 次久坐 · {m} 段记录',
    en: '{n} sittings · {m} laps',
  },
  'timeBlocks.session.title': { zh: '连续 Session', en: 'Session' },
  'timeBlocks.session.continued': { zh: '（接上一天）', en: '(cont.)' },
  'timeBlocks.session.laps': { zh: '{n} 段记录', en: '{n} laps' },
  'timeBlocks.inspector.title': { zh: '所有时间块（原始数据）', en: 'All time blocks (raw data)' },
  'timeBlocks.inspector.open': { zh: '查看原始数据', en: 'View raw data' },
  'timeBlocks.inspector.empty': { zh: '还没有任何时间块。', en: 'No time blocks yet.' },
  'timeBlocks.inspector.total': { zh: '共 {n} 条', en: '{n} total' },
  'timeBlocks.inspector.col.task': { zh: '任务', en: 'Task' },
  'timeBlocks.inspector.col.started': { zh: '开始', en: 'Started' },
  'timeBlocks.inspector.col.ended': { zh: '结束', en: 'Ended' },
  'timeBlocks.inspector.col.duration': { zh: '时长', en: 'Duration' },
  'timeBlocks.inspector.col.source': { zh: '来源', en: 'Source' },
  'timeBlocks.inspector.col.id': { zh: 'ID', en: 'ID' },
  'timeBlocks.inspector.openTask': { zh: '打开任务', en: 'Open task' },
  'timeBlocks.inspector.delete': { zh: '删除', en: 'Delete' },
  'timeBlocks.inspector.edit': {
    zh: '编辑（改任务、开始、结束时间；Enter 保存，Esc 取消）',
    en: 'Edit (task, start, end — Enter saves, Esc cancels)',
  },
  'timeBlocks.inspector.cantEditActive': {
    zh: '当前正在计时，请先在右下角停止后再编辑。',
    en: 'Currently running — stop it from the bottom-right widget first.',
  },
  'timeBlocks.inspector.badTime': {
    zh: '时间格式：2026-10-21 14:30:00',
    en: 'Time format: 2026-10-21 14:30:00',
  },
  'timeBlocks.inspector.endBeforeStart': {
    zh: '结束时间必须晚于开始时间',
    en: 'End must be after start',
  },
  'timeBlocks.inspector.cantDeleteActive': {
    zh: '当前正在计时，请先在右下角停止后再删除。',
    en: 'Currently running — stop it from the bottom-right widget first.',
  },
  // Split into question + detail: the in-app confirm dialog renders the record
  // being deleted in its own boxed block instead of one flat blob of text.
  'timeBlocks.inspector.confirmDelete': {
    zh: '确认删除这条时间块？此操作不可撤销。',
    en: 'Delete this time block? This cannot be undone.',
  },
  'timeBlocks.inspector.confirmDeleteDetail': {
    zh: '任务：{task}\n开始：{start}\n结束：{end}\n时长：{dur}',
    en: 'Task: {task}\nStarted: {start}\nEnded: {end}\nDuration: {dur}',
  },
  'timeBlocks.inspector.running': { zh: '运行中', en: 'running' },

  // Calendar view
  'calendar.hint': {
    zh: '每天分 3 块 · 把大任务拖到格子规划 · 拖回底部取消规划',
    en: '3 blocks per day · drag big tasks onto a slot to plan · drag back down to unplan',
  },
  'calendar.unscheduled': { zh: '尚无 ddl · 拖入日历设置', en: 'No deadline · drag onto the calendar to set' },
  'calendar.block.morning': { zh: '上午', en: 'Morning' },
  'calendar.block.afternoon': { zh: '下午', en: 'Afternoon' },
  'calendar.block.night': { zh: '晚上', en: 'Night' },
  'calendar.toPlan': { zh: '待规划 · {n} 项', en: 'To plan · {n}' },
  'calendar.trayEmpty': { zh: '大任务都已规划', en: 'All big tasks planned' },
  'calendar.trayCollapse': { zh: '收起待规划', en: 'Collapse to-plan' },
  'calendar.trayExpand': { zh: '展开待规划', en: 'Expand to-plan' },

  // Date picker
  'datepicker.clearTime': { zh: '清除时间', en: 'Clear time' },
  'datepicker.time': { zh: '时间', en: 'Time' },
  'datepicker.weekdays': { zh: '日,一,二,三,四,五,六', en: 'Sun,Mon,Tue,Wed,Thu,Fri,Sat' },

  // App shell
  'error.crashed': { zh: '「{name}」出错了，没法显示。其他视图不受影响。', en: '"{name}" hit an error and can’t be shown. The rest of the app is unaffected.' },
  'error.retry': { zh: '重试', en: 'Retry' },
  'error.copy': { zh: '复制错误信息', en: 'Copy error details' },
  'error.copied': { zh: '已复制', en: 'Copied' },
  'error.close': { zh: '关闭', en: 'Close' },
  'error.hint': { zh: '你的数据没有受影响。重试还不行的话，把错误信息复制给开发者。', en: 'Your data is untouched. If Retry doesn’t help, copy the error details into a bug report.' },
  'error.detail': { zh: '任务详情', en: 'Task details' },
  'error.timer': { zh: '计时器', en: 'Timer' },
  'app.viewTodo': { zh: '{view} 视图待实现（v0.2/v0.3）。', en: '{view} view coming soon (v0.2 / v0.3).' },
  'app.relationCount': { zh: '当前共 {n} 条关系。', en: '{n} relations total.' },
};

export function translate(
  key: string,
  lang: Language,
  params?: Record<string, string | number>,
): string {
  const entry = DICT[key];
  if (!entry) return key;
  let text = entry[lang] ?? entry.zh ?? key;
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      text = text.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
    }
  }
  return text;
}

/** Hook returning a `t(key, params?)` function bound to current language. */
export function useT(): (key: string, params?: Record<string, string | number>) => string {
  const { prefs } = useAppPrefs();
  return (key, params) => translate(key, prefs.language, params);
}

/**
 * Language-specific date-fns format patterns. The Chinese patterns embed
 * literal 年/月/日; the English ones use month-name patterns.
 */
export const DATE_PATTERNS = {
  fullDateWeekday: { zh: 'yyyy 年 M 月 d 日 EEEE', en: 'EEEE, MMM d, yyyy' },
  fullDate: { zh: 'yyyy 年 M 月 d 日', en: 'MMM d, yyyy' },
  monthDay: { zh: 'M 月 d 日', en: 'MMM d' },
  yearMonth: { zh: 'yyyy 年 M 月', en: 'MMMM yyyy' },
} as const;

export function dateLocale(lang: Language) {
  return lang === 'zh' ? zhCN : enUS;
}

/**
 * Hook returning a date formatter bound to the current language. `fmt` uses the
 * named patterns above; `locale` is exposed for ad-hoc `format(d, '...', { locale })`.
 */
export function useDateFmt(): {
  lang: Language;
  locale: Locale;
  fmt: (ts: number | Date, key: keyof typeof DATE_PATTERNS) => string;
} {
  const { prefs } = useAppPrefs();
  const lang = prefs.language;
  const locale = dateLocale(lang);
  return {
    lang,
    locale,
    fmt: (ts, key) => dfFormat(ts, DATE_PATTERNS[key][lang], { locale }),
  };
}
