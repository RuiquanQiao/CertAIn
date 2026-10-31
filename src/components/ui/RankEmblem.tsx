import { useId } from 'react';
import { TIERS, type TierKey } from '@/lib/rank';
import {
  CREST_APEX,
  CREST_TIERED,
  CREST_VB_H,
  CREST_VB_W,
  type CrestPaths,
} from './rankEmblemPaths';

/** Low tiers wear the tiered crest shrunk — the client's Iron is a smaller
 *  wingspan, not a different object. */
const LOW_TIER_SCALE = 0.86;
/** Iron · Bronze · Silver. */
const LOW_TIERS = 3;

/**
 * A rank crest, drawn entirely in inline SVG.
 *
 * No image assets: the app ships no binaries for this, works offline in Tauri,
 * and recolours itself from `TIERS[].color` — retuning a tier is a one-line
 * change, not a new PNG set. The geometry lives in `rankEmblemPaths.ts`, which
 * also records where it came from.
 *
 * THE WINGS ARE THE EMBLEM. Three earlier drafts drew a heater shield with
 * ornaments hung off its shoulders, and a decorated shield reads as a generic
 * badge however well the shield is drawn. There is no shield here: a wide swept
 * wingspan of layered blades, a hook curling back under each wing, and a small
 * dart holding a stone where the two meet.
 *
 * NO DIVISION NUMERAL. The client doesn't put one on the crest either, and this
 * card already prints the full rank ("Iron IV") as text right beside the emblem,
 * so the plate an earlier draft hung underneath was both unfaithful and
 * redundant. `numeral` is still taken and still reaches the accessible name.
 *
 * Rank stays legible from shape alone — peripheral vision reads shape long
 * before it reads text:
 *   Iron → Silver      the tiered crest at 86%
 *   Gold → Diamond     the tiered crest full size
 *   Master and up      a wider span, more blades, a spire over the centre
 */
export function RankEmblem({
  tierKey,
  numeral,
  size = 96,
  className,
}: {
  tierKey: TierKey;
  /** Division numeral. Not drawn — see above — but it names the emblem. */
  numeral: string | null;
  /** Rendered WIDTH. The crest is a wingspan: wider than it is tall. */
  size?: number;
  className?: string;
}) {
  // `useId` keeps the gradient ids unique — two emblems on one page sharing an
  // id would both paint with whichever definition rendered last.
  const uid = useId().replace(/:/g, '');
  const tierIndex = Math.max(
    0,
    TIERS.findIndex((x) => x.key === tierKey),
  );
  const tier = TIERS[tierIndex]!;
  const c = tier.color;
  const apex = tier.divisions === 0;

  const crest: CrestPaths = apex ? CREST_APEX : CREST_TIERED;
  const shrink = !apex && tierIndex < LOW_TIERS ? LOW_TIER_SCALE : 1;

  // The whole ramp derives from that ONE hue, which is what makes a tier
  // recolour a one-line change.
  const rimLight = `color-mix(in srgb, ${c} 30%, white)`;
  const rimDeep = `color-mix(in srgb, ${c} 20%, black)`;

  const body = <path d={crest.silhouette} fill={`url(#g${uid})`} />;
  // Shadow and specular are painted only on the LEFT half and mirrored with it,
  // so the two sides cannot disagree. evenodd: the traced bands are nested rings
  // as often as they are blobs.
  const detail = (
    <g clipPath={`url(#L${uid})`}>
      <path d={crest.shadow} fill="#000" opacity="0.46" fillRule="evenodd" />
      <path d={crest.hilight} fill="#fff" opacity="0.24" fillRule="evenodd" />
    </g>
  );
  const mirror = `translate(${CREST_VB_W} 0) scale(-1 1)`;

  return (
    <svg
      viewBox={`0 0 ${CREST_VB_W} ${CREST_VB_H}`}
      width={size}
      height={(size * CREST_VB_H) / CREST_VB_W}
      className={className}
      role="img"
      aria-label={numeral ? `${tierKey} ${numeral}` : tierKey}
    >
      <defs>
        {/* Lit from above: the client's crests put a hard specular along every
            blade's top edge and let the body fall away dark, and that fall is
            most of what makes them look forged rather than printed. */}
        <linearGradient id={`g${uid}`} x1="0.25" y1="0" x2="0.6" y2="1">
          <stop offset="0%" stopColor={rimLight} />
          <stop offset="30%" stopColor={c} />
          <stop offset="100%" stopColor={rimDeep} />
        </linearGradient>
        {/* Halo instead of a blur filter: the crests glow, and this is the same
            look with no filter region to rasterise on every repaint. */}
        <radialGradient id={`h${uid}`} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0%" stopColor={c} stopOpacity="0.26" />
          <stop offset="62%" stopColor={c} stopOpacity="0.08" />
          <stop offset="100%" stopColor={c} stopOpacity="0" />
        </radialGradient>
        <clipPath id={`L${uid}`}>
          <path d={crest.silhouette} />
        </clipPath>
      </defs>

      <ellipse
        cx={CREST_VB_W / 2}
        cy={CREST_VB_H / 2}
        rx={CREST_VB_W / 2}
        ry={CREST_VB_H / 2 - 2}
        fill={`url(#h${uid})`}
      />

      <g
        transform={
          shrink === 1
            ? undefined
            : `translate(${CREST_VB_W / 2} ${CREST_VB_H / 2}) scale(${shrink}) ` +
              `translate(${-CREST_VB_W / 2} ${-CREST_VB_H / 2})`
        }
      >
        {body}
        <g transform={mirror}>{body}</g>
        {detail}
        <g transform={mirror}>{detail}</g>
      </g>
    </svg>
  );
}
