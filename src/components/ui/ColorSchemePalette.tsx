import clsx from 'clsx';
import { Link2 } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { TINT_CAP, TINT_FLOOR } from '@/lib/colorScheme';
import { tip } from './tip';
import type {
  GraphBlockColor,
  GraphBlockDepth,
  GraphPrefs,
  GraphTitleColor,
} from '@/types/prefs';

/** The colour-scheme controls shared by the graph and table palettes:
 *  title-colour source, block-colour source, block-depth source — each one
 *  patches the caller's scheme directly. An optional "unify" action copies
 *  this view's scheme to the other view so both match. The caller owns
 *  positioning + click-away. */
export function ColorSchemePalette({
  scheme,
  onChange,
  onUnify,
}: {
  scheme: GraphPrefs;
  onChange: (patch: Partial<GraphPrefs>) => void;
  /** When provided, renders a button that copies this scheme to the other view. */
  onUnify?: () => void;
}) {
  const t = useT();
  const titleColorOptions: GraphTitleColor[] = ['type', 'status', 'mono'];
  const blockColorOptions: GraphBlockColor[] = ['status', 'type', 'mono'];
  const blockDepthOptions: GraphBlockDepth[] = ['actual', 'estimate', 'off'];

  return (
    <div className="space-y-3">
      <Row
        label={t('graph.palette.titleColor')}
        value={scheme.titleColor}
        options={titleColorOptions}
        onChange={(v) => onChange({ titleColor: v })}
      />
      <Row
        label={t('graph.palette.blockColor')}
        value={scheme.blockColor}
        options={blockColorOptions}
        onChange={(v) => onChange({ blockColor: v })}
      />
      <Row
        label={t('graph.palette.blockDepth')}
        value={scheme.blockDepth}
        options={blockDepthOptions}
        onChange={(v) => onChange({ blockDepth: v })}
      />
      {scheme.blockDepth !== 'off' && (
        <DepthBounds
          min={scheme.depthMin ?? TINT_FLOOR}
          max={scheme.depthMax ?? TINT_CAP}
          onChange={(depthMin, depthMax) => onChange({ depthMin, depthMax })}
        />
      )}
      {onUnify && (
        <button
          onClick={onUnify}
          {...tip(t('palette.unifyHint'))}
          className="flex w-full items-center justify-center gap-1.5 rounded-md border border-[var(--color-border)] py-1.5 text-[11px] text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]"
        >
          <Link2 size={12} />
          {t('palette.unify')}
        </button>
      )}
    </div>
  );
}

/** Two sliders bounding the tint-alpha band: the shortest task renders at `min`
 *  (lightest), the longest at `max` (deepest). A gradient strip previews the
 *  band. Kept a hair apart so the mapping never degenerates. */
function DepthBounds({
  min,
  max,
  onChange,
}: {
  min: number;
  max: number;
  onChange: (min: number, max: number) => void;
}) {
  const t = useT();
  const pctMin = Math.round(min * 100);
  const pctMax = Math.round(max * 100);
  const swatch = (a: number) =>
    `color-mix(in srgb, var(--color-fg) ${Math.round(a * 100)}%, transparent)`;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="text-[10px] uppercase tracking-wide text-[var(--color-fg-dim)]">
        {t('graph.palette.depthRange')}
      </div>
      <div
        className="h-3 w-full rounded"
        style={{ background: `linear-gradient(to right, ${swatch(min)}, ${swatch(max)})` }}
      />
      <label className="flex items-center gap-2 text-[10px] text-[var(--color-fg-dim)]">
        <span className="w-8 shrink-0">{t('graph.palette.depthLightest')}</span>
        <input
          type="range"
          min={0}
          max={100}
          value={pctMin}
          onChange={(e) => onChange(Math.min(Number(e.target.value) / 100, max - 0.02), max)}
          className="flex-1 accent-[var(--color-accent)]"
        />
        <span className="w-8 shrink-0 text-right tabular-nums">{pctMin}%</span>
      </label>
      <label className="flex items-center gap-2 text-[10px] text-[var(--color-fg-dim)]">
        <span className="w-8 shrink-0">{t('graph.palette.depthDeepest')}</span>
        <input
          type="range"
          min={0}
          max={100}
          value={pctMax}
          onChange={(e) => onChange(min, Math.max(Number(e.target.value) / 100, min + 0.02))}
          className="flex-1 accent-[var(--color-accent)]"
        />
        <span className="w-8 shrink-0 text-right tabular-nums">{pctMax}%</span>
      </label>
    </div>
  );
}

function Row<V extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: V;
  options: readonly V[];
  onChange: (v: V) => void;
}) {
  const t = useT();
  return (
    <div className="flex flex-col gap-1">
      <div className="text-[10px] uppercase tracking-wide text-[var(--color-fg-dim)]">{label}</div>
      <div className="flex items-center gap-0.5 rounded-md border border-[var(--color-border)] p-0.5 bg-[var(--color-bg)]">
        {options.map((opt) => (
          <button
            key={opt}
            onClick={() => onChange(opt)}
            className={clsx(
              'flex-1 text-[11px] py-1 rounded transition-colors',
              value === opt
                ? 'bg-[var(--color-accent)]/15 text-[var(--color-accent)] font-medium'
                : 'text-[var(--color-fg-dim)] hover:text-[var(--color-fg)] hover:bg-[var(--color-bg-hover)]',
            )}
          >
            {t(`graph.palette.opt.${opt}`)}
          </button>
        ))}
      </div>
    </div>
  );
}
