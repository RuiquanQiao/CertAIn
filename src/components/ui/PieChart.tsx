import { tip } from './tip';

/**
 * Lightweight SVG pie chart — no dependencies, fits the analytics view's
 * "no chart library" budget. Each slice is a path with the standard
 * polar-to-cartesian arc formula; large-arc flag flips for slices > 180°.
 *
 * Slice labels render inside the slice when there's room (≥ 8% of the
 * total). Smaller slices fall out of the label loop and stay only in the
 * caller's legend below the chart.
 */
export interface PieSlice {
  /** Stable identifier for React reconciliation. */
  id: string;
  /** Raw value — slice angle is computed as value / sum(values) × 360°. */
  value: number;
  /** Any CSS colour. Used as the slice fill. */
  color: string;
  /** Optional outline for this slice, drawn as a 1px stroke on top of the
   *  fill. Charts whose fills are *tints of the same hue* (the goal charts,
   *  where depth encodes duration) need it: without an edge, two neighbouring
   *  slices of one type melt into a single blob. Omit for solid-hue charts —
   *  their fills already separate themselves. */
  stroke?: string;
  /** Hover text for the slice. Rendered through the app's own tip layer — an
   *  SVG `<title>` child would hand the job back to the OS tooltip, which is
   *  exactly what we don't want inside a chart. */
  label?: string;
}

export function PieChart({
  slices,
  size = 220,
  className,
}: {
  slices: PieSlice[];
  size?: number;
  className?: string;
}) {
  const total = slices.reduce((sum, s) => sum + s.value, 0);
  const cx = size / 2;
  const cy = size / 2;
  const r = size / 2 - 2;

  if (total <= 0) {
    return (
      <svg width={size} height={size} className={className}>
        <circle
          cx={cx}
          cy={cy}
          r={r}
          fill="none"
          stroke="var(--color-border)"
          strokeDasharray="4 4"
        />
      </svg>
    );
  }

  // Single-slice (100%) special-case — an SVG arc with the same start/end
  // points collapses to nothing, so draw a full circle in the slice's colour.
  if (slices.length === 1 || slices.filter((s) => s.value > 0).length === 1) {
    const s = slices.find((x) => x.value > 0)!;
    return (
      <svg width={size} height={size} className={className}>
        <circle
          cx={cx}
          cy={cy}
          r={r}
          fill={s.color}
          {...(s.stroke ? { stroke: s.stroke, strokeWidth: 1 } : {})}
          {...tip(s.label)}
        />
      </svg>
    );
  }

  // Walk slices clockwise from 12 o'clock (angle = -90°).
  let acc = -Math.PI / 2;
  const paths = slices.map((s) => {
    const sweep = (s.value / total) * Math.PI * 2;
    const a0 = acc;
    const a1 = acc + sweep;
    acc = a1;
    const x0 = cx + r * Math.cos(a0);
    const y0 = cy + r * Math.sin(a0);
    const x1 = cx + r * Math.cos(a1);
    const y1 = cy + r * Math.sin(a1);
    const largeArc = sweep > Math.PI ? 1 : 0;
    const d = `M ${cx} ${cy} L ${x0} ${y0} A ${r} ${r} 0 ${largeArc} 1 ${x1} ${y1} Z`;
    // Mid-angle for label placement (inside the slice).
    const aMid = (a0 + a1) / 2;
    const labelX = cx + r * 0.6 * Math.cos(aMid);
    const labelY = cy + r * 0.6 * Math.sin(aMid);
    const pct = (s.value / total) * 100;
    return { ...s, d, labelX, labelY, pct };
  });

  return (
    <svg width={size} height={size} className={className}>
      {paths.map((p) => (
        <path
          key={p.id}
          d={p.d}
          fill={p.color}
          {...(p.stroke ? { stroke: p.stroke, strokeWidth: 1 } : {})}
          {...tip(p.label)}
        />
      ))}
      {paths
        .filter((p) => p.pct >= 8)
        .map((p) => (
          <text
            key={`label-${p.id}`}
            x={p.labelX}
            y={p.labelY}
            textAnchor="middle"
            dominantBaseline="middle"
            className="text-caption"
            fontWeight={500}
            fill="white"
            stroke="rgba(0,0,0,0.4)"
            strokeWidth={0.5}
            paintOrder="stroke"
            pointerEvents="none"
          >
            {Math.round(p.pct)}%
          </text>
        ))}
    </svg>
  );
}
