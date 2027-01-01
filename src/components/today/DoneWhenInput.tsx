import { useState } from 'react';
import clsx from 'clsx';
import { useT } from '@/lib/i18n';

/** "Done when …" and other single lines, written in place. Saves on Enter or on leaving the field. */
export function DoneWhenInput({
  value,
  onCommit,
  placeholder,
  label,
  className = 'mt-0.5',
}: {
  value: string;
  onCommit: (v: string) => void;
  placeholder?: string;
  label?: string;
  className?: string;
}) {
  const t = useT();
  const [draft, setDraft] = useState(value);
  return (
    <textarea
      rows={1}
      value={draft}
      aria-label={label ?? t('today.doneWhen')}
      placeholder={placeholder ?? t('today.doneWhenHint')}
      onChange={(e) => setDraft(e.target.value.replace(/\n/g, ' '))}
      onBlur={() => draft.trim() !== value && onCommit(draft.trim())}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
          e.preventDefault();
          e.currentTarget.blur();
        }
      }}
      className={clsx(
        'block w-full resize-none bg-transparent text-body text-[var(--color-fg)] outline-none [field-sizing:content] placeholder:text-[var(--color-fg-dim)]/75',
        className,
      )}
    />
  );
}
