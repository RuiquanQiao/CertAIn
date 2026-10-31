import { describe, expect, it } from 'vitest';
import {
  clipBlocksToWindow,
  groupIntoSessions,
  sessionGoalBreakdown,
  windowGoalBreakdown,
  SESSION_GAP_MS,
  type Session,
  type SessionGoalGroup,
} from './sessions';
import type { Task, TimeBlock } from '@/types/domain';
import type { TaskTreeIndex } from '@/lib/taskTree';

let seq = 0;
function blk(startedAt: number, endedAt: number | undefined, taskId = 't'): TimeBlock {
  return { id: `b${seq++}`, taskId, startedAt, endedAt, source: 'manual', createdAt: startedAt };
}

const T = 1_000_000_000_000;

describe('groupIntoSessions', () => {
  it('returns nothing for no blocks', () => {
    expect(groupIntoSessions([], T)).toEqual([]);
  });

  it('merges seamless switches (sub-threshold gaps) into one session', () => {
    const blocks = [blk(T, T + 10), blk(T + 10, T + 25), blk(T + 25, T + 40)];
    const s = groupIntoSessions(blocks, T + 40);
    expect(s).toHaveLength(1);
    expect(s[0]!.startedAt).toBe(T);
    expect(s[0]!.endedAt).toBe(T + 40);
    expect(s[0]!.blocks).toHaveLength(3);
  });

  it('splits on a real Stop → later Start gap', () => {
    const gap = SESSION_GAP_MS + 5_000;
    const blocks = [blk(T, T + 10), blk(T + 10 + gap, T + 20 + gap)];
    const s = groupIntoSessions(blocks, T + 20 + gap);
    expect(s).toHaveLength(2);
    expect(s[0]!.blocks).toHaveLength(1);
    expect(s[1]!.startedAt).toBe(T + 10 + gap);
  });

  it('is order-independent', () => {
    const blocks = [blk(T + 25, T + 40), blk(T, T + 10), blk(T + 10, T + 25)];
    const s = groupIntoSessions(blocks, T + 40);
    expect(s).toHaveLength(1);
    expect(s[0]!.blocks.map((b) => b.startedAt)).toEqual([T, T + 10, T + 25]);
  });

  it('extends an open block to nowMs', () => {
    const now = T + 100;
    const s = groupIntoSessions([blk(T, undefined)], now);
    expect(s[0]!.endedAt).toBe(now);
  });

  it('keeps a sub-threshold gap contiguous', () => {
    const blocks = [blk(T, T + 10), blk(T + 10 + (SESSION_GAP_MS - 1), T + 30)];
    expect(groupIntoSessions(blocks, T + 30)).toHaveLength(1);
  });
});

// ── sessionGoalBreakdown ──────────────────────────────────────────────────

/** Build a TaskTreeIndex from a `child -> parent` map. Only `parentOf` is read
 *  by the breakdown, but the rest is filled so the fixture stays honest. */
function idx(parents: Record<string, string>): TaskTreeIndex {
  const parentOf = new Map(Object.entries(parents));
  const childrenOf = new Map<string, string[]>();
  for (const [child, parent] of parentOf) {
    childrenOf.set(parent, [...(childrenOf.get(parent) ?? []), child]);
  }
  const all = new Set([...parentOf.keys(), ...parentOf.values()]);
  return {
    parentOf,
    childrenOf,
    rootIds: [...all].filter((id) => !parentOf.has(id)),
    predecessorsOf: new Map(),
    successorsOf: new Map(),
  };
}

function tasks(...ids: string[]): Map<string, Task> {
  return new Map(
    ids.map((id) => [
      id,
      {
        id,
        title: id,
        status: 'todo',
        type: 'grind',
        createdAt: 0,
        updatedAt: 0,
      } as Task,
    ]),
  );
}

const MIN = 60_000;
/** One session whose laps are `[taskId, minutes]`, laid end to end. */
function sessionOf(laps: [string, number][]): Session {
  let cur = T;
  const blocks: TimeBlock[] = laps.map(([taskId, min]) => {
    const b = blk(cur, cur + min * MIN, taskId);
    cur += min * MIN + 1000;
    return b;
  });
  return groupIntoSessions(blocks, cur)[0]!;
}

function breakdown(
  laps: [string, number][],
  parents: Record<string, string>,
  known?: string[],
) {
  const ids = known ?? [...new Set([...laps.map(([id]) => id), ...Object.values(parents)])];
  return sessionGoalBreakdown(sessionOf(laps), {
    tasksById: tasks(...ids),
    index: idx(parents),
    typeColorOf: () => '#abc',
    nowMs: T,
    deletedLabel: 'deleted',
  });
}
/** Compact view of one group: `[depth, title, minutes]` per row. */
const shape = (g: SessionGoalGroup) =>
  g.tasks.map((r) => [r.depth, r.taskId, Math.round(r.ms / MIN)] as const);

describe('sessionGoalBreakdown', () => {
  it('nests by the real containment tree, not one flat level under the goal', () => {
    // goal > mid > leaf, all three worked. The bug this replaced put mid and
    // leaf side by side as equal children of the goal.
    const [g] = breakdown(
      [
        ['goal', 5],
        ['mid', 10],
        ['leaf', 20],
      ],
      { mid: 'goal', leaf: 'mid' },
    );
    expect(g!.goalId).toBe('goal');
    expect(shape(g!)).toEqual([
      [0, 'mid', 30], // own 10 + leaf 20
      [1, 'leaf', 20],
    ]);
    expect(Math.round(g!.totalMs / MIN)).toBe(35);
  });

  it('skips an ancestor that was not worked instead of drawing empty scaffolding', () => {
    // goal > untouched > leaf; `untouched` got no laps, so leaf hangs directly
    // under the goal rather than under an empty row.
    const [g] = breakdown([['leaf', 12]], { untouched: 'goal', leaf: 'untouched' }, [
      'goal',
      'untouched',
      'leaf',
    ]);
    expect(shape(g!)).toEqual([[0, 'leaf', 12]]);
    expect(g!.goalId).toBe('goal');
  });

  it('rolls every row up to its subtree, so a parent covers its children', () => {
    const [g] = breakdown(
      [
        ['a', 4],
        ['a1', 6],
        ['a2', 5],
        ['a1x', 3],
      ],
      { a: 'goal', a1: 'a', a2: 'a', a1x: 'a1' },
    );
    expect(shape(g!)).toEqual([
      [0, 'a', 18], // 4 + (6+3) + 5
      [1, 'a1', 9], // 6 + 3
      [2, 'a1x', 3],
      [1, 'a2', 5],
    ]);
    expect(Math.round(g!.totalMs / MIN)).toBe(18);
  });

  it('orders siblings heaviest-first, depth-first', () => {
    const [g] = breakdown(
      [
        ['small', 2],
        ['big', 9],
        ['bigKid', 1],
      ],
      { small: 'goal', big: 'goal', bigKid: 'big' },
    );
    expect(shape(g!)).toEqual([
      [0, 'big', 10],
      [1, 'bigKid', 1],
      [0, 'small', 2],
    ]);
  });

  it('splits across goals and puts the heaviest goal first', () => {
    const groups = breakdown(
      [
        ['x', 3],
        ['y', 30],
      ],
      { x: 'goalA', y: 'goalB' },
    );
    expect(groups.map((g) => g.goalId)).toEqual(['goalB', 'goalA']);
    expect(Math.round(groups[0]!.totalMs / MIN)).toBe(30);
  });

  it('leaves the task list empty when the goal itself was the only thing worked', () => {
    const [g] = breakdown([['goal', 25]], {});
    expect(g!.tasks).toEqual([]);
    expect(Math.round(g!.totalMs / MIN)).toBe(25);
  });

  it('counts the goal own time alongside its children without listing it twice', () => {
    const [g] = breakdown(
      [
        ['goal', 7],
        ['kid', 8],
      ],
      { kid: 'goal' },
    );
    expect(shape(g!)).toEqual([[0, 'kid', 8]]);
    expect(Math.round(g!.totalMs / MIN)).toBe(15);
  });

  it('survives a cyclic contains chain instead of hanging', () => {
    const [g] = breakdown([['p', 5]], { p: 'q', q: 'p' });
    expect(g).toBeDefined();
    expect(g!.tasks.length).toBeLessThanOrEqual(1);
  });

  it('labels a task whose record is gone', () => {
    const g = sessionGoalBreakdown(sessionOf([['ghost', 5]]), {
      tasksById: new Map(),
      index: idx({}),
      typeColorOf: () => undefined,
      nowMs: T,
      deletedLabel: 'GONE',
    });
    expect(g[0]!.title).toBe('GONE');
    expect(g[0]!.color).toBe('var(--color-fg-dim)');
  });
});

// ── clipBlocksToWindow / windowGoalBreakdown ──────────────────────────────
//
// What the day header's card (and a day-part panel's card) stands on: a window
// only owns the OVERLAP, so a block straddling midnight must count in both days
// and add up to its whole length across them.

describe('clipBlocksToWindow', () => {
  it('trims a straddling block to the window and drops the ones outside', () => {
    const out = clipBlocksToWindow(
      [blk(T - 10 * MIN, T + 10 * MIN, 'a'), blk(T - 60 * MIN, T - 30 * MIN, 'b')],
      T,
      T + 60 * MIN,
      T,
    );
    expect(out).toHaveLength(1);
    expect(out[0]!.taskId).toBe('a');
    expect(out[0]!.startedAt).toBe(T);
    expect(out[0]!.endedAt).toBe(T + 10 * MIN);
  });

  it('closes an open block at the window end, not at nowMs beyond it', () => {
    const [clipped] = clipBlocksToWindow([blk(T, undefined, 'a')], T, T + 30 * MIN, T + 90 * MIN);
    expect(clipped!.endedAt).toBe(T + 30 * MIN);
  });

  it('leaves the original blocks untouched', () => {
    const b = blk(T - MIN, T + MIN, 'a');
    clipBlocksToWindow([b], T, T + MIN, T);
    expect(b.startedAt).toBe(T - MIN);
  });
});

describe('windowGoalBreakdown', () => {
  const win = (blocks: TimeBlock[], startMs: number, endMs: number) =>
    windowGoalBreakdown({
      blocks,
      startMs,
      endMs,
      tasksById: tasks('goal', 'kid'),
      index: idx({ kid: 'goal' }),
      typeColorOf: () => '#abc',
      nowMs: endMs,
      deletedLabel: 'deleted',
    });

  it('credits each half of a straddling block to its own window', () => {
    const midnight = T + 60 * MIN;
    const block = blk(midnight - 20 * MIN, midnight + 40 * MIN, 'kid');
    const before = win([block], T, midnight);
    const after = win([block], midnight, midnight + 60 * MIN);
    expect(Math.round(before[0]!.totalMs / MIN)).toBe(20);
    expect(Math.round(after[0]!.totalMs / MIN)).toBe(40);
  });

  it('rolls the window up to goals with the same nesting a session gets', () => {
    const groups = win([blk(T, T + 5 * MIN, 'goal'), blk(T + 5 * MIN, T + 15 * MIN, 'kid')], T, T + 60 * MIN);
    expect(groups).toHaveLength(1);
    expect(Math.round(groups[0]!.totalMs / MIN)).toBe(15);
    expect(shape(groups[0]!)).toEqual([[0, 'kid', 10]]);
  });

  it('is empty when nothing overlaps the window', () => {
    expect(win([blk(T - 60 * MIN, T - 30 * MIN, 'kid')], T, T + 60 * MIN)).toEqual([]);
  });
});
