import measured from './measured.json' with { type: 'json' };
import type { Measured } from './judge';
import type { FactId, PageId } from './spec';

/**
 * What each page tells a person, by the measure of information: change one
 * fact and nothing else, and a page that looks the same as before does not tell
 * it, whatever the code behind it reads. Nobody writes this down: `npm run
 * flow` makes every change in turn on the app in a browser, goes to every page
 * and records what is new there; e2e/shows then fails on any difference.
 */
export const MEASURED = measured as unknown as Measured;
/** The facts that are changed, in the grain a person would name them. */
export const CHANGED: Partial<Record<FactId, string[]>> = {
  task: ['标题', '状态', '类型', '说明', '完成标准', '完成时间', '完成后的说明'],
  time: ['估时', '任务的日期', '目标的日期', '原先的估时', '打算何时开始', '可行性判断'],
  filled: ['由应用代填'],
  order: ['属于哪个目标', '先后'],
  project: ['属于哪个项目'],
  aims: ['项目的长远结果', '项目的日期'],
  place: ['关系图上的位置'],
  lane: ['泳道中的排列'],
  archive: ['已归档'],
  picks: ['哪天做哪件'],
  guesses: ['历次估时'],
  delays: ['历次改期的附注', '有没有改期'],
  blocks: ['用时', '用时发生在何时'],
  results: ['胜负', '战绩', '课外对局'],
  stack: ['阶段的名称', '在不在任务栈中'],
  schedule: ['课表记录'],
  journal: ['助手写的小结'],
  agenda: ['今日行程'],
  talk: ['对话'],
  topics: ['谈过的事', '助手的理解'],
  heard: ['说过的话落在哪里'],
  profile: ['用户画像'],
  ways: ['协作方式'],
  habits: ['总结的做法'],
  learned: ['画像改过什么', '协作方式改过什么'],
  notebook: ['助手的记事'],
  self: ['助手的工作日志', '助手的目标'],
  noticed: ['用户亲手改过什么'],
  folders: ['允许查看的文件夹'],
  attention: ['请用户确认的事'],
  lineage: ['领域脉络'],
  sources: ['消息来源', '简报'],
};
export const factOf = (what: string) => (Object.keys(CHANGED) as FactId[]).find((f) => CHANGED[f]!.includes(what))!;
/** `says`: the words differ. `looks`: only place, size or colour do. */
export interface Shown { fact: FactId; what: string; says: PageId[]; looks: PageId[] }
export const SHOWN: Shown[] = (Object.entries(CHANGED) as [FactId, string[]][]).flatMap(([fact, whats]) => whats.map((what) => {
  const on = MEASURED.told.filter((t) => t.what === what);
  const says = [...new Set(on.flatMap((t) => Object.keys(t.says)))] as PageId[];
  return { fact, what, says, looks: [...new Set(on.flatMap((t) => t.looks))].filter((p) => !says.includes(p as PageId)) as PageId[] };
}));
/** Stored with a fact that is changed, and not changed itself: every other stored
 *  field is, or complete.test.ts fails. */
export const NOT_CHANGED: Record<string, string> = {
  'EstimateRecord.taskId': '记录属于哪件任务，不会改变',
  'TimeBlock.source': '应用只写入「手动」一种，没有别的取值',
  'SessionResult.sessionId': '记录属于哪一段用时，不会改变',
  'SessionResult.startedAt': '随那一段用时',
  'SessionResult.ratedAt': '只是写下的时刻',
  'SessionKda.sessionId': '记录属于哪一段用时，不会改变',
  'SessionKda.startedAt': '随那一段用时',
  'ScheduleLog.layout': '记录时所用的课表版式，不会改变',
  'certain.talk.v1:': '旧版的对话，打开时并入唯一的一段',
  'certain.agentChats.v1': '旧版的对话，打开时并入唯一的一段',
  'certain.talkState.v1': '读到哪里，不是内容',
  'certain.agentSummary.v1': '给模型看的摘要，不显示',
  'certain.agentDrafts.v1': '尚未发出的文字，由 e2e/chat.e2e.ts 检查',
  'certain:memory': '用户画像在资料库中的写法，内容同一份',
  'certain:agent-rules': '协作方式在资料库中的写法，内容同一份',
};
/** Facts about the user no change is made to there, and what tells instead. */
export const ELSEWHERE: Partial<Record<FactId, string>> = {
  drift: '预计日期的变动须隔日才有，由 e2e/blueprint.e2e.ts 检查',
  replanned: '顺延后才有，由 e2e/care.e2e.ts 检查',
  asides: '隔日或多日未到才有，由 e2e/care.e2e.ts 检查',
  choices: '逐项设置，由 e2e/controls.e2e.ts 等检查',
};
