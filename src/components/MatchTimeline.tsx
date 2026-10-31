import {
  Bug,
  CircleDot,
  Crown,
  Download,
  Eye,
  Flame,
  Hourglass,
  Shell,
  Skull,
  Sparkles,
  Swords,
  Timer,
  TowerControl,
  Trees,
  Users,
} from 'lucide-react';
import clsx from 'clsx';
import { useT } from '@/lib/i18n';
import {
  formatGameClock,
  labelKeyFor,
  type EntryKind,
  type MatchTimeline,
} from '@/lib/matchTimeline';
import { Tooltip } from '@/components/ui/Tooltip';
import { MATCH_ICON_PATHS, MATCH_ICON_VB } from '@/components/ui/matchIconPaths';

/**
 * The match clock's presentation layer: ONE strip above the lap list.
 *
 * All the arithmetic lives in `lib/matchTimeline.ts`; this file only decides
 * what an objective looks like.
 *
 * The strip is deliberately the whole surface. Two earlier drafts also drew
 * every beat INSIDE the lap list — first as rows, then as centred dividers —
 * and both had the same problem for the user: the lap list is how you reach
 * the tasks you worked on earlier (each row is a button into that task), and
 * threading a dozen objective marks through it buried the thing you actually
 * click. The beats now live entirely in the strip, and the lap list is exactly
 * what it always was.
 *
 * Colours are literal hues, not theme tokens, for the same reason the task
 * statuses are (docs/relation-graph.md A1): an objective's colour is semantic —
 * dragon is fire-orange, baron is purple, herald is blue — and should read the
 * same in light, dark, sepia and mint.
 */

type IconComponent = React.ComponentType<{
  size?: number;
  className?: string;
  style?: React.CSSProperties;
}>;

/** Traced League marks, wrapped once at module scope. Building these inside
 *  `matchIcon()` would mint a new component type on every call and remount the
 *  icon on every tick. */
const TRACED: Partial<Record<EntryKind, IconComponent>> = Object.fromEntries(
  Object.entries(MATCH_ICON_PATHS).map(([kind, d]) => [
    kind,
    function TracedMatchIcon({ size = 24, className, style }) {
      return (
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${MATCH_ICON_VB} ${MATCH_ICON_VB}`}
          className={className}
          // `currentColor` + the caller's `style.color` is exactly how the
          // lucide icons behaved, so the tone plumbing is unchanged.
          fill="currentColor"
          style={style}
          aria-hidden
        >
          <path d={d} fillRule="evenodd" />
        </svg>
      );
    },
  ]),
) as Partial<Record<EntryKind, IconComponent>>;

/** Neutral fallbacks: the pre-game phases (not League objectives), plus the two
 *  objectives the game gives no 2D mark — see matchIconPaths.ts. */
const ICONS: Record<EntryKind, IconComponent> = {
  queue: Hourglass,
  draft: Swords,
  load: Download,
  customPre: Timer,
  minions: Users,
  camps: Trees,
  scuttle: Shell,
  grubs: Bug,
  dragon: Flame,
  herald: Eye,
  plating: TowerControl,
  baron: Crown,
  elder: Sparkles,
  atakhan: Skull,
  custom: CircleDot,
};

const TONES: Record<EntryKind, string> = {
  queue: 'var(--color-fg-dim)',
  draft: 'var(--color-fg-dim)',
  load: 'var(--color-fg-dim)',
  customPre: 'var(--color-fg-dim)',
  minions: 'var(--color-fg-dim)',
  camps: '#84cc16',
  scuttle: '#14b8a6',
  grubs: '#a855f7',
  dragon: '#f97316',
  herald: '#3b82f6',
  plating: '#eab308',
  baron: '#8b5cf6',
  elder: '#22d3ee',
  atakhan: '#ef4444',
  custom: 'var(--color-accent)',
};

export function matchIcon(kind: EntryKind): IconComponent {
  return TRACED[kind] ?? ICONS[kind] ?? CircleDot;
}

export function matchTone(kind: EntryKind): string {
  return TONES[kind] ?? 'var(--color-fg-dim)';
}

/**
 * Resolve an entry's display name: a user-typed label wins over the built-in.
 *
 * A NAME IS JUST A NAME. Which one in the sequence this is belongs to the `#N`
 * suffix the rows already carry, not inside the name — an earlier pass gave
 * Elder a bespoke "(earliest)" tag baked into its label, which was both a
 * special case among fifteen kinds and a second, competing way of saying the
 * same class of thing the suffix says.
 */
export function useEntryLabel(): (e: { kind: EntryKind; label?: string }) => string {
  const t = useT();
  return (e) => e.label?.trim() || t(labelKeyFor(e.kind));
}

/**
 * The header strip: where the game clock is right now, what just happened, and
 * how long until the next objective — with a hairline bar filling across the
 * gap between the two, so "this stretch has a shape" is visible without
 * reading any numbers.
 *
 * Before the game starts it reports the pre-game phase instead (排队匹配 /
 * BP / 载入), counting down to first blood of the actual clock.
 */
export function MatchClockStrip({ timeline }: { timeline: MatchTimeline }) {
  const t = useT();
  const label = useEntryLabel();
  const started = timeline.gameMs >= 0;
  const nextInMs = timeline.next ? timeline.next.atMs - timeline.nowMs : 0;
  const NextIcon = timeline.next ? matchIcon(timeline.next.kind) : null;

  return (
    // The hover target is the WHOLE strip, not the bar inside it. Anchoring on
    // the bar meant aiming at a 3px hairline — padding it out to 11px helped
    // and was still a dart game. Everything in this box is about the match, so
    // the whole box is the thing you hover.
    <Tooltip content={<MatchTimelineCard timeline={timeline} />}>
      <div className="w-full cursor-help rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-2 py-1.5">
        <div className="flex items-baseline gap-1.5">
          {/* Before kickoff the big number counts DOWN to game clock 0, so the
           *  label has to say which of the two it is — "赛前 6:59" would read as
           *  "you've been here 6:59". */}
          <span className="text-[9px] uppercase tracking-wide text-[var(--color-fg-dim)]">
            {started ? t('match.gameClock') : t('match.untilStart')}
          </span>
          <span
            className={clsx(
              'font-mono text-base tabular-nums leading-none',
              started ? 'text-[var(--color-fg)]' : 'text-[var(--color-fg-dim)]',
            )}
          >
            {formatGameClock(started ? timeline.gameMs : -timeline.gameMs)}
          </span>
          {timeline.current && (
            <span className="ml-auto flex min-w-0 items-center gap-1 text-[10px] text-[var(--color-fg-dim)]">
              {(() => {
                const CurIcon = matchIcon(timeline.current.kind);
                return (
                  <CurIcon size={13} className="shrink-0" style={{ color: matchTone(timeline.current.kind) }} />
                );
              })()}
              <span className="truncate">{label(timeline.current)}</span>
            </span>
          )}
        </div>

        {/* Gap bar: how far through the stretch between the last beat and the
         *  next one. This is the part that answers "3 分钟就这么没了" — the bar
         *  visibly moves. It steps once a tick with NO width transition: a
         *  500 ms `transition-[width]` re-ran layout + paint every frame for half
         *  of every second for as long as the timer ran (width is a layout
         *  property, not a compositor one), for a 3 px bar moving ≤ 1%. */}
        <div className="mt-1.5 h-[3px] w-full overflow-hidden rounded-full bg-[var(--color-border)]">
          <div
            className="h-full rounded-full"
            style={{
              width: `${Math.round(timeline.intervalProgress * 100)}%`,
              background: timeline.next ? matchTone(timeline.next.kind) : 'var(--color-accent)',
            }}
          />
        </div>

        {timeline.next && NextIcon && (
          <div className="mt-1 flex items-center gap-1 text-[10px]">
            <span className="uppercase tracking-wide text-[var(--color-fg-dim)]">
              {t('match.next')}
            </span>
            <NextIcon size={13} className="shrink-0" style={{ color: matchTone(timeline.next.kind) }} />
            <span className="min-w-0 truncate text-[var(--color-fg)]">{label(timeline.next)}</span>
            <span className="ml-auto shrink-0 font-mono tabular-nums text-[var(--color-fg-dim)]">
              {t('match.inN', { t: formatGameClock(Math.max(0, nextInMs)) })}
            </span>
          </div>
        )}
      </div>
    </Tooltip>
  );
}

/**
 * The whole match timeline, as a hover card on the progress bar.
 *
 * The strip can only ever say two things — what just passed and what's next —
 * because it's one line. This is where "所以这一局都有什么" gets answered: the
 * beats in order, the passed ones at full strength, a NOW rule across the
 * middle, and what's still coming dimmed below it.
 *
 * It's a HOVER card, so it can't scroll (pointer-events are off — see
 * Tooltip). That makes an unbounded list impossible: a two-hour session
 * expands to forty-odd beats and the card would run off the screen. So it
 * shows a window around now and SAYS how many it clipped, rather than silently
 * dropping them — the count line is what keeps "这就是全部" from being a lie.
 */
const CARD_PAST_ROWS = 7;
const CARD_FUTURE_ROWS = 4;

export function MatchTimelineCard({ timeline }: { timeline: MatchTimeline }) {
  const t = useT();
  const label = useEntryLabel();

  const passed = timeline.entries.filter((e) => e.passed);
  const upcoming = timeline.entries.filter((e) => !e.passed);
  const shownPast = passed.slice(-CARD_PAST_ROWS);
  const clipped = passed.length - shownPast.length;
  const shownFuture = upcoming.slice(0, CARD_FUTURE_ROWS);
  const moreAfter = upcoming.length > shownFuture.length;

  const row = (e: (typeof timeline.entries)[number]) => {
    const Icon = matchIcon(e.kind);
    return (
      <div
        key={e.key}
        className={clsx(
          'flex items-baseline gap-1.5 leading-relaxed',
          e.passed ? 'text-[var(--color-fg)]' : 'text-[var(--color-fg-dim)]/60',
        )}
      >
        <Icon
          size={13}
          className="shrink-0 translate-y-[2px]"
          style={{ color: matchTone(e.kind), opacity: e.passed ? 1 : 0.5 }}
        />
        <span className="min-w-0 flex-1 truncate">
          {label(e)}
          {e.occurrence !== undefined && e.occurrence > 1 && (
            <span className="ml-1 opacity-60">{t('match.nth', { n: e.occurrence })}</span>
          )}
        </span>
        <span className="shrink-0 font-mono tabular-nums opacity-80">
          {formatGameClock(e.gameMs ?? 0)}
        </span>
      </div>
    );
  };

  // No header. It used to carry a title plus the current game clock, and both
  // were dead weight: you got here by hovering the match banner so the card
  // needs no nameplate, and the clock it printed is the same number the NOW
  // rule already prints one screenful lower. Two clocks reading 20:04 in one
  // small card is just a thing to double-check.
  return (
    <div className="w-56 text-[11px]">
      {timeline.entries.length === 0 ? (
        <div className="py-1 text-[var(--color-fg-dim)]">{t('match.card.empty')}</div>
      ) : (
        <div className="space-y-px">
          {clipped > 0 && (
            <div className="pb-0.5 text-[10px] text-[var(--color-fg-dim)]/70">
              {t('match.card.earlier', { n: clipped })}
            </div>
          )}
          {shownPast.map(row)}
          <div className="flex items-center gap-1.5 py-0.5 text-[10px] font-medium text-[var(--color-accent)]">
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--color-accent)]" />
            <span className="uppercase tracking-wide">{t('match.now')}</span>
            <span className="h-px flex-1 bg-[var(--color-accent)]/40" />
            <span className="font-mono tabular-nums">{formatGameClock(timeline.gameMs)}</span>
          </div>
          {shownFuture.map(row)}
          {moreAfter && (
            <div className="pt-0.5 text-[10px] text-[var(--color-fg-dim)]/50">
              {t('match.card.later')}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
