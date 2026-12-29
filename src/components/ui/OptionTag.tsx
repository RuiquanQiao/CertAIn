/** A chosen option as a tag in its own colour, mixed into the theme's ink so that
 *  any colour the user picks stays readable on any background. */
export function OptionTag({ color, label, dot = false }: { color: string; label: string; dot?: boolean }) {
  return (
    <span
      className="inline-flex min-w-0 items-center gap-1.5 rounded px-1.5 py-0.5"
      style={{
        background: `color-mix(in srgb, ${color} 18%, transparent)`,
        color: `color-mix(in srgb, ${color} 35%, var(--color-fg))`,
      }}
    >
      {dot && <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: color }} />}
      <span className="truncate">{label}</span>
    </span>
  );
}
