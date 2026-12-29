/**
 * Made-up users, each at several points of their life with CertAIn. Who they
 * are and why these stages: docs/users.md 1, 5.2 and 6. Nobody here is real.
 * "没有改变" and "有所改变" are the same person a few months on.
 */
import type { Stage, T } from './build';

const seq = (n: number, f: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => f(i));
const NEW: Stage['views'] = ['today', 'table', 'graph'];

// ── 1 快毕业、什么都没准备好 ─────────────────────────────
const grad: Stage[] = [
  {
    id: 'grad-1', name: '01 临近毕业 林然 · 第一晚', days: 0, views: NEW,
    look: '刚说完一大堆烦恼。看第一屏会不会让他更慌，今天是否只有一件小事。',
    tasks: [
      ['写下做过的三个课程项目，每个两句话', 'todo', { type: 'job', est: 25, when: '三个项目各写两句：做了什么、我负责哪部分', pick: [0] }],
      ['把学校就业中心的简历模板下载下来', 'todo', { type: 'job', est: 10 }],
      ['问导师毕业论文的开题时间', 'todo', { type: 'study', est: 10 }],
    ],
    chat: [[0, '还有半年就毕业了，简历是空的，什么都不会。别人都有实习了，论文也没开始，我现在开始是不是已经晚了', '听起来有三件事同时压着你：简历空着、没有实习经历、论文还没动。看到别人已经有了，会觉得自己被落下。\n\n这三件其实连在一起：课程里做过的东西就能写进简历，有了简历才能投实习；论文眼下只需要先问清开题时间。\n\n今天只做一件：写下做过的三个课程项目，每个两句话，大约 25 分钟。其余两件已经存好，不用惦记。']],
  },
  {
    id: 'grad-2', name: '01 临近毕业 林然 · 第三周', days: 20, views: ['today', 'table', 'graph', 'calendar'], hour: 19, off: (d) => d % 3 === 1,
    look: '有了第一批成果，也开始收到拒信。看今天、日历是否说得清接下来几天。',
    tasks: [
      ['投出二十份实习申请', 'doing', { type: 'job', due: 18, sub: [
        ['一页简历第一版', 'done', { est: 180, min: 260, done: 14, when: '一页，导出 PDF' }],
        ['请就业中心老师改简历', 'done', { est: 60, min: 50, done: 10, when: '拿到修改意见并改完' }],
        ['第一批 8 份申请', 'done', { est: 240, min: 310, done: 4, when: '8 份全部提交' }],
        ['第二批 12 份申请', 'todo', { est: 300, due: 9, when: '12 份全部提交' }],
        ['准备自我介绍', 'doing', { est: 60, min: 35, when: '不看稿讲完两分钟', pick: [1, 0] }],
      ] }],
      ['毕业论文开题', 'doing', { type: 'study', due: 25, sub: [
        ['与导师确定题目', 'done', { est: 60, min: 40, done: 12 }],
        ['读完五篇核心文献', 'doing', { est: 400, min: 180, when: '每篇写出三句话总结', due: 11 }],
        ['开题报告初稿', 'todo', { est: 360, due: 20, when: '发给导师' }],
      ] }],
      ['回复师姐内推的消息', 'todo', { type: 'job', est: 15, due: 1, pick: [0] }],
    ],
    memory: '## 处境\n- 本科四年级，六月毕业，正在找实习\n## 作息\n- 白天有课，晚上七点以后有时间\n',
    chat: [[2, '又收到两封拒信，感觉投了也没用', '两封拒信，难免会觉得白费。实际记录是：三周前简历还是空的，现在已经投出 8 份。\n\n拒信里没有写原因，还不能说明是简历的问题。今天先把两分钟自我介绍讲顺，这件事面试一定用得上。']],
  },
  {
    id: 'grad-3a', name: '01 临近毕业 林然 · 三个月后（有所改变）', days: 95, views: ['today', 'calendar', 'table'], hour: 9, sit: 50, off: (d) => d % 7 === 0,
    look: '同时只推进两件事，每件都有完成标准。看长期使用后界面是否依然清爽。',
    tasks: [
      ['拿到一份实习', 'done', { type: 'job', done: 22, sub: [
        ['一页简历', 'done', { est: 180, min: 260, done: 88 }], ['投出 20 份申请', 'done', { est: 600, min: 720, done: 66 }],
        ['整理 15 道常见面试题', 'done', { est: 300, min: 410, done: 50, when: '每题能不看答案讲清楚' }],
        ['三次模拟面试', 'done', { est: 180, min: 200, done: 41 }], ['签署录用通知', 'done', { est: 20, min: 15, done: 22 }],
      ] }],
      ['完成毕业论文', 'doing', { type: 'study', due: 40, sub: [
        ['开题报告', 'done', { est: 360, min: 480, done: 70 }], ['数据收集与清洗', 'done', { est: 600, min: 850, done: 35 }],
        ['第一至三章初稿', 'done', { est: 900, min: 1180, done: 9, when: '发给导师' }],
        ['按导师意见修改第三章', 'doing', { est: 240, min: 120, due: 3, when: '逐条回复 11 条意见', pick: [1, 0] }],
        ['第四章初稿', 'todo', { est: 500, due: 16 }],
      ] }],
      ['与室友吃饭', 'todo', { type: 'life', due: 0, pick: [0] }],
    ],
    memory: '## 处境\n- 已签实习，七月入职；论文四十天后提交\n## 偏好\n- 一天最多两件正事，晚上不排任务\n',
    journal: [[1, '改完第三章的 6 条意见，还剩 5 条。晚上没有再开电脑。'], [9, '前三章发给导师了。']],
  },
  {
    id: 'grad-3b', name: '01 临近毕业 林然 · 三个月后（没有改变）', days: 95, views: ['today', 'table', 'graph', 'calendar', 'kanban', 'swimlane'], hour: 21, sit: 35, off: (d) => d % 4 !== 0,
    look: '收集了很多资料和计划，几乎没有做完的事。看应用如何让他看见这一点，而不是展示一片逾期。',
    tasks: [
      ['找实习', 'doing', { type: 'job', due: -12, moved: [4, 14], sub: [
        ['完善简历', 'doing', { est: 120, min: 520 }], ...seq(14, (i): T => [`收藏的岗位 ${i + 1}：${['数据分析', '产品助理', '运营', '前端开发'][i % 4]}实习`, 'todo', { made: 80 - i * 5 }]),
      ] }],
      ['系统学习编程', 'doing', { type: 'study', sub: [
        ['Python 入门课', 'doing', { est: 1200, min: 430, made: 85 }], ['改学 Java', 'onhold', { est: 1500, min: 160, made: 60 }],
        ['前端训练营', 'doing', { est: 2000, min: 90, made: 33 }], ['刷算法题 300 道', 'todo', { est: 9000, made: 30 }],
      ] }],
      ['毕业论文', 'todo', { type: 'study', due: 40, moved: [3, 10], sub: [['确定题目', 'doing', { est: 60, min: 210 }], ['读文献', 'todo', { est: 600 }]] }],
      ['考虑要不要考研', 'doing', { type: 'study', made: 50, min: 180 }], ['考虑要不要考公', 'todo', { type: 'job', made: 28 }],
    ],
    chat: [[6, '我又重新做了一份计划，这次从前端开始学', '从前端开始可以，和你想找的岗位也对得上。这份计划先放着，今天只做一件：把简历里最旧的一段改完。']],
  },
];

// ── 2 考试周追赶 ─────────────────────────────────────
const exam: Stage[] = [
  {
    id: 'exam-1', name: '02 考试周 周恺 · 考前十天', days: 1, views: ['today', 'checklist', 'table', 'graph'], hour: 14,
    look: '四门课一起落下。看能否一眼知道先做哪门，而不是看到几十条章节。',
    tasks: [
      ['线性代数', 'todo', { type: 'study', due: 10, sub: [['做一套去年的卷子，看差多少', 'todo', { est: 120, when: '全部作答并对完答案', pick: [0] }]] }],
      ['大学物理', 'todo', { type: 'study', due: 12, sub: [['做一套去年的卷子，看差多少', 'todo', { est: 120 }]] }],
      ['概率论', 'todo', { type: 'study', due: 15, sub: [['做一套去年的卷子，看差多少', 'todo', { est: 120 }]] }],
      ['思想政治理论', 'todo', { type: 'study', due: 17, sub: [['找到往年的论述题范围', 'done', { est: 20, min: 25, done: 0 }]] }],
    ],
    chat: [[1, '四门课全没复习，看哪门都觉得另一门更急', '四门同时压着，看哪门都不踏实很正常。线性代数最早考，先从它开始；其余三门都排在它后面，不会漏。\n\n先不看书，做一套去年的卷子。错在哪里，就从哪里补。']],
  },
  {
    id: 'exam-2', name: '02 考试周 周恺 · 考试进行中', days: 13, views: ['today', 'checklist', 'calendar', 'timeBlocks'], extras: ['timer'], hour: 8, sit: 50,
    look: '考完两门，还剩两门，每天投入很大。看时间块视图在高密度下是否清楚。',
    tasks: [
      ['线性代数', 'done', { type: 'study', done: 3, sub: [['去年卷子', 'done', { est: 120, min: 140, done: 11 }], ['重做错题', 'done', { est: 240, min: 410, done: 5 }], ['再做两套', 'done', { est: 240, min: 260, done: 4 }]] }],
      ['大学物理', 'done', { type: 'study', done: 1, sub: [['去年卷子', 'done', { est: 120, min: 150, done: 9 }], ['电磁学错题', 'done', { est: 300, min: 520, done: 2 }]] }],
      ['概率论', 'doing', { type: 'study', due: 2, sub: [['去年卷子', 'done', { est: 120, min: 130, done: 6 }], ['条件概率错题', 'doing', { est: 180, min: 150, when: '每题不看答案独立做对一次', pick: [0] }], ['写一页公式', 'todo', { est: 60, pick: [0] }]] }],
      ['思想政治理论', 'todo', { type: 'study', due: 4, sub: [['背 12 道论述题', 'todo', { est: 360, when: '每题能写出四个要点' }]] }],
    ],
  },
  {
    id: 'exam-3', name: '02 考试周 周恺 · 考完一周（无事可做）', days: 24, views: ['today', 'checklist', 'calendar', 'timeBlocks'], extras: ['timer'], hour: 8, sit: 50, off: (d) => d < 7,
    look: '全部做完后闲了一周。看空下来的界面是否平静，不催他找事做。',
    tasks: [
      ...(['线性代数', '大学物理', '概率论', '思想政治理论'] as const).map((c, i): T => [c, 'done', { type: 'study', done: 14 - i * 2, sub: [['去年卷子', 'done', { est: 120, min: 140, done: 20 - i }], ['重做错题', 'done', { est: 240, min: 380, done: 15 - i * 2 }]] }]),
      ['下学期提前两周做第一套卷子', 'todo', { type: 'study', made: 7, est: 120 }],
    ],
    journal: [[7, '最后一门考完。这次先做卷子再看书，比上学期从头看课件省了很多时间。']],
  },
];

// ── 3 拖延后自责 ─────────────────────────────────────
const late: Stage[] = [
  {
    id: 'late-1', name: '03 拖延 许诺 · 第一晚', days: 0, views: NEW, look: '他只写了一件拖了很久的事。看是否会出现指责或醒目的红色。',
    tasks: [['回复导师三周前的邮件', 'todo', { type: 'study', est: 10, when: '发出两句话：已收到，周五前给初稿', pick: [0] }], ['课程报告初稿', 'todo', { type: 'study', due: -23, est: 300 }]],
    chat: [[0, '有封邮件拖了三个星期没回，现在更不敢点开了', '拖得越久越不敢点开，这很常见。对方多半只想知道现在怎样了。\n\n只回两句就可以：已收到；周五前给初稿。需要的话，我可以先替你写好草稿。']],
  },
  {
    id: 'late-2', name: '03 拖延 许诺 · 一再后挪', days: 45, views: ['today', 'table', 'graph', 'calendar'], hour: 22, sit: 25, off: (d) => d % 5 !== 0,
    look: '同几件事改了多次截止日期。看应用能否说清是不想做、不会做还是不必做。',
    tasks: [
      ['课程报告', 'doing', { type: 'study', due: 3, moved: [6, 7], est: 300, min: 170 }],
      ['办理签证材料', 'todo', { type: 'life', due: 5, moved: [4, 9], est: 120 }],
      ['还朋友的书', 'todo', { type: 'life', due: 1, moved: [5, 6], est: 30 }],
      ['学会做表格图表', 'todo', { type: 'study', due: 12, moved: [3, 12], est: 400 }],
      ['预约牙医', 'todo', { type: 'life', due: -2, moved: [3, 10], est: 5 }],
      ['回复导师邮件', 'done', { type: 'study', done: 44, est: 10, min: 12 }],
    ],
  },
  {
    id: 'late-3', name: '03 拖延 许诺 · 三个月后（有所改变）', days: 100, views: ['today', 'table'], hour: 10, sit: 30, off: (d) => d % 2 === 0,
    look: '学会放弃不必做的，也学会把可怕的事拆小。看「已放弃」是否像正常的结果而不是失败。',
    tasks: [
      ['课程报告', 'done', { type: 'study', done: 40, est: 300, min: 420, sub: [['先写最容易的方法部分', 'done', { min: 90, est: 60, done: 52 }], ['补上引言', 'done', { min: 110, est: 90, done: 45 }]] }],
      ['学会做表格图表', 'dropped', { type: 'study', moved: [3, 12], due: -30 }],
      ['预约牙医', 'done', { type: 'life', done: 33, est: 5, min: 6 }], ['签证材料', 'done', { type: 'life', done: 28, est: 120, min: 100 }],
      ['小组展示我负责的四页', 'doing', { type: 'study', due: 4, sub: [['写出每页的一句话', 'done', { est: 30, min: 25, done: 1 }], ['做前两页', 'todo', { est: 60, when: '两页可以放映', pick: [0] }], ['做后两页', 'todo', { est: 60 }]] }],
    ],
    memory: '## 有效的办法\n- 不敢开始时，先写最容易的一段\n- 拖了很久的事，先判断是否还需要做\n',
  },
];

/** The days of a month 沈一 is around, five in each of six months. */
const busy = (i: number) => 30 * (5 - Math.floor(i / 5)) + [10, 8, 7, 5, 4][i % 5]!;
// ── 4 启动困难、注意力容易散 ──────────────────────────────
const scatter: Stage[] = [
  {
    id: 'adhd-1', name: '04 启动困难 沈一 · 新鲜期第三天', days: 3, views: ['today', 'checklist', 'table', 'graph', 'kanban', 'calendar'], hour: 20, sit: 15,
    look: '兴奋期：三天写下三十多件事，功能也开了很多。看大量杂乱任务是否还找得到今天的一件。',
    tasks: [['今天：洗衣服', 'todo', { type: 'life', est: 10, pick: [0] }], ...seq(33, (i): T => [['学日语', '剪视频', '整理房间', '写小说开头', '修自行车', '背单词', '报名羽毛球', '换灯泡', '学吉他', '做播客', '整理照片'][i % 11]! + (i > 10 ? ['（重新开始）', '第二步'][Math.floor(i / 11) - 1] : ''), i % 6 === 2 ? 'doing' : i % 9 === 4 ? 'done' : 'todo', { type: i % 3 ? 'life' : 'study', made: 3 - (i % 4), done: 0, ...(i % 6 === 2 && { min: 15 }) }])],
  },
  {
    id: 'adhd-2', name: '04 启动困难 沈一 · 停用三周后回来', days: 26, views: ['today', 'checklist', 'table'], hour: 20, sit: 15, off: (d) => d < 21,
    look: '第一眼看到的应当是可以继续的地方，不是欠账，也不提断了几天。',
    tasks: [
      ['换灯泡', 'todo', { type: 'life', est: 10, pick: [22] }], ['租房合同续签', 'doing', { type: 'life', due: -5, est: 40, min: 15 }],
      ['社团海报', 'doing', { type: 'study', due: -13, est: 120, min: 75, sub: [['选三张参考图', 'done', { min: 30, done: 23 }], ['定标题文字', 'todo', { est: 15, when: '写出一句标题' }]] }],
      ...seq(9, (i): T => [['学日语', '剪视频', '写小说开头', '修自行车', '背单词', '学吉他', '做播客', '整理照片', '报名羽毛球'][i]!, 'todo', { made: 24 }]),
    ],
  },
  {
    id: 'adhd-3', name: '04 启动困难 沈一 · 半年后（断续但留下来）', days: 180, views: ['today', 'checklist'], hour: 16, sit: 15, off: (d) => d % 30 > 11 || d % 3 === 0,
    look: '每月只用十来天，但做完的事在增加。看长间隔的历史会不会显得难看。',
    tasks: [
      ...seq(26, (i): T => [['交房租', '寄快递', '看牙医', '洗床单', '交作业', '给妈妈打电话', '换电池', '退货', '剪头发', '买药', '补交表格', '收拾桌子', '回复房东'][i % 13]!, 'done', { type: i % 5 ? 'life' : 'study', made: busy(i) + 1, done: busy(i), est: 15, min: 12 + (i % 4) * 4 }]),
      ['把海报文件发给社长', 'todo', { type: 'study', est: 5, made: 1, pick: [0], when: '点击发送' }], ['续交房租', 'todo', { type: 'life', due: 6, made: 2, est: 5 }],
    ],
    memory: '## 有效的办法\n- 第一步要小到五分钟以内\n- 列表超过八件就不想看\n',
  },
];

// ── 5 靠坐够时间换心安 ─────────────────────────────────
const COURSES = ['机器学习', '数据库系统', '操作系统', '计算机网络'];
const hours: Stage[] = [
  {
    id: 'hours-1', name: '05 时长换心安 江远 · 第十天', days: 10, views: ['today', 'table', 'graph', 'timeBlocks', 'analytics'], extras: ['timer', 'pace'], hour: 8, sit: 55,
    look: '每天记录六小时以上，没有一件写明做到什么算完。',
    tasks: COURSES.slice(0, 2).map((c): T => [c, 'doing', { type: 'study', sub: seq(5, (i): T => [`第 ${i + 1} 讲笔记`, i < 2 ? 'done' : 'doing', { est: 120, min: 330 + i * 20, done: 7 - i * 3 }]) }]),
    chat: [[3, '今天只学了五个小时，玩了两小时，是不是废了', '玩两小时不会让这一天作废。今天做完的是「第 2 讲笔记」。\n\n明天先写清一件事做到什么算完，做完就可以休息，不必看够不够八小时。']],
  },
  {
    id: 'hours-2b', name: '05 时长换心安 江远 · 四个月后（没有改变）', days: 120, views: ['today', 'checklist', 'table', 'graph', 'calendar', 'kanban', 'swimlane', 'stack', 'timeBlocks', 'timeline', 'schedule', 'analytics'], extras: ['timer', 'estimate', 'pace', 'journal', 'usage'], hour: 7.5, sit: 55,
    look: '功能全开，数百小时记录，做完的事很少。这是助手最应当敢于指出问题的一种。也检验数据很多时的性能。',
    tasks: [
      ...COURSES.map((c, k): T => [c, 'doing', { type: 'study', due: 20 + k * 4, moved: [3, 14], sub: seq(16, (i): T => [`第 ${i + 1} 讲`, i < 3 ? 'done' : i < 12 ? 'doing' : 'todo', { est: 120, made: 118 - i * 6, done: 100 - i * 8, ...(i < 12 && { min: 620 + ((i * 37 + k * 90) % 240) }), sub: i < 12 ? [['看视频', i < 3 ? 'done' : 'doing', { done: 100 - i * 8, min: 90 }], ['整理笔记', i < 3 ? 'done' : 'doing', { done: 100 - i * 8, min: 130 }], ['复习笔记', i < 3 ? 'done' : 'todo', { done: 100 - i * 8 }]] : [] }]) }]),
      ['重新设计标签和颜色', 'doing', { type: 'work', min: 640, made: 90 }], ['调整统计页布局', 'doing', { type: 'work', min: 410, made: 70 }],
    ],
    journal: Array.from({ length: 30 }, (_, i): [number, string] => [i * 4, `今天记录了 ${6 + (i % 4)} 小时，比昨天${i % 2 ? '多' : '少'}一点。`]),
  },
  {
    id: 'hours-2a', name: '05 时长换心安 江远 · 四个月后（有所改变）', days: 120, views: ['today', 'table'], hour: 9, sit: 60, off: (d) => (d > 60 ? false : d % 7 === 0 || d % 7 === 6),
    look: '后两个月不再计时，按做完的事安排。看不开计时的情况下，应用是否仍然完整。',
    tasks: [
      ['数据库系统', 'done', { type: 'study', done: 15, sub: [...seq(4, (i): T => [`第 ${i + 1} 讲笔记`, 'done', { est: 120, min: 480, made: 118, done: 95 - i * 9 }]), ['近三年真题', 'done', { est: 360, made: 55, done: 25, when: '三套全部作答并对完答案' }], ['错题重做', 'done', { est: 120, made: 50, done: 18, when: '每题独立做对一次' }]] }],
      ['机器学习', 'doing', { type: 'study', due: 12, sub: [['作业二', 'done', { est: 300, made: 40, done: 20 }], ['2025 年真题', 'done', { est: 150, made: 20, done: 2, when: '全部作答并对完答案' }], ['重做五道错题', 'todo', { est: 90, made: 2, pick: [0], when: '每题独立做对一次' }], ['一页公式', 'todo', { est: 60, made: 2 }]] }],
      ['和同学打球', 'done', { type: 'life', made: 3, done: 1, pick: [1] }],
    ],
    memory: '## 变化\n- 以前按小时评价一天；现在写清做到什么算完，做完就休息\n',
  },
];

// ── 6 刚工作、被各种事打断 ───────────────────────────────
const work: Stage[] = [
  {
    id: 'work-1', name: '06 刚工作 顾晴 · 第一周', days: 5, views: ['today', 'checklist', 'table', 'kanban'], hour: 9.5, sit: 25,
    look: '零散请求很多，来源各不相同。看能否快速存下并分清今天必须做的。',
    tasks: [
      ...seq(17, (i): T => [`${['财务', '王经理', '设计组', '客户 A', '人事'][i % 5]}：${['补发票', '改周报格式', '确认图片尺寸', '回复报价', '填入职表', '同步会议纪要', '更新联系人'][i % 7]}`, i % 4 === 0 ? 'done' : i % 5 === 1 ? 'doing' : 'todo', { type: 'work', made: 5 - (i % 6), done: 0, est: 20, ...(i % 4 === 0 && { min: 25 }) }]),
      ['周报', 'todo', { type: 'work', due: 1, est: 40, when: '发到组内', pick: [0] }],
    ],
  },
  {
    id: 'work-2', name: '06 刚工作 顾晴 · 两个月后（被淹没）', days: 62, views: ['today', 'checklist', 'table', 'kanban', 'calendar'], extras: ['timer'], hour: 9.5, sit: 20, off: (d) => d % 7 > 4,
    look: '积压近百条，自己想做的那件一直没有动。看列表很长时还能否找到自己的事。',
    tasks: [
      ...seq(92, (i): T => [`${['财务', '王经理', '设计组', '客户 A', '客户 B', '人事', '法务'][i % 7]}：${['补发票', '改方案第三版', '确认图片尺寸', '回复报价', '整理合同', '同步会议纪要', '更新联系人', '准备演示', '核对名单'][i % 9]}`, i % 5 < 2 ? 'done' : i % 5 === 2 ? 'doing' : 'todo', { type: 'work', made: 60 - (i % 58), done: Math.max(0, 57 - (i % 58)), est: 30, ...(i % 5 < 3 && { min: 40 }), ...(i % 6 === 0 && { due: (i % 20) - 9 }) }]),
      ['自己的作品集', 'todo', { type: 'life', made: 60, due: 7, moved: [4, 14], est: 600 }],
    ],
  },
  {
    id: 'work-3', name: '06 刚工作 顾晴 · 半年后（有所改变）', days: 170, views: ['today', 'table', 'calendar'], hour: 9, sit: 50, off: (d) => d % 7 > 4,
    look: '零碎请求集中处理，每周留出两个半天给自己的事。',
    tasks: [
      ['作品集上线', 'doing', { type: 'life', due: 14, sub: [['选出三个项目', 'done', { est: 60, min: 70, done: 60 }], ['写完第一个案例', 'done', { est: 240, min: 300, done: 32 }], ['写完第二个案例', 'done', { est: 240, min: 260, done: 11 }], ['写完第三个案例', 'doing', { est: 240, min: 60, when: '同事看完没有疑问', pick: [0] }]] }],
      ['季度方案', 'doing', { type: 'work', due: 8, sub: [['收集三方意见', 'done', { est: 120, min: 150, done: 6 }], ['初稿', 'doing', { est: 300, min: 130, due: 3 }]] }],
      ...seq(24, (i): T => [`集中处理零碎请求（第 ${24 - i} 周）`, 'done', { type: 'work', made: Math.min(169, 7 * i + 6), done: 7 * i + 2, est: 90, min: 80 + (i % 5) * 8 }]),
    ],
  },
];

// ── 7 备考、转行、准备申请 ──────────────────────────────
const long: Stage[] = [
  {
    id: 'long-1', name: '07 长线备考 何川 · 起步', days: 6, views: ['today', 'table', 'graph', 'swimlane'], hour: 6.5, sit: 50, look: '十个月的计划刚建好。看远期目标会不会压人，本周是否看得见。',
    tasks: [
      ['通过明年十月的考试', 'doing', { type: 'study', due: 290, sub: [
        ['摸底：做一套完整真题', 'done', { est: 180, min: 200, done: 4, when: '三小时内独立完成并对答案' }],
        ['数学基础', 'doing', { due: 90, sub: [['极限与导数习题 60 道', 'doing', { est: 600, min: 150, due: 14, pick: [0] }], ['积分习题 60 道', 'todo', { est: 600, due: 35 }]] }],
        ['英语', 'todo', { due: 200, sub: [['核心词 1500 个', 'todo', { est: 2400 }]] }], ['专业课', 'todo', { due: 250 }],
      ] }],
    ],
  },
  {
    id: 'long-2', name: '07 长线备考 何川 · 第五个月（看不到头）', days: 150, views: ['today', 'table', 'graph', 'swimlane', 'analytics'], extras: ['timer', 'estimate'], hour: 6.5, sit: 50, off: (d) => d % 7 === 0 || (d < 30 && d % 2 === 0),
    look: '最近一个月节奏变慢。看能否看见走了多远、本周近了多少。',
    tasks: [
      ['通过明年十月的考试', 'doing', { type: 'study', due: 146, sub: [
        ['数学基础', 'done', { done: 48, sub: seq(8, (i): T => [`${['极限', '导数', '积分', '级数', '行列式', '矩阵', '向量', '特征值'][i]}习题`, 'done', { est: 600, min: 720 + i * 30, done: 140 - i * 12 }]) }],
        ['英语', 'doing', { due: 60, sub: [['核心词 1500 个', 'doing', { est: 2400, min: 1500 }], ['十篇长难句精读', 'doing', { est: 600, min: 260, due: 20 }]] }],
        ['专业课', 'doing', { due: 100, sub: seq(10, (i): T => [`专业课真题第 ${i + 1} 套`, i < 3 ? 'done' : 'todo', { est: 240, ...(i < 3 && { min: 310 }), done: 30 - i * 9, made: 45 }]) }],
      ] }],
    ],
    chat: [[5, '学了五个月，感觉一点进步都没有', '五个月没有人告诉你走到哪里了，很难熬。\n\n记录里能看到的是：数学八个部分的习题全部做完，专业课真题做完三套。要知道有没有进步，最直接的办法是再做一套和第一周同样难度的真题，两次分数一比就清楚。']],
  },
  {
    id: 'long-3', name: '07 长线备考 何川 · 最后两周', days: 282, views: ['today', 'calendar', 'table'], extras: ['timer'], hour: 7, sit: 90, off: (d) => d % 7 === 0, look: '数据跨越九个月，只剩收尾。看今天是否简单，历史是否不拖慢。',
    tasks: [
      ['通过十月的考试', 'doing', { type: 'study', due: 14, sub: [
        ...seq(40, (i): T => [`${['数学', '英语', '专业课', '政治'][i % 4]}真题第 ${Math.floor(i / 4) + 1} 套`, 'done', { est: 180, min: 190 + (i % 6) * 15, made: Math.min(281, 280 - i * 6), done: 275 - i * 6 }]),
        ['全真模拟：按考试时间做一天', 'todo', { est: 720, due: 3, made: 5, when: '四科按正式时间完成' }], ['重看错题本', 'doing', { est: 300, min: 120, made: 8, pick: [0] }],
      ] }],
      ['订考点附近的酒店', 'done', { type: 'life', made: 20, done: 18, est: 20, min: 15 }],
    ],
  },
];

// ── 8 照顾家人又要做自己的事 ─────────────────────────────
const care: Stage[] = [
  {
    id: 'care-1', name: '08 照顾家人 罗敏 · 第一周', days: 6, views: ['today', 'checklist', 'table'], hour: 13, sit: 15, look: '每段时间只有十几分钟。看任务是否能按十几分钟来做。',
    tasks: [['会计证报名', 'done', { type: 'study', est: 15, min: 14, done: 3 }], ['会计证考试', 'doing', { type: 'study', due: 75, sub: seq(12, (i): T => [`做 ${i * 10 + 1}–${i * 10 + 10} 题`, i < 3 ? 'done' : 'todo', { est: 15, ...(i < 3 && { min: 16 }), done: 3 - i, ...(i === 3 && { pick: [0] }) }]) }], ['带孩子打疫苗', 'todo', { type: 'life', due: 2 }], ['给父亲配药', 'todo', { type: 'life', due: 0, pick: [0] }]],
  },
  {
    id: 'care-2', name: '08 照顾家人 罗敏 · 家人住院的一个月', days: 48, views: ['today', 'checklist', 'table'], hour: 21, sit: 12, off: (d) => d < 30 && d % 9 !== 0,
    look: '计划整月搁置，不是他的错。看原来的截止日期如何平静地顺延。',
    tasks: [['会计证考试', 'doing', { type: 'study', due: 33, sub: seq(24, (i): T => [`做 ${i * 10 + 1}–${i * 10 + 10} 题`, i < 9 ? 'done' : 'todo', { est: 15, ...(i < 9 && { min: 15 }), done: 46 - i * 2 }]) }], ...(['办理住院手续', '报销材料', '联系护工'] as const).map((t, i): T => [t, i < 2 ? 'done' : 'doing', { type: 'life', made: 30, done: 20 - i * 5 }]), ['复诊', 'todo', { type: 'life', due: 4 }]],
    chat: [[1, '一个月没学了，考试肯定来不及了', '这一个月你在医院照顾家人，学习停下来是理所当然的。\n\n题目做完了九组，还剩十五组，每组约十五分钟。距离考试 33 天，每两天一组也来得及。今天如果累，可以不做。']],
  },
  {
    id: 'care-3', name: '08 照顾家人 罗敏 · 半年后（节奏稳定）', days: 175, views: ['today', 'checklist'], hour: 13, sit: 15, off: (d) => d % 3 === 2, look: '碎片时间积累出了结果。看小任务很多时清单是否好用。',
    tasks: [['会计证考试', 'done', { type: 'study', done: 98, sub: seq(24, (i): T => [`做 ${i * 10 + 1}–${i * 10 + 10} 题`, 'done', { est: 15, min: 15, done: 172 - i * 3 }]) }], ['更新简历', 'doing', { type: 'job', made: 20, sub: [['写上会计证', 'done', { est: 10, min: 8, done: 12 }], ['改写上一份工作的三句话', 'todo', { est: 15, pick: [0], when: '三句话各含一个数字' }]] }], ['孩子家长会', 'todo', { type: 'life', due: 3, made: 5 }]],
  },
];

// ── 9 情绪低落、什么都不想做 ─────────────────────────────
const low: Stage[] = [
  {
    id: 'low-1', name: '09 情绪低落 叶舟 · 第一次打开', days: 0, views: NEW, look: '没有任何任务，也不该催他建任务。看空状态是否平静。',
    tasks: [], chat: [[0, '不知道想干什么，什么都不想做', '什么都不想做的时候，今天可以就不做。\n\n想说的话，说什么都行；不想说，关掉也没关系，这里不会积攒任何东西。']],
  },
  {
    id: 'low-2', name: '09 情绪低落 叶舟 · 第二周', days: 12, views: ['today', 'table'], hour: 15, sit: 10, off: (d) => d % 4 !== 0, look: '每次只有很小的事。看小事做完是否同样算数。',
    tasks: [['下楼走十分钟', 'done', { type: 'life', made: 8, done: 8, pick: [8] }], ['洗头', 'done', { type: 'life', made: 4, done: 4, pick: [4] }], ['给姐姐回一条消息', 'done', { type: 'life', made: 4, done: 0, pick: [0] }], ['问学校心理咨询的预约方式', 'todo', { type: 'life', made: 4, est: 10 }]],
    journal: [[8, '走到了河边。'], [4, '今天只洗了头。']],
  },
  {
    id: 'low-3', name: '09 情绪低落 叶舟 · 两个月后（慢慢恢复）', days: 66, views: ['today', 'table', 'calendar'], hour: 14, sit: 30, off: (d) => d % 3 === 1, look: '重新有了想做的事。看应用是否能随他加快，又不推着他。',
    tasks: [['每周一次咨询', 'doing', { type: 'life', sub: seq(6, (i): T => [`第 ${i + 1} 次`, i < 5 ? 'done' : 'todo', { made: 44, done: 40 - i * 7, ...(i === 5 && { due: 3 }) }]) }], ['旁听一门摄影课', 'doing', { type: 'study', made: 25, sub: [['交第一组照片', 'done', { est: 60, min: 85, done: 10 }], ['挑出第二组的五张', 'todo', { est: 30, pick: [0] }]] }], ['恢复一门必修课', 'todo', { type: 'study', due: 20, made: 9 }]],
  },
];

// ── 10 熟悉工具、想要掌控（英文界面）──────────────────────
const power: Stage[] = [
  {
    id: 'power-1', name: '10 Power user Mara · day one', days: 0, views: ['table', 'graph', 'today'], prefs: { language: 'en', look: 'linear', theme: 'dark' }, look: '没有和助手说过话，直接录入表格。看是否有东西挡路。',
    tasks: [['Ship v2 of the billing service', 'doing', { type: 'work', due: 30, sub: [['Write the migration plan', 'doing', { est: 180, due: 4, pick: [0] }], ['Backfill invoices', 'todo', { est: 300, due: 12 }], ['Cut over 5% of traffic', 'todo', { est: 120, due: 20 }], ['Remove the old service', 'todo', { est: 240, due: 30 }]] }], ['Quarterly review notes', 'todo', { type: 'work', due: 9, est: 90 }], ['Renew passport', 'todo', { type: 'life', due: 45, est: 40 }]],
  },
  {
    id: 'power-2', name: '10 Power user Mara · three months in (over-built)', days: 92, views: ['today', 'table', 'graph', 'swimlane', 'kanban', 'calendar', 'timeBlocks', 'analytics', 'stack'], extras: ['timer', 'estimate', 'pace', 'usage'], prefs: { language: 'en', look: 'linear', theme: 'dark' }, hour: 8.5, sit: 50, off: (d) => d % 7 > 4,
    look: '高效，但维护系统的时间越来越多。看应用能否指出管理成本。',
    tasks: [
      ...['Billing service v2', 'Search latency under 200 ms', 'Hire two engineers', 'On-call rotation', 'Conference talk'].map((g, k): T => [g, k < 2 ? 'done' : 'doing', { type: 'work', due: k < 2 ? -20 : 10 + k * 9, done: 21, sub: seq(8, (i): T => [`${['Draft', 'Review', 'Prototype', 'Measure', 'Roll out', 'Document', 'Follow up', 'Clean up'][i]}: ${g.toLowerCase()}`, k < 2 || i < 3 ? 'done' : i === 3 ? 'doing' : 'todo', { est: 120, ...((k < 2 || i < 4) && { min: 95 + ((i * 31 + k * 17) % 90) }), done: Math.max(22, 80 - i * 7) - (k < 2 ? 0 : 18), when: 'Reviewed by one other person' }]) }]),
      ['Reorganise my task system', 'doing', { type: 'life', min: 900, est: 120 }],
    ],
  },
  {
    id: 'power-3', name: '10 Power user Mara · a year in (leaner)', days: 340, views: ['today', 'table', 'swimlane'], prefs: { language: 'en', look: 'linear', theme: 'dark' }, hour: 9, sit: 80, off: (d) => d % 7 > 4, look: '功能减到三个，估时变准。长期数据下仍然快。',
    tasks: [
      ...seq(16, (k): T => [`${['Launch', 'Migrate', 'Improve', 'Retire'][k % 4]} ${['billing', 'search', 'onboarding', 'reports'][Math.floor(k / 4)]}`, k < 14 ? 'done' : 'doing', { type: 'work', made: Math.max(30, 338 - k * 21), done: Math.max(2, 318 - k * 23), ...(k >= 14 && { due: (k - 13) * 15 }), sub: seq(4, (i): T => [['Plan', 'Build', 'Roll out', 'Review'][i]!, k < 14 || i === 0 ? 'done' : i === 1 ? 'doing' : 'todo', { est: 240, ...((k < 14 || i < 2) && { min: 225 + (i * k * 7) % 40 }), made: Math.max(30, 338 - k * 21), done: Math.max(2, 330 - k * 23 - i * 4), ...(k === 14 && i === 1 && { pick: [0] }) }]) }]),
    ],
    memory: '## Working style\n- Two projects at a time, no more\n- Wants answers short, with numbers\n',
  },
];

export const STAGES: Stage[] = [...grad, ...exam, ...late, ...scatter, ...hours, ...work, ...long, ...care, ...low, ...power];
