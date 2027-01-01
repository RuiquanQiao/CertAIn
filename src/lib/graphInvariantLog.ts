import type { Task, TaskRelation, TimeBlock } from '@/types/domain';
import type { TaskTreeIndex } from './taskTree';
import { computeLayout, precedencePorts } from './graphLayout';
import { computeTimeAxisLayout } from './graphTimeLayout';

/**
 * Graph invariant log — 关系图公理的运行时审计。
 *
 * 每一笔位置写入（自动或手动）都会留一条记录；自动写入还会对照公理做检查，
 * 违规时 `console.warn('[graph:违规] …')`。审计规则与 docs/views/graph.md
 * 的公理一一对应：
 *
 *  - P0/钢筋 · 向量即真理(`auditRebarVectors`):任何布局产出的最终状态里,
 *    每条跨根 precedence 线的"端口→端口"向量必须等于存库的 railDx/railDy。
 *    没有"尺寸变化豁免"——尺寸变了,执法 pass 就必须平移线另一端把向量保住。
 *    尚未捕获向量的线(railDx undefined)跳过。挂载中的画布还有第二道岗:
 *    TaskGraphView 的钢筋日志按渲染几何对照存库向量,拖拽进行中除外。
 *  - P2 (2026-07-12 修订) · 自动写入可以平移子节点,但只能是"容器内钢筋跟随"
 *    (同容器内先后线另一端变尺寸,这一端刚性跟随)。已无廉价的"是否刚性跟随"
 *    判据,故撤下"绝不动子节点"这条硬审计;每笔移动的正确性由向量审计
 *    (`auditRebarVectors`)兜底——跟随若折弯了已捕获的线,那里会点名。
 *  - P1 · 静止不重叠:结算后的最终状态里,任何无祖先关系的两个盒子不得重叠。
 *  - P3 · 本周对齐:结算后每个根的 X 必须等于时间轴给它的槽位。
 *
 * 手动路径:用户改线只有两种合法方式:(1) 直接拖动任务的位置(落子时 commit
 * 会把被拖子树相邻的线换基线);(2) 新建/删除线。resize/加子任务/标题变长
 * 属于尺寸变化,不豁免——提交后的状态同样要过向量审计(挂载中的钢筋日志
 * 在 onChange 刷新后自动核对)。`userEditedId` 仅作记录标注。
 *
 * 全部记录进一个环形缓冲,浏览器控制台里用 `__graphLog` 随时翻看;
 * `__graphLog.filter(e => e.violations.length)` 直接列出所有违规。
 */

export type GraphWriteSource =
  | 'enter-anchor' // Layer 1 进入时全量重锚
  | 'live-separate' // Layer 1 即时补种/包络分离
  | 'exit-settle' // 离开视图的结算
  | 'manual-drop'
  | 'manual-resize'
  | 'manual-add-child'
  | 'manual-connect'
  | 'manual-detach';

export interface GraphLogEntry {
  at: number;
  source: GraphWriteSource | string;
  /** One line per moved task: `title (id6): (x,y) → (x,y)` */
  moves: string[];
  violations: string[];
}

const MAX_ENTRIES = 300;
const ring: GraphLogEntry[] = [];
declare global {
  interface Window {
    __graphLog?: GraphLogEntry[];
  }
}
if (typeof window !== 'undefined') window.__graphLog = ring;

/** Audits run on every data change; identical repeat findings are recorded
 *  once per tag until they change (no console spam for a lingering state). */
const lastAuditSig = new Map<string, string>();

function push(entry: GraphLogEntry): void {
  ring.push(entry);
  if (ring.length > MAX_ENTRIES) ring.splice(0, ring.length - MAX_ENTRIES);
  if (entry.violations.length > 0) {
    console.warn(`[graph:违规] ${entry.source}\n` + entry.violations.join('\n'), entry);
  } else if (entry.moves.length > 0) {
    console.info(`[graph] ${entry.source}: ${entry.moves.length} 个任务被移动`, entry.moves);
  }
}

/** Push an audit result, deduped: skipped when this tag's findings are
 *  byte-identical to the previous run (violations clearing resets the sig). */
function pushAudit(tag: string, violations: string[]): void {
  const sig = violations.join('\n');
  if (lastAuditSig.get(tag) === sig) return;
  lastAuditSig.set(tag, sig);
  if (violations.length === 0) return;
  push({ at: Date.now(), source: `audit:${tag}`, moves: [], violations });
}

const short = (id: string) => id.slice(0, 6);
const label = (t: Task | undefined, id: string) =>
  t ? `${t.title.slice(0, 24)}(${short(id)})` : short(id);

/**
 * Record a batch of position writes for the `__graphLog` ring. Correctness of
 * the moves is audited separately by the vector / overlap / week-anchor audits;
 * this just logs what moved (and stamps the operated id for manual sources).
 * Call BEFORE persisting so the batch is visible even if the write later fails.
 */
export function recordGraphWrites(
  source: GraphWriteSource,
  before: Task[],
  writes: Map<string, { graphX: number; graphY: number }>,
  _index: TaskTreeIndex,
  /** Manual sources: the task the user is directly operating — recorded on
   *  the entry for debugging. (钢筋审计已改为向量制,见 `auditRebarVectors`:
   *  写入批次本身不再按"群内偏移"判罚,基准是存库向量。) */
  userEditedId?: string,
): void {
  if (writes.size === 0) return;
  const byId = new Map(before.map((t) => [t.id, t] as const));
  const moves: string[] = [];
  for (const [id, p] of writes) {
    const t = byId.get(id);
    moves.push(
      `${label(t, id)}: (${t?.graphX ?? '∅'},${t?.graphY ?? '∅'}) → (${p.graphX},${p.graphY})`,
    );
  }

  // P2 (amended 2026-07-12): automatic layout may now translate a CHILD, but
  // only as a rigid rebar follow inside its container (an intra-container
  // precedence line whose other end resized). There is no cheap "was this a
  // rigid follow" test here, so the blanket "never move a child" violation is
  // retired; correctness of every move is caught downstream by the vector audit
  // (`auditRebarVectors`) — a follow that broke a captured line is flagged there.
  const violations: string[] = [];
  const srcLabel = userEditedId !== undefined ? `${source} (op:${short(userEditedId)})` : source;
  push({ at: Date.now(), source: srcLabel, moves, violations });
}

/**
 * P0/钢筋 audit · 布局产出的最终状态里,每条 precedence 线的实际"端口→端口"
 * 向量必须等于存库的 railDx/railDy(存库即真理;没有尺寸变化豁免——尺寸变了
 * 就该由执法 pass 平移线另一端保住向量)。这是 `REBAR_SOFT_CASES`(钢筋铁律,
 * graphLayout.ts)的执法工具:任何不属于那三个例外的漂移都在这里被点名,所以
 * 违规是被报出来、不是静默渲染。尚未捕获向量的线跳过;成环任务群在一端变尺寸
 * 后数学上无法完美刚性,残余失配会被这里持续点名(解法:用户拖一下重排,落子换基线)。
 */
export function auditRebarVectors(
  tag: string,
  tasks: Task[],
  index: TaskTreeIndex,
  relations: TaskRelation[],
  heights?: Map<string, number>,
  titleHeights?: Map<string, number>,
): void {
  const layout = computeLayout(tasks, index, heights, titleHeights);
  const byId = new Map(tasks.map((t) => [t.id, t] as const));
  const violations: string[] = [];
  for (const r of relations) {
    if (r.type !== 'precedes') continue;
    if (r.railDx === undefined || r.railDy === undefined) continue; // not captured yet
    // A captured vector is enforced at every level (cross-root AND intra-
    // container), so the audit checks every captured line. Degenerate in-subtree
    // edges never get a vector (capture skips them), so `railDx undefined` above
    // already excludes them.
    const a = layout.byId.get(r.fromTaskId);
    const b = layout.byId.get(r.toTaskId);
    if (!a || !b) continue;
    // Ports are ALWAYS right→left (THE PRECEDENCE PORT LAW), so the audit reads a
    // fixed port — a mis-placed box surfaces as a vector mismatch instead of
    // hiding behind a re-derived, flipped side (the old eyeball-only blind spot).
    const { s, t } = precedencePorts(a, b);
    const dx = t.x - s.x;
    const dy = t.y - s.y;
    if (Math.abs(dx - r.railDx) > 1 || Math.abs(dy - r.railDy) > 1) {
      violations.push(
        `P0/钢筋: 线形 ≠ 存库向量 ${label(byId.get(r.fromTaskId), r.fromTaskId)} → ` +
          `${label(byId.get(r.toTaskId), r.toTaskId)}: ` +
          `存(${Math.round(r.railDx)},${Math.round(r.railDy)}) 实(${Math.round(dx)},${Math.round(dy)})`,
      );
    }
  }
  pushAudit(`${tag}:rebar`, violations);
}

/**
 * P1 audit · 静止状态下,任何无祖先关系的两个盒子都不得重叠。
 * Run on the state a settle/live pass PRODUCED (its own geometry inputs), so
 * a reported pair means the algorithm itself left an overlap behind.
 */
export function auditRestOverlaps(
  tag: string,
  tasks: Task[],
  index: TaskTreeIndex,
  heights?: Map<string, number>,
  titleHeights?: Map<string, number>,
): void {
  const layout = computeLayout(tasks, index, heights, titleHeights);
  const isAncestor = (a: string, b: string): boolean => {
    for (let cur = index.parentOf.get(b); cur !== undefined; cur = index.parentOf.get(cur)) {
      if (cur === a) return true;
    }
    return false;
  };
  const nodes = layout.nodes;
  // Sweep along x instead of testing every pair: this runs on every live
  // layout pass, and all-pairs over ~1000 nodes was ~150 ms of the graph's
  // opening (measured in the installed app). Sorted by left edge, once a box
  // starts at or past A's right edge so does every later one — none can
  // overlap A. Same pairs, reported in the same (layout) order as before.
  const byX = nodes.map((_, i) => i).sort((a, b) => nodes[a]!.x - nodes[b]!.x);
  const pairs: Array<[number, number, number, number]> = []; // i, j, ovX, ovY
  for (let s = 0; s < byX.length; s++) {
    const A = nodes[byX[s]!]!;
    const ar = A.x + A.w;
    for (let u = s + 1; u < byX.length; u++) {
      const B = nodes[byX[u]!]!;
      if (B.x >= ar) break;
      const ovX = Math.min(ar, B.x + B.w) - Math.max(A.x, B.x);
      const ovY = Math.min(A.y + A.h, B.y + B.h) - Math.max(A.y, B.y);
      if (ovX <= 0 || ovY <= 0) continue;
      pairs.push([Math.min(byX[s]!, byX[u]!), Math.max(byX[s]!, byX[u]!), ovX, ovY]);
    }
  }
  pairs.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const violations: string[] = [];
  for (const [i, j, ovX, ovY] of pairs) {
    const A = nodes[i]!;
    const B = nodes[j]!;
    const ai = A.task.id;
    const bi = B.task.id;
    if (isAncestor(ai, bi) || isAncestor(bi, ai)) continue;
    violations.push(
      `P1: 无父子关系的盒子重叠 ${label(A.task, ai)} ↔ ${label(B.task, bi)} ` +
        `(穿透 ${Math.round(ovX)}×${Math.round(ovY)}px)`,
    );
  }
  pushAudit(tag, violations);
}

/**
 * P3 audit · 结算后,每个根的 X 必须落在时间轴给它的槽位上
 * (锚贴周竖线,其余成员按钢筋偏移跟随)。只在结算刚结束时有意义。
 */
export function auditWeekAnchors(
  tag: string,
  tasks: Task[],
  index: TaskTreeIndex,
  blocks: TimeBlock[],
  heights?: Map<string, number>,
  titleHeights?: Map<string, number>,
): void {
  const ax = computeTimeAxisLayout(tasks, index, blocks, heights, titleHeights);
  const byId = new Map(tasks.map((t) => [t.id, t] as const));
  const violations: string[] = [];
  for (const [rid, p] of ax.positions) {
    const t = byId.get(rid);
    if (!t || t.graphX === undefined) continue;
    if (Math.abs((t.graphX ?? 0) - p.graphX) > 0.5) {
      violations.push(
        `P3: 根未对齐时间轴槽位 ${label(t, rid)}: 存储 x=${t.graphX}, 应为 x=${p.graphX}`,
      );
    }
  }
  pushAudit(tag, violations);
}
