import { useEffect, useRef, useState } from 'react';
import { CalendarClock, Undo2, X } from 'lucide-react';
import { store } from '@/db';
import { onDeadlineMoved } from '@/lib/deadlineEvents';
import { followOnShifts, type CascadeShift } from '@/lib/cascade';
import { buildTaskTreeIndex } from '@/lib/taskTree';
import { applyChangeSetWithUndo, undoChangeSet, type ChangeOp, type UndoStep } from '@/lib/agent/changeset';
import { localDateString } from '@/lib/calendarDays';
import { useT } from '@/lib/i18n';
import { ICON } from '@/lib/iconSize';

/**
 * "You moved X; the N tasks after it no longer fit — push them too?"
 * (docs/ai-agent.md C5 级联重排). Listens for deadline moves anywhere in the
 * app (lib/deadlineEvents.ts), waits for a burst to settle, then works the
 * chain out in code (lib/cascade.ts `followOnShifts`, keeping each follower's
 * original gap). One tap moves them all; one more takes it back.
 *
 * It only ever asks: nothing moves unless the user taps, and "no thanks"
 * leaves every date exactly as they set it (X3).
 */
const SETTLE_MS = 700;

interface Offer {
  originId: string;
  originTitle: string;
  originDate: number;
  shifts: CascadeShift[];
  titles: Map<string, string>;
}

export function CascadeOffer({ dailyHours, onChange }: { dailyHours: number; onChange: () => Promise<void> | void }) {
  const t = useT();
  const [offer, setOffer] = useState<Offer | null>(null);
  const [done, setDone] = useState<{ n: number; undo: UndoStep[] } | null>(null);
  const pending = useRef(new Set<string>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoursRef = useRef(dailyHours);
  hoursRef.current = dailyHours;

  useEffect(() => {
    const evaluate = async () => {
      const moved = [...pending.current];
      pending.current.clear();
      const [tasks, relations] = await Promise.all([store.listTasks(), store.listRelations()]);
      const index = buildTaskTreeIndex(tasks, relations);
      const moves: Array<{ taskId: string; previousDeadline: number }> = [];
      for (const id of moved) {
        const latest = (await store.listDelays(id))[0];
        if (latest) moves.push({ taskId: id, previousDeadline: latest.previousDeadline });
      }
      const shifts = followOnShifts({ tasks, index, moves, dailyHours: hoursRef.current });
      if (shifts.length === 0) return;
      // Name the offer after the move the chain hangs off.
      const originId = shifts.find((s) => s.causeId && moved.includes(s.causeId))?.causeId ?? moved[0]!;
      const titles = new Map(tasks.map((x) => [x.id, x.title] as const));
      setDone(null);
      setOffer({
        originId,
        originTitle: titles.get(originId) ?? '',
        originDate: tasks.find((x) => x.id === originId)?.deadline ?? Date.now(),
        shifts,
        titles,
      });
    };
    return onDeadlineMoved((taskId) => {
      pending.current.add(taskId);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void evaluate(), SETTLE_MS);
    });
  }, []);

  if (!offer && !done) return null;

  const apply = async () => {
    if (!offer) return;
    const ops: ChangeOp[] = offer.shifts.map((s) => ({
      kind: 'updateTask',
      taskId: s.taskId,
      deadline: s.to,
      cascadeOf: offer.originId,
      ...(s.from !== undefined ? { deadlineBefore: s.from } : {}),
    }));
    const { undo } = await applyChangeSetWithUndo(ops);
    await onChange();
    setDone({ n: ops.length, undo });
    setOffer(null);
  };

  const revert = async () => {
    if (!done) return;
    await undoChangeSet(done.undo);
    await onChange();
    setDone(null);
  };

  return (
    <div className="pointer-events-auto w-[420px] max-w-[calc(100vw-2rem)] rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-elev)] px-3 py-2.5 text-body shadow-2xl">
      {offer ? (
        <>
          <div className="flex items-start gap-2">
            <CalendarClock size={ICON.md} className="mt-0.5 shrink-0 text-[var(--color-doing)]" />
            <div className="min-w-0 flex-1 leading-snug">
              {t('cascade.offer', { t: offer.originTitle, d: localDateString(offer.originDate), n: offer.shifts.length })}
            </div>
            <button
              onClick={() => setOffer(null)}
              aria-label={t('common.close')}
              className="shrink-0 rounded p-1.5 text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
            >
              <X size={ICON.md} />
            </button>
          </div>
          <ul className="my-1.5 ml-6 space-y-0.5 text-label">
            {offer.shifts.map((s) => (
              <li key={s.taskId} className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate">{offer.titles.get(s.taskId)}</span>
                <span className="shrink-0 tabular-nums">
                  <span className="text-[var(--color-fg-dim)] line-through">{s.from ? localDateString(s.from) : '—'}</span>
                  {' → '}
                  <span className="text-[var(--color-doing)]">{localDateString(s.to)}</span>
                </span>
              </li>
            ))}
          </ul>
          <div className="flex justify-end gap-2">
            <button
              onClick={() => setOffer(null)}
              className="rounded-md px-2.5 py-1 text-label text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
            >
              {t('cascade.dismiss')}
            </button>
            <button
              onClick={() => void apply()}
              className="rounded-md bg-[var(--color-accent-fill)] px-2.5 py-1 text-label font-medium text-[var(--color-on-accent)] hover:opacity-90"
            >
              {t('cascade.apply')}
            </button>
          </div>
        </>
      ) : (
        done && (
          <div className="flex items-center gap-2 text-label">
            <span className="text-[var(--color-done)]">{t('cascade.done', { n: done.n })}</span>
            <button
              onClick={() => void revert()}
              className="ml-auto inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
            >
              <Undo2 size={ICON.sm} />
              {t('cascade.undo')}
            </button>
            <button
              onClick={() => setDone(null)}
              aria-label={t('common.close')}
              className="rounded p-1.5 text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
            >
              <X size={ICON.md} />
            </button>
          </div>
        )
      )}
    </div>
  );
}
