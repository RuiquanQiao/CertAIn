/**
 * What the app is, as far as its information goes: every stored fact, every
 * page, and everything that happens by itself (docs/information-flow.md).
 *
 * This is the whole claim, and flow.test.ts is the proof: it reads the source
 * with the compiler and compares. A fact stored without being named here, a
 * page that does not show what it is said to, a step that writes something it
 * does not own up to, two pages with one question: each fails the tests.
 *
 * To add something that is stored, shown or done by itself, write it down here
 * first. What cannot be filled in (who writes it, where it is seen, what ends
 * it) is not ready to be built.
 */

// ── Facts ─────────────────────────────────────────────────────────────────
export interface Fact {
  what: string;
  /** Keys, or fields of records; `*` at the end stands for the rest. */
  holds: string[];
  /** person: about one user, and goes where their library goes.
   *  computer: how this computer is set up; stays.
   *  ledger: what the app has to remember having done. */
  layer: 'person' | 'computer' | 'ledger';
  /** Who puts it there. */
  by: ('user' | 'assistant' | 'app')[];
  /** Where it has to be seen, or why it is not. It may show in more places: those are
   *  measured, written into the document by themselves, and weighed by judge.ts. */
  seen: PageId[] | { nowhere: string };
  /** The one file that writes the key. */
  owner?: string;
  /** The user can set it and the assistant cannot: why. */
  userOnly?: string;
  /** Not read by the conversation though it is about the user: why. */
  unheard?: string;
}

export const FACTS = {
  task: { what: '任务的标题、状态、说明、完成标准', holds: ['Task.title', 'Task.status', 'Task.description', 'Task.doneWhen', 'Task.completedAt', 'Task.completionNote', 'Task.type'], layer: 'person', by: ['user', 'assistant', 'app'], seen: ['today', 'graph', 'table', 'analytics', 'detail', 'contents', 'you', 'sources'] },
  time: { what: '任务的估时、日期与可行性判断', holds: ['Task.estimateMinutes', 'Task.estimateWas', 'Task.deadline', 'Task.goalFeasibility', 'Task.planStartAt'], layer: 'person', by: ['user', 'assistant', 'app'], seen: ['today', 'graph', 'table', 'detail', 'analytics', 'you'] },
  filled: { what: '哪些字段由应用代填', holds: ['Task.auto'], layer: 'person', by: ['app'], seen: ['today', 'detail'] },
  order: { what: '包含与先后', holds: ['TaskRelation.type', 'TaskRelation.fromTaskId', 'TaskRelation.toTaskId'], layer: 'person', by: ['user', 'assistant'], seen: ['today', 'graph', 'table', 'analytics', 'detail'] },
  place: { what: '关系图上的位置、大小与连线形状', holds: ['Task.graphX', 'Task.graphY', 'Task.graphW', 'Task.graphH', 'Task.graphHand', 'TaskRelation.fromSide', 'TaskRelation.toSide', 'TaskRelation.railDx', 'TaskRelation.railDy'], layer: 'person', by: ['user', 'assistant', 'app'], seen: ['graph'] },
  lane: { what: '泳道中的排列', holds: ['Task.swimLane'], layer: 'person', by: ['user'], seen: ['swimlane'], userOnly: '只是一个页面上的摆放，不影响任何结论' },
  archive: { what: '已归档', holds: ['Task.archivedAt'], layer: 'person', by: ['user', 'assistant'], seen: ['today', 'graph', 'table'] },
  picks: { what: '哪天做哪件', holds: ['Task.plannedFor'], layer: 'person', by: ['user', 'assistant', 'app'], seen: ['today', 'detail'] },
  guesses: { what: '历次估时', holds: ['EstimateRecord.*'], layer: 'person', by: ['user', 'assistant', 'app'], seen: ['detail'] },
  delays: { what: '历次改期及原因', holds: ['DelayRecord.*'], layer: 'person', by: ['user', 'assistant', 'app'], seen: ['detail'] },
  blocks: { what: '时间块：哪段时间用在哪个任务', holds: ['TimeBlock.*'], layer: 'person', by: ['user', 'assistant'], seen: ['today', 'graph', 'table', 'analytics', 'detail', 'you', 'timeBlocks'] },
  results: { what: '对局胜负、战绩与课外对局', holds: ['SessionResult.*', 'SessionKda.*', 'ManualGame.*'], layer: 'person', by: ['user', 'assistant'], seen: ['analytics'] },
  stack: { what: '任务栈的进出与阶段', holds: ['StackEvent.*', 'Task.stackedAt'], layer: 'person', by: ['user', 'assistant'], seen: ['graph', 'stack'] },
  schedule: { what: '课表记录', holds: ['ScheduleLog.*'], layer: 'person', by: ['user', 'assistant'], seen: ['schedule'] },
  journal: { what: '助手写的小结', holds: ['JournalEntry.*'], layer: 'person', by: ['assistant'], seen: ['analytics'] },
  talk: { what: '对话、草稿与摘要', holds: ['certain.talk.v1:', 'certain.talkState.v1', 'certain.agentChat.v1', 'certain.agentChats.v1', 'certain.agentDrafts.v1', 'certain.agentSummary.v1'], layer: 'person', by: ['user', 'assistant', 'app'], seen: ['talk'], owner: 'src/lib/agent/chats.ts', userOnly: '对话由双方各写各的' },
  heard: { what: '用户说过的事，各落在哪里', holds: ['certain.heard.v1'], layer: 'person', by: ['app'], seen: ['contents'], owner: 'src/lib/agent/heard.ts', unheard: '由对话整理而来，原话已在对话中；没有着落的会另外写进记事' },
  topics: { what: '对话谈过的各件事', holds: ['certain.topics.v1'], layer: 'person', by: ['app', 'user'], seen: ['contents'], owner: 'src/lib/agent/topics.ts', userOnly: '目录由应用整理，用户只改名或移除', unheard: '由对话整理而来，原话已在对话中' },
  profile: { what: '用户是谁：志向、处境、能力、作息', holds: ['certain.agentMemory.v1', 'certain:memory'], layer: 'person', by: ['user', 'assistant', 'app'], seen: ['you'], owner: 'src/lib/agent/memory.ts' },
  ways: { what: '用户要求助手怎样做事', holds: ['certain.agentRules.v1', 'certain:agent-rules'], layer: 'person', by: ['user', 'assistant', 'app'], seen: ['ways'], owner: 'src/lib/agent/rules.ts' },
  habits: { what: '从用户的取舍中总结的做法', holds: ['certain.craft.v1'], layer: 'person', by: ['app', 'user'], seen: ['ways'], owner: 'src/lib/agent/craft.ts', userOnly: '由应用从取舍中总结，用户只移除' },
  learned: { what: '画像与协作方式改过什么，可撤销', holds: ['certain.learned.v1'], layer: 'person', by: ['app'], seen: ['you', 'ways'], owner: 'src/lib/agent/learn.ts' },
  notebook: { what: '助手自己的记事', holds: ['certain.notebook.v1'], layer: 'person', by: ['assistant', 'user'], seen: ['notes'], owner: 'src/lib/agent/notebook.ts' },
  self: { what: '助手的目标、工作日志与观察中的事', holds: ['certain.self.v1'], layer: 'person', by: ['app', 'user'], seen: ['notes'], owner: 'src/lib/agent/self.ts', userOnly: '用户只移除目标' },
  noticed: { what: '用户亲手改过什么', holds: ['certain.noticed.v1'], layer: 'person', by: ['app'], seen: ['notes'], owner: 'src/lib/agent/noticed.ts' },
  folders: { what: '允许助手查看的文件夹、查阅记录与在其中交办的事', holds: ['certain.linked.v1'], layer: 'person', by: ['user', 'assistant'], seen: ['notes'], owner: 'src/lib/agent/linked.ts' },
  sources: { what: '消息来源、读到的消息与各天的简报', holds: ['certain.sources.v1'], layer: 'person', by: ['user', 'assistant', 'app'], seen: ['brief', 'sources'], owner: 'src/lib/agent/sources.ts' },
  lineage: { what: '领域脉络', holds: ['certain.lineage.v1'], layer: 'person', by: ['app', 'assistant', 'user'], seen: ['brief'], owner: 'src/lib/agent/lineage.ts', unheard: '篇幅长，助手用 follow_field 按需读取' },
  attention: { what: '需要用户留意的事，以及外界消息已告知到哪里', holds: ['certain.standing.v1'], layer: 'person', by: ['app', 'user'], seen: ['today'], owner: 'src/lib/standing.ts', userOnly: '由用户本人回答的问题', unheard: '都由任务与时间现算而来，助手读的是同一批任务' },
  drift: { what: '各目标的预计日期逐日怎样变', holds: ['certain.blueprint.v1'], layer: 'person', by: ['app'], seen: ['today'], owner: 'src/lib/ledger.ts', unheard: '助手用 outlook 工具现算当前的预计' },
  agenda: { what: '今日行程：某个任务的一步', holds: ['certain.agenda.v1'], layer: 'person', by: ['app', 'assistant', 'user'], seen: ['today'], owner: 'src/lib/agent/agenda.ts' },
  replanned: { what: '最近一次顺延，可撤销', holds: ['certain.replan.v1'], layer: 'person', by: ['app'], seen: ['today'], owner: 'src/lib/care.ts', unheard: '助手读的是顺延后的日期' },
  asides: { what: '「今天」页上的一句问候或换一种安排', holds: ['certain.change.v1', 'certain.checkIn.v1'], layer: 'person', by: ['app'], seen: ['today'], owner: 'src/lib/care.ts', unheard: '只影响「今天」页是否再次显示' },
  choices: { what: '启用的功能、外观、作息、执行权限等设置', holds: ['certain.appPrefs.v1', 'certain.timerPrefs.v1', 'certain.taskTypes.v1', 'certain.taskStatuses.v1', 'certain:settings', 'certain:assistant'], layer: 'person', by: ['user', 'assistant'], seen: ['settings'], unheard: '作为当前情况随每条消息传入' },
  arrangement: {
    what: '各页面的列、筛选、排序与折叠',
    holds: ['certain.analyticsBlocks.v*', 'certain.analyticsKnownKinds.v1', 'certain.table*', 'certain.swimlane*', 'certain.checklist*', 'certain.calendarTrayCollapsed.v1', 'certain.idealSelf.v1'],
    layer: 'person', by: ['user'], seen: { nowhere: '即各页面自己的样子' }, userOnly: '页面的摆放由用户动手，不影响任何结论',
  },
  laidOut: { what: '今天是否已排过，排了哪几件', holds: ['certain.today.laidOut'], layer: 'ledger', by: ['app'], seen: { nowhere: '结果就是今天的清单' }, owner: 'src/hooks/useToday.ts' },
  folded: { what: '旧版的项目是否已改为目标，原先是什么', holds: ['certain.projects.v1', 'certain.projects.folded.v1'], layer: 'ledger', by: ['app'], seen: { nowhere: '结果就是那些目标；留着原样以便还原' }, owner: 'src/lib/stages.ts' },
  healed: { what: '旧版连线是否已修正', holds: ['railHeal.v1'], layer: 'ledger', by: ['app'], seen: { nowhere: '只在首次打开时运行一次' } },
  mended: { what: '哪些结构上的缺口已请助手理过', holds: ['certain.structure.v1'], layer: 'ledger', by: ['app'], seen: { nowhere: '结果是对话中的一条提议' }, owner: 'src/lib/agent/structure.ts' },
  usage: { what: 'AI 用量', holds: ['TokenUsageRecord.*'], layer: 'ledger', by: ['app'], seen: ['settings'] },
  connection: { what: '用哪种 AI、哪个模型', holds: ['certain.ai.*', 'certain-provider', 'certain.secret.'], layer: 'computer', by: ['user'], seen: ['settings'], userOnly: '登录与密钥只由本人处理' },
  window: { what: '窗口、面板的位置与朗读', holds: ['certain.agentDockPos.v1', 'certain.timerPos.v1', 'certain.taskDetailPanel*', 'certain.agentSpeak.v1'], layer: 'computer', by: ['user'], seen: { nowhere: '即窗口自己的样子' }, userOnly: '随这台电脑的屏幕而定' },
  library: { what: '打开的是哪个资料库', holds: ['certain.libraries.v1', 'certain.libraryPrefsFor'], layer: 'computer', by: ['user', 'app'], seen: ['settings'], userOnly: '打开或清空资料库只由本人决定' },
  measured: { what: '量过的文字高度', holds: ['certain.graphLeafHeights.v2', 'certain.graphTitleHeights.v1'], layer: 'computer', by: ['app'], seen: { nowhere: '缓存，可随时重算' } },
  demo: { what: '在线演示的示例数据', holds: ['certain.demo.*'], layer: 'computer', by: ['app'], seen: { nowhere: '只用于在线演示' } },
  diary: { what: '日记与由它整理的编年史', holds: ['diary:lock', 'diary:e:', 'diary:chronicle', 'diary:draft', 'diary:draft:sealed'], layer: 'person', by: ['user', 'assistant'], seen: ['diary'], owner: 'src/lib/diary/diary.ts', unheard: '助手只能按用户说的写入，读不到已有的日记' },
  unlock: { what: '日记解锁用的系统凭据', holds: ['certain.diaryUnlock.'], layer: 'computer', by: ['user'], seen: ['diary'], userOnly: '助手读不到日记' },
} satisfies Record<string, Fact>;
export type FactId = keyof typeof FACTS;
/** Names and stamps every record has. */
export const PLUMBING = /\.(id|createdAt|updatedAt)$|^certain[.-]$/;

// ── Pages ─────────────────────────────────────────────────────────────────
export type PageId =
  | 'today' | 'graph' | 'table' | 'analytics' | 'talk' | 'contents' | 'brief' | 'notes' | 'you' | 'ways' | 'sources' | 'settings' | 'detail'
  | 'checklist' | 'calendar' | 'kanban' | 'stack' | 'swimlane' | 'timeline' | 'timeBlocks' | 'schedule' | 'diary';
export interface Page {
  name: string;
  /** What it is made of. */
  from: string[];
  /** The one question it answers. */
  asks: string;
  /** Whose matter, and which part of it: no two main pages alike. */
  on: readonly [who: '用户的事' | '助手' | '外界' | '应用', part: string];
  /** The same question for those used to seeing it another way; off by default
   *  unless `why` says what it is needed for. */
  another?: PageId;
}
const view = (x: string) => [`src/components/views/Task${x}View.tsx#Task${x}View`];
export const PAGES: Record<PageId, Page> = {
  today: { name: '今天', from: view('Today'), asks: '今天做什么，照此各目标哪天完成', on: ['用户的事', '此刻与将来'] },
  graph: { name: '关系图', from: view('Graph'), asks: '有哪些事，谁包含谁、谁先于谁', on: ['用户的事', '结构'] },
  table: { name: '表格', from: view('Table'), asks: '逐项比较与批量修改', on: ['用户的事', '结构'], another: 'graph' },
  detail: { name: '任务详情', from: ['src/components/TaskDetailPanel.tsx#TaskDetailPanel'], asks: '这一件事的全部', on: ['用户的事', '单独一件'] },
  analytics: { name: '统计', from: view('Analytics'), asks: '时间花在哪里，做成了什么', on: ['用户的事', '已经发生'] },
  diary: { name: '日记', from: ['src/components/diary/DiaryView.tsx#DiaryView'], asks: '当时怎样想', on: ['用户的事', '只给自己看的'] },
  talk: { name: '对话', from: view('Agent'), asks: '说给它听，它有话要说', on: ['助手', '此刻'] },
  contents: { name: '对话目录', from: ['src/components/chat/ChatOutline.tsx#ChatOutline', 'src/components/chat/Matters.tsx#Matters'], asks: '说过哪些事，各落在哪里', on: ['助手', '说过的事'] },
  notes: { name: '工作记录', from: ['src/components/desk/AssistantPage.tsx#Notes', 'src/components/desk/AssistantPage.tsx#Self', 'src/components/desk/WorkLog.tsx#WorkLog', 'src/components/desk/WorkLog.tsx#TakenIn', 'src/components/desk/Places.tsx#Places'], asks: '它做了什么，记下了什么', on: ['助手', '已经发生'] },
  you: { name: '用户画像', from: ['src/components/UserProfile.tsx#UserProfile'], asks: '它怎样理解用户', on: ['助手', '对用户的认识'] },
  ways: { name: '协作方式', from: ['src/components/desk/Ways.tsx#Ways'], asks: '它该怎样做事', on: ['助手', '做事的方法'] },
  brief: { name: '简报', from: ['src/components/desk/Brief.tsx#Brief'], asks: '外界有什么与我有关', on: ['外界', '消息'] },
  sources: { name: '消息源', from: ['src/components/desk/Sources.tsx#Sources'], asks: '它看哪里', on: ['外界', '来源'] },
  settings: { name: '设置', from: ['src/components/SettingsModal.tsx#SettingsModal'], asks: '应用怎样运行', on: ['应用', '运行'] },
  checklist: { name: '清单', from: view('Checklist'), asks: '逐条勾选', on: ['用户的事', '结构'], another: 'table' },
  kanban: { name: '看板', from: view('Kanban'), asks: '按状态分栏', on: ['用户的事', '结构'], another: 'table' },
  calendar: { name: '日历', from: view('Calendar'), asks: '按日期排列', on: ['用户的事', '此刻与将来'], another: 'today' },
  stack: { name: '任务栈', from: view('Stack'), asks: '这一阶段还剩多少', on: ['用户的事', '此刻与将来'], another: 'today' },
  swimlane: { name: '目标泳道', from: view('Swimlane'), asks: '各目标跨越哪些日子', on: ['用户的事', '此刻与将来'], another: 'today' },
  timeline: { name: '时间线', from: view('Timeline'), asks: '一天中依次做了什么', on: ['用户的事', '已经发生'], another: 'analytics' },
  timeBlocks: { name: '时间块', from: view('TimeBlocks'), asks: '哪段时间用在哪里', on: ['用户的事', '已经发生'], another: 'analytics' },
  schedule: { name: '课表', from: view('Schedule'), asks: '每个时段做了什么', on: ['用户的事', '已经发生'], another: 'analytics' },
};

// ── What the user says, and where it goes ─────────────────────────────────
/** One kind, one place: what is to be found in two places is believed in neither. */
export const SAID: { what: string; such: string; to: FactId }[] = [
  { what: '要做成的事', such: '「下周要交报告」，或长远的「这个产品要做到月入一万」', to: 'task' },
  { what: '自己是怎样的人', such: '「我在读书，周末才有空」', to: 'profile' },
  { what: '希望助手怎样做事', such: '「别把任务拆得太碎」', to: 'ways' },
  { what: '请助手自己去办、以后再问的', such: '「帮我留意报名日期」', to: 'notebook' },
  { what: '资料在哪里', such: '「进度看这个文件夹」', to: 'folders' },
  { what: '想一直留意的人或机构', such: '「关注这家公司」', to: 'sources' },
  { what: '应用该怎样显示', such: '「用英文」', to: 'choices' },
  { what: '已经用掉的时间', such: '「昨晚做了两小时」', to: 'blocks' },
];

// ── What happens by itself ────────────────────────────────────────────────
export interface Step {
  /** What brings it about. */
  when: string;
  does: string;
  /** The functions that do it. */
  run: string[];
  /** What it writes. */
  writes: FactId[];
  /** Why it does not go on and on. */
  ends: string;
}
const [standing, care] = ['src/lib/standing.ts', 'src/lib/care.ts'];
export const STEPS: Step[] = [
  { when: '每分钟', does: '超出估时的任务：改正估时，拿不准才问', run: [`${standing}#watchOverruns`], writes: ['attention', 'replanned', 'time', 'guesses', 'filled'], ends: '同一估时只判断一次' },
  { when: '每分钟', does: '分清日期是外界定的还是自己定的，自己定的按实际调整', run: [`${standing}#watchDates`], writes: ['attention', 'time', 'filled', 'delays'], ends: '同一日期只判断一次' },
  { when: '每分钟', does: '排不下的期限：列入需要注意的事，会误事的写进对话', run: [`${standing}#watchLate`], writes: ['attention', 'talk'], ends: '同一期限只说一次，解决后收回' },
  { when: '每分钟', does: '记下各目标今天的预计日期', run: [`${standing}#watchBlueprint`], writes: ['drift'], ends: '每天一条，覆盖当天的' },
  { when: '记事到时', does: '助手去办，或在对话中问', run: [`${standing}#watchNotebook`], writes: ['notebook', 'talk'], ends: '办过即勾销或改期' },
  { when: '用户改动任务后停手', does: '计为一次修改；有必要时核对是否影响其他安排', run: ['src/lib/agent/noticed.ts#lookOver', 'src/lib/agent/noticed.ts#lookedOver'], writes: ['noticed'], ends: '同一次修改只看一遍；助手自己的改动不计' },
  { when: '用户改动任务后停手；获准查看文件夹；发现结构缺口', does: '请助手看一看，结果写进对话', run: ['src/lib/agent/chats.ts#wake'], writes: ['talk'], ends: '每个起因只请一次' },
  { when: '收件文件夹中有他人转达的内容', does: '放进对话，由助手答复', run: ['src/lib/agent/chats.ts#passOn'], writes: ['talk'], ends: '读过的文件移走' },
  { when: '打开应用', does: '上次关闭时尚未做完的交办，记为已停止并写进对话', run: ['src/lib/agent/work.ts#settleWork'], writes: ['folders', 'talk'], ends: '每件只记一次' },
  { when: '获准查看一个文件夹', does: '看一遍全貌', run: ['src/lib/agent/linked.ts#markSurveyed'], writes: ['folders'], ends: '每个文件夹一次' },
  { when: '目标没有写明去向、量级不符，或大任务未拆分', does: '请助手整理结构', run: ['src/lib/agent/structure.ts#mended'], writes: ['mended'], ends: '同一处只请一次，每天至多一轮' },
  { when: '对话停下', does: '把旧记录中的方法与事实分开', run: ['src/lib/agent/learn.ts#tellApart'], writes: ['profile', 'ways', 'learned', 'notebook'], ends: '每个资料库一次' },
  { when: '对话停下', does: '核对对用户的认识，逐件确认说过的事都有着落', run: ['src/lib/agent/learn.ts#review'], writes: ['profile', 'ways', 'learned', 'heard', 'notebook'], ends: '每句话只读一次' },
  { when: '对话停下', does: '整理对话目录', run: ['src/lib/agent/topics.ts#indexTalk'], writes: ['topics', 'heard'], ends: '每句话只读一次' },
  { when: '攒够若干次取舍', does: '总结做法', run: ['src/lib/agent/craft.ts#learnFrom'], writes: ['habits'], ends: '每次取舍只用一次' },
  { when: '每天首次来到，已开启今日行程', does: '安排今天各任务中的几步', run: [`${standing}#watchAgenda`], writes: ['agenda'], ends: '每天一次' },
  { when: '每周', does: '更新领域脉络', run: ['src/lib/agent/lineage.ts#watchLineage'], writes: ['lineage'], ends: '每个领域每周一次' },
  { when: '每三小时读取来源；每天首次来到写简报', does: '取舍消息，写简报与工作日志', run: [`${standing}#watchSources`, 'src/lib/agent/sources.ts#sortSources'], writes: ['sources', 'self', 'lineage', 'attention', 'talk'], ends: '每条消息取舍一次，简报每天一份' },
  { when: '每周', does: '查找对目标不利的证据', run: [`${standing}#watchWorld`], writes: ['attention', 'sources', 'talk'], ends: '每个目标每周一次' },
  { when: '每半小时', does: '提交资料库', run: ['src/lib/library/git.ts#commitDaily'], writes: ['library'], ends: '没有变化则不提交' },
  { when: '打开仍有「项目」的旧资料库', does: '每个项目改为一个目标，原来的目标成为它的阶段', run: ['src/lib/stages.ts#foldProjects'], writes: ['task', 'time', 'order', 'place', 'folded', 'noticed'], ends: '改完即不再有项目' },
  { when: '计划日期已过', does: '向后重排，只动应用自己定的日期', run: [`${care}#replan`], writes: ['replanned', 'time', 'filled', 'delays'], ends: '排过后不再有过期的计划' },
  { when: '打开应用', does: '上级任务取得日期', run: [`${care}#dateContainers`], writes: ['time', 'filled'], ends: '只填空着的' },
  { when: '新建任务后安静片刻', does: '补上空缺的估时、完成标准、日期', run: [`${care}#fillMissing`], writes: ['time', 'task', 'filled', 'guesses'], ends: '只填空着的，清空后不再填' },
  { when: '一天开始，或应用排的清单有变', does: '排好今天的清单', run: ['src/hooks/useToday.ts#useToday'], writes: ['picks', 'laidOut'], ends: '用户动过或完成一件后当天不再排' },
  { when: '数据有变且关系图不在显示', does: '归好关系图的位置', run: ['src/lib/graphSettle.ts#settleGraphPositions'], writes: ['place'], ends: '位置不变则不写' },
];

// ── Worked out, never stored ──────────────────────────────────────────────
/** One number, one function: wherever it is shown, it comes from there. */
export const DERIVED: { what: string; fn: string; on: PageId[] }[] = [
  { what: '每个目标哪天完成、每天做哪几件', fn: 'src/lib/blueprint.ts#outlook', on: ['today'] },
  { what: '一天能投入多少：用户设定的，或近四周的实际平均', fn: 'src/lib/replan.ts#dayCapacity', on: ['today', 'stack', 'analytics'] },
  { what: '任务连同下级的估时与用时', fn: 'src/lib/taskTree.ts#rollupSum', on: ['today', 'table', 'graph', 'analytics'] },
  { what: '某个时刻算作哪一天', fn: 'src/lib/today.ts#planDayOf', on: ['today', 'analytics'] },
];
