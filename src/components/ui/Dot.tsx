/**
 * A coloured dot beside words, centred on the letters rather than on the line:
 * a line has more room above its letters than below, or the reverse, and how
 * much differs from font to font. The outer box is a line of the same text; the
 * dot stands on its baseline, raised to half the height of a capital.
 */
export function Dot({ color, ring, size = '0.5rem', label }: { color: string; ring?: string; size?: string; label?: string }) {
  return (
    <span className="inline-block shrink-0 select-none whitespace-nowrap" data-dot aria-label={label} aria-hidden={label ? undefined : true}>
      <span
        className="inline-block rounded-full"
        style={{ width: size, height: size, background: color, boxShadow: ring && `inset 0 0 0 1px ${ring}`, verticalAlign: `calc((1cap - ${size}) / 2)` }}
      />
    </span>
  );
}
