import { describe, expect, it } from 'vitest';
import {
  buildMatchTimeline,
  DEFAULT_MATCH_PREFS,
  formatGameClock,
  MATCH_PRESET_REV,
  MIN_REPEAT_SEC,
  parseGameClock,
  type MatchTimelinePrefs,
} from './matchTimeline';

const MIN = 60_000;

/** Small deterministic timeline: 1m queue + 1m load, then two objectives. */
const prefs: MatchTimelinePrefs = {
  enabled: true,
  preGame: [
    { id: 'q', kind: 'queue', durSec: 60 },
    { id: 'l', kind: 'load', durSec: 60 },
  ],
  milestones: [
    { id: 'minions', kind: 'minions', atSec: 0 },
    { id: 'dragon', kind: 'dragon', atSec: 300, everySec: 300 },
  ],
};

describe('buildMatchTimeline', () => {
  it('puts game clock 0 after the pre-game phases', () => {
    const tl = buildMatchTimeline(prefs, 0);
    expect(tl.gameStartMs).toBe(2 * MIN);
    expect(tl.gameMs).toBe(-2 * MIN); // still in pre-game → negative
  });

  it('lays pre-game phases end to end at their start times', () => {
    const tl = buildMatchTimeline(prefs, 0);
    const pre = tl.entries.filter((e) => e.gameMs === undefined);
    expect(pre.map((e) => e.atMs)).toEqual([0, MIN]);
  });

  it('marks entries passed strictly by the session clock', () => {
    const tl = buildMatchTimeline(prefs, 90_000); // 1:30 in — queue done, loading
    const byKey = Object.fromEntries(tl.entries.map((e) => [e.key, e.passed]));
    expect(byKey['q']).toBe(true);
    expect(byKey['l']).toBe(true);
    expect(byKey['minions']).toBe(false); // minions land at 2:00
  });

  it('names the current and next beat around now', () => {
    // 3:00 into the session = 1:00 on the game clock.
    const tl = buildMatchTimeline(prefs, 3 * MIN);
    expect(tl.gameMs).toBe(1 * MIN);
    expect(tl.current?.kind).toBe('minions');
    expect(tl.next?.kind).toBe('dragon');
    expect(tl.next?.gameMs).toBe(5 * MIN);
  });

  it('reports progress through the gap between current and next', () => {
    // minions at session 2:00, dragon at session 7:00 → halfway is 4:30.
    const tl = buildMatchTimeline(prefs, 4.5 * MIN);
    expect(tl.intervalProgress).toBeCloseTo(0.5, 5);
  });

  it('repeats an objective for as long as the session runs', () => {
    // A three-hour session is one long GAME, so dragons keep coming.
    const tl = buildMatchTimeline(prefs, 180 * MIN, 0);
    // 2:00 of pre-game, so the game clock reads 178:00 → dragons at 5, 10, …, 175.
    const dragons = tl.entries.filter((e) => e.kind === 'dragon');
    expect(dragons.length).toBe(35);
    expect(dragons.at(-1)?.gameMs).toBe(175 * MIN);
    expect(dragons[1]?.occurrence).toBe(2);
    expect(dragons.every((d) => d.passed)).toBe(true);
  });

  it('expands past now only as far as the lookahead asks', () => {
    const short = buildMatchTimeline(prefs, 0, 5 * MIN);
    const long = buildMatchTimeline(prefs, 0, 60 * MIN);
    expect(long.entries.length).toBeGreaterThan(short.entries.length);
    expect(short.entries.every((e) => e.atMs <= 5 * MIN)).toBe(true);
  });

  it('honours untilSec by stopping the repeat', () => {
    const capped = buildMatchTimeline(
      {
        ...prefs,
        milestones: [{ id: 'd', kind: 'dragon', atSec: 300, everySec: 300, untilSec: 900 }],
      },
      60 * MIN,
      0,
    );
    expect(capped.entries.filter((e) => e.kind === 'dragon').length).toBe(3); // 5, 10, 15
  });

  it('treats a sub-floor repeat as one-shot instead of exploding', () => {
    const tl = buildMatchTimeline(
      {
        ...prefs,
        milestones: [{ id: 'x', kind: 'custom', atSec: 0, everySec: MIN_REPEAT_SEC - 1 }],
      },
      60 * MIN,
      0,
    );
    expect(tl.entries.filter((e) => e.kind === 'custom').length).toBe(1);
  });

  it('keeps the whole list chronological across both sources', () => {
    const tl = buildMatchTimeline(DEFAULT_MATCH_PREFS, 30 * MIN);
    const times = tl.entries.map((e) => e.atMs);
    expect([...times].sort((a, b) => a - b)).toEqual(times);
  });

  it('gives simultaneous objectives both rows', () => {
    const tl = buildMatchTimeline(
      {
        ...prefs,
        milestones: [
          { id: 'a', kind: 'herald', atSec: 900 },
          { id: 'b', kind: 'plating', atSec: 900 },
        ],
      },
      30 * MIN,
    );
    const together = tl.entries.filter((e) => e.gameMs === 15 * MIN);
    expect(together.map((e) => e.kind).sort()).toEqual(['herald', 'plating']);
  });

  it('numbers every repeating objective the same way, from #2', () => {
    // One convention for "which one in the sequence is this": the occurrence
    // number. Nothing gets a bespoke word for it inside its name.
    const tl = buildMatchTimeline(
      { ...prefs, milestones: [{ id: 'e', kind: 'elder', atSec: 0, everySec: 360 }] },
      40 * MIN,
      0,
    );
    const elders = tl.entries.filter((e) => e.kind === 'elder');
    expect(elders.length).toBeGreaterThan(2);
    expect(elders.map((e) => e.occurrence)).toEqual(elders.map((_, i) => i + 1));
  });

  it('survives an empty timeline', () => {
    const tl = buildMatchTimeline({ enabled: true, preGame: [], milestones: [] }, 10 * MIN);
    expect(tl.entries).toEqual([]);
    expect(tl.gameStartMs).toBe(0);
    expect(tl.current).toBeUndefined();
    expect(tl.intervalProgress).toBe(0);
  });
});

/**
 * The preset is a factual claim about a live game, and Riot moves these every
 * patch — 26.1 alone moved four of them. Pinning the numbers here means a
 * future edit has to state what it's changing instead of quietly drifting, and
 * gives the next reader a dated record of where they came from.
 *
 * Verified 2026-08-15 against Riot's 2026 Season One /dev preview and the
 * patch 26.1 notes (see docs/relation-graph.md M6 for the source list).
 */
describe('the default preset matches live 2026 (patch 26.1) values', () => {
  const at = (kind: string) => DEFAULT_MATCH_PREFS.milestones.find((m) => m.kind === kind);

  it('spawns the first minion wave at 0:30, not 1:05', () => {
    expect(at('minions')?.atSec).toBe(30);
  });

  it('spawns jungle camps at 0:55, not the pre-2026 1:30', () => {
    // 26.1: "Murk Wolf, Blue Sentinel, Red Brambleback, Raptor Camps: Spawn at
    // 55 seconds". Every guide still saying 1:30 is quoting a dead patch.
    expect(at('camps')?.atSec).toBe(55);
  });

  it('spawns scuttle at 2:55, not the pre-2026 3:30', () => {
    expect(at('scuttle')?.atSec).toBe(175);
    expect(at('scuttle')?.everySec).toBe(150); // respawn is 2:30 after a kill
  });

  it('spawns the first dragon at 5:00 with a 5:00 respawn', () => {
    expect(at('dragon')?.atSec).toBe(300);
    expect(at('dragon')?.everySec).toBe(300);
  });

  it('spawns void grubs once at 8:00', () => {
    expect(at('grubs')?.atSec).toBe(480);
    expect(at('grubs')?.everySec).toBeUndefined();
  });

  it('spawns rift herald at 15:00', () => {
    expect(at('herald')?.atSec).toBe(900);
  });

  it('spawns baron at 20:00 with a 6:00 respawn', () => {
    expect(at('baron')?.atSec).toBe(1200);
    expect(at('baron')?.everySec).toBe(360);
  });

  it('spawns elder at 26:00 with a 6:00 respawn, like the other late objectives', () => {
    // 4th drake at 20:00 + Elder's own 6:00 timer. An earlier pass wrote 25:00
    // by reusing the drake's 5:00 respawn for Elder's 6:00 one.
    expect(at('elder')?.atSec).toBe(1560);
    expect(at('elder')?.everySec).toBe(360);
  });

  it('leaves out what 26.1 removed: plating falling, and atakhan', () => {
    expect(at('plating')).toBeUndefined();
    expect(at('atakhan')).toBeUndefined();
  });

  it('ships no pre-game, so the game clock IS the session clock', () => {
    // The user's call: starting the timer is kickoff, so 14:00 on the strip
    // means fourteen minutes of work — no mental offset.
    expect(DEFAULT_MATCH_PREFS.preGame).toEqual([]);
    const tl = buildMatchTimeline(DEFAULT_MATCH_PREFS, 14 * MIN);
    expect(tl.gameStartMs).toBe(0);
    expect(tl.gameMs).toBe(14 * MIN);
  });

  it('carries the preset revision, unmodified', () => {
    // Stored prefs are reconciled against this (useTimerPrefs.mergeMatchPrefs):
    // an untouched preset follows the app, an edited one stays the user's.
    expect(DEFAULT_MATCH_PREFS.rev).toBe(MATCH_PRESET_REV);
    expect(DEFAULT_MATCH_PREFS.customized).toBe(false);
  });
});

describe('game clock formatting', () => {
  it('prints minutes past the hour instead of rolling over', () => {
    expect(formatGameClock(0)).toBe('0:00');
    expect(formatGameClock(65_000)).toBe('1:05');
    expect(formatGameClock(75 * MIN)).toBe('75:00'); // a long game, not 1:15:00
    expect(formatGameClock(-90_000)).toBe('-1:30');
  });

  it('parses what the editor lets you type', () => {
    expect(parseGameClock('14:00')).toBe(840);
    expect(parseGameClock('0:45')).toBe(45);
    expect(parseGameClock('90')).toBe(90);
    expect(parseGameClock('  5:30 ')).toBe(330);
    expect(parseGameClock('')).toBeNull();
    expect(parseGameClock('5:99')).toBeNull();
    expect(parseGameClock('abc')).toBeNull();
  });
});
