import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DAY_PART_BOUNDS,
  dayPartDrawHours,
  dayPartSpans,
  dayPartVerdict,
  mainTaskIdOf,
  normaliseBounds,
  summariseDayParts,
} from './dayParts';
import { buildTaskTreeIndex } from './taskTree';
import type { Task, TaskRelation, TimeBlock } from '@/types/domain';

const DAY = new Date(2026, 7, 17, 0, 0, 0, 0).getTime(); // local midnight
const H = 3_600_000;
const at = (h: number, m = 0) => DAY + h * H + m * 60_000;

function task(id: string, title: string, status = 'todo'): Task {
  return { id, title, status, createdAt: DAY, updatedAt: DAY } as Task;
}
const contains = (parent: string, child: string): TaskRelation =>
  ({ id: `${parent}>${child}`, type: 'contains', fromTaskId: parent, toTaskId: child }) as TaskRelation;

const block = (id: string, taskId: string, from: number, to?: number): TimeBlock =>
  ({ id, taskId, startedAt: from, endedAt: to, source: 'auto', createdAt: from }) as TimeBlock;

/**
 *  goal ── week2 ── lecture2.1   (leaf)
 *              └─ lab1 ── part1  (leaf)
 *  solo (no parent, no children)
 */
const TASKS = [
  task('goal', 'COMP3320'),
  task('week2', 'week2 Measuring Performance'),
  task('lecture2.1', 'lecture2.1'),
  task('lab1', 'Lab 1'),
  task('part1', 'Part 1: Timer Resolution'),
  task('solo', 'Standalone chore'),
  task('solo2', 'Second chore'),
  task('solo3', 'Third chore'),
];
const RELS = [
  contains('goal', 'week2'),
  contains('week2', 'lecture2.1'),
  contains('week2', 'lab1'),
  contains('lab1', 'part1'),
];
const INDEX = buildTaskTreeIndex(TASKS, RELS);
const BY_ID = new Map(TASKS.map((t) => [t.id, t] as const));

function summarise(
  blocks: TimeBlock[],
  opts: {
    bounds?: typeof DEFAULT_DAY_PART_BOUNDS;
    allBlocks?: TimeBlock[];
    tasksById?: Map<string, Task>;
  } = {},
) {
  return summariseDayParts({
    dayStartMs: DAY,
    blocks,
    allBlocks: opts.allBlocks ?? blocks,
    tasksById: opts.tasksById ?? BY_ID,
    index: INDEX,
    bounds: opts.bounds ?? DEFAULT_DAY_PART_BOUNDS,
    nowMs: at(23),
    typeColorOf: () => undefined,
    deletedLabel: 'deleted',
  });
}

/** BY_ID with some tasks marked done. */
function withDone(...ids: string[]): Map<string, Task> {
  const m = new Map(BY_ID);
  for (const id of ids) m.set(id, { ...m.get(id)!, status: 'done' } as Task);
  return m;
}

describe('dayPartSpans', () => {
  it('partitions the whole day, back to back', () => {
    const spans = dayPartSpans(DAY, DEFAULT_DAY_PART_BOUNDS);
    expect(spans.map((s) => s.key)).toEqual(['morning', 'afternoon', 'evening']);
    expect(spans[0]!.startMs).toBe(DAY);
    expect(spans[2]!.endMs).toBe(DAY + 24 * H);
    expect(spans[0]!.endMs).toBe(spans[1]!.startMs);
    expect(spans[1]!.endMs).toBe(spans[2]!.startMs);
  });

  it('keeps the bounds ordered however they are typed', () => {
    // Outer bounds absent → the 6 / 21 working-window defaults fill in, clamped
    // inside their own panel.
    expect(normaliseBounds({ afternoonStart: 16, eveningStart: 11 })).toEqual({
      morningStart: 6,
      afternoonStart: 16,
      eveningStart: 17,
      eveningEnd: 21,
    });
    expect(normaliseBounds({ afternoonStart: -5, eveningStart: 99 })).toEqual({
      morningStart: 0, // clamped below afternoonStart (=1)
      afternoonStart: 1,
      eveningStart: 23,
      eveningEnd: 24, // clamped above eveningStart (=23)
    });
  });
});

describe('dayPartDrawHours', () => {
  it('paints only the working window, not the whole partition', () => {
    // Crediting morning is 0→11 and evening 16→24, but the PANELS are drawn
    // 6→11 and 16→21 — the empty night is cropped off the paint.
    const b = { morningStart: 6, afternoonStart: 11, eveningStart: 16, eveningEnd: 21 };
    expect(dayPartDrawHours('morning', b)).toEqual({ startHour: 6, endHour: 11 });
    expect(dayPartDrawHours('afternoon', b)).toEqual({ startHour: 11, endHour: 16 });
    expect(dayPartDrawHours('evening', b)).toEqual({ startHour: 16, endHour: 21 });
  });

  it('the visual crop does NOT change what a part credits', () => {
    // 05:00–06:00 is before the painted morning window yet still lands in the
    // morning total; 22:00–23:00 is after the painted evening window yet still
    // lands in the evening total. The crop only trims paint.
    const parts = summarise(
      [block('a', 'part1', at(5), at(6)), block('b', 'part1', at(22), at(23))],
      { bounds: { morningStart: 6, afternoonStart: 11, eveningStart: 16, eveningEnd: 21 } },
    );
    expect(parts[0]!.totalMs).toBe(H); // pre-dawn still credits to morning
    expect(parts[2]!.totalMs).toBe(H); // late night still credits to evening
  });
});

describe('mainTaskIdOf', () => {
  it('credits a leaf to its nearest ancestor that has children', () => {
    expect(mainTaskIdOf('part1', INDEX)).toBe('lab1');
    expect(mainTaskIdOf('lecture2.1', INDEX)).toBe('week2');
  });

  it('leaves a task that already has children as its own main task', () => {
    expect(mainTaskIdOf('week2', INDEX)).toBe('week2');
  });

  it('falls back to the task itself when nothing above it qualifies', () => {
    expect(mainTaskIdOf('solo', INDEX)).toBe('solo');
  });
});

describe('summariseDayParts display', () => {
  // 'goal' (COMP3320) is a root → a goal by the structural "no parent" rule, so
  // the display must never headline it. No flag needed.
  const morningDisplay = (blocks: TimeBlock[]) => summarise(blocks)[0]!.display;

  it('skips the goal and descends to the smallest task that owns the part', () => {
    // All the morning went to part1 (goal → week2 → lab1 → part1). The panel
    // shows part1 itself, not the goal / week2 / lab1 above it.
    const d = morningDisplay([block('a', 'part1', at(8), at(9, 40))]);
    expect(d).toHaveLength(1);
    expect(d[0]!.taskId).toBe('part1');
    expect(d[0]!.children ?? []).toHaveLength(0);
  });

  it('lists comparable candidates, indenting a parent whose children split it', () => {
    // week2 (60m: lab1 30 + lecture2.1 30) vs solo (40m). Neither owns 70%, so
    // both show; week2's two comparable children indent under it.
    const d = morningDisplay([
      block('a', 'part1', at(6), at(6, 30)), // → lab1 subtree 30
      block('b', 'lecture2.1', at(7), at(7, 30)), // → week2 30
      block('c', 'solo', at(8), at(8, 40)), // 40
    ]);
    expect(d.map((n) => n.taskId)).toEqual(['week2', 'solo']);
    expect(d[0]!.children?.map((c) => c.taskId)).toEqual(['lecture2.1', 'lab1']);
    expect(d[1]!.children ?? []).toHaveLength(0);
  });

  it('folds a single dominant child into its parent instead of listing both', () => {
    // week2 has one worked child (lecture2.1) → show week2 alone; solo alongside.
    const d = morningDisplay([
      block('a', 'lecture2.1', at(6), at(6, 40)), // → week2 40 (its only child)
      block('b', 'solo', at(8), at(8, 45)), // 45
    ]);
    expect(d.map((n) => n.taskId)).toEqual(['solo', 'week2']);
    expect(d.find((n) => n.taskId === 'week2')!.children ?? []).toHaveLength(0);
    // lecture2.1 must not appear as its own row.
    expect(d.some((n) => n.taskId === 'lecture2.1')).toBe(false);
  });

  it('multi-foot: keeps the fewest heavy feet that clear 70%, drops the tail', () => {
    // solo 50 + solo2 30 + solo3 15 = 95m; nothing owns 70% (66.5). Heaviest
    // first, solo(50)+solo2(30)=80 is the first prefix past 70% → those two are
    // the feet; solo3 is the light tail, left off the panel (the click-through
    // card still holds it).
    const d = morningDisplay([
      block('a', 'solo', at(6), at(6, 50)),
      block('b', 'solo2', at(7), at(7, 30)),
      block('c', 'solo3', at(8), at(8, 15)),
    ]);
    expect(d.map((n) => n.taskId)).toEqual(['solo', 'solo2']);
    expect(d.some((n) => n.taskId === 'solo3')).toBe(false);
  });

  it('multi-foot: a foot drills to its 辈分-smallest PARENT, never a bare leaf', () => {
    // week2 (its only worked child is the leaf lecture2.1, 40m) vs solo (45m).
    // Neither owns 70%, so both are feet — and week2 stays week2 (its 辈分-smallest
    // PARENT), it does NOT drill down to the bare leaf lecture2.1.
    const d = morningDisplay([
      block('a', 'lecture2.1', at(6), at(6, 40)),
      block('b', 'solo', at(8), at(8, 45)),
    ]);
    expect(d.map((n) => n.taskId).sort()).toEqual(['solo', 'week2']);
    expect(d.some((n) => n.taskId === 'lecture2.1')).toBe(false);
  });
});

describe('summariseDayParts', () => {
  it('drops nothing: time outside the named work hours still lands in a part', () => {
    const parts = summarise([
      block('a', 'part1', at(5), at(6)),
      block('b', 'part1', at(22), at(23)),
    ]);
    expect(parts[0]!.totalMs).toBe(H); // morning absorbs pre-dawn
    expect(parts[2]!.totalMs).toBe(H); // evening absorbs late night
  });

  it('splits a block that straddles a boundary instead of picking a side', () => {
    const parts = summarise([block('a', 'part1', at(10, 45), at(11, 30))]);
    expect(parts[0]!.totalMs).toBe(15 * 60_000);
    expect(parts[1]!.totalMs).toBe(30 * 60_000);
    expect(parts[0]!.blocks[0]!.endedAt).toBe(at(11));
    expect(parts[1]!.blocks[0]!.startedAt).toBe(at(11));
  });

  it('rolls leaf laps up into main tasks', () => {
    const parts = summarise([
      block('a', 'part1', at(9), at(10)), // → lab1
      block('b', 'lecture2.1', at(10), at(10, 30)), // → week2
    ]);
    const mains = parts[0]!.mains;
    expect(mains.map((m) => m.taskId)).toEqual(['lab1', 'week2']); // heaviest first
    expect(mains[0]!.ms).toBe(H);
    expect(mains[1]!.ms).toBe(30 * 60_000);
  });

  it('merges laps that share a main task', () => {
    const parts = summarise([
      block('a', 'part1', at(9), at(10)),
      block('b', 'lab1', at(10), at(11)),
    ]);
    expect(parts[0]!.mains).toHaveLength(1);
    expect(parts[0]!.mains[0]!.taskId).toBe('lab1');
    expect(parts[0]!.mains[0]!.ms).toBe(2 * H);
  });

  it('shades a FINISHED task by the stretch of its life each part covered', () => {
    // lab1 is done and took 4h all told: 2h before today, 1h this morning,
    // 1h this afternoon. So the morning did its 50%→75%, the afternoon 75%→100%.
    const history = [
      block('old', 'lab1', DAY - 22 * H, DAY - 20 * H),
      block('a', 'lab1', at(9), at(10)),
      block('b', 'lab1', at(13), at(14)),
    ];
    const parts = summarise([history[1]!, history[2]!], {
      allBlocks: history,
      tasksById: withDone('lab1'),
    });
    const morning = parts[0]!.mains.find((m) => m.taskId === 'lab1')!;
    const afternoon = parts[1]!.mains.find((m) => m.taskId === 'lab1')!;
    expect(morning.done).toBe(true);
    expect(morning.span!.startPct).toBeCloseTo(0.5, 5);
    expect(morning.span!.endPct).toBeCloseTo(0.75, 5);
    expect(afternoon.span!.startPct).toBeCloseTo(0.75, 5);
    expect(afternoon.span!.endPct).toBeCloseTo(1, 5);
  });

  it('counts a finished task\'s SUBTREE time, not just its own laps', () => {
    // Time logged on the leaf still counts toward its parent's total.
    const history = [
      block('old', 'part1', DAY - 22 * H, DAY - 21 * H), // 1h on the leaf
      block('a', 'lab1', at(9), at(10)), // 1h on the parent
    ];
    const parts = summarise([history[1]!], {
      allBlocks: history,
      tasksById: withDone('lab1'),
    });
    const lab1 = parts[0]!.mains.find((m) => m.taskId === 'lab1')!;
    expect(lab1.span!.startPct).toBeCloseTo(0.5, 5); // the leaf's hour came first
    expect(lab1.span!.endPct).toBeCloseTo(1, 5);
  });

  it('gives an UNFINISHED task no stretch at all', () => {
    // While a task is open there is no honest denominator — not an estimate,
    // not "time so far". So it simply isn't shaded.
    const parts = summarise([block('a', 'part1', at(9), at(10))]);
    const lab1 = parts[0]!.mains.find((m) => m.taskId === 'lab1')!;
    expect(lab1.done).toBe(false);
    expect(lab1.span).toBeUndefined();
    expect(lab1.ms).toBe(H); // the time is still reported
  });

  it('closes an open block at now', () => {
    const parts = summarise([block('a', 'part1', at(20))]);
    expect(parts[2]!.totalMs).toBe(3 * H); // 20:00 → nowMs 23:00
  });

  it('flags finishedHere for the span a task was completed in', () => {
    const tasks = new Map(BY_ID);
    tasks.set('lab1', { ...BY_ID.get('lab1')!, status: 'done', completedAt: at(9) } as Task);
    const parts = summarise([block('a', 'part1', at(6), at(6, 20))], { tasksById: tasks });
    expect(parts[0]!.finishedHere).toBe(true); // completed 09:00 → morning
    expect(parts[0]!.finishedTaskIds).toEqual(['lab1']); // and we know which task
    expect(parts[1]!.finishedHere).toBe(false); // afternoon
    expect(parts[1]!.finishedTaskIds).toEqual([]);
    expect(parts[2]!.finishedHere).toBe(false); // evening
  });

  it('leaves finishedHere false when nothing was completed', () => {
    const parts = summarise([block('a', 'part1', at(9), at(10))]);
    expect(parts.every((p) => p.finishedHere === false)).toBe(true);
  });

  it('gives empty parts a clean zero', () => {
    const parts = summarise([]);
    expect(parts.every((p) => p.totalMs === 0 && p.mains.length === 0)).toBe(true);
  });

  it('colours a span by the type that took the most time in it', () => {
    // lab1/part1 are 'reading', lecture2.1 is 'writing'. This morning: 2h on
    // reading, 30m on writing → the span's dominant colour is reading's.
    const typed = new Map(BY_ID);
    typed.set('part1', { ...BY_ID.get('part1')!, type: 'reading' } as Task);
    typed.set('lab1', { ...BY_ID.get('lab1')!, type: 'reading' } as Task);
    typed.set('lecture2.1', { ...BY_ID.get('lecture2.1')!, type: 'writing' } as Task);
    const color: Record<string, string> = { reading: '#f00', writing: '#00f' };
    const parts = summariseDayParts({
      dayStartMs: DAY,
      blocks: [block('a', 'part1', at(8), at(10)), block('b', 'lecture2.1', at(10), at(10, 30))],
      allBlocks: [],
      tasksById: typed,
      index: INDEX,
      bounds: DEFAULT_DAY_PART_BOUNDS,
      nowMs: at(23),
      typeColorOf: (task) => color[task.type as string],
      deletedLabel: 'deleted',
    });
    expect(parts[0]!.dominantColor).toBe('#f00'); // reading won the morning
    expect(parts[2]!.dominantColor).toBeUndefined(); // nothing at night
  });

  it('follows the bounds the user set', () => {
    const parts = summarise([block('a', 'part1', at(12), at(13))], {
      bounds: { afternoonStart: 13, eveningStart: 18 },
    });
    expect(parts[0]!.totalMs).toBe(H); // 12:00 is still morning under these bounds
    expect(parts[1]!.totalMs).toBe(0);
  });
});

describe('dayPartVerdict', () => {
  const part = (totalMs: number, finishedHere = false) => ({
    endMs: at(11),
    totalMs,
    finishedHere,
  });
  const AFTER = at(12); // the morning has ended

  it('calls no part wasted while it is still running', () => {
    expect(dayPartVerdict(part(0), at(9))).toBe('open');
    expect(dayPartVerdict(part(30 * 60_000), at(9))).toBe('open');
    // …but clearing the bar is a fact, not a retrospect.
    expect(dayPartVerdict(part(3 * H), at(9))).toBe('met');
  });

  it('needs 2h to clear the bar', () => {
    expect(dayPartVerdict(part(2 * H), AFTER)).toBe('met');
    expect(dayPartVerdict(part(2 * H - 60_000), AFTER)).toBe('thin');
  });

  it('splits 荒废 at 1h: thin keeps its colour, dead does not', () => {
    expect(dayPartVerdict(part(H), AFTER)).toBe('thin');
    expect(dayPartVerdict(part(H - 60_000), AFTER)).toBe('dead');
    expect(dayPartVerdict(part(0), AFTER)).toBe('dead');
  });

  it('closing something out redeems any part, however thin', () => {
    expect(dayPartVerdict(part(0, true), AFTER)).toBe('met');
    expect(dayPartVerdict(part(90 * 60_000, true), AFTER)).toBe('met');
  });
});
