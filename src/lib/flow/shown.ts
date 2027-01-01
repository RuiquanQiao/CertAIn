import type { FactId, PageId } from './spec';

/**
 * What each page tells a person, by the measure of information: change one
 * fact and nothing else, and a page that looks the same as before does not tell
 * it, whatever the code behind it reads. `says`: the words differ. `looks`:
 * only place, size or colour do.
 *
 * e2e/shows makes each change in turn on the app in a browser, goes to every
 * page, and compares with this table, both ways; flow.test.ts draws the
 * conclusions: nothing that is seen nowhere, no main page that another makes
 * superfluous.
 */
export interface Shown { fact: FactId; what: string; says: PageId[]; looks?: PageId[] }
export const SHOWN: Shown[] = [
  { fact: 'task', what: '标题', says: ['today', 'graph', 'table', 'analytics', 'detail', 'contents', 'checklist', 'kanban', 'calendar', 'stack', 'timeline', 'timeBlocks'] },
  { fact: 'task', what: '状态', says: ['today', 'table', 'detail', 'you', 'kanban'], looks: ['graph', 'calendar', 'stack', 'timeline', 'timeBlocks'] },
  { fact: 'task', what: '类型', says: ['table', 'analytics', 'detail'], looks: ['graph', 'kanban', 'calendar', 'stack', 'timeline', 'timeBlocks', 'schedule'] },
  { fact: 'task', what: '说明', says: ['detail'] },
  { fact: 'task', what: '完成标准', says: ['today', 'detail'] },
  { fact: 'task', what: '完成时间', says: ['today', 'analytics', 'detail'] },
  { fact: 'task', what: '完成后的说明', says: ['detail'] },
  { fact: 'time', what: '估时', says: ['today', 'graph', 'table', 'detail', 'checklist', 'kanban', 'stack', 'swimlane'], looks: ['calendar'] },
  { fact: 'time', what: '任务的日期', says: ['today', 'graph', 'table', 'detail', 'checklist'], looks: ['calendar'] },
  { fact: 'time', what: '目标的日期', says: ['today', 'graph', 'table', 'detail', 'checklist', 'swimlane'] },
  { fact: 'time', what: '原先的估时', says: ['detail'] },
  { fact: 'time', what: '打算何时开始', says: ['detail', 'swimlane'] },
  { fact: 'time', what: '可行性判断', says: ['detail'], looks: ['swimlane'] },
  { fact: 'filled', what: '由应用代填', says: ['today', 'detail'] },
  { fact: 'order', what: '属于哪个目标', says: ['today', 'graph', 'table', 'analytics', 'detail', 'checklist', 'kanban', 'stack', 'swimlane'], looks: ['calendar'] },
  { fact: 'order', what: '先后', says: ['table', 'detail'], looks: ['graph'] },
  { fact: 'project', what: '属于哪个项目', says: ['today', 'graph', 'detail'] },
  { fact: 'aims', what: '项目的长远结果', says: ['today'] },
  { fact: 'aims', what: '项目的日期', says: ['today'] },
  { fact: 'place', what: '关系图上的位置', says: [], looks: ['graph'] },
  { fact: 'lane', what: '泳道中的排列', says: [], looks: ['swimlane'] },
  { fact: 'archive', what: '已归档', says: ['today', 'graph', 'table', 'checklist', 'kanban', 'calendar', 'swimlane'] },
  { fact: 'picks', what: '哪天做哪件', says: ['today'], looks: ['detail'] },
  { fact: 'guesses', what: '历次估时', says: ['detail'] },
  { fact: 'delays', what: '历次改期的附注', says: ['detail'] },
  { fact: 'delays', what: '有没有改期', says: ['detail'] },
  { fact: 'blocks', what: '用时', says: ['today', 'graph', 'table', 'analytics', 'detail', 'you', 'stack', 'swimlane', 'timeline', 'timeBlocks', 'schedule'] },
  { fact: 'blocks', what: '用时发生在何时', says: ['analytics', 'detail', 'you', 'schedule'], looks: ['timeline', 'timeBlocks'] },
  { fact: 'results', what: '胜负', says: ['analytics'] },
  { fact: 'results', what: '战绩', says: ['analytics'] },
  { fact: 'results', what: '课外对局', says: ['analytics'] },
  { fact: 'stack', what: '阶段的名称', says: ['stack'] },
  { fact: 'stack', what: '在不在任务栈中', says: ['stack'], looks: ['graph'] },
  { fact: 'schedule', what: '课表记录', says: ['schedule'] },
  { fact: 'journal', what: '助手写的小结', says: ['analytics'] },
  { fact: 'agenda', what: '今日行程', says: ['today'] },
  { fact: 'talk', what: '对话', says: ['talk'] },
  { fact: 'topics', what: '谈过的事', says: ['contents'] },
  { fact: 'topics', what: '助手的理解', says: ['contents'] },
  { fact: 'heard', what: '说过的话落在哪里', says: ['contents'] },
  { fact: 'profile', what: '用户画像', says: ['you'] },
  { fact: 'ways', what: '协作方式', says: ['ways'] },
  { fact: 'habits', what: '总结的做法', says: ['ways'] },
  { fact: 'learned', what: '画像改过什么', says: ['you'] },
  { fact: 'learned', what: '协作方式改过什么', says: ['ways'] },
  { fact: 'notebook', what: '助手的记事', says: ['notes'] },
  { fact: 'self', what: '助手的工作日志', says: ['notes'] },
  { fact: 'self', what: '助手的目标', says: ['notes'] },
  { fact: 'noticed', what: '用户亲手改过什么', says: ['notes'] },
  { fact: 'folders', what: '允许查看的文件夹', says: ['notes'] },
  { fact: 'attention', what: '请用户确认的事', says: ['today'] },
  { fact: 'lineage', what: '领域脉络', says: ['brief'] },
  { fact: 'sources', what: '消息来源', says: ['sources'] },
  { fact: 'sources', what: '简报', says: ['brief'] },
];
/** Facts about the user no change is made to there, and what tells instead. */
export const ELSEWHERE: Partial<Record<FactId, string>> = {
  drift: '预计日期的变动须隔日才有，由 e2e/blueprint.e2e.ts 检查',
  replanned: '顺延后才有，由 e2e/care.e2e.ts 检查',
  asides: '隔日或多日未到才有，由 e2e/care.e2e.ts 检查',
  choices: '逐项设置，由 e2e/controls.e2e.ts 等检查',
};
