import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RANK_CONFIG,
  LP_PER_DIVISION,
  MASTER_FLOOR,
  TIERS,
  classifySession,
  computeLadder,
  describeRank,
  gamesByDay,
  ladderGridLines,
  type LadderGame,
  type RankConfig,
} from './rank';

const cfg: RankConfig = DEFAULT_RANK_CONFIG;
const MIN = 60_000;

let seq = 0;
function game(win: boolean, kind: 'ranked' | 'aram' = 'ranked'): LadderGame {
  seq += 1;
  return {
    id: `g${seq}`,
    startedAt: 1_000_000_000_000 + seq * 3_600_000,
    durationMs: kind === 'ranked' ? 40 * MIN : 15 * MIN,
    kind,
    win,
  };
}
/** N wins followed by M losses. */
function run(wins: number, losses: number, kind: 'ranked' | 'aram' = 'ranked'): LadderGame[] {
  return [
    ...Array.from({ length: wins }, () => game(true, kind)),
    ...Array.from({ length: losses }, () => game(false, kind)),
  ];
}
/** A 3-2 placement run: lands on Iron I 50 LP with MMR snapped to match, so
 *  later assertions exercise the steady-state rules rather than placement. */
function placed(): LadderGame[] {
  return [game(true), game(false), game(true), game(false), game(true)];
}

describe('classifySession', () => {
  it('splits on the two duration thresholds', () => {
    expect(classifySession(0, cfg)).toBe('remake');
    expect(classifySession(9 * MIN, cfg)).toBe('remake');
    expect(classifySession(10 * MIN, cfg)).toBe('aram');
    expect(classifySession(24 * MIN, cfg)).toBe('aram');
    expect(classifySession(25 * MIN, cfg)).toBe('ranked');
    expect(classifySession(3 * 3_600_000, cfg)).toBe('ranked');
  });

  it('follows the prefs, not the defaults', () => {
    const custom = { ...cfg, remakeMaxMs: 5 * MIN, aramMaxMs: 45 * MIN };
    expect(classifySession(7 * MIN, custom)).toBe('aram');
    expect(classifySession(40 * MIN, custom)).toBe('aram');
    expect(classifySession(50 * MIN, custom)).toBe('ranked');
  });
});

describe('ladder geometry', () => {
  it('stacks ten tiers with Master exactly at the Diamond I cap', () => {
    expect(TIERS).toHaveLength(10);
    expect(TIERS[0]!.floor).toBe(0);
    expect(MASTER_FLOOR).toBe(2800);
    expect(MASTER_FLOOR / LP_PER_DIVISION).toBe(28); // 7 tiers × 4 divisions
    expect(TIERS.find((x) => x.key === 'master')!.floor).toBe(2800);
    // Riot's documented apex baselines: GM at 200 LP, Challenger at 500.
    expect(TIERS.find((x) => x.key === 'grandmaster')!.floor).toBe(3000);
    expect(TIERS.find((x) => x.key === 'challenger')!.floor).toBe(3300);
  });

  it('reads a cumulative total as tier + division + LP', () => {
    expect(describeRank(0)).toMatchObject({ numeral: 'IV', displayLp: 0 });
    expect(describeRank(0).tier.key).toBe('iron');
    expect(describeRank(99)).toMatchObject({ numeral: 'IV', displayLp: 99 });
    expect(describeRank(100)).toMatchObject({ numeral: 'III', displayLp: 0 });
    expect(describeRank(350)).toMatchObject({ numeral: 'I', displayLp: 50 });
    // 400 is the next tier's IV, not an Iron "V".
    expect(describeRank(400).tier.key).toBe('bronze');
    expect(describeRank(400).numeral).toBe('IV');
    expect(describeRank(1250).tier.key).toBe('gold');
    expect(describeRank(1250)).toMatchObject({ numeral: 'IV', displayLp: 50 });
  });

  it('keeps counting LP through the apex tiers, as the client does', () => {
    expect(describeRank(MASTER_FLOOR)).toMatchObject({ numeral: null, displayLp: 0 });
    expect(describeRank(MASTER_FLOOR).tier.key).toBe('master');
    expect(describeRank(MASTER_FLOOR + 250).tier.key).toBe('grandmaster');
    // Grandmaster shows 250 LP — not 50 LP into a fresh pool.
    expect(describeRank(MASTER_FLOOR + 250).displayLp).toBe(250);
    expect(describeRank(MASTER_FLOOR + 700).tier.key).toBe('challenger');
    expect(describeRank(MASTER_FLOOR + 700).displayLp).toBe(700);
    expect(describeRank(MASTER_FLOOR + 700).nextTierAt).toBeNull();
  });

  it('never falls off the bottom', () => {
    expect(describeRank(-500).totalLp).toBe(0);
    expect(describeRank(-500).tier.key).toBe('iron');
  });

  it('draws a division grid below Master and only tier floors above it', () => {
    const low = ladderGridLines(0, 500);
    expect(low.map((g) => g.lp)).toEqual([0, 100, 200, 300, 400, 500]);
    expect(low.find((g) => g.lp === 400)!.tier!.key).toBe('bronze');
    expect(low.find((g) => g.lp === 200)!.tier).toBeNull();
    const apex = ladderGridLines(MASTER_FLOOR, MASTER_FLOOR + 600);
    expect(apex.map((g) => g.lp)).toEqual([2800, 3000, 3300]);
  });
});

describe('placements', () => {
  it('can only gain — five losses leave you at the very bottom', () => {
    const s = computeLadder(run(0, 5), cfg);
    expect(s.position.tier.key).toBe('iron');
    expect(s.position.numeral).toBe('IV');
    // Only the closing seating step moves LP; the losses themselves are free.
    expect(s.points.slice(0, 4).every((p) => p.deltaLp === 0)).toBe(true);
    expect(s.placementsLeft).toBe(0);
  });

  it('awards a division per placement win, then seats mid-division', () => {
    const s = computeLadder(run(5, 0), cfg);
    // Five divisions above Iron IV is Bronze III — seated at 50 LP rather than
    // on the 0-LP boundary, where the very next loss would demote.
    expect(s.lp).toBe(550);
    expect(s.position.tier.key).toBe('bronze');
    expect(s.position.numeral).toBe('III');
    expect(s.position.displayLp).toBe(50);
  });

  it('counts down placementsLeft and marks the games', () => {
    const s = computeLadder(run(2, 0), cfg);
    expect(s.placementsLeft).toBe(3);
    expect(s.points.every((p) => p.isPlacement)).toBe(true);
  });

  it('snaps MMR onto the placed rank so the next games do not bleed', () => {
    // Without the snap, placement wins park LP hundreds of points above MMR and
    // every following game would sit in the −35 / +10 punishment band.
    const s = computeLadder([...run(5, 0), game(false)], cfg);
    const first = s.points[5]!;
    expect(first.isPlacement).toBe(false);
    expect(first.deltaLp).toBe(-cfg.baseLp);
  });

  it('never arms a demotion shield — placements are not promotions', () => {
    const s = computeLadder([...run(5, 0), ...run(0, 6)], cfg);
    expect(s.points.some((p) => p.shielded)).toBe(false);
    expect(s.lp).toBeLessThan(550);
  });
});

describe('LP swing', () => {
  it('is the base amount when MMR sits on the displayed rank', () => {
    const s = computeLadder([...placed(), game(true)], cfg);
    expect(s.points[5]!.deltaLp).toBe(cfg.baseLp);
  });

  it('rewards a lead and punishes a deficit, clamped both ways', () => {
    // MMR steps faster than the base swing, so a win run pulls it above LP and
    // gains grow; a losing run does the reverse.
    const climbing = computeLadder([...placed(), ...run(12, 0)], cfg);
    const lastWin = climbing.points.at(-1)!;
    expect(lastWin.deltaLp).toBeGreaterThan(cfg.baseLp);
    expect(lastWin.deltaLp).toBeLessThanOrEqual(cfg.swingMaxLp);

    const sinking = computeLadder([...placed(), ...run(0, 12)], cfg);
    const lateLoss = sinking.points.filter((p) => !p.isPlacement && !p.demotedTo).at(-1)!;
    expect(Math.abs(lateLoss.deltaLp)).toBeGreaterThanOrEqual(cfg.swingMinLp);
    expect(Math.abs(lateLoss.deltaLp)).toBeLessThanOrEqual(cfg.swingMaxLp);
  });

  it('never exceeds the clamp band, demotion landings aside', () => {
    const s = computeLadder([...placed(), ...run(30, 0), ...run(0, 30)], cfg);
    for (const p of s.points.slice(cfg.placementGames)) {
      if (p.demotedTo) {
        // A tier demotion is a RESET to a fixed landing slot, not a swing — the
        // one move that legitimately travels further than the clamp allows.
        expect([25, 50, 75]).toContain(-p.deltaLp);
        continue;
      }
      expect(Math.abs(p.deltaLp)).toBeLessThanOrEqual(cfg.swingMaxLp);
    }
  });

  it('halves an ARAM game (the user-chosen weight)', () => {
    const s = computeLadder([...placed(), game(true, 'aram')], cfg);
    expect(s.points[5]!.deltaLp).toBe(Math.round(cfg.baseLp * cfg.aramWeight));
  });

  it('gives ARAM nothing when the weight is set to LoL-faithful 0', () => {
    const s = computeLadder([...placed(), game(true, 'aram')], { ...cfg, aramWeight: 0 });
    expect(s.points[5]!.deltaLp).toBe(0);
  });

  it('climbs steadily at 60% and stalls at 50%', () => {
    // The whole point of the MMR model: an honest coin-flip goes nowhere, a
    // real edge climbs.
    const sixty: LadderGame[] = [];
    for (let i = 0; i < 100; i++) sixty.push(game(i % 5 !== 0 && i % 5 !== 1));
    const even: LadderGame[] = [];
    for (let i = 0; i < 100; i++) even.push(game(i % 2 === 0));
    const a = computeLadder([...placed(), ...sixty], cfg);
    const b = computeLadder([...placed(), ...even], cfg);
    const base = computeLadder(placed(), cfg).lp;
    expect(a.lp).toBeGreaterThan(b.lp + 300);
    expect(Math.abs(b.lp - base)).toBeLessThan(150);
  });
});

describe('promotion and demotion', () => {
  it('promotes the moment LP hits 100 and carries the overflow', () => {
    const s = computeLadder([...placed(), ...run(30, 0)], cfg);
    const crossing = s.points.find((p) => p.promotedTo === 'bronze')!;
    expect(crossing).toBeDefined();
    expect(crossing.lpBefore).toBeLessThan(400);
    // No series, no reset — LP carries straight through the boundary.
    expect(crossing.lpAfter).toBe(crossing.lpBefore + crossing.deltaLp);
    expect(describeRank(crossing.lpAfter).numeral).toBe('IV');
  });

  it('bleeds down to 0 LP of a division and stops there', () => {
    // Placed Iron I 50 (350). The third loss would carry past the 300 floor;
    // it is truncated to land exactly on it instead.
    const s = computeLadder([...placed(), ...run(0, 3)], cfg);
    expect(s.lp).toBe(300);
    expect(s.position.numeral).toBe('I');
    expect(s.position.displayLp).toBe(0);
  });

  it('drops a division only on a further loss taken at 0 LP, landing on 75', () => {
    const s = computeLadder([...placed(), ...run(0, 4)], cfg);
    expect(s.position.tier.key).toBe('iron');
    expect(s.position.numeral).toBe('II');
    expect(s.position.displayLp).toBe(75);
  });

  it('shields a fresh tier promotion from dropping straight back out', () => {
    // Three wins take Iron I 50 into Bronze IV, arming the 10-game tier shield;
    // the losses that follow pin at Bronze IV 0 instead of demoting.
    const s = computeLadder([...placed(), ...run(3, 0), ...run(0, 6)], cfg);
    expect(s.position.tier.key).toBe('bronze');
    expect(s.position.displayLp).toBe(0);
    expect(s.points.some((p) => p.shielded)).toBe(true);
  });

  it('demotes out of a tier once the shield is spent, into the top division below', () => {
    const s = computeLadder([...placed(), ...run(3, 0), ...run(0, 15)], cfg);
    const drop = s.points.find((p) => p.demotedTo)!;
    expect(drop).toBeDefined();
    expect(drop.demotedTo).toBe('iron');
    const landed = describeRank(drop.lpAfter);
    expect(landed.numeral).toBe('I'); // top division of the tier below
    expect([25, 50, 75]).toContain(landed.displayLp);
  });

  it('treats the apex tiers as one LP pool — no demotion reset between them', () => {
    const many: LadderGame[] = [];
    for (let i = 0; i < 190; i++) many.push(game(i % 10 < 8)); // 80%
    const climbed = computeLadder(many, cfg);
    expect(climbed.position.tier.key).toBe('challenger');
    // Slide back down through Challenger → Grandmaster → Master. Both labels
    // change, but every step is a plain LP swing — no landing reset anywhere.
    const slid = computeLadder([...many, ...run(0, 35)], cfg);
    expect(slid.position.tier.key).toBe('master');
    expect(slid.points.some((p) => p.demotedTo === 'grandmaster')).toBe(true);
    expect(slid.points.some((p) => p.demotedTo === 'master')).toBe(true);
    for (const p of slid.points.slice(many.length)) {
      expect(Math.abs(p.deltaLp)).toBeLessThanOrEqual(cfg.swingMaxLp);
    }
  });

  it('DOES reset when Master falls out of the apex into Diamond', () => {
    const many: LadderGame[] = [];
    for (let i = 0; i < 190; i++) many.push(game(i % 10 < 8));
    const s = computeLadder([...many, ...run(0, 45)], cfg);
    const drop = s.points.find((p) => p.demotedTo === 'diamond')!;
    expect(drop).toBeDefined();
    const landed = describeRank(drop.lpAfter);
    expect(landed.numeral).toBe('I'); // Diamond I, per the client
    expect([25, 50, 75]).toContain(landed.displayLp);
  });

  it('bottoms out at Iron IV 0 rather than going negative', () => {
    const s = computeLadder([...placed(), ...run(0, 60)], cfg);
    expect(s.lp).toBe(0);
    expect(s.position.tier.key).toBe('iron');
    expect(s.position.numeral).toBe('IV');
  });
});

describe('ladder state', () => {
  it('tracks record, win rate and signed streak', () => {
    const s = computeLadder([...placed(), ...run(3, 0)], cfg);
    expect(s.wins).toBe(6);
    expect(s.losses).toBe(2);
    expect(s.winRate).toBeCloseTo(6 / 8);
    expect(s.streak).toBe(4); // the placement run's last win plus three
    expect(computeLadder([...placed(), ...run(0, 2)], cfg).streak).toBe(-2);
  });

  it('remembers the peak even after falling back', () => {
    const s = computeLadder([...placed(), ...run(10, 0), ...run(0, 20)], cfg);
    expect(s.peakLp).toBeGreaterThan(s.lp);
  });

  it('is empty and safe with no games', () => {
    const s = computeLadder([], cfg);
    expect(s.lp).toBe(0);
    expect(s.winRate).toBeNull();
    expect(s.streak).toBe(0);
    expect(s.placementsLeft).toBe(cfg.placementGames);
    expect(s.position.tier.key).toBe('iron');
  });

  it('is a pure replay — the same verdicts always give the same curve', () => {
    const games = [...placed(), ...run(9, 4)];
    expect(computeLadder(games, cfg).points).toEqual(computeLadder(games, cfg).points);
  });

  it('keeps lpBefore / lpAfter continuous across the whole walk', () => {
    const s = computeLadder([...placed(), ...run(8, 6)], cfg);
    s.points.forEach((p, i) => {
      expect(p.lpBefore).toBe(i === 0 ? 0 : s.points[i - 1]!.lpAfter);
      expect(p.lpAfter - p.lpBefore).toBe(p.deltaLp);
    });
    expect(s.points.at(-1)!.lpAfter).toBe(s.lp);
  });

  it('can reach Challenger, and it takes a real climb to get there', () => {
    const many: LadderGame[] = [];
    for (let i = 0; i < 400; i++) many.push(game(i % 10 < 7)); // 70%
    const s = computeLadder(many, cfg);
    expect(s.position.tier.key).toBe('challenger');
    // 3300 LP is not reachable in a handful of games, even at 70%.
    expect(s.points.findIndex((p) => p.lpAfter >= 3300)).toBeGreaterThan(150);
  });
});

describe('gamesByDay (A10)', () => {
  it('counts the weeks on screen, not the ones after them', () => {
    const at = (d: number) => new Date(2026, 2, d, 20).getTime();
    const game = (d: number) => ({ startedAt: at(d), win: true, durationMs: 30 * MIN });
    const r = gamesByDay([game(1), game(5), game(5), game(20)], new Date(2026, 2, 2).getTime(), new Date(2026, 2, 16).getTime());
    expect([r.totalGames, r.totalMs / MIN, r.perDay.size]).toEqual([2, 60, 1]);
  });
});
