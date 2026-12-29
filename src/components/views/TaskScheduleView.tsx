import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  addDays,
  format,
  isSameDay,
  subDays,
  type Locale,
} from 'date-fns';
import {
  AlignLeft,
  CalendarDays,
  CalendarRange,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Crosshair,
  GripVertical,
  ListTodo,
  Mic,
  MicOff,
  Palette,
  Plus,
  RotateCcw,
  Rows3,
  Settings2,
  Trash2,
} from 'lucide-react';
import clsx from 'clsx';
import type { Task, TimeBlock, ScheduleLog, ScheduleLogPatch } from '@/types/domain';
import type { SchedulePrefs } from '@/types/prefs';
import { rollupSum, type TaskTreeIndex } from '@/lib/taskTree';
import { windowGoalBreakdown } from '@/lib/sessions';
import {
  DEFAULT_SCHEDULE_SLOTS,
  MAX_WINDOW_DAYS,
  MIN_HOURLY_STEP,
  MIN_WINDOW_DAYS,
  MINUTES_PER_DAY,
  SCHEDULE_DAY_PRESETS,
  groupLogsByRow,
  hourlyRows,
  logLayoutOf,
  minutesToHHMM,
  normaliseHourlyRange,
  normaliseSlots,
  normaliseWindowDays,
  todayColumnIndex,
  windowContainsDay,
  windowStartFor,
  orderKeyForInsert,
  parseHHMM,
  rowAtMinute,
  rowWindowMs,
  scheduleRows,
  slotDurationMin,
  slotLabelOf,
  slotUtilisation,
  windowTrackedMs,
  writableRows,
  type ScheduleRow,
  type ScheduleSlot,
  type ScheduleSlotKind,
} from '@/lib/schedule';
import { useAppPrefs } from '@/hooks/useAppPrefs';
import { useNow } from '@/hooks/useNow';
import { useTaskTypes } from '@/hooks/useTaskTypes';
import { useTaskStatuses } from '@/hooks/useTaskStatuses';
import { useScheduleLogs } from '@/hooks/useScheduleLogs';
import { speechErrorText, useSpeechRecognition } from '@/hooks/useSpeechRecognition';
import { useDateFmt, useT } from '@/lib/i18n';
import { blockProgressBackground, intensityRangeOf } from '@/lib/colorScheme';
import { formatDurationMs } from '@/lib/duration';
import { Tooltip } from '../ui/Tooltip';
import { Modal } from '../ui/Modal';
import { Select } from '../ui/Select';
import { SessionTree } from '../ui/SessionTree';
import { ColorSchemePalette } from '../ui/ColorSchemePalette';
import { useConfirm } from '../ui/ConfirmProvider';
import { tip } from '@/components/ui/tip';
import { DropPanel } from '@/components/ui/DropPanel';
import { cursor } from '@/lib/cursors';
import { ICON } from '@/lib/iconSize';

/**
 * 课表视图 —— 一张自己的作息表，格子里用自然语言写「这一节我干了什么」。
 *
 * 公理在 `docs/relation-graph.md` 第八部分（K0–K8）。动这个视图前先读那节，以及
 * 全视图铁律 V0–V3。三条最容易被漏掉的：
 *
 *   - **K1 记录是用户写的，投入时间是机器记的，两者并排、互不推导。** 这一格里
 *     的时长永远来自 TimeBlock；用户写的那句话永远不被解析成数据。
 *   - **K2 一行也不下判定。** 这是写字的地方，不是打分的地方（三段格 B3 的
 *     合格线是事后判定，那是另一回事）。
 *   - **K3 尺度是预设 + 可填 + 可翻页**（1/3/4/7 是按钮，别的天数自己填），
 *     课表本身每一节都能改（V1/V2）。
 *   - **K8 每条记录是一个块**（Notion 那种）：新写的默认带勾选框，左边的抓手能
 *     把它拖到任何一天的任何一行、或在格子里排顺序——拿课表做短时计划。拖动走
 *     `mousedown` + window 监听（不走 HTML5 DnD：Tauri 在 Windows 上会拦掉它，
 *     这个文件也不许出现 `onPointerDown`，见 K5）。
 *
 * 数据来源分工：`useScheduleLogs`（用户写的字，Dexie `scheduleLogs`）、
 * `blocks` prop（机器记的投入，和别的视图同一份）、`AppPrefs.scheduleView`
 * （课表本身 + 两个阅读开关）。
 */

/** 节次名那一列的宽度。够装「第 3 节课（含眼保健操）」而不换行太狠。 */
const SLOT_COL_W = 132;
/** 一列日期的最小宽度——再窄就装不下一句话了（`MAX_WINDOW_DAYS` 的理由）。 */
const DAY_COL_MIN_W = 168;
/** 等高模式下一节的最小高度：够一行字 + 一个文本框。 */
const EVEN_ROW_MIN_H = 54;
/**
 * 小时模式下一行的最小高度：**一行字**（K7）。用户 2026-10-12：「我让你删掉
 * 60min 是为了减小行高！」——小时表是一天十几二十行的流水账，每行只写一句
 * 「这一小时干了什么」，按节次表那种「一行字 + 一个文本框」的 54px 撑就太松了。
 * = 格子上下内距 8px + 一行 11px 字的输入框 20px。
 */
const HOUR_ROW_MIN_H = 28;
/**
 * 空档行（课间）在等高模式下的高度。用户 2026-09-19：「课间休息的格子就像之前
 * 一样矮就行了，只要有个进度条即可，不要有文本框，我不在乎课间干了什么，只在乎
 * 我利用了多少时间。」所以它只装一条色块 + 右缘的时长，一行字都不收。
 */
const GAP_ROW_MIN_H = 20;

interface CellKey {
  dayMs: number;
  /** 行的 key（节次 id 或 `gap:<min>`）；`null` = 表外那一行。 */
  rowKey: string | null;
}

const cellKeyOf = (dayMs: number, rowKey: string | null) => `${dayMs}|${rowKey ?? '#off'}`;

/** 一格算好的东西：机器记的投入 + 用户写的记录 + 上色要用的两个颜色。 */
interface CellData {
  dayMs: number;
  rowKey: string | null;
  startMs: number;
  endMs: number;
  trackedMs: number;
  /** 这一格投入时间最多的那个任务的类型色/状态色 —— 只决定色相。 */
  typeColor?: string;
  statusColor?: string;
  /** 主导任务的**上卷**估时（V3.1：分量一律上卷）。`blockDepth: 'estimate'` 用。 */
  estimateMin: number;
  logs: ScheduleLog[];
}

export function TaskScheduleView({
  tasks,
  index,
  blocks,
  onSelect,
}: {
  tasks: Task[];
  /** 任务树 —— 卡片里把投入上卷到目标（和 session 卡同一套 `windowGoalBreakdown`）。 */
  index: TaskTreeIndex;
  /** 全部时间块，和表格/征程/统计共用的那一份。 */
  blocks: TimeBlock[];
  onSelect: (taskId: string) => void;
}) {
  const t = useT();
  const { fmt, locale } = useDateFmt();
  const { prefs, update: updateAppPrefs } = useAppPrefs();
  const view = prefs.scheduleView;
  const scheme = prefs.schedule;
  const slots = view.slots;
  const logsApi = useScheduleLogs();

  // 30 秒一跳，不是 1 秒：这个视图唯一活的东西是「现在在第几节」和正在跑的那
  // 段计时的时长。为了一个 30 分钟的格子每秒重渲染 119 个 cell 是纯浪费
  // （时间块视图 1 Hz 是因为它画的是秒级的条）。
  const now = useNow(30_000);

  // 窗口最左那一天：默认钉在本周的周首日，天数只往右伸缩（见 windowStartFor）。
  // 翻页后（窗口里已经没有今天）它就是用户自己翻到的位置，改天数也不动它。
  const [windowStart, setWindowStart] = useState<Date>(() =>
    windowStartFor(new Date(), normaliseWindowDays(view.windowDays), prefs.weekStartsOn, view.dayAlign),
  );
  const [editorOpen, setEditorOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const paletteRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!paletteOpen) return;
    const onDown = (e: PointerEvent) => {
      if (!paletteRef.current?.contains(e.target as Node)) setPaletteOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPaletteOpen(false);
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [paletteOpen]);

  const windowDays = normaliseWindowDays(view.windowDays);
  // 从最左那天往右排 windowDays 天，翻页整窗走。
  // 天数或周首日变了：窗口还停在「今天所在的这一段」就按新天数重新定位（左端回到
  // 周首日，今天保证可见）；已经翻到别处就原地不动、只往右伸缩。
  // 在渲染中调整（React 的「随 props 调整 state」写法），不用 effect：effect 会先
  // 用旧左端画一帧，再跳到新位置。
  //
  // 另外两种情况也重新定位：
  //   - 切换「按周排列 / 今天居中」：用户点的就是「围绕今天怎么排」，一律回到今天；
  //   - 过了零点（app 开着过夜）：窗口停在昨天那一段的，跟着今天走，
  //     否则「今天居中」第二天早上今天就不在中间了。
  const todayKey = new Date(now).toDateString();
  const [seenWindow, setSeenWindow] = useState({
    days: windowDays,
    weekStartsOn: prefs.weekStartsOn,
    align: view.dayAlign,
    todayKey,
  });
  if (
    seenWindow.days !== windowDays ||
    seenWindow.weekStartsOn !== prefs.weekStartsOn ||
    seenWindow.align !== view.dayAlign ||
    seenWindow.todayKey !== todayKey
  ) {
    const today = new Date(now);
    setSeenWindow({ days: windowDays, weekStartsOn: prefs.weekStartsOn, align: view.dayAlign, todayKey });
    const followToday =
      seenWindow.align !== view.dayAlign ||
      windowContainsDay(windowStart, seenWindow.days, new Date(seenWindow.todayKey));
    if (followToday) setWindowStart(windowStartFor(today, windowDays, prefs.weekStartsOn, view.dayAlign));
  }

  const days = useMemo(
    () => Array.from({ length: windowDays }, (_, i) => addDays(windowStart, i)),
    [windowStart, windowDays],
  );

  const windowStartMs = days[0]!.getTime();
  const windowEndMs = addDays(days[days.length - 1]!, 1).getTime();

  // 只留和当前窗口相交的块，后面每天每格都从这一小份里挑。
  const windowBlocks = useMemo(
    () =>
      blocks.filter((b) => b.startedAt < windowEndMs && (b.endedAt ?? now) > windowStartMs),
    [blocks, windowStartMs, windowEndMs, now],
  );

  const tasksById = useMemo(() => new Map(tasks.map((x) => [x.id, x] as const)), [tasks]);
  const { byId: typeById } = useTaskTypes();
  const { byId: statusById } = useTaskStatuses();

  // 上卷估时（自己 + 全部子孙），V3.1 全 app 一个口径。
  const estimateByTaskId = useMemo(() => {
    const own = new Map<string, number>();
    for (const tk of tasks) if (tk.estimateMinutes !== undefined) own.set(tk.id, tk.estimateMinutes);
    const m = new Map<string, number>();
    for (const tk of tasks) m.set(tk.id, rollupSum(tk.id, own, index));
    return m;
  }, [tasks, index]);

  // 视图画的是**行**，不是节次。课表模式：节次行 + 夹在它们中间的空档行
  // （K1.1）；小时模式：首尾相接的等长钟面行，没有课间（K7）。两种模式只是
  // 行从哪来不同，下面的归属/色块/明细卡全是同一套。
  const hourly = view.layout === 'hourly';
  const rows = useMemo(
    () => (hourly ? hourlyRows(view.hourly) : scheduleRows(slots)),
    [hourly, view.hourly, slots],
  );
  // 但**空档行不收字**（只回答"利用了多少"）：所以记录的归属只在可写的行之间
  // 分，落在课间时间里的记录归「表外」，一条都不丢（K4）。
  const noteRows = useMemo(() => writableRows(rows), [rows]);
  // 记录**只在写下它的那个模式里出现**（K7.1）：回顾的时候，一天有字的是哪种
  // 表，那天就是按哪种模式过的。另一个模式里的记录不是没了，只是不在这里。
  const layout = view.layout;
  const logsByDay = useMemo(() => {
    const m = new Map<number, ScheduleLog[]>();
    for (const [day, list] of logsApi.byDay) {
      const mine = list.filter((l) => logLayoutOf(l, slots, view.hourly) === layout);
      if (mine.length > 0) m.set(day, mine);
    }
    return m;
  }, [logsApi.byDay, slots, view.hourly, layout]);

  // 一趟算完所有格子：每天先筛出这一天的块，再按节次窗口切。
  const { cells, offGridDays, dayTotals, dayNoteCounts } = useMemo(() => {
    const cellMap = new Map<string, CellData>();
    const offGrid = new Set<number>();
    const totals = new Map<number, number>();
    const noteCounts = new Map<number, number>();
    for (const day of days) {
      const dayMs = day.getTime();
      // A calendar day ends at the next midnight — 23 or 25 h away on a DST switch.
      const dayEndMs = addDays(day, 1).getTime();
      const dayBlocks = windowBlocks.filter(
        (b) => b.startedAt < dayEndMs && (b.endedAt ?? now) > dayMs,
      );
      totals.set(dayMs, windowTrackedMs(dayBlocks, dayMs, dayEndMs, now));
      const dayLogs = logsByDay.get(dayMs) ?? [];
      noteCounts.set(dayMs, dayLogs.length);
      const byRow = groupLogsByRow(dayLogs, noteRows);
      if ((byRow.get(null)?.length ?? 0) > 0) offGrid.add(dayMs);

      for (const row of rows) {
        const { startMs, endMs } = rowWindowMs(dayMs, row);
        // 主导任务 = 这一格里投入最多的那个，只用来取色相。
        let trackedMs = 0;
        const perTask = new Map<string, number>();
        for (const b of dayBlocks) {
          const s = Math.max(startMs, b.startedAt);
          const e = Math.min(endMs, b.endedAt ?? now);
          if (e <= s) continue;
          trackedMs += e - s;
          perTask.set(b.taskId, (perTask.get(b.taskId) ?? 0) + (e - s));
        }
        let domTaskId: string | undefined;
        let domMs = -1;
        for (const [taskId, ms] of perTask) {
          if (ms > domMs) {
            domMs = ms;
            domTaskId = taskId;
          }
        }
        const domTask = domTaskId ? tasksById.get(domTaskId) : undefined;
        cellMap.set(cellKeyOf(dayMs, row.key), {
          dayMs,
          rowKey: row.key,
          startMs,
          endMs,
          trackedMs,
          typeColor: domTask ? typeById(domTask.type)?.color : undefined,
          statusColor: domTask ? statusById(domTask.status)?.color : undefined,
          estimateMin: domTask ? (estimateByTaskId.get(domTask.id) ?? 0) : 0,
          logs: byRow.get(row.key) ?? [],
        });
      }
      // 「表外」那一格：没有任何节次覆盖的记录。整天当窗口，不再算投入
      // （投入已经在表头那一行说过了）。
      cellMap.set(cellKeyOf(dayMs, null), {
        dayMs,
        rowKey: null,
        startMs: dayMs,
        endMs: dayEndMs,
        trackedMs: 0,
        estimateMin: 0,
        logs: byRow.get(null) ?? [],
      });
    }
    return { cells: cellMap, offGridDays: offGrid, dayTotals: totals, dayNoteCounts: noteCounts };
  }, [days, windowBlocks, now, logsByDay, rows, noteRows, tasksById, typeById, statusById, estimateByTaskId]);

  // 色深的动态区间：跨整个可见窗口取 min/max，所以同一个深浅在每一格含义相同。
  const intensityRange = useMemo(
    () =>
      intensityRangeOf(
        [...cells.values()]
          .filter((c) => c.trackedMs > 0)
          .map((c) => ({ elapsedMs: c.trackedMs, estimateMin: c.estimateMin })),
        scheme,
      ),
    [cells, scheme],
  );

  const showOffGrid = offGridDays.size > 0;
  const nowMin = useMemo(() => {
    const d = new Date(now);
    return d.getHours() * 60 + d.getMinutes();
  }, [now]);
  const currentRowKey = useMemo(() => rowAtMinute(rows, nowMin)?.key ?? null, [rows, nowMin]);

  // — 记录的写操作。cell 是 memo 的，所以这些必须稳定：依赖的是 hook 里那几个
  // 稳定的函数，而不是每次渲染都新建的 `logsApi` 对象。——————————————
  const { create: createLogRaw, update: updateLogRaw, remove: removeLogRaw } = logsApi;
  const createLog = useCallback(
    (
      key: CellKey,
      startMin: number,
      endMin: number,
      text: string,
      todo: boolean,
      checked: boolean,
    ) =>
      // 记下是在哪个模式写的，之后只在这个模式里显示（K7.1）。
      createLogRaw({
        day: key.dayMs,
        startMin,
        endMin,
        text,
        layout,
        todo,
        ...(todo && checked ? { checked: true } : {}),
      }).then(() => undefined),
    [createLogRaw, layout],
  );
  const updateLog = useCallback(
    (id: string, patch: ScheduleLogPatch) => updateLogRaw(id, patch),
    [updateLogRaw],
  );
  const removeLog = useCallback((id: string) => removeLogRaw(id), [removeLogRaw]);

  // — 拖块（K8）——————————————————————————————————————————————————————
  // 视图只在「开始拖 / 结束拖」时各渲染一次；拖动中每一帧的位置、落点、插入线
  // 都住在 `LogDragLayer` 自己的 state 里，不让一百多个格子跟着鼠标重渲染。
  const [drag, setDrag] = useState<DragSession | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const cellsRef = useRef(cells);
  cellsRef.current = cells;
  const startDrag = useCallback(
    (log: ScheduleLog, x: number, y: number) => setDrag({ log, x0: x, y0: y }),
    [],
  );
  const endDrag = useCallback(() => setDrag(null), []);
  const dropLog = useCallback(
    (log: ScheduleLog, target: DropTarget) => {
      const cell = cellsRef.current.get(cellKeyOf(target.dayMs, target.rowKey));
      const inCell = cell?.logs ?? EMPTY_LOGS;
      // 放回原格子的原位置 = 什么都没发生，不写库。
      if (inCell.findIndex((l) => l.id === log.id) === target.index) return;
      const siblings = inCell.filter((l) => l.id !== log.id);
      void updateLogRaw(log.id, {
        // 记录锚在时间上（K4）：拖过去 = 换成那一格的时间窗，不存任何行 id。
        day: target.dayMs,
        startMin: target.startMin,
        endMin: target.endMin,
        // 拖进哪个模式的表，就属于哪个模式（K7.1）。
        layout,
        order: orderKeyForInsert(siblings, target.index),
      });
    },
    [updateLogRaw, layout],
  );

  const [centerTick, setCenterTick] = useState(0);
  const goToday = () => {
    setWindowStart(windowStartFor(new Date(), windowDays, prefs.weekStartsOn, view.dayAlign));
    setCenterTick((n) => n + 1);
  };

  // 「今天居中」（中间偏左，见 todayColumnIndex）要对准的是**看得见的那一段**：窗口窄到列装不下时表格横向滚动，
  // 只让今天在网格正中没用，默认会停在最左、把今天挤到右边被详情面板挡住。
  // 所以窗口一变（打开、切换、改天数、翻页、点「今天」）就把今天那列滚到可视区正中。
  const todayIndex = days.findIndex((d) => isSameDay(d, new Date(now)));
  useLayoutEffect(() => {
    const sc = scrollRef.current;
    if (view.dayAlign !== 'today' || !sc || todayIndex < 0) return;
    const colW = (sc.scrollWidth - SLOT_COL_W) / windowDays;
    const visibleCols = Math.max(1, Math.floor((sc.clientWidth - SLOT_COL_W) / colW)); // 节次列 sticky 在左边
    sc.scrollLeft = Math.max(0, (todayIndex - todayColumnIndex(visibleCols)) * colW);
  }, [view.dayAlign, windowStartMs, windowDays, todayIndex, centerTick]);
  const page = (dir: -1 | 1) =>
    setWindowStart((a) => (dir === -1 ? subDays(a, windowDays) : addDays(a, windowDays)));

  const rangeLabel =
    windowDays === 1
      ? fmt(days[0]!, 'fullDate')
      : `${fmt(days[0]!, 'fullDate')} — ${fmt(days[days.length - 1]!, 'monthDay')}`;

  const gridTemplate = `${SLOT_COL_W}px repeat(${windowDays}, minmax(${DAY_COL_MIN_W}px, 1fr))`;

  return (
    <div className="flex h-full flex-col">
      {/* 顶栏：翻页 + 尺度 + 行高 + 配色 + 改课表 */}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-[var(--color-border)] px-3 py-2.5">
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            onClick={() => page(-1)}
            className="rounded p-1 text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)]"
            {...tip(t('schedule.prev', { n: String(windowDays) }))}
          >
            <ChevronLeft size={ICON.lg} />
          </button>
          <button
            onClick={goToday}
            className="shrink-0 whitespace-nowrap rounded px-2 py-1 text-label text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
          >
            {t('common.today')}
          </button>
          <button
            onClick={() => page(1)}
            className="rounded p-1 text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)]"
            {...tip(t('schedule.next', { n: String(windowDays) }))}
          >
            <ChevronRight size={ICON.lg} />
          </button>
          <div className="ml-3 whitespace-nowrap text-body font-medium">{rangeLabel}</div>
        </div>

        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {/* 模式：课表（按铃走的日子）/ 小时（外出自习，没有铃，K7）。记录锚在
              时间上，所以切换只换"一天怎么切成行"，写过的字两边都在。 */}
          <div className="inline-flex rounded-md border border-[var(--color-border)] p-0.5">
            {(['timetable', 'hourly'] as const).map((key) => (
              <button
                key={key}
                onClick={() => updateAppPrefs({ scheduleView: { layout: key } })}
                className={clsx(
                  'rounded px-1.5 py-0.5 text-label transition-colors',
                  view.layout === key
                    ? 'bg-[var(--color-bg-hover)] text-[var(--color-fg)]'
                    : 'text-[var(--color-fg-dim)] hover:text-[var(--color-fg)]',
                )}
                {...tip(t(`schedule.layout.${key}Tip`))}
              >
                {t(`schedule.layout.${key}`)}
              </button>
            ))}
          </div>

          {/* 尺度：四个预设按钮 + 一个随便填的输入框（V2：预设 + 可调 + 可翻页） */}
          <div className="inline-flex items-center gap-1 rounded-md border border-[var(--color-border)] p-0.5">
            <CalendarRange size={ICON.md} className="mx-1 text-[var(--color-fg-dim)]" />
            {SCHEDULE_DAY_PRESETS.map((n) => (
              <button
                key={n}
                onClick={() => updateAppPrefs({ scheduleView: { windowDays: n } })}
                className={clsx(
                  'rounded px-1.5 py-0.5 text-label tabular-nums transition-colors',
                  windowDays === n
                    ? 'bg-[var(--color-bg-hover)] text-[var(--color-fg)]'
                    : 'text-[var(--color-fg-dim)] hover:text-[var(--color-fg)]',
                )}
                {...tip(t('schedule.days', { n: String(n) }))}
              >
                {n}
              </button>
            ))}
            <NumberInput
              value={windowDays}
              min={MIN_WINDOW_DAYS}
              max={MAX_WINDOW_DAYS}
              onCommit={(n) => updateAppPrefs({ scheduleView: { windowDays: normaliseWindowDays(n) } })}
              tipText={t('schedule.daysCustom', { min: String(MIN_WINDOW_DAYS), max: String(MAX_WINDOW_DAYS) })}
            />
          </div>

          {/* 排列：按周排列（周首日起往右排）/ 今天居中（详情面板从右边打开时今天不被挡） */}
          <div className="inline-flex rounded-md border border-[var(--color-border)] p-0.5">
            {(
              [
                ['week', CalendarDays],
                ['today', Crosshair],
              ] as const
            ).map(([key, Icon]) => (
              <button
                key={key}
                onClick={() => updateAppPrefs({ scheduleView: { dayAlign: key } })}
                aria-pressed={view.dayAlign === key}
                className={clsx(
                  'flex min-h-6 items-center gap-1 rounded px-1.5 py-0.5 text-label transition-colors',
                  view.dayAlign === key
                    ? 'bg-[var(--color-bg-hover)] text-[var(--color-fg)]'
                    : 'text-[var(--color-fg-dim)] hover:text-[var(--color-fg)]',
                )}
                {...tip(t(`schedule.dayAlign.${key}Tip`))}
              >
                <Icon size={ICON.md} />
              </button>
            ))}
          </div>

          {/* 行高：等高（写字）/ 按时长（读一天的真实形状） */}
          <div className="inline-flex rounded-md border border-[var(--color-border)] p-0.5">
            {(
              [
                ['even', Rows3],
                ['duration', Clock],
              ] as const
            ).map(([key, Icon]) => (
              <button
                key={key}
                onClick={() => updateAppPrefs({ scheduleView: { rowScale: key } })}
                className={clsx(
                  'flex min-h-6 items-center gap-1 rounded px-1.5 py-0.5 text-label transition-colors',
                  view.rowScale === key
                    ? 'bg-[var(--color-bg-hover)] text-[var(--color-fg)]'
                    : 'text-[var(--color-fg-dim)] hover:text-[var(--color-fg)]',
                )}
                {...tip(t(`schedule.rowScale.${key}`))}
              >
                <Icon size={ICON.md} />
              </button>
            ))}
          </div>

          {view.rowScale === 'duration' && (
            <NumberInput
              value={view.hourPx}
              min={40}
              max={600}
              step={20}
              onCommit={(n) =>
                updateAppPrefs({ scheduleView: { hourPx: Math.min(600, Math.max(40, n)) } })
              }
              tipText={t('schedule.hourPx')}
              suffix="px/h"
            />
          )}

          <button
            onClick={() => updateAppPrefs({ scheduleView: { showTracked: !view.showTracked } })}
            className={clsx(
              'flex h-7 items-center gap-1 rounded-md px-1.5 text-label transition-colors',
              view.showTracked
                ? 'bg-[var(--color-accent)]/10 text-[var(--color-accent)]'
                : 'text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]',
            )}
            {...tip(t('schedule.trackedToggle'))}
          >
            <Clock size={ICON.md} />
          </button>

          <div className="relative" ref={paletteRef}>
            <button
              onClick={() => setPaletteOpen((o) => !o)}
              className={clsx(
                'flex h-7 min-w-7 items-center justify-center rounded-md px-1.5 transition-colors',
                paletteOpen
                  ? 'bg-[var(--color-accent)]/10 text-[var(--color-accent)]'
                  : 'text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]',
              )}
              {...tip(t('graph.palette'))}
            >
              <Palette size={ICON.lg} />
            </button>
            {paletteOpen && (
              <DropPanel align="end" className="w-56 rounded-md border border-[var(--color-border)] bg-[var(--color-bg-elev)] p-3 text-label shadow-xl">
                <ColorSchemePalette
                  scheme={scheme}
                  onChange={(patch) => updateAppPrefs({ schedule: patch })}
                />
              </DropPanel>
            )}
          </div>

          {hourly ? (
            <HourlyRangeControls
              range={view.hourly}
              onChange={(patch) =>
                updateAppPrefs({
                  scheduleView: { hourly: normaliseHourlyRange({ ...view.hourly, ...patch }) },
                })
              }
            />
          ) : (
            <button
              onClick={() => setEditorOpen(true)}
              className="flex h-7 items-center gap-1 rounded-md px-1.5 text-label text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
              {...tip(t('schedule.editTip'))}
            >
              <Settings2 size={ICON.md} />
              {t('schedule.edit')}
            </button>
          )}
        </div>
      </div>

      {editorOpen && (
        <ScheduleEditorModal
          slots={slots}
          onClose={() => setEditorOpen(false)}
          onChange={(next) => updateAppPrefs({ scheduleView: { slots: normaliseSlots(next) } })}
        />
      )}

      {!hourly && slots.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center text-body text-[var(--color-fg-dim)]">
          <div className="max-w-md leading-relaxed">{t('schedule.emptySlots')}</div>
          <button
            onClick={() =>
              updateAppPrefs({ scheduleView: { slots: normaliseSlots(DEFAULT_SCHEDULE_SLOTS) } })
            }
            className="flex items-center gap-1.5 rounded-md border border-[var(--color-border)] px-2.5 py-1.5 text-label hover:bg-[var(--color-bg-hover)]"
          >
            <RotateCcw size={ICON.md} />
            {t('schedule.restoreDefault')}
          </button>
        </div>
      ) : (
        <div ref={scrollRef} className="flex-1 overflow-auto">
          {/* 列宽有下限（`DAY_COL_MIN_W`），装不下就整张表横向滚动——
              绝不为了塞进屏幕把一列挤到装不下一句话。 */}
          <div
            className="grid"
            style={{
              gridTemplateColumns: gridTemplate,
              minWidth: SLOT_COL_W + windowDays * DAY_COL_MIN_W,
            }}
          >
            {/* 表头：左上角一个空格 + 每天一栏 */}
            {/* `data-schedule-head`：拖块时的自动滚动从它的底边/右边算起（K8）。 */}
            <div
              data-schedule-head=""
              className="sticky left-0 top-0 z-30 border-b border-r border-[var(--color-border)] bg-[var(--color-bg)]"
            />
            {days.map((d) => (
              <DayHeader
                key={d.toISOString()}
                day={d}
                totalMs={dayTotals.get(d.getTime()) ?? 0}
                noteCount={dayNoteCounts.get(d.getTime()) ?? 0}
                blocks={windowBlocks}
                tasksById={tasksById}
                index={index}
                locale={locale}
                onSelectTask={onSelect}
              />
            ))}

            {/* 一行 = 一个节次**或**一个空档（课间）。两者一视同仁：都有色块、
                都能写字、都印分钟数；空档只是矮一点、没有名字（K1.1）。 */}
            {rows.map((row) => {
              const durMin = row.durationMin;
              const minH =
                view.rowScale === 'duration'
                  ? Math.max(row.type === 'gap' ? 14 : 26, (durMin / 60) * view.hourPx)
                  : row.type === 'gap'
                    ? GAP_ROW_MIN_H
                    : row.type === 'hour'
                      ? HOUR_ROW_MIN_H
                      : EVEN_ROW_MIN_H;
              const rangeLabel = `${minutesToHHMM(row.startMin)}–${minutesToHHMM(row.startMin + durMin)}`;
              // 小时行没有名字：它的名字就是它的钟面时间（K7）。
              const label =
                row.type === 'slot'
                  ? slotLabelOf(row.slot!, t) || t('schedule.unnamed')
                  : row.type === 'hour'
                    ? rangeLabel
                    : t('schedule.gap', { n: String(durMin) });
              return (
                <RowGroup key={row.key}>
                  <RowLabel
                    row={row}
                    label={label}
                    rangeLabel={rangeLabel}
                    isCurrent={row.key === currentRowKey}
                  />
                  {days.map((d) => {
                    const dayMs = d.getTime();
                    const cell = cells.get(cellKeyOf(dayMs, row.key));
                    return (
                      <ScheduleCell
                        key={`${row.key}|${dayMs}`}
                        dayMs={dayMs}
                        rowKey={row.key}
                        slotLabel={label}
                        slotRangeLabel={rangeLabel}
                        startMin={row.startMin}
                        endMin={row.startMin + durMin}
                        windowStartMs={cell?.startMs ?? dayMs}
                        windowEndMs={cell?.endMs ?? dayMs}
                        durationMs={durMin * 60_000}
                        trackedMs={cell?.trackedMs ?? 0}
                        typeColor={cell?.typeColor}
                        statusColor={cell?.statusColor}
                        estimateMin={cell?.estimateMin ?? 0}
                        logs={cell?.logs ?? EMPTY_LOGS}
                        minHeight={minH}
                        compact={row.type === 'gap'}
                        dense={row.type === 'hour'}
                        // 空档行只回答"利用了多少"：没有记录、没有文本框。
                        writable={row.type !== 'gap'}
                        isNow={row.key === currentRowKey && isSameDay(d, new Date())}
                        showTracked={view.showTracked}
                        scheme={scheme}
                        intensityRange={intensityRange}
                        blocks={windowBlocks}
                        tasksById={tasksById}
                        index={index}
                        onCreate={createLog}
                        onUpdate={updateLog}
                        onRemove={removeLog}
                        onSelectTask={onSelect}
                        onStartDrag={startDrag}
                        draggingId={drag?.log.id ?? null}
                        // 能接住拖过来的块的，只有收字的行（K8）。
                        dropTarget={row.type !== 'gap'}
                      />
                    );
                  })}
                </RowGroup>
              );
            })}

            {/* 表外：没有任何节次覆盖的记录。只在真有东西的时候出现，
                永不吞掉一条记录（K4）。 */}
            {showOffGrid && (
              <RowGroup>
                <div className="sticky left-0 z-20 border-r border-t border-[var(--color-border)] bg-[var(--color-bg)] px-2 py-2">
                  <div className="text-label font-medium text-[var(--color-fg-dim)]">
                    {t('schedule.offGrid')}
                  </div>
                  <div className="mt-0.5 text-micro leading-snug text-[var(--color-fg-dim)]/70">
                    {t('schedule.offGridHint')}
                  </div>
                </div>
                {days.map((d) => {
                  const dayMs = d.getTime();
                  const cell = cells.get(cellKeyOf(dayMs, null));
                  return (
                    <ScheduleCell
                      key={`off|${dayMs}`}
                      dayMs={dayMs}
                      rowKey={null}
                      slotLabel={t('schedule.offGrid')}
                      slotRangeLabel=""
                      startMin={0}
                      endMin={24 * 60}
                      windowStartMs={dayMs}
                      windowEndMs={addDays(dayMs, 1).getTime()}
                      durationMs={addDays(dayMs, 1).getTime() - dayMs}
                      trackedMs={0}
                      estimateMin={0}
                      logs={cell?.logs ?? EMPTY_LOGS}
                      minHeight={EVEN_ROW_MIN_H}
                      writable
                      isNow={false}
                      showTracked={false}
                      scheme={scheme}
                      intensityRange={intensityRange}
                      blocks={windowBlocks}
                      tasksById={tasksById}
                      index={index}
                      onCreate={createLog}
                      onUpdate={updateLog}
                      onRemove={removeLog}
                      onSelectTask={onSelect}
                      onStartDrag={startDrag}
                      draggingId={drag?.log.id ?? null}
                      // 表外能往外拖，但**不能往里放**：它的窗口是整天，放进来的块
                      // 会按「重叠最多者胜」立刻掉进别的行（K4），等于没放成。
                      dropTarget={false}
                      topBorder
                    />
                  );
                })}
              </RowGroup>
            )}
          </div>
        </div>
      )}

      {drag && (
        <LogDragLayer
          // 每次拖都是一个新 session：layer 的状态从零开始。
          key={`${drag.log.id}|${drag.x0}|${drag.y0}`}
          session={drag}
          scrollRef={scrollRef}
          onDrop={dropLog}
          onEnd={endDrag}
        />
      )}
    </div>
  );
}

/** 稳定的空数组：memo 化的 cell 不能每次拿到一个新的 `[]`。 */
const EMPTY_LOGS: ScheduleLog[] = [];

// — 拖块（K8）——————————————————————————————————————————————————————————

/** 一次拖动：拖的是哪一块、从哪按下的。 */
interface DragSession {
  log: ScheduleLog;
  x0: number;
  y0: number;
}

/** 松手时会落到哪：哪一天、哪一行（及其时间窗）、插在那一格的第几个。 */
interface DropTarget {
  dayMs: number;
  rowKey: string;
  startMin: number;
  endMin: number;
  /** 在那一格**除去被拖那块之后**的记录里，插在第几个之前。 */
  index: number;
}

/** 按下抓手后要挪过这么多像素才算开始拖——手抖一下不该把块拎起来。 */
const DRAG_SLOP_PX = 4;
/** 离滚动区边缘多近开始自动滚动，以及每帧最多滚多少像素。 */
const AUTOSCROLL_EDGE_PX = 48;
const AUTOSCROLL_MAX_PX = 18;

/**
 * 拖动中的一切：跟手的那块影子、目标格的高亮、插入线、靠边自动滚动。
 *
 * 它是**唯一**随鼠标每帧更新的东西——状态全住在这里，视图本身只在开始/结束
 * 各渲染一次（一屏一百多个格子，跟着鼠标重渲染就是卡）。落点靠
 * `elementFromPoint` 找 `[data-drop-cell]`，插入位置看光标在每块的上半还是下半。
 * 松手才写库；Esc、窗口失焦、松在不能放的地方 = 什么都没发生。
 */
function LogDragLayer({
  session,
  scrollRef,
  onDrop,
  onEnd,
}: {
  session: DragSession;
  scrollRef: React.RefObject<HTMLDivElement | null>;
  onDrop: (log: ScheduleLog, target: DropTarget) => void;
  onEnd: () => void;
}) {
  const [pos, setPos] = useState({ x: session.x0, y: session.y0 });
  const [active, setActive] = useState(false);
  const [hit, setHit] = useState<{
    target: DropTarget;
    cell: { left: number; top: number; width: number; height: number };
    lineY: number;
  } | null>(null);
  // 事件回调里读最新值用的镜像（监听只挂一次）。
  const live = useRef({ x: session.x0, y: session.y0, active: false, target: null as DropTarget | null });

  useEffect(() => {
    const draggedId = session.log.id;

    const hitTest = () => {
      const { x, y } = live.current;
      const cellEl = document
        .elementFromPoint(x, y)
        ?.closest<HTMLElement>('[data-drop-cell]');
      if (!cellEl) {
        live.current.target = null;
        setHit(null);
        return;
      }
      const blocks = [...cellEl.querySelectorAll<HTMLElement>('[data-log-id]')].filter(
        (b) => b.dataset.logId !== draggedId,
      );
      let index = 0;
      for (const b of blocks) {
        const r = b.getBoundingClientRect();
        if (y > r.top + r.height / 2) index++;
      }
      const cr = cellEl.getBoundingClientRect();
      const lineY =
        blocks.length === 0
          ? cr.top + 3
          : index < blocks.length
            ? blocks[index]!.getBoundingClientRect().top - 1
            : blocks[blocks.length - 1]!.getBoundingClientRect().bottom + 1;
      const target: DropTarget = {
        dayMs: Number(cellEl.dataset.day),
        rowKey: cellEl.dataset.rowKey ?? '',
        startMin: Number(cellEl.dataset.startMin),
        endMin: Number(cellEl.dataset.endMin),
        index,
      };
      live.current.target = target;
      setHit({
        target,
        cell: { left: cr.left, top: cr.top, width: cr.width, height: cr.height },
        lineY,
      });
    };

    const onMove = (e: MouseEvent) => {
      live.current.x = e.clientX;
      live.current.y = e.clientY;
      if (!live.current.active) {
        if (Math.hypot(e.clientX - session.x0, e.clientY - session.y0) < DRAG_SLOP_PX) return;
        live.current.active = true;
        setActive(true);
      }
      setPos({ x: e.clientX, y: e.clientY });
      hitTest();
    };
    const onUp = () => {
      const { active: wasActive, target } = live.current;
      if (wasActive && target) onDrop(session.log, target);
      onEnd();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      onEnd();
    };
    const onBlur = () => onEnd();

    // 靠边自动滚动：表头（sticky）下沿和节次列右沿才是可视区的真正边界。
    let raf = 0;
    const tick = () => {
      const sc = scrollRef.current;
      if (sc && live.current.active) {
        const r = sc.getBoundingClientRect();
        const head = sc.querySelector('[data-schedule-head]')?.getBoundingClientRect();
        const top = head ? head.bottom : r.top;
        const left = head ? head.right : r.left;
        const { x, y } = live.current;
        const speed = (dist: number) =>
          Math.ceil(AUTOSCROLL_MAX_PX * Math.min(1, (AUTOSCROLL_EDGE_PX - dist) / AUTOSCROLL_EDGE_PX));
        let dy = 0;
        let dx = 0;
        if (y < top + AUTOSCROLL_EDGE_PX) dy = -speed(Math.max(0, y - top));
        else if (y > r.bottom - AUTOSCROLL_EDGE_PX) dy = speed(Math.max(0, r.bottom - y));
        if (x < left + AUTOSCROLL_EDGE_PX) dx = -speed(Math.max(0, x - left));
        else if (x > r.right - AUTOSCROLL_EDGE_PX) dx = speed(Math.max(0, r.right - x));
        if (dx !== 0 || dy !== 0) {
          const before = sc.scrollTop + sc.scrollLeft;
          sc.scrollBy(dx, dy);
          if (sc.scrollTop + sc.scrollLeft !== before) hitTest();
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', onBlur);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('blur', onBlur);
    };
  }, [session, scrollRef, onDrop, onEnd]);

  // 拖着的时候整个窗口都是"抓着"的手型，不管光标下面是什么。
  useEffect(() => {
    if (!active) return;
    const prev = document.body.style.cursor;
    document.body.style.cursor = cursor('grabbing');
    return () => {
      document.body.style.cursor = prev;
    };
  }, [active]);

  if (!active) return null;
  const { log } = session;
  return createPortal(
    <div className="pointer-events-none fixed inset-0 z-[100]">
      {hit && (
        <>
          <div
            className="absolute rounded-[2px] bg-[var(--color-accent)]/[0.06] ring-1 ring-inset ring-[var(--color-accent)]/50"
            style={hit.cell}
          />
          <div
            className="absolute h-0.5 rounded-full bg-[var(--color-accent)]"
            style={{ left: hit.cell.left + 4, width: Math.max(0, hit.cell.width - 48), top: hit.lineY - 1 }}
          />
        </>
      )}
      {/* 跟手的影子：和格子里那块长得一样，只是浮起来。 */}
      <div
        className="absolute flex max-w-[240px] items-start gap-1 rounded-sm border border-[var(--color-border)] bg-[var(--color-bg-elev)] px-1.5 py-0.5 text-caption leading-snug text-[var(--color-fg)] shadow-lg"
        style={{ left: pos.x + 10, top: pos.y - 8, opacity: 0.92 }}
      >
        {log.todo && (
          <span
            className={clsx(
              'mt-[3px] flex h-[11px] w-[11px] shrink-0 items-center justify-center rounded-[2px] border',
              log.checked
                ? 'border-[var(--color-accent)] bg-[var(--color-accent)] text-[var(--color-bg)]'
                : 'border-[var(--color-fg-dim)]/70',
            )}
          >
            {log.checked && <Check size={ICON.xs} strokeWidth={3.5} />}
          </span>
        )}
        <span className="line-clamp-3 whitespace-pre-wrap break-words">{log.text}</span>
      </div>
    </div>,
    document.body,
  );
}

/**
 * 「刚打开就失焦」被判定成焦点被偷的时间窗（毫秒）。只用于 `NoteEditor` 的兜底
 * 闸——过了这个窗口，失焦一律照常保存关闭，绝不变成"点别处关不掉"。
 */
const FOCUS_THEFT_MS = 400;

/** 一行 = 「一个标签格 + N 个日期格」。用 Fragment 而不是包一层 div，
 *  因为它们必须是 grid 的直接子元素。 */
function RowGroup({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

// — 左边那一列：行名 + 起止 + 时长（节次和空档共用一个组件）——————————

function RowLabel({
  row,
  label,
  rangeLabel,
  isCurrent,
}: {
  row: ScheduleRow;
  /** 已解析好的名字：节次名，或者空档的「课间 10 分」。 */
  label: string;
  rangeLabel: string;
  /** 此刻正处在这一行里——横向扫过去一眼就知道「现在该干什么」。 */
  isCurrent: boolean;
}) {
  const t = useT();
  const isGap = row.type === 'gap';
  return (
    <div
      className={clsx(
        'sticky left-0 z-20 flex flex-col justify-center border-b border-r border-[var(--color-border)] px-2',
        isGap ? 'py-0' : 'py-1.5',
        isCurrent ? 'bg-[var(--color-accent)]/10' : 'bg-[var(--color-bg)]',
      )}
    >
      {/* 🩸 **每一行一样响，绝不按 `kind`（也不按"是不是空档"）压暗**（K1.1，
          用户 2026-09-19：「休息时间也可以有进度条，因为我高中课间能利用 60%
          的时间」）。这里原先把课间/吃饭/休息的名字画成 dim 色、把空档画成一条
          什么都不说的死线——都是视图在说「这几行不算数」，而用户恰恰要在这几行
          里看见自己利用了多少。`kind` 现在只是一个中性标签。 */}
      {/* 空档：**一行装下**（矮行容不下两行），节次：名字 + 起止/时长/性质两行。 */}
      {isGap ? (
        <div className="flex items-baseline gap-1 text-micro leading-none text-[var(--color-fg-dim)]">
          {/* The clock range never truncates ("13:2…" told nothing); when the
              132px column is tight the name gives way — it only restates the
              length the range already shows. */}
          <span data-layout-ok="restates the length the range shows" className="min-w-0 truncate">{label}</span>
          <span className="shrink-0 whitespace-nowrap tabular-nums opacity-70">{rangeLabel}</span>
        </div>
      ) : row.type === 'hour' ? (
        // 小时行：钟面时间就是名字，也就是全部——步长写在顶栏「分/行」里，起止已经
        // 说了多长，每行再印一遍「60 min」是噪音（K7，用户 2026-10-12）。
        <div
          className={clsx(
            'text-label leading-snug tabular-nums',
            isCurrent ? 'font-semibold text-[var(--color-accent)]' : 'text-[var(--color-fg)]',
          )}
        >
          {label}
        </div>
      ) : (
        <>
          <div
            className={clsx(
              'text-label leading-snug',
              isCurrent ? 'font-semibold text-[var(--color-accent)]' : 'text-[var(--color-fg)]',
            )}
          >
            {label}
          </div>
          <div className="mt-0.5 text-micro text-[var(--color-fg-dim)]">
            <span className="whitespace-nowrap tabular-nums">{rangeLabel}</span>
            {' · '}
            <span className="whitespace-nowrap tabular-nums">{t('schedule.min', { n: String(row.durationMin) })}</span>
            {' · '}
            {t(`schedule.kind.${row.slot!.kind}`)}
          </div>
        </>
      )}
    </div>
  );
}

// — 表头一天：日期 + 当天投入 + 记录条数，按开出整天的明细卡（同 B4）————

function DayHeader({
  day,
  totalMs,
  noteCount,
  blocks,
  tasksById,
  index,
  locale,
  onSelectTask,
}: {
  day: Date;
  totalMs: number;
  noteCount: number;
  blocks: TimeBlock[];
  tasksById: Map<string, Task>;
  index: TaskTreeIndex;
  locale: Locale;
  onSelectTask: (taskId: string) => void;
}) {
  const t = useT();
  const isToday = isSameDay(day, new Date());
  const clickable = totalMs > 0;
  const label = (
    <>
      <div
        className={clsx(
          'text-label',
          isToday ? 'font-semibold text-[var(--color-accent)]' : 'text-[var(--color-fg-dim)]',
        )}
      >
        {format(day, 'EEE', { locale })}
      </div>
      <div className="mt-0.5 text-heading text-[var(--color-fg)]">{format(day, 'd', { locale })}</div>
      <div className="tabular-nums text-micro text-[var(--color-fg-dim)]">
        {totalMs > 0 ? formatDurationMs(totalMs) : '—'}
        {noteCount > 0 ? ` · ${t('schedule.notes', { n: String(noteCount) })}` : ''}
      </div>
    </>
  );
  return (
    <div className="sticky top-0 z-20 border-b border-l border-[var(--color-border)] bg-[var(--color-bg)]">
      {clickable ? (
        // 和时间块 B4 完全同一套：按开 / 再按关 / 按别处关 / Esc 关，卡里每一行
        // 都是任务入口。悬浮不出卡（B1 铁律），所以表头自己得说「我能按」。
        <Tooltip
          pinnable
          content={
            <WindowCard
              title={format(day, 'PPP', { locale })}
              startMs={day.getTime()}
              endMs={addDays(day, 1).getTime()}
              blocks={blocks}
              tasksById={tasksById}
              index={index}
              onSelectTask={onSelectTask}
            />
          }
        >
          <button
            type="button"
            className="w-full cursor-pointer py-2 text-center transition-colors hover:bg-[var(--color-bg-hover)]"
            {...tip(t('timeBlocks.day.open'))}
          >
            {label}
          </button>
        </Tooltip>
      ) : (
        <div className="w-full py-2 text-center">{label}</div>
      )}
    </div>
  );
}

/**
 * 一个时间窗「都去哪了」的明细卡：同一个 `windowGoalBreakdown` + 同一棵
 * `<SessionTree>`，和时间块视图的 session / 日期卡是同一种东西（B4：一天和一次
 * 久坐都是时间窗，只是边界不同；这里是一节课）。
 *
 * 明细在卡里现算——`<Tooltip>` 只在钉住时挂载内容，所以没被按开的格子一分钱都
 * 不花（B4 的「卡片开着才算」）。
 */
function WindowCard({
  title,
  subtitle,
  startMs,
  endMs,
  blocks,
  tasksById,
  index,
  onSelectTask,
}: {
  title: string;
  subtitle?: string;
  startMs: number;
  endMs: number;
  blocks: TimeBlock[];
  tasksById: Map<string, Task>;
  index: TaskTreeIndex;
  onSelectTask: (taskId: string) => void;
}) {
  const t = useT();
  const { byId: typeById } = useTaskTypes();
  const now = useNow(1000);
  const deletedLabel = t('common.deletedTask');
  const groups = useMemo(
    () =>
      windowGoalBreakdown({
        blocks,
        startMs,
        endMs,
        tasksById,
        index,
        typeColorOf: (task) => typeById(task.type)?.color,
        nowMs: now,
        deletedLabel,
      }),
    [blocks, startMs, endMs, tasksById, index, typeById, now, deletedLabel],
  );
  const total = groups.reduce((a, g) => a + g.totalMs, 0);
  return (
    <div className="min-w-[200px] space-y-1">
      <div className="font-medium">{title}</div>
      <div className="tabular-nums text-[var(--color-fg-dim)]">
        {subtitle ? `${subtitle} · ` : ''}
        {formatDurationMs(total)}
      </div>
      {groups.length === 0 ? (
        <div className="text-[var(--color-fg-dim)]">{t('schedule.cardEmpty')}</div>
      ) : (
        <SessionTree
          groups={groups}
          onSelectTask={onSelectTask}
          className="mt-1 border-t border-[var(--color-border)] pt-1"
        />
      )}
    </div>
  );
}

// — 一格：用户写的话 + 机器记的投入 ————————————————————————————————

const ScheduleCell = memo(function ScheduleCell({
  dayMs,
  rowKey,
  slotLabel,
  slotRangeLabel,
  startMin,
  endMin,
  windowStartMs,
  windowEndMs,
  durationMs,
  trackedMs,
  typeColor,
  statusColor,
  estimateMin,
  logs,
  minHeight,
  compact = false,
  dense = false,
  writable = true,
  isNow,
  showTracked,
  scheme,
  intensityRange,
  blocks,
  tasksById,
  index,
  onCreate,
  onUpdate,
  onRemove,
  onSelectTask,
  onStartDrag,
  draggingId,
  dropTarget,
  topBorder = false,
}: {
  dayMs: number;
  rowKey: string | null;
  slotLabel: string;
  slotRangeLabel: string;
  startMin: number;
  endMin: number;
  windowStartMs: number;
  windowEndMs: number;
  durationMs: number;
  trackedMs: number;
  typeColor?: string;
  statusColor?: string;
  estimateMin: number;
  logs: ScheduleLog[];
  minHeight: number;
  /** 空档行：更紧的排版（矮、没有名字）。 */
  compact?: boolean;
  /**
   * 小时行：一句话就是一行高（K7）。已经写了字的格子里，「再写一条」的入口
   * 不再在字下面占一行（那一行透明的框正是行高被撑到两行的原因），而是铺在
   * 整格底下：字缩成自己的宽度，点同一行字右边的空白、或格子任何空白处，照旧
   * 能接着写——能力一点没少，只是不占高度。
   */
  dense?: boolean;
  /**
   * 这一格收不收字。空档行 `false`：只有色块和时长——用户 2026-09-19「我不在乎
   * 课间干了什么，只在乎我利用了多少时间」。记录的归属也跟着只走节次行
   * （`writableRows`），所以这里不会藏着看不见的记录。
   */
  writable?: boolean;
  isNow: boolean;
  showTracked: boolean;
  scheme: SchedulePrefs;
  intensityRange: { min: number; max: number } | undefined;
  blocks: TimeBlock[];
  tasksById: Map<string, Task>;
  index: TaskTreeIndex;
  onCreate: (
    key: CellKey,
    startMin: number,
    endMin: number,
    text: string,
    todo: boolean,
    checked: boolean,
  ) => Promise<void>;
  onUpdate: (id: string, patch: ScheduleLogPatch) => Promise<void>;
  onRemove: (id: string) => Promise<void>;
  onSelectTask: (taskId: string) => void;
  /** 按下某块的抓手：交给视图开一次拖动（K8）。 */
  onStartDrag: (log: ScheduleLog, x: number, y: number) => void;
  /** 正在被拖的那一块（原地留一个半透明的影子），没在拖就是 `null`。 */
  draggingId: string | null;
  /** 这一格能不能接住拖过来的块：只有收字的行能（表外和空档不能）。 */
  dropTarget: boolean;
  /** 表外那一行在上边描一条线，把它和课表本体分开。 */
  topBorder?: boolean;
}) {
  const t = useT();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [composing, setComposing] = useState(false);

  const util = slotUtilisation(trackedMs, durationMs);
  const utilLabel = t('schedule.util', { pct: String(Math.round(util * 100)) });

  // **整块就是进度条**（用户 2026-09-19：「整个块涂色来表示投入时间」）。和征程
  // 视图 S7 共用 `blockProgressBackground`，但**剩下的那半必须是透明的**
  // （`rest: 'none'`）：
  //
  //   🩸 我第一版直接照搬了 stack 的语义，剩余部分画成色深带的地板色。用户原话：
  //   「stack 里面有表达 0% 进度的任务 type 的需求而这里没有，0% 投入的课程就是
  //   空白，所以 schedule 视图里面的进度条右边的部分就是应该没有颜色。」两边的
  //   「0%」含义根本不同：stack 的 0% 是"这个成员在队伍里但还没动",必须看得见;
  //   课表的 0% 是"这节课我没干活",它就该什么都没有。
  //
  // 没有投入就连渐变都不给：空格子和背景完全一样。
  const background =
    trackedMs > 0
      ? blockProgressBackground(
          { elapsedMs: trackedMs, estimateMin },
          typeColor,
          0,
          scheme,
          statusColor,
          intensityRange,
          util,
          { rest: 'none' },
        )
      : undefined;

  return (
    <div
      className={clsx(
        'group relative flex flex-col gap-0.5 border-b border-l border-[var(--color-border)]',
        // 右边那块留白是给时长数字的（它绝对定位在块的右缘），所以文字永远不会
        // 跑到数字底下。
        // 空档行没有内容要排，只剩色块和右缘那个数字，所以上下内距一律为 0 ——
        // 它必须能矮到 20px（用户：「课间休息的格子就像之前一样矮就行了」）。
        compact ? 'py-0 pl-0 pr-10' : 'py-1 pl-1.5 pr-11',
        topBorder && 'border-t',
        isNow && !background && 'bg-[var(--color-accent)]/[0.06]',
      )}
      style={{ minHeight, background }}
      // 拖块的落点由 `LogDragLayer` 用 elementFromPoint 找到这里，窗口直接从
      // 这几个属性读——和「写一条」用的是同一个时间窗（K8 / K4）。
      data-drop-cell={dropTarget && rowKey !== null ? '' : undefined}
      data-day={dayMs}
      data-row-key={rowKey ?? undefined}
      data-start-min={startMin}
      data-end-min={endMin}
    >
      {isNow && (
        <div className="pointer-events-none absolute inset-0 rounded-[2px] ring-1 ring-inset ring-[var(--color-accent)]/40" />
      )}

      {/* 用户写下的每一条，**每条是一个块**（K8，Notion 那种）：
            [抓手][勾选框][字]
          - 抓手悬浮才显形，按住拖到任何一天的任何一行、或在格子里换位置；
          - 勾选框只在勾选块上有（新写的默认是，老记录是纯文字，编辑器里能切）；
          - 点字就地改。顺序 = 写下的顺序，只有用户拖动能改，机器永不重排（V0）。
          不可写的行（空档）连这一段都不渲染——那里本来也不会有记录。 */}
      {writable && logs.map((log) =>
        editingId === log.id ? (
          <NoteEditor
            key={log.id}
            initialText={log.text}
            initialTodo={log.todo === true}
            checked={log.checked === true}
            withGrip
            onSave={async (text, todo, checked) => {
              const next = text.trim();
              setEditingId(null);
              // 把字全删掉 = 这条记录不存在了（一条没有字的记录没有意义）。
              if (next.length === 0) await onRemove(log.id);
              else if (
                next !== log.text ||
                todo !== (log.todo === true) ||
                checked !== (log.checked === true)
              )
                await onUpdate(log.id, { text: next, todo, checked });
            }}
            onCancel={() => setEditingId(null)}
            onDelete={async () => {
              setEditingId(null);
              await onRemove(log.id);
            }}
          />
        ) : (
          <div
            key={log.id}
            data-log-id={log.id}
            className={clsx(
              'group/block flex items-start gap-0.5 rounded-sm',
              // 小时行：块只占自己的宽度，浮在铺底的入口上面（见 `dense`）。
              dense ? 'relative z-10 w-fit max-w-full' : 'w-full',
              // 被拖走的那块在原地留个影子，松手前一眼看得出它从哪来。
              draggingId === log.id && 'opacity-30',
            )}
          >
            <button
              type="button"
              // 按下即开始拖（真正动起来要先挪过几像素，见 `DRAG_SLOP_PX`）。
              // preventDefault：不抢焦点、不开始选字（K5 那条规矩在这里一样成立）。
              onMouseDown={(e) => {
                e.preventDefault();
                if (e.button === 0) onStartDrag(log, e.clientX, e.clientY);
              }}
              className="mt-[3px] flex h-[13px] w-[11px] shrink-0 cursor-grab items-center justify-center rounded-sm text-[var(--color-fg-dim)] opacity-0 transition-opacity hover:bg-[var(--color-fg)]/[0.08] group-hover/block:opacity-70"
              {...tip(t('schedule.blockDrag'))}
            >
              <GripVertical size={ICON.sm} />
            </button>
            {log.todo === true && (
              <button
                type="button"
                role="checkbox"
                aria-checked={log.checked === true}
                // 勾一下就是勾一下：不开编辑器、不抢别处正在写的那个框的焦点。
                onMouseDown={(e) => {
                  e.preventDefault();
                }}
                onClick={() => void onUpdate(log.id, { checked: !log.checked })}
                className={clsx(
                  'mt-[4px] flex h-[11px] w-[11px] shrink-0 items-center justify-center rounded-[2px] border transition-colors',
                  log.checked
                    ? 'border-[var(--color-accent)] bg-[var(--color-accent)] text-[var(--color-bg)]'
                    : 'border-[var(--color-fg-dim)]/70 hover:border-[var(--color-fg)] hover:bg-[var(--color-fg)]/[0.06]',
                )}
                {...tip(t('schedule.blockCheck'))}
              >
                {log.checked && <Check size={ICON.xs} strokeWidth={3.5} />}
              </button>
            )}
            <button
              type="button"
              // 见下面「按下即开，但必须 preventDefault」那条注释。
              onMouseDown={(e) => {
                e.preventDefault();
                setEditingId(log.id);
              }}
              className={clsx(
                'min-w-0 rounded-sm px-1 py-0.5 text-left text-caption leading-snug whitespace-pre-wrap break-words transition-colors hover:bg-[var(--color-bg-hover)]',
                !dense && 'flex-1',
                // 勾上 = Notion 那样划掉、变淡。只是用户自己的标记，视图不据此
                // 统计、不催、不评判（K2）。
                log.todo && log.checked
                  ? 'text-[var(--color-fg-dim)] line-through'
                  : 'text-[var(--color-fg)]',
              )}
              {...tip(t('schedule.noteEdit'))}
            >
              {log.text}
            </button>
          </div>
        ),
      )}

      {writable && composing && (
        <NoteEditor
          initialText=""
          // 新写的默认是勾选块（K8）；编辑器里一个按钮就能变回纯文字。
          initialTodo
          checked={false}
          onSave={async (text, todo, checked) => {
            const next = text.trim();
            setComposing(false);
            if (next.length > 0)
              await onCreate({ dayMs, rowKey }, startMin, endMin, next, todo, checked);
          }}
          onCancel={() => setComposing(false)}
        />
      )}

      {/* 写一条的入口**长得就是一个文本框**（用户 2026-09-19：「写字按钮别弄成
          加号，就弄个文本框」）。按下即换成真的 `<textarea>`，两者同一套边框和
          字号，所以切换时一个像素都不跳——用户感觉上就是"点进这个框里打字"。
          已经有字的格子里它退到悬浮才出现，不抢用户自己写的那句话。 */}
      {writable && !composing && (
        <button
          type="button"
          /**
           * **按下即开，但必须 `preventDefault()`**（2026-09-19 用户报：「点击输入
           * 框之后无法输入」）。
           *
           * 🩸 病根（我自己上一轮引进来的）：入口原来是裸的 `onPointerDown`，而
           * `pointerdown` **早于** `mousedown`。顺序是
           *   pointerdown → 换成 `<textarea>` 并 focus 它
           *   → 原生 mousedown 的默认动作把焦点抢走（按钮已经不在了，焦点落到
           *      BODY）
           *   → 编辑器的「失焦即保存」当场触发 → 空内容 → 自己关掉。
           * 结果就是「点了一下，框闪一下就没了，打不进字」。
           *
           * 修法只需要一句 `preventDefault()`：**mousedown 的默认动作就是改焦点**，
           * 取消它，焦点就留给我们自己 focus 的那个 textarea。用 `mousedown` 而
           * 不是 `pointerdown` 是因为可取消的是它（`pointerdown` 对鼠标输入取消
           * 不掉后续的焦点默认动作），而按下的时机两者一样早——B1「点了才出现的
           * 面板走按下、不等抬手」照旧成立。
           *
           * ⚠️ 别再改回 `onClick`（等抬手 = 慢半拍 + 微抖就不触发），也别再用裸
           * `onPointerDown`（就是这个 bug）。
           */
          onMouseDown={(e) => {
            e.preventDefault();
            setComposing(true);
          }}
          className={clsx(
            // **格子本身就是那个文本框，里面不再套一个框**（用户 2026-10-10：「这个
            // write something 的框内框太丑了」）。🩸 上一版在格子的边框里又画了一圈
            // 极淡的实线框，而且只到时长数字前面就断了——格子线 + 内框 + 进度色块
            // 三层叠在一起，一屏 100 多个就是一片"框内框"。
            //
            // 现在入口**没有可见边框**、撑满格子剩下的高度（点格子里任何空白处都
            // 能开始写），里面一个字都没有（见下面 aria-label 那条）；悬浮时只有
            // 文本光标 + 一层极淡底色。
            // 边框保留为 `border-transparent`：编辑器是同一个盒子、只把边框染成
            // accent，所以按下的那一刻一个像素都不跳（K5）。
            'flex cursor-text items-start rounded-sm border border-transparent bg-transparent px-1 py-0.5 text-left text-caption leading-snug text-[var(--color-fg-dim)]/40 transition-colors hover:bg-[var(--color-fg)]/[0.04] hover:text-[var(--color-fg-dim)]',
            // 小时行里已经有字：入口铺满整格、垫在字底下，不再另占一行高（`dense`）。
            // （`<button>` 绝对定位时 inset-0 撑不开它，宽高得显式给满。）
            dense && logs.length > 0 ? 'absolute inset-0 h-full w-full' : 'min-h-[1.25rem] w-full flex-1',
            logs.length > 0 && 'opacity-0 focus-visible:opacity-100 group-hover:opacity-100',
          )}
          // 空格子里**一个字都不印**（用户 2026-10-10：「就连 write something 的字
          // 都不要！」）——也不挂悬浮提示，不然扫过一排格子就弹一排字。说明只留给
          // 读屏（aria-label）；格子能写，靠的是悬浮时的文本光标 + 极淡底色。
          aria-label={t('schedule.addNote', { slot: slotLabel })}
        />
      )}

      {/* 机器记的投入：**就印在这个块的最右边**（用户 2026-09-19：「也别专门在
          下面另起一行显示分钟了，就在这个块的最右边显示」）。绝对定位 + 容器右
          侧的留白，所以它既不占一行、也不会被文字压住。按开还是那张明细卡。 */}
      {showTracked && trackedMs > 0 && (
        <div className="absolute right-0.5 top-1/2 -translate-y-1/2">
            <Tooltip
              pinnable
              content={
                <WindowCard
                  title={slotLabel}
                  // 利用率跟着一起说出来：色块铺到哪儿画的是同一个数，卡里给出
                  // 精确值。它是**事实不是判定**（K2）——60% 就是 60%，没有合格线。
                  subtitle={slotRangeLabel ? `${slotRangeLabel} · ${utilLabel}` : utilLabel}
                  startMs={windowStartMs}
                  endMs={windowEndMs}
                  blocks={blocks}
                  tasksById={tasksById}
                  index={index}
                  onSelectTask={onSelectTask}
                />
              }
            >
              <button
                type="button"
                className="rounded-sm px-1 py-px tabular-nums text-micro text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
                {...tip(`${utilLabel} · ${t('schedule.trackedOpen')}`)}
              >
                {formatDurationMs(trackedMs)}
              </button>
            </Tooltip>
        </div>
      )}
    </div>
  );
});

/**
 * 写一条记录的编辑器。**自然语言，一个字都不解析**（K1）。
 *
 * 手感上的三条：
 *   - Enter 写完（保存并收起），Shift+Enter 换行，Esc 放弃；输入法选词时的
 *     Enter 不算（`isComposing`）；
 *   - 失焦保存，但焦点落在编辑器自己的按钮上（麦克风/保存/删除）**不算**失焦——
 *     不然点麦克风会把刚要说的那条存了并关掉；
 *   - 支持语音（`useSpeechRecognition`，浏览器不支持就不出这个按钮）：说出来的
 *     字接在已有文本后面，随时能改。
 */
function NoteEditor({
  initialText,
  initialTodo,
  checked,
  withGrip = false,
  onSave,
  onCancel,
  onDelete,
}: {
  initialText: string;
  /** 打开时是不是勾选块；编辑器底栏一个按钮来回切（K8，Notion 的 "Turn into"）。 */
  initialTodo: boolean;
  /** 打开时勾没勾。编辑器里的框照样能点（看得见的勾选框就必须点得动），随保存一起写。 */
  checked: boolean;
  /** 改既有块时左边留出抓手那么宽，打开的那一刻字不往左跳。 */
  withGrip?: boolean;
  onSave: (text: string, todo: boolean, checked: boolean) => void | Promise<void>;
  onCancel: () => void;
  /** 只有改既有记录时给——新写的那条「取消」就够了，没有可删的东西。 */
  onDelete?: () => void | Promise<void>;
}) {
  const t = useT();
  const [text, setText] = useState(initialText);
  const [todo, setTodo] = useState(initialTodo);
  const [done, setDone] = useState(checked);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const areaRef = useRef<HTMLTextAreaElement | null>(null);
  // 语音进来的字接在「开口那一刻已有的文本」后面，所以重复的 interim 结果不会
  // 越接越长。
  const speechBaseRef = useRef('');
  const savedRef = useRef(false);
  /** 挂载时刻——兜底闸只在这之后的 `FOCUS_THEFT_MS` 毫秒内生效（见 onBlur）。 */
  const mountedAtRef = useRef(performance.now());

  const {
    supported: micSupported,
    listening,
    error: micError,
    start: startMic,
    stop: stopMic,
  } = useSpeechRecognition({
      onTranscript: (heard) => {
        const base = speechBaseRef.current;
        setText(base ? `${base}${base.endsWith('\n') ? '' : ' '}${heard}` : heard);
      },
    });

  // 自适应高度：一条记录长什么样由它自己的字数决定，不预设行数。
  useEffect(() => {
    const el = areaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [text]);

  // `useLayoutEffect` 而不是 `useEffect`：焦点要在这一帧画出来之前就位，别留出
  // 一个"框已经出现但还没聚焦"的窗口给原生默认动作插队（见入口那条病根注释）。
  useLayoutEffect(() => {
    const el = areaRef.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(initialText.length, initialText.length);
    // 只在挂载时抢焦点。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const commit = () => {
    if (savedRef.current) return;
    savedRef.current = true;
    if (listening) stopMic();
    void onSave(text, todo, done);
  };

  return (
    <div
      ref={wrapRef}
      // 内距为 0、由 textarea 自己带 `px-1 py-0.5`：和空闲态那个文本框**同一个
      // 盒子**，所以按下换成 textarea 的那一刻，光标正好压在 textarea 上（而不是
      // 落在 wrapper 的内距里，那会让原生焦点落到一个不可聚焦的元素上）。
      // `relative z-10`：🩸 2026-10-29 用户报「点开已有的块，右下角的麦克风和垃圾桶
      // 按不了」。小时行（`dense`）里格子已经有字时，「再写一条」的入口是一层
      // `absolute inset-0` 的透明按钮铺满整格，而编辑器没定位、画在它下面——点
      // 编辑器的任何按钮其实都点在那层入口上（又开了一个新的空编辑器）。块本身早
      // 就是 `relative z-10` 才浮在入口上面，编辑器得是同一层。
      className="relative z-10 rounded-sm border border-[var(--color-accent)]/50 bg-[var(--color-bg-elev)]"
      onBlur={(e) => {
        // 焦点还在编辑器里（跳到麦克风/删除按钮）就不算写完。
        if (wrapRef.current?.contains(e.relatedTarget as Node | null)) return;
        // 兜底闸（只在**刚打开的那一瞬**有效）：焦点去了虚无
        // （`relatedTarget === null` = 被原生默认动作抢走那种）、一个字都没写、
        // 而且距离挂载不到 `FOCUS_THEFT_MS`，就判定是"焦点被偷"而不是"用户写完
        // 了"，把焦点抢回来。
        //
        // ⚠️ **必须限时**：不限时就变成"点别处关不掉"——那是 B1 记过的另一种震怒
        // 来源。开着一会儿之后的失焦一律照常保存/关闭，Esc 也随时能走。
        if (
          e.relatedTarget === null &&
          text.length === 0 &&
          performance.now() - mountedAtRef.current < FOCUS_THEFT_MS
        ) {
          areaRef.current?.focus();
          return;
        }
        commit();
      }}
    >
      <div className="flex items-start gap-0.5">
      {withGrip && <div className="w-[11px] shrink-0" />}
      {/* 编辑器里的勾选框**能点**（2026-10-29 自查：以前是 `aria-hidden` 的死图，
          长得和块上那个一模一样却点不动）。按下不抢焦点，勾的结果随保存一起写。 */}
      {todo && (
        <button
          type="button"
          role="checkbox"
          aria-checked={done}
          onMouseDown={(e) => {
            e.preventDefault();
          }}
          onClick={() => setDone((v) => !v)}
          className={clsx(
            'ml-0.5 mt-[4px] flex h-[11px] w-[11px] shrink-0 items-center justify-center rounded-[2px] border transition-colors',
            done
              ? 'border-[var(--color-accent)] bg-[var(--color-accent)] text-[var(--color-bg)]'
              : 'border-[var(--color-fg-dim)]/70 hover:border-[var(--color-fg)] hover:bg-[var(--color-fg)]/[0.06]',
          )}
          {...tip(t('schedule.blockCheck'))}
        >
          {done && <Check size={ICON.xs} strokeWidth={3.5} />}
        </button>
      )}
      <textarea
        ref={areaRef}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            savedRef.current = true;
            if (listening) stopMic();
            onCancel();
            return;
          }
          // Enter = 写完了（用户 2026-10-29：「enter 就是直接结束输入」），
          // Shift+Enter 才换行。输入法选词时的 Enter 是在上屏，不是写完——
          // `isComposing` 时一律放行，否则打中文一按回车就把半句话存了。
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            commit();
          }
        }}
        rows={1}
        placeholder={t('schedule.notePlaceholder')}
        className="min-w-0 flex-1 resize-none bg-transparent px-1 py-0.5 text-caption leading-snug text-[var(--color-fg)] outline-none placeholder:text-[var(--color-fg-dim)]/60"
      />
      </div>
      <div className="flex items-center justify-between gap-1 px-1 pb-0.5">
        {/* 语音失败就把原因印在提示这一行（不弹窗）：不说，麦克风按钮只会闪一下、像坏了。 */}
        {micError ? (
          <div className="min-w-0 text-micro leading-snug text-[var(--color-blocked)]">
            {speechErrorText(micError, t)}
          </div>
        ) : (
          <div className="truncate text-micro text-[var(--color-fg-dim)]/70">
            {t('schedule.noteHint')}
          </div>
        )}
        <div className="flex shrink-0 items-center gap-0.5">
          {/* 勾选块 ⇄ 纯文字（Notion 的 "Turn into"）。焦点留在 textarea 里。 */}
          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
            }}
            onClick={() => setTodo((v) => !v)}
            className="rounded p-0.5 text-[var(--color-fg-dim)] transition-colors hover:text-[var(--color-fg)]"
            {...tip(t(todo ? 'schedule.turnIntoText' : 'schedule.turnIntoTodo'))}
          >
            {todo ? <AlignLeft size={ICON.sm} /> : <ListTodo size={ICON.sm} />}
          </button>
          {micSupported && (
            <button
              type="button"
              // 按下不改焦点：焦点留在 textarea 里，说完可以接着打字。
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                if (listening) {
                  stopMic();
                  return;
                }
                speechBaseRef.current = text;
                startMic();
              }}
              className={clsx(
                'rounded p-0.5 transition-colors',
                listening
                  ? 'text-[var(--color-accent)]'
                  : 'text-[var(--color-fg-dim)] hover:text-[var(--color-fg)]',
              )}
              {...tip(t(listening ? 'schedule.micStop' : 'schedule.micStart'))}
            >
              {listening ? <MicOff size={ICON.sm} /> : <Mic size={ICON.sm} />}
            </button>
          )}
          {onDelete && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                savedRef.current = true;
                if (listening) stopMic();
                void onDelete();
              }}
              className="rounded p-0.5 text-[var(--color-fg-dim)] transition-colors hover:text-[var(--color-blocked)]"
              {...tip(t('schedule.noteDelete'))}
            >
              <Trash2 size={ICON.sm} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// — 改课表 ————————————————————————————————————————————————————

/**
 * 课表编辑器。每一节的名字、起止、性质都能改，能加能删，能整张恢复默认。
 *
 * **本地草稿列表在开着的时候永不重排**（V0：机器不在用户眼皮底下挪东西）：每
 * 次改动都写进 prefs（存库即真理），但排序发生在 `normaliseSlots` 里，草稿保持
 * 用户看到的那个顺序，关掉重开才看到排好的结果。
 */
function ScheduleEditorModal({
  slots,
  onClose,
  onChange,
}: {
  slots: ScheduleSlot[];
  onClose: () => void;
  onChange: (next: ScheduleSlot[]) => void;
}) {
  const t = useT();
  const confirm = useConfirm();
  const [draft, setDraft] = useState<ScheduleSlot[]>(slots);

  const commit = (next: ScheduleSlot[]) => {
    setDraft(next);
    onChange(next);
  };

  const patchSlot = (id: string, patch: Partial<ScheduleSlot>) =>
    commit(draft.map((s) => (s.id === id ? { ...s, ...patch } : s)));

  const addSlot = () => {
    const last = draft[draft.length - 1];
    const startMin = last ? Math.min(23 * 60, last.endMin + 10) : 7 * 60;
    commit([
      ...draft,
      {
        id: `slot-${Date.now().toString(36)}`,
        // 名字留空：placeholder 会顶上「新的一节」。**不能**在这里塞一句当前
        // 语言的字面量——那就等于替用户起了个不跟语言走的名字。
        label: '',
        startMin,
        endMin: Math.min(24 * 60, startMin + 45),
        kind: 'class',
      },
    ]);
  };

  const removeSlot = async (slot: ScheduleSlot) => {
    const ok = await confirm({
      message: t('schedule.deleteSlotConfirm', {
        label: slotLabelOf(slot, t) || t('schedule.unnamed'),
      }),
      detail: t('schedule.deleteSlotDetail'),
      confirmLabel: t('common.delete'),
      danger: true,
    });
    if (!ok) return;
    commit(draft.filter((s) => s.id !== slot.id));
  };

  const restoreDefault = async () => {
    const ok = await confirm({
      message: t('schedule.restoreConfirm'),
      detail: t('schedule.restoreDetail'),
      confirmLabel: t('schedule.restoreDefault'),
    });
    if (!ok) return;
    commit(DEFAULT_SCHEDULE_SLOTS);
  };

  const kindOptions: Array<{ value: ScheduleSlotKind; label: string }> = (
    ['class', 'study', 'break', 'meal', 'rest'] as const
  ).map((k) => ({ value: k, label: t(`schedule.kind.${k}`) }));

  return (
    <Modal open title={t('schedule.editTitle')} onClose={onClose} widthClass="w-[720px]">
      <div className="border-b border-[var(--color-border)] px-4 py-3 text-label leading-relaxed text-[var(--color-fg-dim)]">
        {t('schedule.editHint')}
      </div>
      <div className="divide-y divide-[var(--color-border)]/60">
        {draft.map((slot) => (
          <div key={slot.id} className="flex items-center gap-2 px-4 py-2">
            {/* 显示的是**解析后**的名字（种子走 i18n、改过的走 `label`）；一旦
                用户在这里敲字，就写进 `label` 并**清掉 `labelKey`** —— 从此这
                一节叫什么是他的事，不再跟界面语言变（K3.1）。 */}
            <input
              value={slotLabelOf(slot, t)}
              onChange={(e) =>
                patchSlot(slot.id, { label: e.target.value, labelKey: undefined })
              }
              className="min-w-0 flex-1 rounded border border-[var(--color-border)] bg-[var(--color-bg)] px-2 py-1 text-label text-[var(--color-fg)] outline-none focus:border-[var(--color-accent)]"
              placeholder={t('schedule.newSlot')}
            />
            {/* 原生 time 输入框：外观在 styles.css 里改过，而且**能直接打字**——
                换成自绘面板等于拿走一个现有的自由（U4）。 */}
            <input
              type="time"
              value={minutesToHHMM(slot.startMin)}
              onChange={(e) => {
                const min = parseHHMM(e.target.value);
                if (min !== null) patchSlot(slot.id, { startMin: min });
              }}
              className="rounded border border-[var(--color-border)] bg-[var(--color-bg)] px-1.5 py-1 text-label tabular-nums text-[var(--color-fg)] outline-none focus:border-[var(--color-accent)]"
            />
            <span className="text-[var(--color-fg-dim)]">–</span>
            <input
              type="time"
              value={minutesToHHMM(slot.endMin)}
              onChange={(e) => {
                const min = parseHHMM(e.target.value);
                if (min !== null) patchSlot(slot.id, { endMin: min });
              }}
              className="rounded border border-[var(--color-border)] bg-[var(--color-bg)] px-1.5 py-1 text-label tabular-nums text-[var(--color-fg)] outline-none focus:border-[var(--color-accent)]"
            />
            <div className="w-24 shrink-0">
              <Select
                compact
                value={slot.kind}
                options={kindOptions}
                onChange={(kind) => patchSlot(slot.id, { kind })}
              />
            </div>
            <div className="w-14 shrink-0 text-right tabular-nums text-micro text-[var(--color-fg-dim)]">
              {t('schedule.min', { n: String(slotDurationMin(slot)) })}
            </div>
            <button
              onClick={() => void removeSlot(slot)}
              className="rounded p-1.5 text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-blocked)]"
              {...tip(t('schedule.deleteSlot'))}
            >
              <Trash2 size={ICON.md} />
            </button>
          </div>
        ))}
        {draft.length === 0 && (
          <div className="px-4 py-6 text-center text-label text-[var(--color-fg-dim)]">
            {t('schedule.emptySlots')}
          </div>
        )}
      </div>
      <div className="flex items-center justify-between gap-2 border-t border-[var(--color-border)] px-4 py-3">
        <button
          onClick={addSlot}
          className="flex items-center gap-1.5 rounded-md border border-[var(--color-border)] px-2.5 py-1.5 text-label hover:bg-[var(--color-bg-hover)]"
        >
          <Plus size={ICON.md} />
          {t('schedule.addSlot')}
        </button>
        <button
          onClick={() => void restoreDefault()}
          className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-label text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
        >
          <RotateCcw size={ICON.md} />
          {t('schedule.restoreDefault')}
        </button>
      </div>
    </Modal>
  );
}

/**
 * 小时模式的顶栏控件：从几点到几点 + 一行多少分钟（K7）。都是用户的，不写死
 * "一天 24 行"（V2）。终点填 00:00 表示 24:00（`normaliseHourlyRange`）。
 */
function HourlyRangeControls({
  range,
  onChange,
}: {
  range: { startMin: number; endMin: number; stepMin: number };
  onChange: (patch: Partial<{ startMin: number; endMin: number; stepMin: number }>) => void;
}) {
  const t = useT();
  const timeCls =
    'rounded border border-[var(--color-border)] bg-[var(--color-bg)] px-1 py-0.5 text-caption tabular-nums text-[var(--color-fg)] outline-none focus:border-[var(--color-accent)]';
  return (
    <div className="inline-flex items-center gap-1" {...tip(t('schedule.hourly.rangeTip'))}>
      <input
        type="time"
        value={minutesToHHMM(range.startMin)}
        onChange={(e) => {
          const min = parseHHMM(e.target.value);
          if (min !== null) onChange({ startMin: min });
        }}
        className={timeCls}
      />
      <span className="text-[var(--color-fg-dim)]">–</span>
      <input
        type="time"
        value={minutesToHHMM(range.endMin)}
        onChange={(e) => {
          const min = parseHHMM(e.target.value);
          // 00:00 当 24:00：一天的终点。
          if (min !== null) onChange({ endMin: min === 0 ? MINUTES_PER_DAY : min });
        }}
        className={timeCls}
      />
      <NumberInput
        value={range.stepMin}
        min={MIN_HOURLY_STEP}
        max={MINUTES_PER_DAY}
        step={15}
        onCommit={(n) => onChange({ stepMin: n })}
        tipText={t('schedule.hourly.stepTip', { min: String(MIN_HOURLY_STEP) })}
        suffix={t('schedule.hourly.stepSuffix')}
      />
    </div>
  );
}

/** 一个小数字输入框：只在解析得出来的时候提交，半截的值不会把视图弄塌
 *  （和三段格的 `BoundInput` 同一条规矩）。 */
function NumberInput({
  value,
  min,
  max,
  step = 1,
  onCommit,
  tipText,
  suffix,
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  onCommit: (n: number) => void;
  tipText: string;
  suffix?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const n = Number(draft);
    if (Number.isFinite(n)) onCommit(n);
    setDraft(null);
  };
  return (
    <span className="inline-flex items-center gap-0.5" {...tip(tipText)}>
      <input
        type="number"
        min={min}
        max={max}
        step={step}
        value={draft ?? value}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            commit();
            (e.target as HTMLInputElement).blur();
          }
          if (e.key === 'Escape') setDraft(null);
        }}
        className="w-11 rounded border border-[var(--color-border)] bg-[var(--color-bg)] px-1 py-0.5 text-center text-caption tabular-nums text-[var(--color-fg)] outline-none focus:border-[var(--color-accent)]"
      />
      {suffix && <span className="text-micro text-[var(--color-fg-dim)]">{suffix}</span>}
    </span>
  );
}
