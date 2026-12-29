import { useRef, useState } from 'react';
import clsx from 'clsx';
import { Plus, RotateCcw, Trash2 } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { Modal } from '../ui/Modal';
import { useConfirm } from '../ui/ConfirmProvider';
import { tip } from '../ui/tip';
import {
  DEFAULT_PACE_SEGMENTS,
  DEFAULT_STRICT_PCT,
  normalisePaceSegments,
  pacePlanTotals,
  paceSegmentLabel,
  type PaceSegment,
  type PaceSegmentKind,
} from '@/lib/dailySchedule';
import { minutesToHHMM, parseHHMM } from '@/lib/schedule';
import { ICON } from '@/lib/iconSize';

/**
 * Editor for the pace plan (lib/dailySchedule.ts): every range's name, start,
 * end, kind (away = unusable / desk) and — for desk — the share that is strict
 * work. Ranges can be added, deleted, or the whole plan restored to the seed.
 *
 * Same rules as the timetable's period editor: every edit is saved at once,
 * but the open draft is NEVER re-sorted under the user's eyes (V0) — sorting
 * happens in `normalisePaceSegments`, visible after reopening. The totals line
 * at the top recomputes live, so the effect of a change shows immediately.
 */
export function PacePlanEditorModal({
  segments,
  onClose,
  onChange,
}: {
  segments: PaceSegment[];
  onClose: () => void;
  onChange: (next: PaceSegment[]) => void;
}) {
  const t = useT();
  const confirm = useConfirm();
  const [draft, setDraft] = useState<PaceSegment[]>(segments);
  const totals = pacePlanTotals(normalisePaceSegments(draft));

  const commit = (next: PaceSegment[]) => {
    setDraft(next);
    onChange(normalisePaceSegments(next));
  };
  const patch = (id: string, p: Partial<PaceSegment>) =>
    commit(draft.map((s) => (s.id === id ? { ...s, ...p } : s)));

  const add = () => {
    const lastEnd = draft.reduce((m, s) => Math.max(m, s.endMin), 0);
    const startMin = draft.length ? Math.min(23 * 60, lastEnd) : 8 * 60;
    commit([
      ...draft,
      {
        id: `seg-${Date.now().toString(36)}`,
        // Left empty so the placeholder shows — never a literal in the current
        // language, which would stop following the language setting.
        label: '',
        startMin,
        endMin: Math.min(24 * 60, startMin + 60),
        kind: 'desk',
        strictPct: DEFAULT_STRICT_PCT,
      },
    ]);
  };

  const remove = async (s: PaceSegment) => {
    const ok = await confirm({
      message: t('analytics.plan.deleteConfirm', {
        label: paceSegmentLabel(s, t) || t('schedule.unnamed'),
      }),
      confirmLabel: t('common.delete'),
      danger: true,
    });
    if (ok) commit(draft.filter((x) => x.id !== s.id));
  };

  const restore = async () => {
    const ok = await confirm({
      message: t('analytics.plan.restoreConfirm'),
      detail: t('analytics.plan.restoreDetail'),
      confirmLabel: t('analytics.plan.restore'),
    });
    if (ok) commit(DEFAULT_PACE_SEGMENTS);
  };

  const fieldCls =
    'rounded border border-[var(--color-border)] bg-[var(--color-bg)] px-1.5 py-1 text-label text-[var(--color-fg)] outline-none focus:border-[var(--color-accent)]';

  return (
    <Modal open title={t('analytics.plan.title')} onClose={onClose} widthClass="w-[760px]">
      <div className="space-y-1 border-b border-[var(--color-border)] px-4 py-3 text-label leading-relaxed text-[var(--color-fg-dim)]">
        <div>{t('analytics.plan.hint')}</div>
        <div className="tabular-nums text-[var(--color-fg)]">
          {t('analytics.schedule.summary', {
            desk: hm(totals.deskMin),
            work: hm(totals.workTargetMin),
            rest: hm(totals.restBudgetMin),
            wake: minutesToHHMM(totals.wakeMin),
            sleep: totals.sleepMin === 24 * 60 ? '24:00' : minutesToHHMM(totals.sleepMin),
          })}
        </div>
      </div>
      <div className="max-h-[60vh] overflow-y-auto divide-y divide-[var(--color-border)]/60">
        {draft.map((s) => {
          const desk = s.kind === 'desk';
          const lenMin = Math.max(0, s.endMin - s.startMin);
          return (
            <div key={s.id} className="flex items-center gap-2 px-4 py-2">
              {/* Typing a name moves it from the seed's i18n key to the user's
                  own `label`, which then never follows the language again. */}
              <input
                value={paceSegmentLabel(s, t)}
                onChange={(e) => patch(s.id, { label: e.target.value, labelKey: undefined })}
                placeholder={t('analytics.plan.newRange')}
                className={clsx(fieldCls, 'min-w-0 flex-1 px-2')}
              />
              <input
                type="time"
                value={minutesToHHMM(s.startMin)}
                onChange={(e) => {
                  const min = parseHHMM(e.target.value);
                  if (min !== null) patch(s.id, { startMin: min });
                }}
                className={clsx(fieldCls, 'tabular-nums')}
              />
              <span className="text-[var(--color-fg-dim)]">–</span>
              <input
                type="time"
                value={minutesToHHMM(s.endMin)}
                onChange={(e) => {
                  const min = parseHHMM(e.target.value);
                  // 00:00 as an END means midnight at the end of the day.
                  if (min !== null) patch(s.id, { endMin: min === 0 ? 24 * 60 : min });
                }}
                className={clsx(fieldCls, 'tabular-nums')}
              />
              <div className="flex shrink-0 overflow-hidden rounded border border-[var(--color-border)]">
                {(['away', 'desk'] as PaceSegmentKind[]).map((k) => (
                  <button
                    key={k}
                    onClick={() => patch(s.id, { kind: k })}
                    className={clsx(
                      'px-2 py-1 text-micro transition-colors',
                      s.kind === k
                        ? k === 'desk'
                          ? 'bg-[var(--color-accent)]/20 text-[var(--color-accent)]'
                          : 'bg-[var(--color-fg-dim)]/20 text-[var(--color-fg)]'
                        : 'text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)]',
                    )}
                    {...tip(t(k === 'desk' ? 'analytics.plan.deskTip' : 'analytics.plan.awayTip'))}
                  >
                    {t(k === 'desk' ? 'analytics.schedule.studyTag' : 'analytics.schedule.nondeskTag')}
                  </button>
                ))}
              </div>
              <div className="flex w-[150px] shrink-0 items-center gap-1 text-caption text-[var(--color-fg-dim)]">
                {desk ? (
                  <>
                    <PctInput
                      value={s.strictPct}
                      onCommit={(pct) => patch(s.id, { strictPct: pct })}
                      className={fieldCls}
                    />
                    <span className="truncate tabular-nums" {...tip(t('analytics.schedule.strictTip'))}>
                      % → {hm((lenMin * s.strictPct) / 100)}
                    </span>
                  </>
                ) : (
                  <span className="truncate">{t('analytics.plan.awayNote')}</span>
                )}
              </div>
              <button
                onClick={() => void remove(s)}
                className="rounded p-1.5 text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-blocked)]"
                {...tip(t('analytics.plan.delete'))}
              >
                <Trash2 size={ICON.md} />
              </button>
            </div>
          );
        })}
        {draft.length === 0 && (
          <div className="px-4 py-6 text-center text-label text-[var(--color-fg-dim)]">
            {t('analytics.schedule.empty')}
          </div>
        )}
      </div>
      <div className="flex items-center justify-between gap-2 border-t border-[var(--color-border)] px-4 py-3">
        <button
          onClick={add}
          className="flex items-center gap-1.5 rounded-md border border-[var(--color-border)] px-2.5 py-1.5 text-label hover:bg-[var(--color-bg-hover)]"
        >
          <Plus size={ICON.md} />
          {t('analytics.plan.add')}
        </button>
        <button
          onClick={() => void restore()}
          className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-label text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
        >
          <RotateCcw size={ICON.md} />
          {t('analytics.plan.restore')}
        </button>
      </div>
    </Modal>
  );
}

/**
 * Strict-work percentage. Shows one decimal (83.3) but keeps the stored value
 * exact unless the user actually types a different number — otherwise just
 * focusing and leaving the field would turn the seed's 83.33… into 83.3 and
 * 12h of desk into 9h59m.
 */
function PctInput({
  value,
  onCommit,
  className,
}: {
  value: number;
  onCommit: (pct: number) => void;
  className: string;
}) {
  const shown = String(Math.round(value * 10) / 10);
  const [text, setText] = useState<string | null>(null);
  const discard = useRef(false);
  const commit = () => {
    if (discard.current) {
      discard.current = false;
      setText(null);
      return;
    }
    if (text === null) return;
    const n = Number(text);
    if (text.trim() !== shown && text.trim() !== '' && Number.isFinite(n)) {
      onCommit(Math.min(100, Math.max(0, n)));
    }
    setText(null);
  };
  return (
    <input
      type="number"
      min={0}
      max={100}
      step={1}
      value={text ?? shown}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') {
          discard.current = true;
          e.currentTarget.blur();
        }
      }}
      className={clsx(className, 'w-14 tabular-nums')}
    />
  );
}

function hm(raw: number): string {
  const min = Math.round(raw);
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h${m}m`;
}
