import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ChevronRight,
  GripVertical,
  Plus,
  Settings as SettingsIcon,
  Square,
  X,
} from 'lucide-react';
import clsx from 'clsx';
import { persistDisposable } from '@/lib/persistedPrefs';
import type { Task, TimeBlock } from '@/types/domain';
import { useNow } from '@/hooks/useNow';
import { useSessionKda, type KdaField } from '@/hooks/useSessionKda';
import { useTimerPrefs } from '@/hooks/useTimerPrefs';
import { useAppPrefs } from '@/hooks/useAppPrefs';
import type { ActiveTimerState } from '@/hooks/useActiveTimer';
import { POMODORO_PRESETS, type ClockFace, type TimerMode } from '@/types/prefs';
import { useT } from '@/lib/i18n';
import { tip } from '@/components/ui/tip';
import {
  buildMatchTimeline,
  DEFAULT_MATCH_PREFS,
  formatGameClock,
  labelKeyFor,
  MATCH_PRESET_REV,
  parseGameClock,
  type MatchMilestone,
  type MatchTimelinePrefs,
  type PreGamePhase,
} from '@/lib/matchTimeline';
import { Select } from '@/components/ui/Select';
import { MatchClockStrip, matchIcon, matchTone } from './MatchTimeline';

/** localStorage key for the user's dragged timer-widget position. */
const POS_KEY = 'certain.timerPos.v1';
const WIDGET_W = 288; // w-72 — width is fixed, so a constant is fine
const MARGIN = 8;
/** How far past NOW the match timeline is expanded — far enough that the strip
 *  can always name the NEXT objective, even across a long quiet stretch. */
const TIMELINE_LOOKAHEAD_MS = 30 * 60_000;

/** Keep the widget fully on-screen with an 8px margin. The widget's height
 *  varies (stopwatch vs pomodoro, settings open), so when we know the real
 *  rendered size pass it in — a stale constant was reserving too much space
 *  and stopping the widget short of the true bottom. */
function clampToViewport(
  p: { x: number; y: number },
  size?: { w: number; h: number },
): { x: number; y: number } {
  if (typeof window === 'undefined') return p;
  const w = size?.w ?? WIDGET_W;
  const h = size?.h ?? 0; // unknown height → only clamp the top edge
  const maxX = Math.max(MARGIN, window.innerWidth - w - MARGIN);
  const maxY = Math.max(MARGIN, window.innerHeight - h - MARGIN);
  return {
    x: Math.min(Math.max(MARGIN, p.x), maxX),
    y: Math.min(Math.max(MARGIN, p.y), maxY),
  };
}

export function TimerWidget({
  active,
  task,
  blocks,
  taskTitleById,
  onStop,
  onSelectTask,
  onNavigateToTask,
  onSwitchToTask,
  clearRight = 0,
}: {
  active: ActiveTimerState;
  task: Task | undefined;
  /** All time blocks — session mode lists this session's laps from these. */
  blocks: TimeBlock[];
  /** taskId → title, to label each lap in the session list. */
  taskTitleById: Map<string, string>;
  onStop: () => void | Promise<void>;
  /** Click the task title to open detail panel for this task. */
  onSelectTask?: (taskId: string) => void;
  /** Click a session lap: open the task's detail AND centre it in the graph
   *  (the parent both selects it and issues a focus request). */
  onNavigateToTask?: (taskId: string) => void;
  /** Double-click a session lap: start a NEW lap on that task. The running lap
   *  closes and the session keeps going — that's what a lap is. Double-clicking
   *  the lap that's already running is legal and does the same thing: it cuts
   *  the current lap and opens a fresh one on the same task, which is how you
   *  say "this stretch is a new push" without leaving the desk. */
  onSwitchToTask?: (taskId: string) => void | Promise<void>;
  /** Width taken at the right edge; until it is dragged the widget keeps clear. */
  clearRight?: number;
}) {
  const t = useT();
  const { prefs, update } = useTimerPrefs();
  // The LoL layer (match clock, KDA) is one switch in Settings — off on a
  // fresh install, on for anyone who already had it (useAppPrefs migration).
  const game = useAppPrefs().prefs.gamification;
  const now = useNow(1000);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const elapsed = Math.max(0, now - active.block.startedAt);
  // Session mode: the continuous desk-session total spanning seamless switches.
  const sessionElapsed = Math.max(0, now - active.sessionStartedAt);
  // Every lap (block) in the current session, newest first — one row per record.
  // Recomputes only when blocks change (a switch/stop), not each tick: the open
  // lap's live duration is derived from `elapsed` at render time.
  const sessionLaps = useMemo(() => {
    const inSession = blocks.filter((b) => b.startedAt >= active.sessionStartedAt);
    // The just-started open block may not be in `blocks` yet (blocks reload
    // async after a switch) — make sure the current lap always renders.
    if (!inSession.some((b) => b.id === active.block.id)) inSession.push(active.block);
    // Oldest first: earlier laps on top, the in-progress lap at the bottom.
    return inSession.sort((a, b) => a.startedAt - b.startedAt);
  }, [blocks, active.sessionStartedAt, active.block]);
  // The sitting's own id — its FIRST block, the same key `SessionResult` uses
  // (`lib/sessions.ts`). `sessionLaps` is oldest-first, so that's row zero.
  const sessionId = sessionLaps[0]?.id;
  const { kda, bump } = useSessionKda(sessionId, active.sessionStartedAt);

  // ── The LoL match clock laid over this session ──────────────────────────
  // Rebuilt every tick — it's a pure O(entries) expansion over a horizon of
  // minutes, i.e. nothing next to a render. `enabled === false` skips it.
  const timeline = useMemo(
    () =>
      game && prefs.match.enabled
        ? buildMatchTimeline(prefs.match, sessionElapsed, TIMELINE_LOOKAHEAD_MS)
        : null,
    [game, prefs.match, sessionElapsed],
  );

  // Keep the in-progress lap (bottom row) in view as new laps push the list down.
  const lapsScrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = lapsScrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [sessionLaps.length]);
  const total =
    active.targetEndAt !== undefined ? active.targetEndAt - active.block.startedAt : undefined;
  const remaining = active.targetEndAt !== undefined ? Math.max(0, active.targetEndAt - now) : 0;

  // Display value:
  //  - stopwatch: count up from 0 (elapsed)
  //  - pomodoro: count down from duration (remaining)
  const displayMs = prefs.mode === 'pomodoro' ? remaining : elapsed;

  // Progress 0..1
  //  - stopwatch: wraps each hour (decorative)
  //  - pomodoro: elapsed / duration (real progress)
  const progress =
    prefs.mode === 'pomodoro' && total !== undefined && total > 0
      ? Math.min(1, elapsed / total)
      : (elapsed % 3_600_000) / 3_600_000;

  // ── Draggable position ──────────────────────────────────────────────────
  // The widget defaults to bottom-right; dragging its grip handle moves it
  // anywhere and the chosen spot persists. `pos === null` means "use the
  // default corner"; once dragged it becomes explicit left/top.
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      const raw = window.localStorage.getItem(POS_KEY);
      if (raw) {
        const p = JSON.parse(raw) as { x: number; y: number };
        if (Number.isFinite(p.x) && Number.isFinite(p.y)) return clampToViewport(p);
      }
    } catch {
      /* swallow */
    }
    return null;
  });
  useEffect(() => {
    if (!pos) return;
    persistDisposable(POS_KEY, pos);
  }, [pos]);
  // Grow the widget AWAY from the nearer screen edge as its height changes (the
  // session lap list makes it taller). Rather than always growing downward and
  // jumping back up once it overflows, we pick the direction up front: if the
  // widget sits nearer the bottom edge we keep its BOTTOM fixed (grow upward);
  // if nearer the top we keep its TOP fixed (grow downward). Using the FIXED
  // edge's distance keeps the choice stable as it grows (no flip-flop). No-op
  // while `pos === null` (default bottom-right corner already grows upward).
  const measuredHeightRef = useRef<number | null>(null);
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const h = el.offsetHeight;
      const w = el.offsetWidth;
      const prevH = measuredHeightRef.current;
      measuredHeightRef.current = h;
      setPos((p) => {
        if (!p) return p;
        // First measurement: just clamp the stored position under the real size.
        if (prevH === null) return clampToViewport(p, { w, h });
        const dh = h - prevH;
        if (dh === 0) return p;
        const distTop = p.y;
        const distBottom = window.innerHeight - (p.y + prevH);
        const anchorBottom = distBottom < distTop;
        // Anchor bottom → move top up by the growth (bottom stays put); anchor
        // top → leave top where it is (grows down). Then clamp for safety.
        const y = anchorBottom ? p.y - dh : p.y;
        return clampToViewport({ x: p.x, y }, { w, h });
      });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const dragRef = useRef<{ startX: number; startY: number; originX: number; originY: number } | null>(
    null,
  );
  const onDragPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = rootRef.current?.getBoundingClientRect();
    if (!rect) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragRef.current = { startX: e.clientX, startY: e.clientY, originX: rect.left, originY: rect.top };
  };
  const onDragPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const rect = rootRef.current?.getBoundingClientRect();
    const next = clampToViewport(
      {
        x: d.originX + (e.clientX - d.startX),
        y: d.originY + (e.clientY - d.startY),
      },
      rect ? { w: rect.width, h: rect.height } : undefined,
    );
    setPos(next);
  };
  const onDragPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    dragRef.current = null;
  };

  return (
    <div
      ref={rootRef}
      className={clsx(
        // No `backdrop-blur`: the background is opaque, so the blur was never
        // visible — but it still re-blurred whatever scrolled behind it (the
        // graph canvas) on every frame.
        'fixed z-50 w-72 rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg-elev)] shadow-2xl',
        !pos && 'bottom-4',
      )}
      style={pos ? { left: pos.x, top: pos.y } : { right: clearRight + 16 }}
      data-stop-row-click
    >
      {/* Header — the grip handle on the left drags the whole widget. */}
      <div className="flex items-center gap-1.5 px-2 py-2 border-b border-[var(--color-border)]">
        <div
          onPointerDown={onDragPointerDown}
          onPointerMove={onDragPointerMove}
          onPointerUp={onDragPointerUp}
          onPointerCancel={onDragPointerUp}
          className="flex h-6 w-5 shrink-0 cursor-grab touch-none items-center justify-center rounded text-[var(--color-fg-dim)] hover:text-[var(--color-fg)] hover:bg-[var(--color-bg-hover)] active:cursor-grabbing"
          {...tip(t('timer.drag'))}
        >
          <GripVertical size={14} />
        </div>
        <button
          onClick={() => task && onSelectTask?.(task.id)}
          className="flex-1 text-left text-body font-medium truncate hover:text-[var(--color-accent)]"
          {...tip(task?.title)}
        >
          {task?.title ?? t('common.deletedTask')}
        </button>
        <button
          data-timer-settings-btn
          onClick={() => setSettingsOpen((o) => !o)}
          className={clsx(
            'p-1 rounded-md text-[var(--color-fg-dim)] hover:text-[var(--color-fg)] hover:bg-[var(--color-bg-hover)]',
            settingsOpen && 'bg-[var(--color-bg-hover)] text-[var(--color-fg)]',
          )}
          {...tip(t('common.settings'))}
        >
          <SettingsIcon size={14} />
        </button>
        <button
          onClick={() => void onStop()}
          className="p-1 rounded-md text-[var(--color-fg-dim)] hover:text-[var(--color-blocked)] hover:bg-[var(--color-bg-hover)]"
          {...tip(t('timer.stopSave'))}
        >
          <X size={14} />
        </button>
      </div>

      {/* Clock */}
      {prefs.mode === 'session' ? (
        // Session mode mimics a stopwatch: the continuous session total is the
        // hero, the current task is the current "lap" below it. (Analog face is
        // a single hand, so it can't show two clocks — session stays digital.)
        <div className="flex flex-col items-center py-4 px-3">
          <div className="font-mono text-display tabular-nums tracking-tight text-[var(--color-fg)]">
            {formatHMS(sessionElapsed)}
          </div>
          <div className="mt-1 text-micro uppercase tracking-wide text-[var(--color-fg-dim)]">
            {t('timer.sessionTotal')}
          </div>

          {/* Where the match clock stands right now. */}
          {timeline && (
            <div className="mt-2.5 w-full">
              <MatchClockStrip timeline={timeline} />
            </div>
          )}

          {/* How it's GOING, in the user's own judgement. Deliberately sitting
           *  under the match clock and above the laps: it's about this sitting
           *  as a whole, not about any one lap under it. */}
          {game && <KdaRow kda={kda} onBump={bump} t={t} />}

          {/* The record of this sitting: every lap, every objective already
           *  passed, in one chronological column, with NOW ruled across it and
           *  the next couple of beats dimmed below. */}
          <div className="mt-3 w-full border-t border-[var(--color-border)] pt-2">
            <div className="mb-1 flex items-center justify-between text-micro uppercase tracking-wide text-[var(--color-fg-dim)]">
              <span>{t('timer.sessionLaps')}</span>
              <span className="tabular-nums">{sessionLaps.length}</span>
            </div>
            <div ref={lapsScrollRef} className="max-h-32 space-y-0.5 overflow-y-auto pr-0.5">
              {sessionLaps.map((lap) => {
                const isCurrent = lap.id === active.block.id;
                const durMs = isCurrent
                  ? elapsed
                  : Math.max(0, (lap.endedAt ?? lap.startedAt) - lap.startedAt);
                const title = taskTitleById.get(lap.taskId) ?? t('common.deletedTask');
                return (
                  <div
                    key={lap.id}
                    // Double-click anywhere on the row = go there AND work on it:
                    // the lap list is the fastest way back to something you were
                    // on ten minutes ago, so it's also the fastest way to pick it
                    // up again. Single click still only navigates — switching what
                    // the clock is counting is too big an action to fire on the
                    // same gesture that just goes for a look.
                    onDoubleClick={() => {
                      (onNavigateToTask ?? onSelectTask)?.(lap.taskId);
                      void onSwitchToTask?.(lap.taskId);
                    }}
                    className={clsx(
                      'flex items-baseline justify-between gap-2 text-label',
                      isCurrent
                        ? 'text-[var(--color-accent)] font-medium'
                        : 'text-[var(--color-fg-dim)]',
                    )}
                  >
                    <LapTitleButton
                      title={title}
                      onClick={() => (onNavigateToTask ?? onSelectTask)?.(lap.taskId)}
                    />
                    <span className="font-mono tabular-nums shrink-0">{formatHMS(durMs)}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      ) : (
        <div className="flex flex-col items-center py-4 px-3">
          {prefs.face === 'analog' ? (
            <AnalogFace progress={progress} mode={prefs.mode} />
          ) : (
            <div className="font-mono text-display tabular-nums tracking-tight text-[var(--color-fg)]">
              {formatHMS(displayMs)}
            </div>
          )}
          <div className="mt-2 text-label text-[var(--color-fg-dim)] flex items-center gap-2">
            {prefs.face === 'analog' && (
              <span className="font-mono tabular-nums">{formatHMS(displayMs)}</span>
            )}
            <span>
              {prefs.mode === 'pomodoro'
                ? t('timer.pomodoroLabel', { n: prefs.pomodoroMinutes })
                : t('timer.countUp')}
            </span>
          </div>
          {/* Stopwatch / pomodoro have no lap list to interleave with, but the
           *  match clock is about the SESSION and runs regardless — so those
           *  modes still get the strip, just without the column. */}
          {timeline && (
            <div className="mt-3 w-full">
              <MatchClockStrip timeline={timeline} />
            </div>
          )}
        </div>
      )}

      {/* Stop button */}
      <div className="px-3 pb-3">
        <button
          onClick={() => void onStop()}
          className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-md bg-[var(--color-bg)] border border-[var(--color-border)] hover:border-[var(--color-blocked)]/40 hover:text-[var(--color-blocked)] text-body"
        >
          <Square size={11} fill="currentColor" />
          {t('timer.stop')}
        </button>
      </div>

      {/* Settings popover */}
      {settingsOpen && (
        <SettingsPanel
          anchorEl={rootRef.current}
          face={prefs.face}
          mode={prefs.mode}
          pomodoroMinutes={prefs.pomodoroMinutes}
          match={game ? prefs.match : undefined}
          onChangeFace={(f) => update({ face: f })}
          onChangeMode={(m) => update({ mode: m })}
          onChangePomodoroMinutes={(n) => update({ pomodoroMinutes: n })}
          // Any change that touches the LISTS stamps the prefs as the user's
          // own, so a future preset revision leaves them alone (see
          // useTimerPrefs.mergeMatchPrefs). Flipping `enabled` isn't an edit of
          // the timeline, and neither is a reset — both pass their own flag.
          onChangeMatch={(patch) =>
            update({
              match: {
                ...prefs.match,
                customized:
                  patch.customized ??
                  (patch.preGame !== undefined || patch.milestones !== undefined
                    ? true
                    : prefs.match.customized),
                ...patch,
              },
            })
          }
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </div>
  );
}

/**
 * A lap's task name — a button into that task, and the reason the lap list
 * exists at all.
 *
 * It carries a hover card ONLY when the name is actually clipped. A tooltip
 * that repeats a label you can already read in full is noise: it covers the
 * rows underneath, it fires on the way to the Stop button, and it tells you
 * nothing. But the widget is only 288px wide and real task names run long
 * ("COMP3320/COMP6464 High Performance Scientific Computing"), so when the
 * text IS cut off the card is the only way to read it — deleting it outright
 * would trade one annoyance for a dead end.
 *
 * So the rule is measured, not guessed: `scrollWidth > clientWidth` means the
 * browser had to truncate, and only then is there something to reveal. The
 * ResizeObserver keeps that honest if the row's width ever changes.
 */
/**
 * K / D / A for this sitting — the user's own scoring, kept honest by being
 * entirely manual.
 *
 * Three rules the user set (2026-08-23), all visible in this component:
 *
 *  1. **Not bound to any lap.** A kill is a judgement about the sitting, not
 *     about whichever task the clock is on — so the row lives between the match
 *     clock and the lap list, attached to neither.
 *  2. **Left click +1, right click −1.** No dialog, no stepper chrome sitting
 *     there permanently: the frame only appears under the cursor, so a widget
 *     you stare at all day stays quiet until you reach for it.
 *  3. **0/0/0 is a real answer.** Alone you can score yourself minutely; with
 *     someone else in the room you may not want to touch it at all. Nothing
 *     nags, nothing highlights an unscored session, and the verdict is never
 *     derived from these numbers — win or loss stays the user's separate call.
 */
function KdaRow({
  kda,
  onBump,
  t,
}: {
  kda: { kills: number; deaths: number; assists: number };
  onBump: (field: KdaField, delta: number) => void;
  t: (key: string, vars?: Record<string, string | number>) => string;
}) {
  const cell = (field: KdaField, value: number, tone: string) => (
    <button
      onClick={() => onBump(field, 1)}
      onContextMenu={(e) => {
        // The OS menu has no business here (U0), and this is the whole minus
        // half of the interaction.
        e.preventDefault();
        onBump(field, -1);
      }}
      {...tip(t(`timer.kda.${field}`))}
      className="rounded-md border border-transparent px-1.5 py-0.5 font-mono text-body tabular-nums leading-none transition-colors hover:border-[var(--color-border)] hover:bg-[var(--color-bg-hover)]"
      style={{ color: tone }}
    >
      {value}
    </button>
  );
  return (
    <div className="mt-2 flex w-full items-center gap-1.5">
      <span className="text-micro uppercase tracking-wide text-[var(--color-fg-dim)]">
        {t('timer.kda.label')}
      </span>
      <span className="ml-auto flex items-center">
        {cell('kills', kda.kills, 'var(--color-fg)')}
        <span className="text-[var(--color-fg-dim)] opacity-50">/</span>
        {cell('deaths', kda.deaths, 'var(--color-blocked)')}
        <span className="text-[var(--color-fg-dim)] opacity-50">/</span>
        {cell('assists', kda.assists, 'var(--color-fg-dim)')}
      </span>
    </div>
  );
}

function LapTitleButton({ title, onClick }: { title: string; onClick: () => void }) {
  const ref = useRef<HTMLButtonElement | null>(null);
  const [clipped, setClipped] = useState(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // +1 absorbs sub-pixel rounding, which otherwise reports a 1px overflow on
    // text that visibly fits.
    const measure = () => setClipped(el.scrollWidth > el.clientWidth + 1);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [title]);

  return (
    <button
      ref={ref}
      onClick={onClick}
      className="min-w-0 flex-1 truncate text-left hover:underline"
      {...tip(clipped ? title : undefined)}
    >
      {title}
    </button>
  );
}

// — Analog clock face ——————————————————————————————————————————————

function AnalogFace({ progress, mode }: { progress: number; mode: TimerMode }) {
  // Hand angle in degrees clockwise from 12 o'clock
  const angle = progress * 360;
  const cx = 60;
  const cy = 60;
  const handLen = 40;
  const handX = cx + handLen * Math.sin((angle * Math.PI) / 180);
  const handY = cy - handLen * Math.cos((angle * Math.PI) / 180);

  return (
    <svg width="120" height="120" viewBox="0 0 120 120">
      {/* bezel */}
      <circle
        cx={cx}
        cy={cy}
        r="55"
        fill="var(--color-bg)"
        stroke="var(--color-border)"
        strokeWidth="2"
      />
      {/* progress arc for pomodoro */}
      {mode === 'pomodoro' && progress > 0 && (
        <path
          d={describeArc(cx, cy, 53, 0, Math.min(angle, 359.99))}
          stroke="var(--color-accent)"
          strokeWidth="4"
          fill="none"
          strokeLinecap="round"
          opacity={0.7}
        />
      )}
      {/* tick marks */}
      {Array.from({ length: 12 }).map((_, i) => {
        const a = (i * 30 * Math.PI) / 180;
        const inner = 47;
        const outer = i % 3 === 0 ? 51 : 50;
        const x1 = cx + inner * Math.sin(a);
        const y1 = cy - inner * Math.cos(a);
        const x2 = cx + outer * Math.sin(a);
        const y2 = cy - outer * Math.cos(a);
        return (
          <line
            key={i}
            x1={x1}
            y1={y1}
            x2={x2}
            y2={y2}
            stroke="var(--color-fg-dim)"
            strokeWidth={i % 3 === 0 ? 1.5 : 1}
          />
        );
      })}
      {/* hand */}
      <line
        x1={cx}
        y1={cy}
        x2={handX}
        y2={handY}
        stroke="var(--color-accent)"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <circle cx={cx} cy={cy} r="3" fill="var(--color-accent)" />
    </svg>
  );
}

function describeArc(cx: number, cy: number, r: number, startDeg: number, endDeg: number) {
  const polar = (deg: number) => {
    const rad = ((deg - 90) * Math.PI) / 180;
    return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
  };
  const start = polar(startDeg);
  const end = polar(endDeg);
  const largeArc = endDeg - startDeg <= 180 ? 0 : 1;
  return `M ${start.x} ${start.y} A ${r} ${r} 0 ${largeArc} 1 ${end.x} ${end.y}`;
}

// — Settings panel ————————————————————————————————————————————————

function SettingsPanel({
  anchorEl,
  face,
  mode,
  pomodoroMinutes,
  match,
  onChangeFace,
  onChangeMode,
  onChangePomodoroMinutes,
  onChangeMatch,
  onClose,
}: {
  /** The widget itself — the panel is placed against it and flips / clamps to
   *  stay on screen (the widget can be dragged anywhere). */
  anchorEl: HTMLElement | null;
  face: ClockFace;
  mode: TimerMode;
  pomodoroMinutes: number;
  /** Absent when the game layer is switched off — the section is hidden. */
  match?: MatchTimelinePrefs;
  onChangeFace: (f: ClockFace) => void;
  onChangeMode: (m: TimerMode) => void;
  onChangePomodoroMinutes: (n: number) => void;
  onChangeMatch: (patch: Partial<MatchTimelinePrefs>) => void;
  onClose: () => void;
}) {
  const t = useT();
  const rootRef = useRef<HTMLDivElement>(null);
  const [customOpen, setCustomOpen] = useState(false);
  // The timeline editor is a table of rows and needs more than the 288px the
  // rest of the panel lives in, so opening it widens the panel.
  const [timelineOpen, setTimelineOpen] = useState(false);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      // Ignore clicks on the gear toggle itself, otherwise this outside-click
      // close fires on mousedown and the button's onClick immediately reopens —
      // so a second click on the gear appears to do nothing.
      if (!rootRef.current?.contains(target) && !target.closest('[data-timer-settings-btn]')) {
        onClose();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const isPresetSelected = (n: number) => mode === 'pomodoro' && pomodoroMinutes === n;

  // ── Placement ───────────────────────────────────────────────────────────
  // The panel used to be an `absolute bottom-full` sibling, which was fine
  // while it was short. With the timeline editor open it is ~570px tall, and
  // a widget sitting anywhere but the very bottom of the screen pushed it off
  // the TOP — the rows existed but couldn't be reached. It now portals to the
  // body and is placed like every other floating surface in the app: pick the
  // side with more room, cap the height to that room, clamp horizontally.
  // A ResizeObserver re-places it because its own height changes as sections
  // expand, which is the whole reason the bug appeared in the first place.
  const [box, setBox] = useState<{ left: number; top: number; maxH: number } | null>(null);
  useLayoutEffect(() => {
    const place = () => {
      const el = rootRef.current;
      if (!el || !anchorEl) return;
      const a = anchorEl.getBoundingClientRect();
      const GAP = 8;
      const M = 8;
      const w = el.offsetWidth;
      const roomAbove = a.top - GAP - M;
      const roomBelow = window.innerHeight - a.bottom - GAP - M;
      const above = roomAbove >= roomBelow;
      const maxH = Math.max(120, Math.floor(above ? roomAbove : roomBelow));
      const h = Math.min(el.offsetHeight, maxH);
      const top = above ? Math.max(M, a.top - GAP - h) : a.bottom + GAP;
      const left = Math.max(M, Math.min(a.right - w, window.innerWidth - w - M));
      setBox({ left, top, maxH });
    };
    place();
    const el = rootRef.current;
    const ro = el ? new ResizeObserver(place) : null;
    if (el && ro) ro.observe(el);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
    // The ResizeObserver alone proved unreliable for the WIDTH jump when the
    // timeline editor opens (the panel widens 288 → 416 while its clamped
    // height doesn't move), so the toggles that resize the panel are explicit
    // deps: re-place, don't wait to be told.
  }, [anchorEl, timelineOpen, mode, customOpen]);

  return createPortal(
    <div
      ref={rootRef}
      className={clsx(
        'fixed z-[55] rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg-elev)] shadow-2xl p-3 space-y-3 overflow-y-auto',
        timelineOpen ? 'w-[26rem]' : 'w-72',
      )}
      style={{
        left: box?.left ?? 0,
        top: box?.top ?? 0,
        maxHeight: box?.maxH,
        visibility: box ? 'visible' : 'hidden',
      }}
    >
      {/* Face */}
      <Row label={t('timer.face')}>
        <Segmented<ClockFace>
          options={[
            { value: 'digital', label: t('timer.face.digital') },
            { value: 'analog', label: t('timer.face.analog') },
          ]}
          value={face}
          onChange={onChangeFace}
        />
      </Row>

      {/* Mode — three peers now, so it stacks full-width instead of inline. */}
      <div className="space-y-1.5">
        <div className="text-micro uppercase tracking-wide text-[var(--color-fg-dim)]">
          {t('timer.mode')}
        </div>
        <Segmented<TimerMode>
          full
          options={[
            { value: 'stopwatch', label: t('timer.mode.stopwatch') },
            { value: 'session', label: t('timer.mode.session') },
            { value: 'pomodoro', label: t('timer.mode.pomodoro') },
          ]}
          value={mode}
          onChange={(m) => {
            onChangeMode(m);
            if (m === 'pomodoro' && pomodoroMinutes === 0) onChangePomodoroMinutes(25);
          }}
        />
        {mode === 'session' && (
          <div className="text-micro leading-snug text-[var(--color-fg-dim)]/80">
            {t('timer.sessionHint')}
          </div>
        )}
      </div>

      {/* Duration (pomodoro presets) */}
      {mode === 'pomodoro' && (
        <div className="space-y-1.5">
          <div className="text-micro uppercase tracking-wide text-[var(--color-fg-dim)]">
            {t('timer.duration')}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {POMODORO_PRESETS.map((p) => (
              <button
                key={p.minutes}
                onClick={() => {
                  onChangePomodoroMinutes(p.minutes);
                  setCustomOpen(false);
                }}
                className={clsx(
                  'px-2 py-1 rounded-md text-label border transition-colors',
                  isPresetSelected(p.minutes)
                    ? 'border-[var(--color-accent)] bg-[var(--color-accent)]/10 text-[var(--color-fg)]'
                    : 'border-[var(--color-border)] text-[var(--color-fg-dim)] hover:text-[var(--color-fg)] hover:border-[var(--color-fg-dim)]',
                )}
              >
                {t(p.labelKey)} · {p.minutes}m
              </button>
            ))}
            <button
              onClick={() => setCustomOpen((o) => !o)}
              className={clsx(
                'px-2 py-1 rounded-md text-label border transition-colors',
                customOpen ||
                  !POMODORO_PRESETS.some((p) => p.minutes === pomodoroMinutes)
                  ? 'border-[var(--color-accent)] bg-[var(--color-accent)]/10 text-[var(--color-fg)]'
                  : 'border-[var(--color-border)] text-[var(--color-fg-dim)] hover:text-[var(--color-fg)] hover:border-[var(--color-fg-dim)]',
              )}
            >
              {t('timer.custom')}{' '}
              {!POMODORO_PRESETS.some((p) => p.minutes === pomodoroMinutes) &&
                `· ${pomodoroMinutes}m`}
            </button>
          </div>
          {(customOpen ||
            !POMODORO_PRESETS.some((p) => p.minutes === pomodoroMinutes)) && (
            <div className="flex items-center gap-2 pt-1">
              <input
                type="number"
                min={1}
                max={240}
                value={pomodoroMinutes}
                onChange={(e) => {
                  const n = Math.max(1, Math.min(240, parseInt(e.target.value, 10) || 1));
                  onChangePomodoroMinutes(n);
                }}
                className="w-16 bg-[var(--color-bg)] border border-[var(--color-border)] rounded-md px-2 py-1 text-body outline-none focus:border-[var(--color-accent)]"
              />
              <span className="text-label text-[var(--color-fg-dim)]">{t('common.minutes')}</span>
            </div>
          )}
        </div>
      )}

      {/* Match timeline */}
      {match && (
        <MatchTimelineSettings
          match={match}
          onChange={onChangeMatch}
          open={timelineOpen}
          onToggleOpen={() => setTimelineOpen((o) => !o)}
        />
      )}
    </div>,
    document.body,
  );
}

// — Match-timeline editor ——————————————————————————————————————————
//
// Every phase length and every objective time is here, because Riot moves them
// every season and because the user's own pre-game (how long they actually
// spend getting started) is nobody else's number. Times are typed as `m:ss`
// or plain seconds; a row that can't be parsed simply isn't committed, so
// half-typed input never wipes a value.

function MatchTimelineSettings({
  match,
  onChange,
  open,
  onToggleOpen,
}: {
  match: MatchTimelinePrefs;
  onChange: (patch: Partial<MatchTimelinePrefs>) => void;
  open: boolean;
  onToggleOpen: () => void;
}) {
  const t = useT();
  const gameStartSec = match.preGame.reduce((sum, p) => sum + Math.max(0, p.durSec), 0);

  const patchPre = (id: string, patch: Partial<PreGamePhase>) =>
    onChange({ preGame: match.preGame.map((p) => (p.id === id ? { ...p, ...patch } : p)) });
  const patchMs = (id: string, patch: Partial<MatchMilestone>) =>
    onChange({
      milestones: match.milestones.map((m) => (m.id === id ? { ...m, ...patch } : m)),
    });

  return (
    <div className="space-y-1.5 border-t border-[var(--color-border)] pt-3">
      <div className="flex items-center justify-between gap-2">
        <button
          onClick={onToggleOpen}
          className="flex min-w-0 items-center gap-1 text-micro uppercase tracking-wide text-[var(--color-fg-dim)] hover:text-[var(--color-fg)]"
        >
          <ChevronRight
            size={11}
            className={clsx('shrink-0 transition-transform', open && 'rotate-90')}
          />
          {t('match.settings.title')}
        </button>
        <Segmented<'on' | 'off'>
          options={[
            { value: 'on', label: t('common.on') },
            { value: 'off', label: t('common.off') },
          ]}
          value={match.enabled ? 'on' : 'off'}
          onChange={(v) => onChange({ enabled: v === 'on' })}
        />
      </div>
      <div className="text-micro leading-snug text-[var(--color-fg-dim)]/80">
        {t('match.settings.hint')}
      </div>

      {open && (
        <div className="space-y-2.5 pt-1">
          <div className="text-micro leading-snug text-[var(--color-fg-dim)]/70">
            {t('match.settings.patchHint')}
          </div>

          {/* Pre-game phases */}
          <div className="space-y-1">
            <div className="flex items-baseline justify-between">
              <span className="text-micro uppercase tracking-wide text-[var(--color-fg-dim)]">
                {t('match.settings.preGame')}
              </span>
              <span className="font-mono text-micro tabular-nums text-[var(--color-fg-dim)]">
                {t('match.settings.gameStart', { t: formatGameClock(gameStartSec * 1000) })}
              </span>
            </div>
            {match.preGame.map((p) => (
              <EditorRow
                key={p.id}
                kind={p.kind}
                kinds={PRE_GAME_KINDS}
                label={p.label ?? ''}
                labelFallback={t(labelKeyFor(p.kind))}
                timeSec={p.durSec}
                onKind={(k) => patchPre(p.id, { kind: k as PreGamePhase['kind'] })}
                onLabel={(label) => patchPre(p.id, { label: label || undefined })}
                onTime={(sec) => patchPre(p.id, { durSec: sec })}
                onRemove={() =>
                  onChange({ preGame: match.preGame.filter((x) => x.id !== p.id) })
                }
              />
            ))}
            <AddRowButton
              onClick={() =>
                onChange({
                  preGame: [
                    ...match.preGame,
                    { id: `pre-${Date.now().toString(36)}`, kind: 'customPre', durSec: 60 },
                  ],
                })
              }
            />
          </div>

          {/* Objectives */}
          <div className="space-y-1">
            <div className="text-micro uppercase tracking-wide text-[var(--color-fg-dim)]">
              {t('match.settings.milestones')}
            </div>
            {[...match.milestones]
              .sort((a, b) => a.atSec - b.atSec)
              .map((m) => (
                <EditorRow
                  key={m.id}
                  kind={m.kind}
                  kinds={MILESTONE_KINDS}
                  label={m.label ?? ''}
                  labelFallback={t(labelKeyFor(m.kind))}
                  timeSec={m.atSec}
                  repeatSec={m.everySec}
                  onKind={(k) => patchMs(m.id, { kind: k as MatchMilestone['kind'] })}
                  onLabel={(label) => patchMs(m.id, { label: label || undefined })}
                  onTime={(sec) => patchMs(m.id, { atSec: sec })}
                  onRepeat={(sec) => patchMs(m.id, { everySec: sec || undefined })}
                  onRemove={() =>
                    onChange({ milestones: match.milestones.filter((x) => x.id !== m.id) })
                  }
                />
              ))}
            <AddRowButton
              onClick={() =>
                onChange({
                  milestones: [
                    ...match.milestones,
                    { id: `ms-${Date.now().toString(36)}`, kind: 'custom', atSec: 600 },
                  ],
                })
              }
            />
          </div>

          <button
            onClick={() =>
              onChange({
                preGame: DEFAULT_MATCH_PREFS.preGame,
                milestones: DEFAULT_MATCH_PREFS.milestones,
                // Back to the shipped preset, and no longer "theirs" — so the
                // next time the app's preset is corrected, this user gets it.
                rev: MATCH_PRESET_REV,
                customized: false,
              })
            }
            className="w-full rounded-md border border-[var(--color-border)] py-1 text-micro text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
          >
            {t('match.settings.reset')}
          </button>
        </div>
      )}
    </div>
  );
}

/** Kinds an objective row may take. Order is the order they appear in a game,
 *  so the picker reads like the map's own schedule. `plating` and `atakhan`
 *  are here even though 26.1 dropped them from the live game — a preset is not
 *  a cage, and someone on an older client (or after a Riot revert) should be
 *  able to put them back. */
const MILESTONE_KINDS: MatchMilestone['kind'][] = [
  'minions',
  'camps',
  'scuttle',
  'grubs',
  'dragon',
  'herald',
  'plating',
  'baron',
  'elder',
  'atakhan',
  'custom',
];
const PRE_GAME_KINDS: PreGamePhase['kind'][] = ['queue', 'draft', 'load', 'customPre'];

/** One editable row: kind · name · time · (repeat) · delete. */
function EditorRow({
  kind,
  kinds,
  label,
  labelFallback,
  timeSec,
  repeatSec,
  onKind,
  onLabel,
  onTime,
  onRepeat,
  onRemove,
}: {
  kind: PreGamePhase['kind'] | MatchMilestone['kind'];
  /** The kinds this row may switch between (pre-game set vs objective set). */
  kinds: (PreGamePhase['kind'] | MatchMilestone['kind'])[];
  label: string;
  labelFallback: string;
  timeSec: number;
  repeatSec?: number;
  onKind: (k: PreGamePhase['kind'] | MatchMilestone['kind']) => void;
  onLabel: (v: string) => void;
  onTime: (sec: number) => void;
  onRepeat?: (sec: number) => void;
  onRemove: () => void;
}) {
  const t = useT();
  const Icon = matchIcon(kind);
  return (
    <div className="flex items-center gap-1.5">
      <Icon size={12} className="shrink-0" style={{ color: matchTone(kind) }} />
      {/* The kind drives the icon, the colour and the default name — so a row
       *  you add yourself can be a real dragon, not a generic dot. */}
      <div className="w-20 shrink-0">
        <Select
          value={kind}
          options={kinds.map((k) => ({ value: k, label: t(labelKeyFor(k)) }))}
          onChange={onKind}
          compact
        />
      </div>
      <input
        value={label}
        placeholder={labelFallback}
        onChange={(e) => onLabel(e.target.value)}
        className="min-w-0 flex-1 rounded border border-transparent bg-transparent px-1 py-0.5 text-caption outline-none placeholder:text-[var(--color-fg-dim)] hover:border-[var(--color-border)] focus:border-[var(--color-accent)]"
      />
      <ClockInput
        seconds={timeSec}
        onCommit={onTime}
        className="w-12"
        tipText={t('match.settings.timeHint')}
      />
      {onRepeat && (
        <ClockInput
          seconds={repeatSec ?? 0}
          onCommit={onRepeat}
          className="w-12"
          placeholder={t('match.settings.noRepeat')}
          tipText={
            repeatSec
              ? t('match.settings.repeatEvery', { t: formatGameClock(repeatSec * 1000) })
              : t('match.settings.noRepeat')
          }
        />
      )}
      <button
        onClick={onRemove}
        className="shrink-0 rounded p-0.5 text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-blocked)]"
        {...tip(t('match.settings.remove'))}
      >
        <X size={11} />
      </button>
    </div>
  );
}

/** `m:ss` text field that only commits when what's typed actually parses, so
 *  clearing the box mid-edit can't blank the stored value. */
function ClockInput({
  seconds,
  onCommit,
  className,
  placeholder,
  tipText,
}: {
  seconds: number;
  onCommit: (sec: number) => void;
  className?: string;
  placeholder?: string;
  tipText?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown =
    draft ?? (seconds > 0 ? formatGameClock(seconds * 1000) : '');
  // Commit is its own function so ENTER doesn't have to go through blur() to
  // save — pressing Enter is the most natural "done" and shouldn't depend on
  // focus leaving the field.
  const commit = () => {
    if (draft === null) return;
    if (draft.trim() === '') onCommit(0);
    else {
      const parsed = parseGameClock(draft);
      if (parsed !== null) onCommit(parsed);
    }
    setDraft(null);
  };
  return (
    <input
      value={shown}
      placeholder={placeholder ?? '0:00'}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
          commit();
          (e.target as HTMLInputElement).blur();
        }
        if (e.key === 'Escape') setDraft(null);
      }}
      className={clsx(
        'shrink-0 rounded border border-[var(--color-border)] bg-[var(--color-bg)] px-1 py-0.5 text-center font-mono text-micro tabular-nums outline-none focus:border-[var(--color-accent)]',
        className,
      )}
      {...tip(tipText)}
    />
  );
}

function AddRowButton({ onClick }: { onClick: () => void }) {
  const t = useT();
  return (
    <button
      onClick={onClick}
      className="flex w-full items-center justify-center gap-1 rounded border border-dashed border-[var(--color-border)] py-0.5 text-micro text-[var(--color-fg-dim)] transition-colors hover:border-[var(--color-fg-dim)] hover:text-[var(--color-fg)]"
    >
      <Plus size={10} />
      {t('match.settings.add')}
    </button>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="text-micro uppercase tracking-wide text-[var(--color-fg-dim)] shrink-0">
        {label}
      </div>
      {children}
    </div>
  );
}

function Segmented<T extends string>({
  options,
  value,
  onChange,
  full = false,
}: {
  options: Array<{ value: T; label: string }>;
  value: T;
  onChange: (v: T) => void;
  /** Stretch to fill the row, each option an equal-width segment. */
  full?: boolean;
}) {
  return (
    <div
      className={clsx(
        'rounded-md border border-[var(--color-border)] bg-[var(--color-bg)] p-0.5',
        full ? 'flex w-full' : 'inline-flex',
      )}
    >
      {options.map((o) => (
        <button
          key={o.value}
          onClick={() => onChange(o.value)}
          className={clsx(
            'px-2 py-0.5 text-label rounded text-center',
            full && 'flex-1',
            value === o.value
              ? 'bg-[var(--color-bg-hover)] text-[var(--color-fg)]'
              : 'text-[var(--color-fg-dim)] hover:text-[var(--color-fg)]',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

// — utilities ——————————————————————————————————————————————————————

function formatHMS(ms: number): string {
  const total = Math.round(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

/** Play a soft 3-beep completion bell using Web Audio (no asset needed). */
export function playCompletionBell(): void {
  try {
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    const beep = (startAt: number, freq: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0, ctx.currentTime + startAt);
      gain.gain.linearRampToValueAtTime(0.18, ctx.currentTime + startAt + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + startAt + 0.35);
      osc.start(ctx.currentTime + startAt);
      osc.stop(ctx.currentTime + startAt + 0.4);
    };
    beep(0, 880);
    beep(0.25, 1108);
    beep(0.5, 1318);
  } catch {
    /* silently ignore — sound is optional */
  }
}
