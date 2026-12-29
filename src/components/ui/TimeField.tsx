import { useState } from 'react';
import clsx from 'clsx';
import { MINUTES_PER_DAY, minutesToHHMM } from '@/lib/schedule';

/** What was typed, as minutes into the day: 8, 830, 8:30, 8：30, 08.30. */
export function readTime(text: string): number | null {
  const m = /^(\d{1,2})(?:[:：.\s]?(\d{2}))?$/.exec(text.trim());
  if (!m) return null;
  const [h, min] = [Number(m[1]), Number(m[2] ?? 0)];
  if (min > 59 || h > 24 || (h === 24 && min)) return null;
  return (h * 60 + min) % MINUTES_PER_DAY;
}

/**
 * A time of day, 24-hour, typed. The system's own field follows the system's
 * language ("06:00 AM") and size. As there: the arrow keys change the hour or
 * the minute, whichever the caret is in. Escape puts the old value back.
 */
export function TimeField({ value, onChange, label, className }: { value: number; onChange: (min: number) => void; label?: string; className?: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = minutesToHHMM(value % MINUTES_PER_DAY);
  const commit = () => {
    const min = draft === null ? null : readTime(draft);
    setDraft(null);
    if (min !== null && min !== value % MINUTES_PER_DAY) onChange(min);
  };
  return (
    <input
      type="text"
      inputMode="numeric"
      data-time
      aria-label={label}
      value={draft ?? shown}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        const el = e.currentTarget;
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) commit();
        else if (e.key === 'Escape' && draft !== null) {
          e.stopPropagation();
          setDraft(null);
        } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          const at = el.selectionStart ?? 0;
          const from = readTime(draft ?? shown) ?? value;
          const by = (e.key === 'ArrowUp' ? 1 : -1) * (at <= 2 ? 60 : 1);
          setDraft(null);
          onChange((from + by + MINUTES_PER_DAY) % MINUTES_PER_DAY);
          requestAnimationFrame(() => el.setSelectionRange(at, at));
        }
      }}
      style={{ '--digits': 5 } as React.CSSProperties}
      className={clsx('num-field', className)}
    />
  );
}
