import { describe, expect, it } from 'vitest';
import type { StackEvent, StackEventKind, Task, TimeBlock } from '@/types/domain';
import { buildTaskTreeIndex } from './taskTree';
import {
  DEFAULT_VERSION_GAP_MS,
  buildBurndown,
  computeStackWeight,
  currentLeg,
  deriveLegs,
  expandStackMembers,
  memberSpans,
  projectDays,
  projectFinishAt,
  stackMemberOf,
} from './stack';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** 2026-03-02T09:00 local — a fixed Monday morning to hang everything off. */
const T0 = new Date(2026, 2, 2, 9, 0, 0).getTime();

let seq = 0;
function ev(kind: StackEventKind, offsetMs: number, taskId?: string): StackEvent {
  seq += 1;
  return { id: `e${seq}`, at: T0 + offsetMs, kind, ...(taskId ? { taskId } : {}) };
}

function task(id: string, estimateMinutes?: number): Task {
  return {
    id,
    title: id,
    status: 'todo',
    createdAt: T0,
    updatedAt: T0,
    ...(estimateMinutes !== undefined ? { estimateMinutes } : {}),
  };
}

function block(taskId: string, startOffset: number, minutes: number): TimeBlock {
  seq += 1;
  return {
    id: `b${seq}`,
    taskId,
    startedAt: T0 + startOffset,
    endedAt: T0 + startOffset + minutes * MIN,
    source: 'manual',
    createdAt: T0 + startOffset,
  };
}

describe('deriveLegs — leg boundaries', () => {
  it('has no legs for an empty stream', () => {
    expect(deriveLegs([])).toEqual([]);
  });

  it('opens a leg on the first push and leaves it open', () => {
    const legs = deriveLegs([ev('push', 0, 'a'), ev('push', MIN, 'b')]);
    expect(legs).toHaveLength(1);
    expect(legs[0]!.closedAt).toBeUndefined();
    expect(currentLeg(legs)).toBe(legs[0]);
    expect(legs[0]!.memberIds).toEqual(['a', 'b']);
  });

  it('finishing everything does NOT close a leg — only closing does', () => {
    const legs = deriveLegs([ev('push', 0, 'a'), ev('pop', HOUR, 'a')]);
    expect(legs).toHaveLength(1);
    expect(legs[0]!.closedAt).toBeUndefined();
    // Finishing keeps it ON the stack — that is the pile of results closing is
    // pressed over. It is cleared, not gone.
    expect(legs[0]!.memberIds).toEqual(['a']);
    expect(legs[0]!.clearedIds).toEqual(['a']);
  });

  it('a push after everything was finished stays in the SAME leg', () => {
    const legs = deriveLegs([
      ev('push', 0, 'a'),
      ev('pop', HOUR, 'a'),
      ev('push', 2 * HOUR, 'b'),
    ]);
    expect(legs).toHaveLength(1);
    expect(legs[0]!.memberIds).toEqual(['a', 'b']);
    expect(legs[0]!.clearedIds).toEqual(['a']);
  });

  it('closing ends the leg and the next push opens a new one', () => {
    const legs = deriveLegs([
      ev('push', 0, 'a'),
      ev('pop', HOUR, 'a'),
      ev('close', 2 * HOUR),
      ev('push', 3 * HOUR, 'b'),
    ]);
    expect(legs).toHaveLength(2);
    expect(legs[0]!.closedAt).toBe(T0 + 2 * HOUR);
    expect(legs[1]!.memberIds).toEqual(['b']);
  });

  it('closing empties the stack — nothing is carried, finished or not', () => {
    const legs = deriveLegs([ev('push', 0, 'a'), ev('push', MIN, 'b'), ev('close', 2 * HOUR)]);
    // One leg, closed, and NO successor holding the leftovers: closing puts
    // everything down whatever its status. The next campaign only exists once
    // the user picks something up again.
    expect(legs).toHaveLength(1);
    expect(legs[0]!.memberIds).toEqual(['a', 'b']);
    expect(legs[0]!.closedAt).toBe(T0 + 2 * HOUR);
    expect(currentLeg(legs)).toBeUndefined();
  });

  it('ignores a closing with nothing to close', () => {
    expect(deriveLegs([ev('close', 0)])).toEqual([]);
  });

  it('replays out-of-order events by timestamp', () => {
    const legs = deriveLegs([ev('pop', HOUR, 'a'), ev('push', 0, 'a')]);
    expect(legs[0]!.clearedIds).toEqual(['a']);
    expect(legs[0]!.memberIds).toEqual(['a']);
  });

  it('tracks dropped members separately from cleared ones', () => {
    const legs = deriveLegs([
      ev('push', 0, 'a'),
      ev('push', 0, 'b'),
      ev('pop', HOUR, 'a'),
      ev('drop', 2 * HOUR, 'b'),
    ]);
    // Cleared stays on the stack; dropped leaves it.
    expect(legs[0]!.clearedIds).toEqual(['a']);
    expect(legs[0]!.droppedIds).toEqual(['b']);
    expect(legs[0]!.memberIds).toEqual(['a']);
  });

  it('putting a FINISHED member down takes it out of the leg entirely', () => {
    const legs = deriveLegs([ev('push', 0, 'a'), ev('pop', HOUR, 'a'), ev('drop', 2 * HOUR, 'a')]);
    expect(legs[0]!.memberIds).toEqual([]);
    expect(legs[0]!.clearedIds).toEqual([]);
    expect(legs[0]!.droppedIds).toEqual(['a']);
  });

  it('the leg after closing holds only what was picked up AFTER it', () => {
    const legs = deriveLegs([
      ev('push', 0, 'a'),
      ev('push', MIN, 'b'),
      ev('pop', HOUR, 'a'),
      ev('close', 2 * HOUR),
      ev('push', 3 * HOUR, 'c'),
    ]);
    // 'b' was never finished and is NOT dragged into the next campaign — it
    // simply left the stack with everything else.
    expect(legs[0]!.memberIds).toEqual(['a', 'b']);
    expect(legs[0]!.clearedIds).toEqual(['a']);
    expect(legs[1]!.memberIds).toEqual(['c']);
    expect(legs[1]!.startedAt).toBe(T0 + 3 * HOUR);
  });
});

describe('deriveLegs — the name given at closing', () => {
  /** `close` is the only event that carries a name, so it needs its own maker. */
  function closeNamed(offsetMs: number, name?: string): StackEvent {
    seq += 1;
    return { id: `c${seq}`, at: T0 + offsetMs, kind: 'close', ...(name ? { name } : {}) };
  }

  it('a named closing names the leg it ended', () => {
    const legs = deriveLegs([ev('push', 0, 'a'), closeNamed(DAY, '第四次忍界大战')]);
    expect(legs[0]!.name).toBe('第四次忍界大战');
    expect(legs[0]!.closedAt).toBe(T0 + DAY);
  });

  it('leaves the leg unnamed when closing carried no name — never blocks the close', () => {
    const legs = deriveLegs([ev('push', 0, 'a'), closeNamed(DAY)]);
    expect(legs[0]!.name).toBeUndefined();
    expect(legs[0]!.closedAt).toBe(T0 + DAY);
  });

  it('exposes the close event id, so a leg can be renamed later', () => {
    const done = closeNamed(DAY, 'first');
    const legs = deriveLegs([ev('push', 0, 'a'), done]);
    expect(legs[0]!.closeEventId).toBe(done.id);
  });

  it('a running leg has neither a name nor a close event to hold one', () => {
    const legs = deriveLegs([ev('push', 0, 'a')]);
    expect(legs[0]!.name).toBeUndefined();
    expect(legs[0]!.closeEventId).toBeUndefined();
  });

  it('names belong to their own leg — the next one starts unnamed', () => {
    const legs = deriveLegs([
      ev('push', 0, 'a'),
      closeNamed(DAY, '一程'),
      ev('push', DAY + HOUR, 'b'),
    ]);
    expect(legs).toHaveLength(2);
    expect(legs[0]!.name).toBe('一程');
    expect(legs[1]!.name).toBeUndefined();
  });
});

describe('deriveLegs — naming a leg while it runs', () => {
  function named(offsetMs: number, name?: string): StackEvent {
    seq += 1;
    return { id: `n${seq}`, at: T0 + offsetMs, kind: 'name', ...(name ? { name } : {}) };
  }

  it('a running leg takes its name from its `name` event', () => {
    const n = named(HOUR, '期中周');
    const legs = deriveLegs([ev('push', 0, 'a'), n]);
    expect(legs[0]!.name).toBe('期中周');
    expect(legs[0]!.nameEventId).toBe(n.id);
    expect(legs[0]!.closedAt).toBeUndefined();
  });

  it('a `name` event is not a scope change — no version bump, no member', () => {
    const legs = deriveLegs([ev('push', 0, 'a'), named(HOUR, 'x')]);
    expect(legs[0]!.version).toBe('26.1');
    expect(legs[0]!.memberIds).toEqual(['a']);
  });

  it('once called, only the close event names the leg', () => {
    const legs = deriveLegs([
      ev('push', 0, 'a'),
      named(HOUR, 'running name'),
      { id: 'c-cleared', at: T0 + DAY, kind: 'close' },
    ]);
    // Clearing a closed leg's name must not bring the mid-run one back.
    expect(legs[0]!.name).toBeUndefined();
    expect(legs[0]!.nameEventId).toBeUndefined();
  });

  it('a running name stays with its own leg', () => {
    const legs = deriveLegs([
      ev('push', 0, 'a'),
      named(HOUR, '一程'),
      { id: 'c1', at: T0 + DAY, kind: 'close', name: '一程' },
      ev('push', DAY + HOUR, 'b'),
    ]);
    expect(legs[0]!.name).toBe('一程');
    expect(legs[1]!.name).toBeUndefined();
  });
});

describe('deriveLegs — version numbers', () => {
  it('numbers the opening scope YY.n with no patch suffix', () => {
    const legs = deriveLegs([ev('push', 0, 'a'), ev('push', MIN, 'b')]);
    expect(legs[0]!.version).toBe('26.1');
    expect(legs[0]!.versions).toHaveLength(1);
    expect(legs[0]!.versions[0]!.memberIds).toEqual(['a', 'b']);
  });

  it('folds a burst of pushes into ONE version', () => {
    const legs = deriveLegs([
      ev('push', 0, 'a'),
      ev('push', MIN, 'b'),
      ev('push', 2 * MIN, 'c'),
    ]);
    expect(legs[0]!.versions.map((v) => v.version)).toEqual(['26.1']);
  });

  it('bumps the patch for a later re-planning', () => {
    const legs = deriveLegs([
      ev('push', 0, 'a'),
      ev('push', DEFAULT_VERSION_GAP_MS + MIN, 'b'),
      ev('push', 5 * HOUR, 'c'),
    ]);
    expect(legs[0]!.versions.map((v) => v.version)).toEqual(['26.1', '26.1.1', '26.1.2']);
    expect(legs[0]!.version).toBe('26.1.2');
    expect(legs[0]!.versions[1]!.addedIds).toEqual(['b']);
  });

  it('a version records what was signed up for THEN, not what survived', () => {
    // The pop lands between the two scope changes: it must not be subtracted
    // from the version that preceded it, or the history would show the user
    // planning less than they did.
    const legs = deriveLegs([
      ev('push', 0, 'a'),
      ev('push', 0, 'b'),
      ev('pop', 3 * HOUR, 'a'),
      ev('push', 6 * HOUR, 'c'),
    ]);
    expect(legs[0]!.versions[0]!.memberIds).toEqual(['a', 'b']);
    expect(legs[0]!.versions[1]!.memberIds).toEqual(['a', 'b', 'c']);
    expect(legs[0]!.memberIds).toEqual(['a', 'b', 'c']);
    expect(legs[0]!.clearedIds).toEqual(['a']);
  });

  it('finishing a task never bumps the version', () => {
    const legs = deriveLegs([
      ev('push', 0, 'a'),
      ev('push', 0, 'b'),
      ev('pop', 5 * HOUR, 'a'),
      ev('pop', 9 * HOUR, 'b'),
    ]);
    expect(legs[0]!.version).toBe('26.1');
  });

  it('putting a task back down IS a re-planning', () => {
    const legs = deriveLegs([ev('push', 0, 'a'), ev('drop', 5 * HOUR, 'a')]);
    expect(legs[0]!.version).toBe('26.1.1');
    expect(legs[0]!.versions[1]!.removedIds).toEqual(['a']);
  });

  it('re-pushing a task already on the stack is not a change', () => {
    const legs = deriveLegs([ev('push', 0, 'a'), ev('push', 5 * HOUR, 'a')]);
    expect(legs[0]!.version).toBe('26.1');
  });

  it('the leg after a closing opens at YY.n with only its own first pick-up', () => {
    const legs = deriveLegs([
      ev('push', 0, 'a'),
      ev('close', HOUR),
      ev('push', 2 * HOUR, 'b'),
    ]);
    // 'a' stayed with the campaign it belonged to; the new one opens holding
    // just what was picked up in it (closing carries nothing forward).
    expect(legs[1]!.versions.map((v) => v.version)).toEqual(['26.2']);
    expect(legs[1]!.versions[0]!.memberIds).toEqual(['b']);
    expect(legs[1]!.memberIds).toEqual(['b']);
  });

  it('leg ordinals restart each calendar year', () => {
    const nextYear = new Date(2027, 0, 4, 9, 0, 0).getTime() - T0;
    const legs = deriveLegs([
      ev('push', 0, 'a'),
      ev('pop', HOUR, 'a'),
      ev('close', 2 * HOUR),
      ev('push', nextYear, 'b'),
    ]);
    expect(legs.map((l) => l.version)).toEqual(['26.1', '27.1']);
  });

  it('a version gap of the caller’s choosing decides the folding', () => {
    const events = [ev('push', 0, 'a'), ev('push', 30 * MIN, 'b')];
    expect(deriveLegs(events, HOUR)[0]!.version).toBe('26.1');
    expect(deriveLegs(events, MIN)[0]!.version).toBe('26.1.1');
  });
});

describe('membership — a member carries its subtree', () => {
  // goal ─ c1
  //      └ c2 ─ c2a
  const tasks = [task('goal'), task('c1'), task('c2'), task('c2a')];
  const index = buildTaskTreeIndex(tasks, [
    { id: 'r1', fromTaskId: 'goal', toTaskId: 'c1', type: 'contains', createdAt: T0 },
    { id: 'r2', fromTaskId: 'goal', toTaskId: 'c2', type: 'contains', createdAt: T0 },
    { id: 'r3', fromTaskId: 'c2', toTaskId: 'c2a', type: 'contains', createdAt: T0 },
  ]);

  it('reports a member as its own member', () => {
    const is = (id: string) => id === 'goal';
    expect(stackMemberOf('goal', is, index)).toBe('goal');
  });

  it('walks up to the ancestor that was pushed', () => {
    const is = (id: string) => id === 'goal';
    expect(stackMemberOf('c2a', is, index)).toBe('goal');
  });

  it('stops at the NEAREST pushed ancestor', () => {
    const is = (id: string) => id === 'goal' || id === 'c2';
    expect(stackMemberOf('c2a', is, index)).toBe('c2');
  });

  it('reports nothing for a task off the stack', () => {
    expect(stackMemberOf('c1', () => false, index)).toBeUndefined();
  });

  it('expands a member into its whole subtree', () => {
    expect([...expandStackMembers(['c2'], index)].sort()).toEqual(['c2', 'c2a']);
    expect([...expandStackMembers(['goal'], index)].sort()).toEqual([
      'c1',
      'c2',
      'c2a',
      'goal',
    ]);
  });

  it('expands nothing to nothing', () => {
    expect(expandStackMembers([], index).size).toBe(0);
  });
});

describe('computeStackWeight', () => {
  const tasks = new Map([
    ['a', task('a', 120)],
    ['b', task('b', 240)],
    ['c', task('c')],
  ]);
  const estimateOf = (id: string) => tasks.get(id)?.estimateMinutes;

  it('a finished member keeps its place in the scope and weighs nothing', () => {
    // 120 spent of 120 on 'a' would be zero anyway — use an UNDER-spent finish,
    // which is exactly the case that used to leave phantom weight on the stack.
    const w = computeStackWeight(['a', 'b'], estimateOf, () => 0, 60, (id) => id === 'a');
    expect(w.totalMin).toBe(360);
    expect(w.remainingMin).toBe(240);
  });

  it('treats nothing as finished when not told otherwise', () => {
    const w = computeStackWeight(['a', 'b'], estimateOf, () => 0, 60);
    expect(w.remainingMin).toBe(360);
  });

  it('sums the estimates that exist', () => {
    const w = computeStackWeight(['a', 'b'], estimateOf, () => 0, 60);
    expect(w.totalMin).toBe(360);
    expect(w.remainingMin).toBe(360);
    expect(w.imputedIds).toEqual([]);
  });

  it('fills a missing estimate with the average of the others', () => {
    const w = computeStackWeight(['a', 'b', 'c'], estimateOf, () => 0, 60);
    expect(w.imputedMin).toBe(180);
    expect(w.totalMin).toBe(540);
    expect(w.imputedIds).toEqual(['c']);
  });

  it('falls back when nothing on the stack is estimated at all', () => {
    const w = computeStackWeight(['c'], estimateOf, () => 0, 90);
    expect(w.imputedMin).toBe(90);
    expect(w.totalMin).toBe(90);
  });

  it('subtracts time already spent, never past zero', () => {
    const w = computeStackWeight(['a', 'b'], estimateOf, (id) => (id === 'a' ? 300 : 60), 60);
    expect(w.totalMin).toBe(360);
    expect(w.remainingMin).toBe(180); // a is over its estimate → contributes 0
  });

  it('is empty for an empty stack', () => {
    const w = computeStackWeight([], estimateOf, () => 0, 60);
    expect(w.totalMin).toBe(0);
    expect(w.remainingMin).toBe(0);
  });
});

describe('projection', () => {
  it('divides the remaining weight by the daily hours', () => {
    expect(projectDays(7 * 60, 7)).toBe(1);
    expect(projectDays(42 * 60, 7)).toBe(6);
  });

  it('is honest about a stack that is already clear', () => {
    expect(projectDays(0, 7)).toBe(0);
  });

  it('refuses to divide by a zero working day', () => {
    expect(projectDays(600, 0)).toBe(0);
  });

  it('projects the finish forward from now', () => {
    const start = new Date(T0).setHours(0, 0, 0, 0);
    expect(projectFinishAt(14 * 60, 7, T0)).toBe(start + 2 * DAY - 1);
    // An hour left, late in the evening: today, and not in the past.
    const late = new Date(T0).setHours(22);
    expect(projectFinishAt(60, 7, late)).toBe(late);
  });
});

describe('buildBurndown', () => {
  const tasks = new Map([
    ['a', task('a', 120)],
    ['b', task('b', 240)],
  ]);
  const flat = buildTaskTreeIndex([...tasks.values()], []);

  it('starts at the full weight and steps down when a task is finished', () => {
    const legs = deriveLegs([ev('push', 0, 'a'), ev('push', 0, 'b'), ev('pop', 3 * HOUR, 'a')]);
    const pts = buildBurndown(legs[0]!, tasks, [], T0 + 4 * HOUR, 60, flat);
    expect(pts[0]!.remainingMin).toBe(360);
    const popPoint = pts.find((p) => p.event?.kind === 'pop');
    expect(popPoint?.remainingMin).toBe(240);
    expect(pts[pts.length - 1]!.remainingMin).toBe(240);
  });

  it('falls as hours go in, before anything is finished', () => {
    const legs = deriveLegs([ev('push', 0, 'a'), ev('push', 0, 'b')]);
    const pts = buildBurndown(legs[0]!, tasks, [block('a', 0, 60)], T0 + 3 * HOUR, 60, flat);
    expect(pts[0]!.remainingMin).toBe(360);
    expect(pts[pts.length - 1]!.remainingMin).toBe(300);
  });

  it('rises when the leg takes on more scope', () => {
    const legs = deriveLegs([ev('push', 0, 'a'), ev('push', 5 * HOUR, 'b')]);
    const pts = buildBurndown(legs[0]!, tasks, [], T0 + 6 * HOUR, 60, flat);
    expect(pts[0]!.remainingMin).toBe(120);
    expect(pts[pts.length - 1]!.remainingMin).toBe(360);
  });

  it('samples every day boundary so a long leg keeps its shape', () => {
    const legs = deriveLegs([ev('push', 0, 'a')]);
    const pts = buildBurndown(legs[0]!, tasks, [], T0 + 3 * DAY, 60, flat);
    expect(pts.length).toBeGreaterThanOrEqual(5); // start + 3 midnights + now
  });

  it('counts a parent’s CHILDREN’s hours against it (own + subtree)', () => {
    // The whole point of picking a parent up: you carry its subtree. Time logged
    // on a child has to burn the parent's weight down, or a parent whose hours
    // all live on its children looks untouched.
    const parent = task('p', 600);
    const kid = task('k');
    const tree = new Map([
      ['p', parent],
      ['k', kid],
    ]);
    const nested = buildTaskTreeIndex(
      [parent, kid],
      [{ id: 'r1', fromTaskId: 'p', toTaskId: 'k', type: 'contains', createdAt: T0 }],
    );
    const legs = deriveLegs([ev('push', 0, 'p')]);
    // 60 minutes go in on the CHILD only.
    const pts = buildBurndown(legs[0]!, tree, [block('k', 0, 60)], T0 + 3 * HOUR, 60, nested);
    expect(pts[0]!.remainingMin).toBe(600);
    expect(pts[pts.length - 1]!.remainingMin).toBe(540);
  });

  it('adds a child’s estimate to its parent’s weight', () => {
    const parent = task('p', 600);
    const kid = task('k', 120);
    const tree = new Map([
      ['p', parent],
      ['k', kid],
    ]);
    const nested = buildTaskTreeIndex(
      [parent, kid],
      [{ id: 'r1', fromTaskId: 'p', toTaskId: 'k', type: 'contains', createdAt: T0 }],
    );
    const legs = deriveLegs([ev('push', 0, 'p')]);
    const pts = buildBurndown(legs[0]!, tree, [], T0 + HOUR, 60, nested);
    expect(pts[0]!.remainingMin).toBe(720);
  });

  it('stops at closing for a closed leg rather than running to now', () => {
    const legs = deriveLegs([ev('push', 0, 'a'), ev('close', 2 * HOUR)]);
    const pts = buildBurndown(legs[0]!, tasks, [], T0 + 10 * DAY, 60, flat);
    expect(pts[pts.length - 1]!.at).toBe(T0 + 2 * HOUR);
  });

  it('draws a closed leg in the estimates it was handed, not today’s', () => {
    // The rule (2026-09-01): a campaign that has been called reads the
    // same forever. Re-estimating `a` from 120 to 600 afterwards must leave the
    // curve where it was — the caller passes the estimates as of closing.
    const legs = deriveLegs([ev('push', 0, 'a'), ev('close', 2 * HOUR)]);
    const reEstimated = new Map([['a', task('a', 600)]]);
    const asAtClose = new Map([['a', 120]]);
    const drift = buildBurndown(legs[0]!, reEstimated, [], T0 + 10 * DAY, 60, flat);
    expect(drift[0]!.remainingMin).toBe(600);
    const held = buildBurndown(legs[0]!, reEstimated, [], T0 + 10 * DAY, 60, flat, asAtClose);
    expect(held[0]!.remainingMin).toBe(120);
  });

  it('an override of NO estimate falls back to the imputed fill, same as live', () => {
    // A task first estimated after the leg closed had no estimate back then, so
    // the campaign should price it the way it prices anything unestimated.
    const legs = deriveLegs([ev('push', 0, 'a'), ev('close', 2 * HOUR)]);
    const pts = buildBurndown(legs[0]!, tasks, [], T0 + 10 * DAY, 77, flat, new Map());
    expect(pts[0]!.remainingMin).toBe(77);
  });
});

describe('memberSpans (S9)', () => {
  const on = (events: StackEvent[], id: string, at: number) => (memberSpans(events).get(id) ?? []).some((s) => T0 + at >= s.from && T0 + at < s.to);
  it('keeps a finished task on the stack', () => {
    expect(on([ev('push', 0, 'a'), ev('pop', HOUR, 'a')], 'a', 5 * HOUR)).toBe(true);
  });
  it('ends with the leg, whose last day still counts', () => {
    const events = [ev('push', 0, 'a'), ev('close', 2 * HOUR)];
    expect(on(events, 'a', 5 * HOUR)).toBe(true);
    expect(on(events, 'a', DAY)).toBe(false);
  });
  it('ends when the task is taken off', () => {
    expect(on([ev('push', 0, 'a'), ev('drop', HOUR, 'a')], 'a', 5 * HOUR)).toBe(false);
  });
});
