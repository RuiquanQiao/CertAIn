export const PRIMARY =
  'whitespace-nowrap rounded-md bg-[var(--color-accent-fill)] px-3 py-1.5 text-label font-medium text-[var(--color-on-accent)] hover:opacity-90 disabled:opacity-40';
export const OUTLINE =
  'whitespace-nowrap rounded-md border border-[var(--color-border)] px-3 py-1.5 text-label transition-colors hover:bg-[var(--color-bg-hover)] disabled:opacity-60';
export const QUIET =
  'whitespace-nowrap rounded-md px-3 py-1.5 text-label text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)] disabled:opacity-60';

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
      className="w-full rounded-md border border-[var(--color-border)] bg-[var(--color-bg-elev)] px-3 py-2 text-body outline-none placeholder:text-[var(--color-fg-dim)] focus:border-[var(--color-accent)]"
    />
  );
}
