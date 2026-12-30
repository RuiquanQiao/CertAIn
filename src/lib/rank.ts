import { startOfDay } from 'date-fns';

/**
 * A League-of-Legends ranked ladder laid over work SESSIONS.
 *
 * WHY this exists (docs/ai-agent.md C4 结算): people who enjoy competitive
 * games know the pull of a ranked ladder, which turns a pile of individual games into a single legible number
 * that goes up — up means progress — on rules everybody can state in a sentence.
 * So a work session is a GAME, the user calls it a win or a loss, and this
 * module turns that verdict stream into an LP curve.
 *
 * ── What is copied from LoL, and what is not ─────────────────────────────
 *
 * Copied faithfully (patch 13.14+ rules, promotion series long gone):
 *   - 10 tiers, four divisions each up to Diamond, apex tiers share one LP pool
 *   - 100 LP per division, promote instantly at 100 with the overflow carried
 *   - LP swing driven by hidden MMR vs displayed LP: ahead of your rank you
 *     gain more than you lose (+28/−18-ish), behind it you bleed (+14/−28-ish)
 *   - 5 placement games that can only gain, seated mid-division at the end
 *   - LP bleeds down to 0 in a division and stops there; only a further loss
 *     taken AT 0 demotes. Division drops land on 75 LP; tier drops land in the
 *     top division of the tier below at 25/50/75 LP by MMR
 *   - the apex tiers are one continuous LP pool: sliding from Challenger to
 *     Grandmaster to Master is a label change, not a demotion
 *   - demotion protection: 3 games after a division promo, 10 after a tier
 *     promo (3 in the apex tiers)
 *   - Master/Grandmaster/Challenger at +0/+200/+500 LP above the Diamond I cap
 *
 * Deliberately NOT copied:
 *   - LP DECAY for inactivity. Ruled out: this ladder must never
 *     punish a bad week on its own initiative (docs/ai-agent.md C5 文案纪律 —
 *     no 责难). LP only ever moves because the user rated a session.
 *   - Server-population cutoffs for the apex tiers. There is no ladder of other
 *     players to be 300th on, so the apex tiers use Riot's documented BASELINE
 *     LP requirements (200 / 500) as fixed thresholds.
 *   - Low-tier win-streak bonus LP. Undocumented and tier-dependent; it would
 *     add noise to a curve whose whole job is to be legible.
 *
 * ── The one house rule ───────────────────────────────────────────────────
 *
 * Session length picks the GAME MODE, which answers the feeling that twenty
 * minutes are too short to do anything:
 *   < 10 min  → REMAKE. Someone AFK'd; the game never counted. No LP, no record.
 *   10–25 min → ARAM. Counts, but at `aramWeight` of a ranked game's swing
 *               (half by default. LoL gives ARAM no LP at all).
 *   ≥ 25 min  → RANKED. Full swing.
 * Both thresholds and the ARAM weight are user prefs, not constants here.
 *
 * Everything in this module is PURE. Nothing about the ladder is persisted —
 * only the per-session win/loss verdict is (`SessionResult` in the DB), and the
 * whole curve is recomputed from that ordered verdict stream on every render.
 * Re-judging a session six weeks back therefore redraws history correctly
 * instead of leaving a stale LP total behind.
 */

// ── Ladder geometry ───────────────────────────────────────────────────────

export type TierKey =
  | 'iron'
  | 'bronze'
  | 'silver'
  | 'gold'
  | 'platinum'
  | 'emerald'
  | 'diamond'
  | 'master'
  | 'grandmaster'
  | 'challenger';

export const LP_PER_DIVISION = 100;
export const DIVISIONS_PER_TIER = 4;

export interface TierDef {
  key: TierKey;
  /** Divisions in this tier. `0` marks an APEX tier — one LP pool, no divisions. */
  divisions: number;
  /** Cumulative-LP floor: the total LP at which this tier begins. */
  floor: number;
  /**
   * Badge / band / gutter-label hue.
   *
   * These are used as TEXT on the app surface, not just as fills, so every one
   * is picked mid-tone enough to survive the light themes as well as dark —
   * the obvious "LoL silver / gold / challenger" pastels come out at ~2:1 on
   * white and were rejected for that reason. Neighbouring tiers still have to
   * be tellable apart; tiers far apart never share a screen (the chart only
   * labels tiers inside its own LP window, and Gold and Challenger are 2100 LP
   * apart), so distinctness is only enforced locally.
   */
  color: string;
}

/** Iron IV 0 LP = 0 cumulative LP; every division is worth 100. Seven tiered
 *  tiers × 4 divisions = 2800, which is exactly Master 0 LP. */
export const MASTER_FLOOR = 7 * DIVISIONS_PER_TIER * LP_PER_DIVISION; // 2800

export const TIERS: readonly TierDef[] = [
  { key: 'iron', divisions: 4, floor: 0, color: '#6f6a66' },
  { key: 'bronze', divisions: 4, floor: 400, color: '#a2643a' },
  { key: 'silver', divisions: 4, floor: 800, color: '#78889a' },
  { key: 'gold', divisions: 4, floor: 1200, color: '#b8860b' },
  { key: 'platinum', divisions: 4, floor: 1600, color: '#17958a' },
  { key: 'emerald', divisions: 4, floor: 2000, color: '#1f9455' },
  { key: 'diamond', divisions: 4, floor: 2400, color: '#3b7fd4' },
  // Apex: one shared LP pool that keeps counting up from Master 0 LP, exactly
  // as the client displays it (a Grandmaster shows "GM 250 LP", not "GM 50").
  { key: 'master', divisions: 0, floor: MASTER_FLOOR, color: '#8e57c9' },
  { key: 'grandmaster', divisions: 0, floor: MASTER_FLOOR + 200, color: '#d0453f' },
  { key: 'challenger', divisions: 0, floor: MASTER_FLOOR + 500, color: '#c08a1e' },
];

/** Division numerals, lowest division first — `divisionIndex` 0 is always IV. */
export const DIVISION_NUMERALS = ['IV', 'III', 'II', 'I'] as const;

// ── Session classification ────────────────────────────────────────────────

/** Which mode a session's DURATION puts it in. `remake` never touches LP. */
export type SessionKind = 'remake' | 'aram' | 'ranked';

/** The user's own call on a session. `skip` = "this one doesn't count" — kept
 *  so a session that got hijacked can be voided without deleting its blocks
 *  (X3: never take away a manual control the user could want). */
export type SessionVerdict = 'win' | 'loss' | 'skip';

export interface RankConfig {
  /** Sessions shorter than this are remakes. */
  remakeMaxMs: number;
  /** Sessions shorter than this (but not remakes) are ARAM. */
  aramMaxMs: number;
  /** ARAM's share of a ranked game's LP swing, 0..1. */
  aramWeight: number;
  /** Opening games that can only gain LP. */
  placementGames: number;
  /** LP awarded per placement WIN (a ranked-weight win; ARAM scales it). */
  placementWinLp: number;
  /** Swing when hidden MMR sits exactly on the displayed LP. */
  baseLp: number;
  /** Clamp band for a single game's swing before the mode weight applies. */
  swingMinLp: number;
  swingMaxLp: number;
}

export const DEFAULT_RANK_CONFIG: RankConfig = {
  remakeMaxMs: 10 * 60_000,
  aramMaxMs: 25 * 60_000,
  aramWeight: 0.5,
  placementGames: 5,
  placementWinLp: 100,
  baseLp: 20,
  swingMinLp: 10,
  swingMaxLp: 35,
};

/** How far MMR has to run ahead of displayed LP to bend the swing by 1 LP.
 *  8 reproduces the client's feel: ~100 LP of MMR lead ⇒ +32/−8. */
const MMR_DIVISOR = 8;
/**
 * MMR movement per full-weight game.
 *
 * BIGGER than `baseLp` on purpose, and that gap is the whole mechanism. MMR is
 * the real rating; LP is a lagging, clamped display of it — which is exactly
 * *why* the live client's LP gains vary. Set the step equal to `baseLp` and the
 * two move in lockstep forever, MMR never diverges, and the +28/−18 vs +14/−28
 * bands can never fire. At 30 against a base of 20, a hot run pulls MMR ahead
 * and LP accelerates to catch up; a cold run does the reverse.
 *
 * Practical consequence, worth stating plainly: in the long run the ladder
 * settles at roughly `MMR_STEP × (wins − losses)`, so one NET win ≈ 30 LP and
 * Challenger (3300) is ≈ 110 net wins.
 */
const MMR_STEP = 30;
/** Demotion protection, in games. */
const SHIELD_DIVISION_GAMES = 3;
const SHIELD_TIER_GAMES = 10;
const SHIELD_APEX_GAMES = 3;
/** LP you land on after dropping a division INSIDE a tier. */
const DIVISION_DEMOTION_LP = 75;

export function classifySession(durationMs: number, cfg: RankConfig): SessionKind {
  if (durationMs < cfg.remakeMaxMs) return 'remake';
  if (durationMs < cfg.aramMaxMs) return 'aram';
  return 'ranked';
}

// ── Rank position ─────────────────────────────────────────────────────────

export interface RankPosition {
  tier: TierDef;
  /** Index into `TIERS` — the single number to compare two ranks by. */
  tierIndex: number;
  /** 0 = lowest division of the tier (IV). `-1` in the apex tiers. */
  divisionIndex: number;
  /** Roman numeral, or `null` in the apex tiers. */
  numeral: (typeof DIVISION_NUMERALS)[number] | null;
  /** What the client would print. Tiered: 0–99 inside the division. Apex: LP
   *  counted from Master 0, so it keeps rising past 200 / 500. */
  displayLp: number;
  totalLp: number;
  /** Cumulative LP at the bottom of the current division (apex: Master's floor). */
  divisionFloor: number;
  /** Cumulative LP where the next TIER starts; `null` at Challenger. */
  nextTierAt: number | null;
}

/** Where a cumulative LP total sits on the ladder. Negative totals clamp to
 *  Iron IV 0 — you can never fall off the bottom. */
export function describeRank(totalLp: number): RankPosition {
  const lp = Math.max(0, Math.round(totalLp));
  let tierIndex = 0;
  for (let i = TIERS.length - 1; i >= 0; i--) {
    if (lp >= TIERS[i]!.floor) {
      tierIndex = i;
      break;
    }
  }
  const tier = TIERS[tierIndex]!;
  const nextTierAt = tierIndex + 1 < TIERS.length ? TIERS[tierIndex + 1]!.floor : null;
  if (tier.divisions === 0) {
    return {
      tier,
      tierIndex,
      divisionIndex: -1,
      numeral: null,
      displayLp: lp - MASTER_FLOOR,
      totalLp: lp,
      divisionFloor: MASTER_FLOOR,
      nextTierAt,
    };
  }
  const divisionIndex = Math.min(
    tier.divisions - 1,
    Math.floor((lp - tier.floor) / LP_PER_DIVISION),
  );
  const divisionFloor = tier.floor + divisionIndex * LP_PER_DIVISION;
  return {
    tier,
    tierIndex,
    divisionIndex,
    numeral: DIVISION_NUMERALS[divisionIndex] ?? 'I',
    displayLp: lp - divisionFloor,
    totalLp: lp,
    divisionFloor,
    nextTierAt,
  };
}

// ── The ladder walk ───────────────────────────────────────────────────────

/** One rated session, in chronological order. Remakes never reach here. */
export interface LadderGame {
  /** Session id — the id of the session's first TimeBlock (see lib/sessions.ts). */
  id: string;
  startedAt: number;
  durationMs: number;
  kind: 'aram' | 'ranked';
  win: boolean;
}

export interface LadderPoint extends LadderGame {
  /** 1-based position on the ladder. */
  n: number;
  isPlacement: boolean;
  /** Signed LP change, mode weight already applied. A lost placement is 0. */
  deltaLp: number;
  lpBefore: number;
  lpAfter: number;
  /** A demotion this game would have caused, absorbed by promotion protection. */
  shielded: boolean;
  /** Set when the game crossed a tier boundary. */
  promotedTo?: TierKey;
  demotedTo?: TierKey;
}

export interface LadderState {
  points: LadderPoint[];
  /** Current cumulative LP and where that lands. */
  lp: number;
  position: RankPosition;
  /** Hidden MMR in the same cumulative-LP units. Above `lp` ⇒ climbing fast. */
  mmr: number;
  wins: number;
  losses: number;
  /** 0..1 over every rated game; `null` before the first one. */
  winRate: number | null;
  /** Signed run length: +3 = three straight wins, −2 = two straight losses. */
  streak: number;
  /** Placement games still to play; 0 once placed. */
  placementsLeft: number;
  /** Peak cumulative LP ever reached — a ladder should remember your best. */
  peakLp: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/**
 * Replay the whole verdict stream into an LP curve.
 *
 * `games` must be chronological. The walk is deterministic and total: the same
 * verdict list always yields the same curve, so nothing about the ladder needs
 * to be stored.
 */
export function computeLadder(
  games: readonly LadderGame[],
  cfg: RankConfig = DEFAULT_RANK_CONFIG,
): LadderState {
  let lp = 0;
  let mmr = 0;
  let peakLp = 0;
  let wins = 0;
  let losses = 0;
  let streak = 0;
  // Demotion protection: while positive, a loss taken at 0 LP costs nothing
  // instead of dropping a rank.
  let shieldGames = 0;
  const points: LadderPoint[] = [];

  games.forEach((g, i) => {
    const n = i + 1;
    const weight = g.kind === 'aram' ? cfg.aramWeight : 1;
    const isPlacement = i < cfg.placementGames;
    const before = describeRank(lp);
    const lpBefore = lp;

    let delta: number;
    if (isPlacement) {
      // Placements can only gain — a bad opening never digs a hole.
      delta = g.win ? Math.round(cfg.placementWinLp * weight) : 0;
    } else {
      const lead = (mmr - lp) / MMR_DIVISOR;
      const swing = g.win
        ? clamp(cfg.baseLp + lead, cfg.swingMinLp, cfg.swingMaxLp)
        : clamp(cfg.baseLp - lead, cfg.swingMinLp, cfg.swingMaxLp);
      delta = Math.round(swing * weight) * (g.win ? 1 : -1);
    }

    // Losing does not blow straight through a rank. LP bleeds down to 0 in the
    // current division and STOPS; only a loss taken while already sitting at 0
    // demotes ("lose games while sitting at 0 LP"). That gates every drop
    // behind one extra, clearly-signposted game, exactly like the client.
    let next = lp + delta;
    let shielded = false;
    if (delta < 0) {
      const floor = before.divisionFloor;
      if (lp > floor) {
        next = Math.max(floor, next);
      } else if (shieldGames > 0) {
        next = floor;
        shielded = true;
      } else if (before.divisionIndex > 0) {
        // A division inside the tier: land on 75 LP of the one below.
        next = floor - LP_PER_DIVISION + DIVISION_DEMOTION_LP;
      } else if (before.tierIndex > 0) {
        const below = TIERS[before.tierIndex - 1]!;
        if (below.divisions > 0) {
          // Out of the tier: top division of the tier below, at 25 / 50 / 75
          // depending on whether MMR fell with you or stayed up.
          const topDivFloor = below.floor + (below.divisions - 1) * LP_PER_DIVISION;
          const landing = mmr >= floor ? 75 : mmr >= floor - LP_PER_DIVISION ? 50 : 25;
          next = topDivFloor + landing;
        } else {
          // Apex → apex (Challenger → Grandmaster → Master) is NOT a demotion:
          // the three share one LP pool and only the label changes as LP moves.
          // Unreachable in practice — `lp > floor` catches every apex loss,
          // since all three report Master's floor — but kept explicit so the
          // rule is stated rather than implied.
          next = lp + delta;
        }
      } else {
        next = 0; // Iron IV 0 — the bottom of the ladder.
      }
    }
    next = Math.max(0, next);

    // Placement SEATING. Wins are whole divisions, so an unseated placement
    // always lands on exactly 0 LP of some division — meaning the first real
    // loss would demote instantly, which is not what going 4-1 should feel
    // like. The client never seats you on a boundary either; sit the player in
    // the middle of the division they placed into.
    if (isPlacement && n === cfg.placementGames) {
      next = describeRank(next).divisionFloor + Math.round(LP_PER_DIVISION / 2);
    }

    // MMR: a flat Elo step per game (weighted by mode), floored at 0. During
    // placements it is only bookkeeping — the moment placements end we snap it
    // onto the placed LP, which is what the client's placement result means:
    // "this rank IS our estimate of you." Without the snap, five placement wins
    // would park LP 400 points above MMR and the very next games would bleed.
    mmr = Math.max(0, mmr + (g.win ? 1 : -1) * MMR_STEP * weight);

    lp = next;
    peakLp = Math.max(peakLp, lp);
    if (isPlacement && n === cfg.placementGames) mmr = lp;

    const after = describeRank(lp);
    const point: LadderPoint = {
      ...g,
      n,
      isPlacement,
      deltaLp: lp - lpBefore,
      lpBefore,
      lpAfter: lp,
      shielded,
    };
    if (after.tierIndex > before.tierIndex) point.promotedTo = after.tier.key;
    if (after.tierIndex < before.tierIndex) point.demotedTo = after.tier.key;
    points.push(point);

    // Refresh or burn down the shield. A promotion arms it; any other game
    // spends one charge. Two exclusions:
    //   - PLACEMENTS never arm it. They place you; they aren't promotions, and
    //     a shield handed out mid-placement would swallow the first real loss.
    //   - Crossing INTO Grandmaster / Challenger arms nothing. Those aren't
    //     promotions either, just labels on one continuous apex LP pool.
    const promotedTier = !isPlacement && after.tierIndex > before.tierIndex;
    const armsShield = after.tier.divisions > 0 || after.tier.key === 'master';
    const promotedDivision =
      !isPlacement &&
      !promotedTier &&
      after.tierIndex === before.tierIndex &&
      after.divisionIndex > before.divisionIndex;
    if (promotedTier && armsShield) {
      shieldGames = after.tier.key === 'master' ? SHIELD_APEX_GAMES : SHIELD_TIER_GAMES;
    } else if (promotedDivision) {
      shieldGames = SHIELD_DIVISION_GAMES;
    } else if (shieldGames > 0) {
      shieldGames -= 1;
    }

    if (g.win) {
      wins += 1;
      streak = streak >= 0 ? streak + 1 : 1;
    } else {
      losses += 1;
      streak = streak <= 0 ? streak - 1 : -1;
    }
  });

  const total = wins + losses;
  return {
    points,
    lp,
    position: describeRank(lp),
    mmr,
    wins,
    losses,
    winRate: total > 0 ? wins / total : null,
    streak,
    placementsLeft: Math.max(0, cfg.placementGames - total),
    peakLp,
  };
}

/**
 * Division boundaries (cumulative LP) strictly inside `[lo, hi]`, plus which of
 * them start a whole tier. Used to draw the chart's gridlines and tier bands.
 * Above Master the tiered 100-LP grid stops meaning anything, so the apex
 * stretch only reports the tier floors themselves.
 */
export function ladderGridLines(lo: number, hi: number): { lp: number; tier: TierDef | null }[] {
  const out: { lp: number; tier: TierDef | null }[] = [];
  const tierFloors = new Map(TIERS.map((tier) => [tier.floor, tier]));
  const step = LP_PER_DIVISION;
  const first = Math.ceil(lo / step) * step;
  for (let v = first; v <= hi; v += step) {
    if (v > MASTER_FLOOR && !tierFloors.has(v)) continue;
    out.push({ lp: v, tier: tierFloors.get(v) ?? null });
  }
  return out;
}

/** The games of [from, to), filed under the local day each began on. */
export function gamesByDay(games: readonly { startedAt: number; win: boolean; durationMs: number }[], from: number, to: number) {
  const perDay = new Map<number, { games: number; wins: number; ms: number }>();
  let totalGames = 0;
  let totalMs = 0;
  for (const g of games) {
    if (g.startedAt < from || g.startedAt >= to) continue;
    const key = startOfDay(g.startedAt).getTime();
    const cur = perDay.get(key) ?? { games: 0, wins: 0, ms: 0 };
    perDay.set(key, { games: cur.games + 1, wins: cur.wins + Number(g.win), ms: cur.ms + g.durationMs });
    totalGames += 1;
    totalMs += g.durationMs;
  }
  return { perDay, totalGames, totalMs };
}
