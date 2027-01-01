/** One small made-up world in which every stored fact is present, and for each
 *  fact the smallest change to it. What a page tells is measured by making that
 *  change and nothing else (shows.e2e.ts). Nobody and nothing here is real. */
import { EXTRAS } from '../../src/lib/modules';
import { TABLE_NAMES } from '../../src/lib/library/format';

/** Wednesday afternoon; the browser's clock stands still here. */
export const NOW = new Date(2026, 2, 11, 14, 0).getTime();
const at = (days: number, hour: number) => new Date(2026, 2, 11 + days, Math.floor(hour), Math.round((hour % 1) * 60)).getTime();
const dayKey = (days: number) => Date.UTC(2026, 2, 11 + days);
type Row = Record<string, any>;
export type World = Record<string, Row[]>;

export function world(views: string[]): World {
  const t = (id: string, title: string, o: Row = {}): Row => ({ id, title, status: 'todo', type: 'work', createdAt: at(-9, 9), updatedAt: at(-9, 9), ...o });
  const kv: Row[] = [];
  const put = (key: string, value: unknown) => kv.push({ key, value });
  const pref = (key: string, value: unknown) => put(`prefs:${key}`, { raw: typeof value === 'string' ? value : JSON.stringify(value), updatedAt: NOW });
  const w: World = {
    ...Object.fromEntries(TABLE_NAMES.map((n) => [n, []])),
    tasks: [
      t('g', '开出第一家花店', { status: 'doing', project: '花店', deadline: at(20, 18), planStartAt: at(-9, 9) }),
      t('a', '选定铺面', { status: 'done', project: '花店', estimateMinutes: 90, completedAt: at(-1, 11), doneWhen: '签下租约', completionNote: { pace: 'slower', note: '看了六处', at: at(-1, 11) } }),
      t('b', '谈妥供货', { status: 'doing', project: '花店', estimateMinutes: 120, deadline: at(2, 18), doneWhen: '两家报价到手', description: '先问城北的批发商', plannedFor: [{ day: dayKey(0), at: at(0, 8) }], stackedAt: at(-2, 9) }),
      t('c', '装好冷柜', { project: '花店', estimateMinutes: 180, deadline: at(6, 18), stackedAt: at(-2, 9) }),
      t('s', '续签保险', { type: 'life', estimateMinutes: 30, deadline: at(4, 18) }),
    ],
    relations: [
      ...['a', 'b', 'c'].map((x) => ({ id: `r${x}`, fromTaskId: 'g', toTaskId: x, type: 'contains', createdAt: at(-9, 9) })),
      { id: 'rbc', fromTaskId: 'b', toTaskId: 'c', type: 'precedes', createdAt: at(-9, 9) },
    ],
    estimates: [{ id: 'e1', taskId: 'b', estimateMinutes: 60, source: 'manual', createdAt: at(-9, 9) }, { id: 'e2', taskId: 'b', estimateMinutes: 120, source: 'manual', createdAt: at(-4, 9) }],
    delays: [{ id: 'd1', taskId: 'b', previousDeadline: at(-1, 18), newDeadline: at(2, 18), reason: '对方出差', createdAt: at(-2, 9) }],
    timeBlocks: [
      { id: 'k1', taskId: 'a', startedAt: at(-1, 9), endedAt: at(-1, 11), source: 'auto', createdAt: at(-1, 9) },
      { id: 'k2', taskId: 'b', startedAt: at(0, 9), endedAt: at(0, 9.75), source: 'auto', createdAt: at(0, 9) },
    ],
    journals: [{ id: 'j1', day: dayKey(-1), period: 'evening', text: '铺面定在转角处', taskIds: ['a'], createdAt: at(-1, 21) }],
    scheduleLogs: [{ id: 'l1', day: dayKey(0), layout: 'timetable', startMin: 540, endMin: 600, text: '取合同', createdAt: at(0, 8), updatedAt: at(0, 8) }],
    sessionResults: [{ sessionId: 'k2', verdict: 'win', startedAt: at(0, 9), ratedAt: at(0, 10) }],
    sessionKda: [{ sessionId: 'k2', kills: 3, deaths: 1, assists: 2, startedAt: at(0, 9), updatedAt: at(0, 10) }],
    manualGames: [{ id: 'm1', title: '打扫仓库', mode: 'aram', playedAt: at(0, 11), createdAt: at(0, 12), updatedAt: at(0, 12) }],
    stackEvents: [{ id: 'x1', at: at(-2, 9), kind: 'push', taskId: 'b' }, { id: 'x2', at: at(-2, 9), kind: 'push', taskId: 'c' }, { id: 'x3', at: at(-2, 9.1), kind: 'name', name: '开张之前' }],
    kv,
  };
  put('prefs:complete', true);
  pref('certain.appPrefs.v1', { language: 'zh', theme: 'light', look: 'pi', onboarded: true, gamification: true, viewsTrimmed: true, autoFill: false, extras: EXTRAS.map((x) => x.key), modules: { views } });
  pref('certain.taskTypes.v1', [{ id: 'work', label: '工作', color: '#f97316' }, { id: 'life', label: '生活', color: '#10b981' }]);
  pref('certain.agentMemory.v1', '## 处境\n- 正在筹备一家花店\n');
  pref('certain.agentRules.v1', [{ text: '先说结论', about: 'talk', at: at(-3, 9) }]);
  put('certain.projects.v1', { 花店: { aim: '每月售出三百束', by: dayKey(200) } });
  put('certain.agentChat.v1', [{ role: 'user', content: '供货还没谈好', at: at(-1, 20) }, { role: 'assistant', content: '先比较两家报价。', at: at(-1, 20.01) }]);
  put('certain.topics.v1', { v: 4, readTo: NOW, topics: [{ id: 'p1', title: '供货', gist: '想找稳定的货源', points: [{ at: at(-1, 20), text: '还没谈好', said: '供货还没谈好' }] }] });
  put('certain.heard.v1', [{ id: 'h1', at: at(-1, 20), text: '供货还没谈好', said: '供货还没谈好', to: { kind: 'task', id: 'b' }, topic: 'p1' }]);
  put('certain.notebook.v1', [{ id: 'n1', text: '问清运费', createdAt: at(-1, 20), due: at(3, 10) }]);
  put('certain.craft.v1', { struck: [], readTo: 0, habits: [{ id: 'c1', text: '标题写明结果', from: '改过两次标题', at: at(-2, 9) }] });
  put('certain.learned.v1', { apart: true, log: [{ id: 'y1', at: at(-2, 9), now: '正在筹备一家花店', section: '处境', said: '我在准备开花店' }, { id: 'y2', at: at(-3, 9), way: true, about: 'talk', now: '先说结论', said: '别绕弯子' }] });
  put('certain.self.v1', { trials: [], passed: [], aims: ['找到可靠的批发商'], log: [{ day: dayKey(-1), at: at(-1, 8), looked: ['附近的批发市场'], headline: '城北有三家批发商', found: ['其中一家可送货'], did: '查了三家', next: '比较运费' }] });
  put('certain.noticed.v1', { log: [{ at: at(-1, 15), told: true, changes: [{ id: 'c', title: '装好冷柜', what: 'set', fields: [{ f: 'estimate', from: 60, to: 180 }] }] }] });
  put('certain.linked.v1', [{ id: 'f1', path: 'D:\\flowers', name: 'flowers', folder: true, what: '报价单', surveyed: at(-2, 9), looks: [{ at: at(-1, 9), what: 'list.txt' }] }]);
  put('certain.agenda.v1', { day: dayKey(0), items: [{ id: 'v1', kind: 'decide', title: '定下批发商', question: '先签哪一家', minutes: 15, task: 'b' }] });
  put('certain.standing.v1', { asked: {}, quiet: {}, corrected: [], dates: { s: { due: at(4, 18), whose: 'own' } }, late: {}, short: {} });
  put('certain.lineage.v1', { dropped: [], fields: [{ name: '鲜花保鲜', now: '以全程冷链为主', at: at(-1, 7), steps: [{ id: 'z1', name: '冷链运输', since: '2015', state: 'stands', what: '全程低温', why: '损耗低', from: [], refs: [{ url: 'https://example.org/2', from: '花卉周报' }] }] }] });
  put('certain.sources.v1', {
    sources: [{ id: 'q1', name: '花卉周报', url: 'https://example.org/', feed: 'https://example.org/feed', goals: ['g'], by: 'user', addedAt: at(-5, 9) }],
    received: [{ id: 'i1', title: '玫瑰降价', url: 'https://example.org/1', from: '花卉周报', at: at(-1, 7), foundAt: at(-1, 7), tier: 'read' }],
    editions: [{ day: dayKey(0), at: at(0, 7), weight: 'usual', headline: '玫瑰批发价下降', overview: '本周降了一成。', total: 4, stories: [{ size: 'lead', title: '玫瑰降价一成', text: '产量增加。', refs: [{ url: 'https://example.org/1', from: '花卉周报' }], seenAt: at(0, 8) }] }],
  });
  return w;
}

/** A fact, in the grain a person would name it, and the smallest change to it. */
export interface Change { /** As in shown.ts. */ what: string;
  /** Which of several, where what is told of one is not told of all. */
  of?: string; /** Only the desktop app has it. */ desktop?: true; do: (w: World) => void }
const row = (w: World, table: string, id: string) => w[table]!.find((r) => r.id === id || r.sessionId === id)!;
const kvOf = (w: World, key: string) => w.kv!.find((r) => r.key === key)!;
const prefOf = (w: World, key: string, f: (raw: string) => string) => { const r = kvOf(w, `prefs:${key}`); r.value.raw = f(r.value.raw); };
const set = (id: string, o: Row) => (w: World) => void Object.assign(row(w, 'tasks', id), o);
export const CHANGES: Change[] = [
  { what: '标题', do: set('b', { title: '谈拢供货' }) },
  ...([['g', '目标'], ['a', '做完的任务'], ['c', '排在后面的任务'], ['s', '独立的任务']] as const).flatMap(([id, of]): Change[] => [
    { what: '标题', of, do: (w) => void (row(w, 'tasks', id).title += '改') },
    ...(id === 'g' ? [] : [{ what: '估时', of, do: set(id, { estimateMinutes: 217 }) }, { what: '状态', of, do: set(id, id === 'a' ? { status: 'cancelled' } : { status: 'onhold' }) }]),
    ...(id === 'c' || id === 's' ? [{ what: '任务的日期', of, do: set(id, { deadline: at(9, 18) }) }] : []),
  ]),
  { what: '用时', of: '做完的任务', do: (w) => void (row(w, 'timeBlocks', 'k1').endedAt = at(-1, 11.5)) },
  { what: '状态', do: set('b', { status: 'onhold' }) },
  { what: '类型', do: set('b', { type: 'life' }) },
  { what: '说明', do: set('b', { description: '先问城南的批发商' }) },
  { what: '完成标准', do: set('b', { doneWhen: '三家报价到手' }) },
  { what: '完成时间', do: set('a', { completedAt: at(-2, 11) }) },
  { what: '完成后的说明', do: set('a', { completionNote: { pace: 'faster', note: '第一处就合适', at: at(-1, 11) } }) },
  { what: '估时', do: set('b', { estimateMinutes: 157 }) },
  { what: '任务的日期', do: set('b', { deadline: at(3, 18) }) },
  { what: '目标的日期', do: set('g', { deadline: at(27, 18) }) },
  { what: '原先的估时', do: set('b', { estimateWas: 45 }) },
  { what: '打算何时开始', do: set('g', { planStartAt: at(-5, 9) }) },
  { what: '可行性判断', do: set('g', { goalFeasibility: { verdict: 'tight', note: '留给装修的日子少', at: at(0, 8) } }) },
  { what: '由应用代填', do: set('b', { auto: { estimate: true, doneWhen: true, deadline: true } }) },
  { what: '属于哪个目标', do: (w) => void (w.relations = w.relations!.filter((r) => r.id !== 'rb')) },
  { what: '先后', do: (w) => void (w.relations = w.relations!.filter((r) => r.id !== 'rbc')) },
  { what: '属于哪个项目', do: (w) => w.tasks!.forEach((t) => t.project && (t.project = '鲜花铺')) },
  { what: '项目的长远结果', do: (w) => void (kvOf(w, 'certain.projects.v1').value.花店.aim = '每月售出五百束') },
  { what: '项目的日期', do: (w) => void (kvOf(w, 'certain.projects.v1').value.花店.by = dayKey(260)) },
  { what: '关系图上的位置', do: set('s', { graphX: 900, graphY: 900, graphW: 320 }) },
  { what: '关系图上的位置', of: '高度与连线', do: (w) => { set('s', { graphH: 260 })(w); Object.assign(row(w, 'relations', 'rbc'), { fromSide: 'bottom', toSide: 'top', railDx: 40, railDy: 30 }); } },
  { what: '泳道中的排列', do: set('g', { swimLane: 2 }) },
  { what: '已归档', do: set('s', { archivedAt: at(0, 8) }) },
  { what: '哪天做哪件', do: set('b', { plannedFor: [] }) },
  { what: '历次估时', do: (w) => void (row(w, 'estimates', 'e1').estimateMinutes = 75) },
  { what: '历次估时', of: '来源与理由', do: (w) => void Object.assign(row(w, 'estimates', 'e1'), { source: 'ai', rationale: '参照上一次谈判' }) },
  { what: '历次改期的附注', do: (w) => void (row(w, 'delays', 'd1').reason = '对方放假') },
  { what: '有没有改期', do: (w) => void (w.delays = []) },
  { what: '用时', do: (w) => void (row(w, 'timeBlocks', 'k2').endedAt = at(0, 10.25)) },
  { what: '用时', of: '属于哪个任务', do: (w) => void (row(w, 'timeBlocks', 'k2').taskId = 'c') },
  { what: '用时', of: '计时还是补记', do: (w) => void (row(w, 'timeBlocks', 'k2').source = 'manual') },
  { what: '用时发生在何时', do: (w) => void Object.assign(row(w, 'timeBlocks', 'k2'), { startedAt: at(0, 11), endedAt: at(0, 11.75) }) },
  { what: '胜负', do: (w) => void (row(w, 'sessionResults', 'k2').verdict = 'loss') },
  { what: '战绩', do: (w) => void (row(w, 'sessionKda', 'k2').kills = 7) },
  { what: '战绩', of: '阵亡与助攻', do: (w) => void Object.assign(row(w, 'sessionKda', 'k2'), { deaths: 5, assists: 8 }) },
  { what: '课外对局', of: '模式与时间', do: (w) => void Object.assign(row(w, 'manualGames', 'm1'), { mode: 'ranked', playedAt: at(-1, 15) }) },
  { what: '课外对局', do: (w) => void (row(w, 'manualGames', 'm1').title = '清点仓库') },
  { what: '阶段的名称', do: (w) => void (row(w, 'stackEvents', 'x3').name = '开张前夕') },
  { what: '在不在任务栈中', do: (w) => { delete row(w, 'tasks', 'c').stackedAt; w.stackEvents = w.stackEvents!.filter((e) => e.id !== 'x2'); } },
  { what: '课表记录', do: (w) => void (row(w, 'scheduleLogs', 'l1').text = '送合同') },
  { what: '课表记录', of: '时段', do: (w) => void Object.assign(row(w, 'scheduleLogs', 'l1'), { day: dayKey(1), startMin: 840, endMin: 900 }) },
  { what: '课表记录', of: '勾选', do: (w) => void Object.assign(row(w, 'scheduleLogs', 'l1'), { todo: true, checked: true, order: 2 }) },
  { what: '助手写的小结', of: '日期与相关任务', do: (w) => void Object.assign(row(w, 'journals', 'j1'), { day: dayKey(-2), period: 'morning', taskIds: ['a', 'c'] }) },
  { what: '助手写的小结', do: (w) => void (row(w, 'journals', 'j1').text = '铺面定在车站旁') },
  { what: '今日行程', do: (w) => void (kvOf(w, 'certain.agenda.v1').value.items[0].title = '选出批发商') },
  { what: '对话', do: (w) => void (kvOf(w, 'certain.agentChat.v1').value[1].content = '先比较三家报价。') },
  { what: '谈过的事', do: (w) => void (kvOf(w, 'certain.topics.v1').value.topics[0].title = '进货') },
  { what: '助手的理解', do: (w) => void (kvOf(w, 'certain.topics.v1').value.topics[0].gist = '想找便宜的货源') },
  { what: '说过的话落在哪里', do: (w) => void (kvOf(w, 'certain.heard.v1').value[0].to = { kind: 'task', id: 'c' }) },
  { what: '用户画像', do: (w) => prefOf(w, 'certain.agentMemory.v1', (r) => r.replace('花店', '书店')) },
  { what: '协作方式', do: (w) => prefOf(w, 'certain.agentRules.v1', (r) => r.replace('先说结论', '先说依据')) },
  { what: '总结的做法', do: (w) => void (kvOf(w, 'certain.craft.v1').value.habits[0].text = '标题写明日期') },
  { what: '画像改过什么', do: (w) => void (kvOf(w, 'certain.learned.v1').value.log[0].said = '我打算开花店') },
  { what: '协作方式改过什么', do: (w) => void (kvOf(w, 'certain.learned.v1').value.log[1].said = '先讲结果') },
  { what: '助手的记事', do: (w) => void (kvOf(w, 'certain.notebook.v1').value[0].text = '问清押金') },
  { what: '助手的工作日志', do: (w) => void (kvOf(w, 'certain.self.v1').value.log[0].headline = '城南有三家批发商') },
  { what: '助手的目标', do: (w) => void (kvOf(w, 'certain.self.v1').value.aims[0] = '找到便宜的批发商') },
  { what: '用户亲手改过什么', do: (w) => void (kvOf(w, 'certain.noticed.v1').value.log[0].changes[0].fields[0].from = 90) },
  { what: '允许查看的文件夹', desktop: true, do: (w) => void (kvOf(w, 'certain.linked.v1').value[0].what = '合同') },
  { what: '请用户确认的事', do: (w) => void (kvOf(w, 'certain.standing.v1').value.dates.s.whose = 'unsure') },
  { what: '领域脉络', do: (w) => void (kvOf(w, 'certain.lineage.v1').value.fields[0].now = '以减压保鲜为主') },
  { what: '消息来源', do: (w) => void (kvOf(w, 'certain.sources.v1').value.sources[0].name = '园艺周报') },
  { what: '简报', do: (w) => void (kvOf(w, 'certain.sources.v1').value.editions[0].headline = '玫瑰批发价上升') },
];
