import type { Task, TimeBlock } from '@/types/domain';
import { STATUS_DONE } from '@/types/domain';
import type { TaskTreeIndex } from './taskTree';
import { atLocalMinute } from './calendarDays';

/**
 * The day cut into MORNING / AFTERNOON / EVENING, and what each third actually
 * went into.
 *
 * WHY (2026-08-17): people remember a day as a morning, an afternoon and an
 * evening, and want to see what each of them went into.
 * The Calendar already cuts the week this way, but it cuts it by DEADLINE —
 * what is due. This cuts the same week by what was actually worked, so the two
 * views answer "what did I mean to do" and "what did I do" in the same shape.
 *
 * ── Two decisions worth stating ──────────────────────────────────────────
 *
 * 1. THE THREE PARTS PARTITION THE WHOLE DAY. The user named 6–11 / 11–16 /
 *    16–21, which are the hours they normally work, not a partition — it
 *    leaves 21:00–06:00 homeless. Time logged at 05:00 or at midnight is still
 *    time spent, and a view that silently drops it is lying about the day. So
 *    for CREDITING, only the two INNER boundaries are real (default 11:00 and
 *    16:00): morning runs from midnight, evening runs to midnight. Both are
 *    user-adjustable — a different routine moves the boundaries, it doesn't get
 *    a different view.
 *
 *    But painting the morning panel all the way from midnight left a tall blank
 *    slab of empty night on top of it (same for evening below), so the user
 *    (2026-08-17) asked for the panels to be cropped to their working window
 *    without dropping any time. Hence two more, VISUAL-ONLY bounds
 *    (`morningStart` 6, `eveningEnd` 21): they crop where the morning/evening
 *    panels are PAINTED, but time logged before `morningStart` still credits to
 *    morning and time after `eveningEnd` still credits to evening — it simply
 *    isn't drawn. So the "nothing is dropped" guarantee holds; the outer bounds
 *    only decide how much empty night the grid wastes on paint. Also
 *    user-adjustable, for the same reason the inner ones are.
 *
 * 2. A "MAIN TASK" IS ONE WITH CHILDREN. A bare leaf is usually a small detail,
 *    while a task with subtasks is usually tied to a purpose. So a lap on a
 *    leaf is credited to its NEAREST ancestor that
 *    has children — the smallest unit that still means something. A worked
 *    task that already has children is its own main task, and a childless task
 *    with no parent is too (there is nothing above it to credit).
 */

export type DayPartKey = 'morning' | 'afternoon' | 'evening';

/** i18n keys are shared with the Calendar so the two views can't drift apart. */
export const DAY_PART_LABEL_KEY: Record<DayPartKey, string> = {
  morning: 'calendar.block.morning',
  afternoon: 'calendar.block.afternoon',
  evening: 'calendar.block.night',
};

/**
 * Two REAL inner bounds that partition and credit the day, plus two VISUAL-ONLY
 * outer bounds that only crop where the morning/evening panels are painted (see
 * the header note, decision 1). `morningStart`/`eveningEnd` never move a minute
 * of logged time between parts — they just trim the empty night off the paint.
 */
export interface DayPartBounds {
  /** Hour the afternoon starts (default 11). A real inner boundary. */
  afternoonStart: number;
  /** Hour the evening starts (default 16). A real inner boundary. */
  eveningStart: number;
  /** Hour the MORNING PANEL is painted from (default 6). Visual only: time
   *  logged before it still credits to morning, it just isn't drawn. Optional
   *  so prefs stored before this existed still read (defaults apply). */
  morningStart?: number;
  /** Hour the EVENING PANEL is painted to (default 21). Visual only: time
   *  logged after it still credits to evening, it just isn't drawn. */
  eveningEnd?: number;
}

export const DEFAULT_DAY_PART_BOUNDS: DayPartBounds = {
  morningStart: 6,
  afternoonStart: 11,
  eveningStart: 16,
  eveningEnd: 21,
};

/** Keep all four bounds ordered and inside the day, so a half-typed value can
 *  never produce a negative or zero-width part / panel. The outer two are
 *  clamped INSIDE their own panel (morningStart < afternoonStart, eveningEnd >
 *  eveningStart) and default to the working-window 6 / 21 when absent. */
export function normaliseBounds(b: DayPartBounds): DayPartBounds {
  const afternoonStart = Math.min(22, Math.max(1, Math.round(b.afternoonStart)));
  const eveningStart = Math.min(23, Math.max(afternoonStart + 1, Math.round(b.eveningStart)));
  const morningStart = Math.min(
    afternoonStart - 1,
    Math.max(0, Math.round(b.morningStart ?? DEFAULT_DAY_PART_BOUNDS.morningStart!)),
  );
  const eveningEnd = Math.max(
    eveningStart + 1,
    Math.min(24, Math.round(b.eveningEnd ?? DEFAULT_DAY_PART_BOUNDS.eveningEnd!)),
  );
  return { morningStart, afternoonStart, eveningStart, eveningEnd };
}

/**
 * The hours a panel is PAINTED between — the working window. The two inner
 * bounds partition and credit the day (`dayPartSpans`); these crop only the
 * paint, so the empty night doesn't stretch the morning/evening panels into
 * tall blanks. Time logged outside the window still credits to the panel's
 * total (that's `summariseDayParts`, which ignores these) — it just isn't drawn.
 */
export function dayPartDrawHours(
  key: DayPartKey,
  bounds: DayPartBounds,
): { startHour: number; endHour: number } {
  const { morningStart, afternoonStart, eveningStart, eveningEnd } = normaliseBounds(bounds);
  switch (key) {
    case 'morning':
      return { startHour: morningStart!, endHour: afternoonStart };
    case 'afternoon':
      return { startHour: afternoonStart, endHour: eveningStart };
    case 'evening':
      return { startHour: eveningStart, endHour: eveningEnd! };
  }
}

export interface DayPartSpan {
  key: DayPartKey;
  /** Absolute ms. `[startMs, endMs)`. */
  startMs: number;
  endMs: number;
}

/** The day's three spans, back to back, covering the whole calendar day.
 *  The bounds are WALL-CLOCK hours — "afternoon starts at 12" means 12:00 on
 *  the clock even on a DST switch day, which is 23 or 25 hours long
 *  (docs/relation-graph.md V4). */
export function dayPartSpans(dayStartMs: number, bounds: DayPartBounds): DayPartSpan[] {
  const { afternoonStart, eveningStart } = normaliseBounds(bounds);
  const afternoonMs = atLocalMinute(dayStartMs, afternoonStart * 60);
  const eveningMs = atLocalMinute(dayStartMs, eveningStart * 60);
  return [
    { key: 'morning', startMs: dayStartMs, endMs: afternoonMs },
    { key: 'afternoon', startMs: afternoonMs, endMs: eveningMs },
    { key: 'evening', startMs: eveningMs, endMs: atLocalMinute(dayStartMs, 24 * 60) },
  ];
}

/** One "main task" and how far this third of the day pushed it. */
export interface MainTaskSlice {
  taskId: string;
  title: string;
  /** Type colour, or undefined for the dimmed default. */
  color?: string;
  /** Time in THIS span credited to this main task (its own laps + descendants'). */
  ms: number;
  /**
   * WHICH STRETCH of the task this third of the day covered, as fractions of
   * the task's whole life — `{ startPct: 0.3, endPct: 0.5 }` means "this
   * afternoon did the 30%→50% part of it".
   *
   * Present ONLY for a task that is DONE. That restriction is the point, not a
   * limitation: once a task is closed its total is settled, so "this was the
   * 30–50% stretch" is a fact. While it is still open there is no denominator
   * that isn't a guess — an estimate is a wish, and the time spent so far
   * makes every session look like it finished the job. So an unfinished task
   * simply doesn't get this treatment (2026-08-17).
   *
   * The denominator is the task's TOTAL RECORDED TIME across its whole history,
   * subtree included — not its estimate.
   */
  span?: { startPct: number; endPct: number };
  /** True when the task is closed, i.e. `span` is meaningful. */
  done: boolean;
  /** When this slice is a `display` header, the worked children shown indented
   *  beneath it. Absent / empty for a plain row. */
  children?: MainTaskSlice[];
}

export interface DayPartSummary extends DayPartSpan {
  /** Wall-clock time logged inside this span. */
  totalMs: number;
  /** Heaviest first. */
  mains: MainTaskSlice[];
  /** The span's blocks, CLIPPED to it — what the click-through card renders. */
  blocks: TimeBlock[];
  /** Colour of the type that took the MOST time in this span — the "what mostly
   *  happened here" cue, used to tint the panel frame + label the same way a
   *  Session frame is coloured by its dominant type. Undefined when the span is
   *  empty or nothing worked here carries a type colour. */
  dominantColor?: string;
  /** What the PANEL lists — a reduction of the full click-through tree down to
   *  "what I mainly did in this third". See `buildDayPartDisplay`. */
  display: MainTaskSlice[];
  /** True when some task was CLOSED (`completedAt`) inside this span's window —
   *  even with little or no time logged. Closing something out redeems a thin
   *  part, so it's the exemption from the "failure" label. */
  finishedHere: boolean;
  /** Ids of the tasks CLOSED in this span's window — the ones that caused
   *  `finishedHere`. */
  finishedTaskIds: string[];
  /** Those same closed tasks as full slices (name / colour / progress stretch),
   *  so a thin part the exemption spared can render its redeemer as a normal BAR
   *  — the same as any other task — instead of a bare tick. */
  finishedSlices: MainTaskSlice[];
}

/**
 * Nearest self-or-ancestor that has children. Falls back to the task itself
 * when nothing above it qualifies, so every lap lands somewhere.
 */
export function mainTaskIdOf(taskId: string, index: TaskTreeIndex): string {
  const seen = new Set<string>();
  let cur: string | undefined = taskId;
  while (cur !== undefined && !seen.has(cur)) {
    if ((index.childrenOf.get(cur)?.length ?? 0) > 0) return cur;
    seen.add(cur);
    cur = index.parentOf.get(cur);
  }
  return taskId;
}

/**
 * Cut one day into its three parts and summarise each.
 *
 * Blocks are CLIPPED at every boundary rather than assigned whole: a lap from
 * 10:45 to 11:30 really was 15 minutes of morning and 30 of afternoon, and
 * rounding it to one side would put minutes in a third of the day where the
 * user was demonstrably not at the desk.
 */
export function summariseDayParts(opts: {
  dayStartMs: number;
  /** This day's blocks — what the cells show. */
  blocks: TimeBlock[];
  /** EVERY block ever recorded. A finished task's progress stretch is measured
   *  against its whole history, so this day's slice alone can't answer it. */
  allBlocks: TimeBlock[];
  tasksById: Map<string, Task>;
  index: TaskTreeIndex;
  bounds: DayPartBounds;
  /** Clock for still-open blocks. */
  nowMs: number;
  /** A task's type colour; falsy → the dimmed foreground. */
  typeColorOf: (task: Task) => string | undefined;
  /** Label for a block whose task has since been deleted. */
  deletedLabel: string;
}): DayPartSummary[] {
  const {
    dayStartMs,
    blocks,
    allBlocks,
    tasksById,
    index,
    bounds,
    nowMs,
    typeColorOf,
    deletedLabel,
  } = opts;

  /** Every ancestor of `taskId`, itself included — so one pass over history can
   *  bucket a lap into every subtree that contains it. */
  const ancestorsOf = (taskId: string): string[] => {
    const chain: string[] = [];
    const seen = new Set<string>();
    let cur: string | undefined = taskId;
    while (cur !== undefined && !seen.has(cur)) {
      chain.push(cur);
      seen.add(cur);
      cur = index.parentOf.get(cur);
    }
    return chain;
  };

  // Every closed task's id + completion moment — for the per-span "was something
  // closed out here" check (the failure-label exemption) and for showing WHICH
  // task redeemed a thin part.
  const completedTasks: Array<{ id: string; at: number }> = [];
  for (const task of tasksById.values()) {
    if (task.completedAt !== undefined) completedTasks.push({ id: task.id, at: task.completedAt });
  }

  // Whole-history subtree totals, one pass. This is the denominator for the
  // progress stretch of a finished task.
  const subtreeTotalMs = new Map<string, number>();
  for (const b of allBlocks) {
    const ms = Math.max(0, (b.endedAt ?? nowMs) - b.startedAt);
    if (ms === 0) continue;
    for (const a of ancestorsOf(b.taskId)) {
      subtreeTotalMs.set(a, (subtreeTotalMs.get(a) ?? 0) + ms);
    }
  }

  return dayPartSpans(dayStartMs, bounds).map((span) => {
    const clipped: TimeBlock[] = [];
    const ownMs = new Map<string, number>();
    let totalMs = 0;

    for (const b of blocks) {
      const start = Math.max(span.startMs, b.startedAt);
      const end = Math.min(span.endMs, b.endedAt ?? nowMs);
      if (end <= start) continue;
      clipped.push({ ...b, startedAt: start, endedAt: end });
      totalMs += end - start;
      ownMs.set(b.taskId, (ownMs.get(b.taskId) ?? 0) + (end - start));
    }

    const byMain = new Map<string, number>();
    for (const [taskId, ms] of ownMs) {
      const mainId = mainTaskIdOf(taskId, index);
      byMain.set(mainId, (byMain.get(mainId) ?? 0) + ms);
    }

    // Dominant type of this span, by time credited to it — the frame/label
    // colour (mirrors the Session frame's dominant-type colour).
    const typeMs = new Map<string, number>();
    for (const [taskId, ms] of ownMs) {
      const ty = tasksById.get(taskId)?.type;
      if (ty) typeMs.set(ty, (typeMs.get(ty) ?? 0) + ms);
    }
    let domType: string | undefined;
    let domTypeMs = -1;
    for (const [ty, ms] of typeMs) {
      if (ms > domTypeMs) {
        domTypeMs = ms;
        domType = ty;
      }
    }
    let dominantColor: string | undefined;
    if (domType !== undefined) {
      for (const [taskId] of ownMs) {
        const task = tasksById.get(taskId);
        if (task?.type === domType) {
          dominantColor = typeColorOf(task);
          break;
        }
      }
    }

    // Build a slice (title / colour / progress stretch) for any task at any
    // depth — shared by `mains` and by the display tree. The progress `span`
    // is measured over the task's whole recorded history (subtree included),
    // which is why it needs `allBlocks`, not just this span's clip.
    const makeSlice = (taskId: string, ms: number): MainTaskSlice => {
      const task = tasksById.get(taskId);
      const done = task?.status === STATUS_DONE;
      const total = subtreeTotalMs.get(taskId) ?? 0;

      let before = 0;
      let within = 0;
      if (done && total > 0) {
        for (const b of allBlocks) {
          if (!ancestorsOf(b.taskId).includes(taskId)) continue;
          const bStart = b.startedAt;
          const bEnd = b.endedAt ?? nowMs;
          before += Math.max(0, Math.min(bEnd, span.startMs) - bStart);
          within += Math.max(0, Math.min(bEnd, span.endMs) - Math.max(bStart, span.startMs));
        }
      }

      return {
        taskId,
        title: task?.title ?? deletedLabel,
        color: task ? typeColorOf(task) : undefined,
        ms,
        done,
        span:
          done && total > 0 && within > 0
            ? {
                startPct: Math.min(1, before / total),
                endPct: Math.min(1, (before + within) / total),
              }
            : undefined,
      };
    };

    const mains: MainTaskSlice[] = [...byMain.entries()]
      .map(([taskId, ms]) => makeSlice(taskId, ms))
      .sort((a, b) => b.ms - a.ms);

    // In-part subtree time per task (own + descendants inside THIS span), rolled
    // up from the direct `ownMs`. This is the denominator the display reduction
    // reasons about — "what share of this third did each task own".
    const subtreeInPart = new Map<string, number>();
    for (const [taskId, ms] of ownMs) {
      for (const a of ancestorsOf(taskId)) {
        subtreeInPart.set(a, (subtreeInPart.get(a) ?? 0) + ms);
      }
    }

    const display = buildDayPartDisplay({
      subtreeMs: subtreeInPart,
      total: totalMs,
      index,
      // A goal is a ROOT (no parent) — the app derives goal-ness structurally,
      // not from a flag (cf. TaskAnalyticsView / TaskSwimlaneView).
      isGoal: (id) => !index.parentOf.has(id),
      makeSlice,
    });

    const finishedTaskIds = completedTasks
      .filter((c) => c.at >= span.startMs && c.at < span.endMs)
      .map((c) => c.id);
    const finishedHere = finishedTaskIds.length > 0;
    const finishedSlices = finishedTaskIds.map((id) => makeSlice(id, subtreeInPart.get(id) ?? 0));

    return {
      ...span,
      totalMs,
      mains,
      blocks: clipped,
      dominantColor,
      display,
      finishedHere,
      finishedTaskIds,
      finishedSlices,
    };
  });
}

/**
 * A task "took" the part when it owns this share of the part's time or more.
 * A named constant, not a magic number; easy to lift into a pref later.
 */
export const DAY_PART_DOMINANCE = 0.7;

/**
 * THE BAR A THIRD OF THE DAY HAS TO CLEAR: 2h (2026-09-04). A day counts only if
 * each of its three parts got at least 2h — so the day's standard is
 * 6h of real work spread over its three thirds, and anything under 2h in a part
 * is 荒废. It used to be 1h, which passed a morning that had barely started.
 */
export const DAY_PART_QUALIFY_MS = 2 * 3_600_000;

/**
 * Inside 荒废, the line between "barely anything" and "some real work, just not
 * enough": under 1h the part is dead and reads grey; between 1h and the bar it
 * keeps its dominant-type colour on the frame (see `dayPartVerdict`).
 */
export const DAY_PART_TRACE_MS = 3_600_000;

/**
 * The panel's verdict on one third of the day. Four states, three thresholds:
 *
 *  • `met`   — cleared `DAY_PART_QUALIFY_MS`, **or** closed a task out here.
 *    Finishing something redeems a thin part however few the minutes were —
 *    that's the whole point of a third (2026-08-20). A part can be `met`
 *    while it's still running: clearing the bar is a fact, not a retrospect.
 *  • `open`  — still running and not there yet. No verdict exists: while a
 *    third is still going you can't call it wasted, so it just shows what's
 *    been done so far, however little. Future parts are `open` too, and stay
 *    unjudged.
 *  • `thin`  — ended, 1h–2h, nothing closed. Real work happened, it just didn't
 *    make the bar: the frame KEEPS its dominant-type colour, but the panel
 *    lists nothing — you click for the breakdown card (2026-09-04: a part with
 *    little time in it has a short card anyway).
 *  • `dead`  — ended, under 1h (an empty past part included), nothing closed.
 *    A slept-through morning or a phone-shaped evening: grey frame, grey word.
 *
 * `thin` and `dead` are BOTH 荒废 — they differ only in how loudly the panel
 * says so. Neither lists task bars.
 */
export type DayPartVerdict = 'open' | 'met' | 'thin' | 'dead';

export function dayPartVerdict(
  summary: Pick<DayPartSummary, 'endMs' | 'totalMs' | 'finishedHere'>,
  nowMs: number,
): DayPartVerdict {
  if (summary.finishedHere || summary.totalMs >= DAY_PART_QUALIFY_MS) return 'met';
  if (nowMs < summary.endMs) return 'open';
  return summary.totalMs >= DAY_PART_TRACE_MS ? 'thin' : 'dead';
}

/**
 * Reduce the part's worked tree to WHAT THE PANEL LISTS — "what I mainly did in
 * this third", a subtraction on the full click-through card (2026-08-18):
 *
 *  1. GOALS ARE NEVER THE HEADLINE. A goal — a ROOT task, no parent (the app's
 *     structural definition) — is a 10–20-day thing; its name says nothing about
 *     a morning. So every goal is expanded into its worked children, and the
 *     highest NON-goal tasks (a goal's children, or a childless root) become the
 *     candidates.
 *  2. IF ONE NON-GOAL NODE OWNS ≥70% of the part (found leaf-first, walking up —
 *     a parent's time includes its children's), that third was about that one
 *     thing: show only it, at the SMALLEST 辈分 that still clears 70% (a sub-task
 *     headlines over its container when it alone carries the part).
 *  3. OTHERWISE it's MULTI-FOOT: nothing owns the part. Show the FEWEST heavy
 *     candidates whose share CUMULATIVELY passes 70%, each drilled to the deepest
 *     PARENT that still single-owns it (a foot names a grouping parent, not a bare
 *     leaf — that's the single-dominant case's job) — "a few 辈分-smallest parents
 *     that together clear 70%". The lighter tail is simply dropped from the panel
 *     (the click-through card still holds the whole tree), so the headline reads
 *     at a glance instead of ten equal bars.
 *  4. For each shown task, the child rule: only when its children genuinely SPLIT
 *     it (none ≥70% of it) do they get listed, indented under it — a lone owner
 *     child was already drilled INTO by 2/3, so it's the header, not a sub-row.
 *
 *  On top of all of this, the caller force-shows every task CLOSED in the part,
 *  however little time it took — finishing something is the point of the third.
 */
function buildDayPartDisplay(opts: {
  /** In-part subtree time per task. */
  subtreeMs: Map<string, number>;
  /** The part's total time — the dominance denominator. */
  total: number;
  index: TaskTreeIndex;
  isGoal: (taskId: string) => boolean;
  makeSlice: (taskId: string, ms: number) => MainTaskSlice;
}): MainTaskSlice[] {
  const { subtreeMs, total, index, isGoal, makeSlice } = opts;
  if (subtreeMs.size === 0) return [];

  const msOf = (id: string) => subtreeMs.get(id) ?? 0;
  const workedChildren = (id: string): string[] =>
    (index.childrenOf.get(id) ?? [])
      .filter((c) => msOf(c) > 0)
      .sort((a, b) => msOf(b) - msOf(a));

  // One row: the header alone when a single child owns it (that child would be
  // redundant with the parent), else the header with its worked children.
  const itemize = (id: string): MainTaskSlice => {
    const node = makeSlice(id, msOf(id));
    const wc = workedChildren(id);
    if (wc.length === 0) return node;
    if (wc.length === 1 || msOf(wc[0]!) > DAY_PART_DOMINANCE * msOf(id)) return node;
    return { ...node, children: wc.map((c) => makeSlice(c, msOf(c))) };
  };

  // Drill a foot to its 辈分-smallest PARENT: while one child single-owns the
  // node (its only worked child, or a child ≥70% of it) AND that child is itself
  // a parent, descend — the child groups the same time more specifically. Stop
  // before a terminal LEAF: a multi-foot foot names a grouping parent, not a bare
  // leaf (the single-dominant branch, by contrast, does bottom out at the leaf).
  // A node whose children genuinely split is already the deepest grouping; a node
  // with no worked children is its own smallest unit.
  const deepestParent = (id: string): string => {
    let d = id;
    for (;;) {
      const wc = workedChildren(d);
      if (wc.length === 0) break;
      const owner =
        wc.length === 1 || msOf(wc[0]!) > DAY_PART_DOMINANCE * msOf(d) ? wc[0]! : undefined;
      if (owner === undefined) break; // children split → d is the grouping parent
      if (workedChildren(owner).length === 0) break; // owner is a leaf → keep d
      d = owner;
    }
    return d;
  };

  // Roots = worked tasks with no parent (every ancestor of a worked task also
  // carries subtree time, so a root is one whose parent is absent).
  const roots = [...subtreeMs.keys()].filter((id) => index.parentOf.get(id) === undefined);

  // Highest non-goal tasks: expand each goal into its worked children so a goal
  // is never itself a headline. An empty goal (direct time, no children) is kept
  // rather than dropped.
  const candidates: string[] = [];
  const stack = [...roots];
  const seen = new Set<string>();
  while (stack.length) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    if (isGoal(id)) {
      const wc = workedChildren(id);
      if (wc.length) {
        stack.push(...wc);
        continue;
      }
    }
    candidates.push(id);
  }

  // Dominance: the smallest task still owning ≥70% of the part.
  const dominant = candidates.find((id) => total > 0 && msOf(id) > DAY_PART_DOMINANCE * total);
  if (dominant !== undefined) {
    let d = dominant;
    for (;;) {
      const deeper = workedChildren(d).find((c) => msOf(c) > DAY_PART_DOMINANCE * total);
      if (deeper === undefined) break;
      d = deeper;
    }
    return [itemize(d)];
  }

  // Multi-foot: no single node owns the part, so pick the FEWEST heavy
  // candidates whose part-share cumulatively clears 70% and drop the rest. The
  // cutoff is decided at the candidate level (stable subtree totals); each kept
  // foot is then drilled to its 辈分-smallest description for the actual row.
  const ranked = candidates.sort((a, b) => msOf(b) - msOf(a));
  const feet: string[] = [];
  let acc = 0;
  for (const id of ranked) {
    feet.push(id);
    acc += msOf(id);
    if (total > 0 && acc > DAY_PART_DOMINANCE * total) break;
  }
  return feet.map((id) => itemize(deepestParent(id)));
}
