import clsx from 'clsx';

export const PRIMARY =
  'whitespace-nowrap rounded-md bg-[var(--color-accent-fill)] px-3 py-1.5 text-label font-medium text-[var(--color-on-accent)] hover:opacity-90 disabled:opacity-40';
export const OUTLINE =
  'whitespace-nowrap rounded-md border border-[var(--color-border)] px-3 py-1.5 text-label transition-colors hover:bg-[var(--color-bg-hover)] disabled:opacity-60';
export const QUIET =
  'whitespace-nowrap rounded-md px-3 py-1.5 text-label text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)] disabled:opacity-60';
export const ICON_BTN =
  'flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]';

export function PasswordField({ label, value, onChange, autoFocus }: { label: string; value: string; onChange: (s: string) => void; autoFocus?: boolean }) {
  return (
    <input
      type="password"
      autoFocus={autoFocus}
      autoComplete="off"
      aria-label={label}
      placeholder={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="w-full rounded-md border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-body outline-none placeholder:text-[var(--color-fg-dim)] focus:border-[var(--color-accent)]"
    />
  );
}

/** One of a few, each with a line on what it means. */
export function Choice<T extends string>({ label, value, options, onChange, disabled }: {
  label: string;
  value: T;
  options: { value: T; label: string; about?: string }[];
  onChange: (v: T) => void;
  disabled?: boolean;
}) {
  return (
    <div role="radiogroup" aria-label={label}>
      <div className="mb-1 text-label text-[var(--color-fg-dim)]">{label}</div>
      {options.map((o, i) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          tabIndex={value === o.value ? 0 : -1}
          disabled={disabled}
          onClick={() => value !== o.value && onChange(o.value)}
          onKeyDown={(e) => {
            const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
            if (!step) return;
            e.preventDefault();
            const to = (i + step + options.length) % options.length;
            (e.currentTarget.parentElement!.querySelectorAll('[role=radio]')[to] as HTMLElement).focus();
          }}
          className="-mx-2 flex w-[calc(100%+1rem)] items-start gap-2.5 rounded-md px-2 py-1.5 text-left hover:bg-[var(--color-bg-hover)] disabled:opacity-60"
        >
          <span className={clsx('mt-1 flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border', value === o.value ? 'border-[var(--color-accent)]' : 'border-[var(--color-fg-dim)]')}>
            {value === o.value && <span className="h-2 w-2 rounded-full bg-[var(--color-accent)]" />}
          </span>
          <span className="min-w-0">
            <span className="block text-body">{o.label}</span>
            {o.about && <span className="block text-label text-[var(--color-fg-dim)]">{o.about}</span>}
          </span>
        </button>
      ))}
    </div>
  );
}
