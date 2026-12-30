/**
 * A League-of-Legends match clock laid over the current work SESSION.
 *
 * WHY this exists (2026-08-15): a match decides for the player what each of its
 * stretches is for, so every minute feels accounted for, while at a
 * desk three to ten minutes slip by unnoticed. A ranked game never leaves you
 * wondering what minute it is — the map
 * tells you. Grubs at 6:00, herald at 14:00, baron at 20:00; the clock is
 * scaffolding, and it is why 30 minutes of LoL feel accounted for while 30
 * minutes at a desk can evaporate.
 *
 * So the session gets the same scaffolding. Session start = you pressed
 * "queue"; a few minutes of pre-game (queue → champ select → loading) map onto
 * the real minutes you spend opening files and remembering where you were;
 * then the game clock starts and the objectives keep arriving.
 *
 * ── The rules this module commits to ──────────────────────────────────────
 *
 * 1. ONE SESSION IS ONE GAME. That is already the contract the ranked ladder
 *    runs on (`lib/rank.ts`: a session is a game, its length picks remake /
 *    ARAM / ranked). A three-hour session is therefore a three-hour GAME, not
 *    five games back to back — which is why the late objectives repeat forever
 *    instead of the timeline running out. Real LoL does the same thing: baron
 *    and dragon keep respawning as long as the game runs.
 *
 * 2. REAL TIME, 1:1. No compression, no "fit the timeline to the session".
 *    The whole point is that a minute of the session IS a minute of the game,
 *    so "还有 1:26 到峡谷先锋" is a claim about the wall clock.
 *
 * 3. IT NEVER INTERRUPTS. No bell, no notification, no "did you take the
 *    objective?" prompt — rituals in the middle of a session break
 *    the focus they are meant to help, so they are ruled out. This module is a pure function; everything it produces is drawn
 *    passively in the timer widget and costs nothing to ignore.
 *
 * 4. EVERY TIME IS THE USER'S. Riot moves these constants constantly — patch
 *    26.1 alone pulled the first minion wave from 1:05 to 0:30, pushed grubs
 *    from 6:00 to 8:00 and herald from 14:00 to 15:00, made turret plating
 *    permanent (so nothing falls at 14:00 any more) and deleted Atakhan.
 *    Nothing here is a constant the user cannot reach: the defaults below are
 *    a starting preset checked against live 2026 values, and the whole list —
 *    pre-game phases, objective kinds, repeats — is editable and persisted in
 *    TimerPrefs.
 *
 * Everything is PURE and clock-driven: given the session's elapsed ms and the
 * user's timeline prefs, it returns what has happened, what is happening, and
 * what is next.
 */

// ── Kinds ─────────────────────────────────────────────────────────────────

/** Pre-game phases — measured as DURATIONS, back to back, before game clock 0. */
export type PreGameKind = 'queue' | 'draft' | 'load' | 'customPre';

/** In-game milestones — measured as offsets on the game clock. */
export type MilestoneKind =
  | 'minions'
  | 'camps'
  | 'scuttle'
  | 'grubs'
  | 'dragon'
  | 'herald'
  | 'plating'
  | 'baron'
  | 'elder'
  | 'atakhan'
  | 'custom';

export type EntryKind = PreGameKind | MilestoneKind;

/** i18n key carrying this kind's built-in name. A user-typed `label` wins. */
export function labelKeyFor(kind: EntryKind): string {
  return `match.kind.${kind}`;
}

// ── Prefs shape (persisted in TimerPrefs.match) ───────────────────────────

export interface PreGamePhase {
  id: string;
  kind: PreGameKind;
  /** How long this phase lasts, in seconds. */
  durSec: number;
  /** User-typed name. Falls back to the kind's built-in label. */
  label?: string;
}

export interface MatchMilestone {
  id: string;
  kind: MilestoneKind;
  /** First occurrence, in seconds on the GAME clock (0 = 比赛开始). */
  atSec: number;
  /** Repeat every N seconds after `atSec`. Omit / 0 for a one-shot event. */
  everySec?: number;
  /** Stop repeating once the game clock passes this second. Omit = forever. */
  untilSec?: number;
  /** User-typed name. Falls back to the kind's built-in label. */
  label?: string;
}

export interface MatchTimelinePrefs {
  /** Master switch for the whole feature. */
  enabled: boolean;
  preGame: PreGamePhase[];
  milestones: MatchMilestone[];
  /** Which revision of the BUILT-IN preset this list came from. Bumped
   *  whenever the shipped preset changes — see MATCH_PRESET_REV. */
  rev?: number;
  /** Set the moment the user edits, adds or removes a row. From then on the
   *  list is THEIRS and a preset bump must never overwrite it. */
  customized?: boolean;
}

/**
 * Bump this whenever DEFAULT_PRE_GAME / DEFAULT_MILESTONES change.
 *
 * Why it has to exist: these prefs are persisted on first render, so a user who
 * opened the app once is frozen on whatever preset shipped that day — the two
 * rounds of corrections below would never have reached them. On a bump, a list
 * the user has NEVER touched is re-seeded from the new defaults; a list they
 * HAVE touched (`customized`) is left exactly as they left it. Their `enabled`
 * switch is a real preference, not preset data, and survives either way.
 *
 *   1 — first shipped preset (written from memory; several times wrong)
 *   2 — verified against patch 26.1 + no pre-game phases (game clock starts
 *       when the timer starts)
 *   3 — Elder corrected to 26:00 (not 25:00)
 *   4 — Elder repeats on 6:00 like the rest; the bespoke "(earliest)"
 *       name tag is gone, occurrences are numbered by #N like everything
 */
export const MATCH_PRESET_REV = 4;

/**
 * Default preset — every number below is quoted from RIOT'S OWN patch 26.1
 * notes or from the wiki page carrying a V26.01 patch history, checked
 * 2026-08-15. Not from memory, and not from third-party guides: two rounds of
 * this preset were wrong because a guide's sentence about how junglers PLAY
 * ("junglers take their first buff at 1:30") was read as a spawn constant, and
 * because stale wiki text still carried pre-2026 values.
 *
 * 26.1 is why so much of the folk knowledge is now wrong: it started the early
 * game 35 seconds sooner across the board (minions 1:05 ⇒ 0:30, camps 1:30 ⇒
 * 0:55, scuttle 3:30 ⇒ 2:55), pulled Baron back to 20:00, made turret plating
 * permanent, and deleted Atakhan.
 *
 * NO PRE-GAME BY DEFAULT (2026-08-15): the clock then matches the in-game clock
 * exactly, which is what makes it feel familiar. With this empty, game
 * clock 0 IS the moment you started the timer, so the number on the strip is
 * the number you'd read off the scoreboard — 14:00 means fourteen minutes of
 * work, no mental offset. The earlier default (queue 1:00 → champ select 5:00
 * → loading 1:00) put kickoff seven minutes in, which made every objective
 * time a subtraction.
 *
 * The MECHANISM stays: pre-game phases are still modelled, still editable, and
 * the editor still has the section — anyone who wants a warm-up ramp before
 * the clock starts can add rows back. It just ships empty.
 */
export const DEFAULT_PRE_GAME: PreGamePhase[] = [];

export const DEFAULT_MILESTONES: MatchMilestone[] = [
  // 26.1 moved the first wave from 1:05 to 0:30 ("Minion spawn time: 1:05 ⇒
  // 30 seconds"), part of starting the whole early game 35 seconds sooner.
  { id: 'ms-minions', kind: 'minions', atSec: 30 },
  // 26.1: "Murk Wolf, Blue Sentinel, Red Brambleback, Raptor Camps: Spawn at
  // 55 seconds" — NOT the 1:30 every stale guide still quotes (that's the
  // pre-2026 value; 1:30 − 35s = 0:55). Krugs and Gromp trail at 1:07, too
  // close behind to earn their own row in a work timer.
  { id: 'ms-camps', kind: 'camps', atSec: 55 },
  // 26.1: "River Scuttler Camps: Spawn at 2:55" (was 3:30 — same 35s shift).
  // It respawns 2:30 after a KILL, not on a clock, so the repeat is an
  // approximation and `untilSec` retires it once laning is over rather than
  // letting it fill the column all game.
  { id: 'ms-scuttle', kind: 'scuttle', atSec: 175, everySec: 150, untilSec: 900 },
  { id: 'ms-dragon', kind: 'dragon', atSec: 300, everySec: 300 },
  // 26.1: grubs spawn ONCE, at 8:00 (they despawn at 14:45 if nobody takes
  // them). No repeat.
  { id: 'ms-grubs', kind: 'grubs', atSec: 480 },
  // 26.1: herald moved to 15:00, taking the pit after the grubs are gone.
  { id: 'ms-herald', kind: 'herald', atSec: 900 },
  // 26.1: baron back to 20:00 (Atakhan's removal freed the slot), 6:00 respawn.
  { id: 'ms-baron', kind: 'baron', atSec: 1200, everySec: 360 },
  // The pit spawns Elder 6:00 after a team takes its FOURTH drake. Perfect
  // drakes at 5/10/15/20 put the first possible Elder at 26:00 — not the 25:00
  // an earlier pass wrote by reusing the drake's 5:00 timer for Elder's 6:00.
  //
  // It repeats on 6:00 like every other late objective. Every repeating row in
  // this preset means the same thing — "if it keeps being taken on cadence" —
  // and Elder is no more conditional than a Baron that has to be killed to
  // respawn, or a drake that stops spawning once soul is out. An earlier pass
  // made Elder a one-shot carrying an "(earliest)" tag in its NAME, which was
  // both a special case and the very thing the occurrence suffix exists for.
  { id: 'ms-elder', kind: 'elder', atSec: 1560, everySec: 360 },
  // NOT in the preset, on purpose:
  //   - turret plating: 26.1 made plates PERMANENT, so nothing falls at 14:00
  //   - Atakhan: removed from the game entirely in 26.1
  // Both kinds still exist and can be added back from the editor's kind picker
  // (for an older client, or if Riot brings them back).
];

export const DEFAULT_MATCH_PREFS: MatchTimelinePrefs = {
  enabled: true,
  preGame: DEFAULT_PRE_GAME,
  milestones: DEFAULT_MILESTONES,
  rev: MATCH_PRESET_REV,
  customized: false,
};

/** Floor on a repeat interval. Not a product limit — a guard so a mistyped
 *  `everySec: 0` can't expand into an unbounded list. */
export const MIN_REPEAT_SEC = 5;
/** Safety valve on how many occurrences one repeating milestone may expand to
 *  within the requested horizon. Generous on purpose: at the 5s floor this is
 *  still ~5.5 hours of one event. */
const MAX_OCCURRENCES = 4000;

// ── Built timeline ────────────────────────────────────────────────────────

export interface TimelineEntry {
  /** Stable React key. */
  key: string;
  kind: EntryKind;
  /** When it happens, in ms since SESSION start. */
  atMs: number;
  /** Game-clock ms. Undefined for pre-game phases (the game hasn't started). */
  gameMs?: number;
  /** User-typed label override, if any. */
  label?: string;
  /** 1-based occurrence number for a repeating milestone (2 = 第二条龙). */
  occurrence?: number;
  /** True once `atMs <= elapsed`. */
  passed: boolean;
}

export interface MatchTimeline {
  /** The session clock this timeline was built for (ms since session start). */
  nowMs: number;
  /** ms from session start to game clock 0 — the sum of the pre-game phases. */
  gameStartMs: number;
  /** Game clock right now. NEGATIVE while still in pre-game. */
  gameMs: number;
  /** Everything from session start up to the lookahead horizon, chronological. */
  entries: TimelineEntry[];
  /** The most recent entry at or before now — "你现在在哪一段". */
  current?: TimelineEntry;
  /** The first entry still ahead. */
  next?: TimelineEntry;
  /** 0..1 through the gap between `current` and `next` (0 when either is absent). */
  intervalProgress: number;
}

/**
 * Expand the user's prefs into a concrete, chronological timeline for a session
 * that has been running `elapsedMs`.
 *
 * `lookaheadMs` decides how far past NOW to expand — the widget only needs the
 * next couple of beats, but asking for more is harmless and lets a caller show
 * a longer forecast.
 */
export function buildMatchTimeline(
  prefs: MatchTimelinePrefs,
  elapsedMs: number,
  lookaheadMs = 15 * 60_000,
): MatchTimeline {
  const now = Math.max(0, elapsedMs);
  const horizon = now + Math.max(0, lookaheadMs);

  // Pre-game: durations laid end to end. Each entry marks the phase's START,
  // which is what makes it read like a row in the lap list ("排队匹配 · 0:00").
  const entries: TimelineEntry[] = [];
  let cursor = 0;
  for (const phase of prefs.preGame) {
    entries.push({
      key: phase.id,
      kind: phase.kind,
      atMs: cursor,
      label: phase.label,
      passed: cursor <= now,
    });
    cursor += Math.max(0, phase.durSec) * 1000;
  }
  const gameStartMs = cursor;

  // In-game milestones, expanded through the horizon.
  for (const ms of prefs.milestones) {
    const firstMs = gameStartMs + ms.atSec * 1000;
    const every = ms.everySec && ms.everySec >= MIN_REPEAT_SEC ? ms.everySec * 1000 : 0;
    const untilMs =
      ms.untilSec !== undefined ? gameStartMs + ms.untilSec * 1000 : Number.POSITIVE_INFINITY;

    let at = firstMs;
    let n = 1;
    while (at <= horizon && at <= untilMs && n <= MAX_OCCURRENCES) {
      entries.push({
        key: every ? `${ms.id}#${n}` : ms.id,
        kind: ms.kind,
        atMs: at,
        gameMs: at - gameStartMs,
        label: ms.label,
        occurrence: every ? n : undefined,
        passed: at <= now,
      });
      if (!every) break;
      at += every;
      n += 1;
    }
  }

  // Chronological. Ties (herald + plating both at 14:00) keep the order the
  // user listed them in, which is why this is a stable sort on atMs alone.
  entries.sort((a, b) => a.atMs - b.atMs);

  let current: TimelineEntry | undefined;
  let next: TimelineEntry | undefined;
  for (const e of entries) {
    if (e.passed) current = e;
    else {
      next = e;
      break;
    }
  }

  let intervalProgress = 0;
  if (current && next && next.atMs > current.atMs) {
    intervalProgress = Math.min(1, Math.max(0, (now - current.atMs) / (next.atMs - current.atMs)));
  }

  return {
    nowMs: now,
    gameStartMs,
    gameMs: now - gameStartMs,
    entries,
    current,
    next,
    intervalProgress,
  };
}

/** `m:ss` for a game clock — LoL never shows hours, it shows 42:17. */
export function formatGameClock(ms: number): string {
  const neg = ms < 0;
  const total = Math.floor(Math.abs(ms) / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${neg ? '-' : ''}${m}:${String(s).padStart(2, '0')}`;
}

/** Parse the `m:ss` (or plain seconds) a user types in the editor. */
export function parseGameClock(text: string): number | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const m = /^(\d+):([0-5]?\d)$/.exec(trimmed);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  if (/^\d+$/.test(trimmed)) return Number(trimmed);
  return null;
}
