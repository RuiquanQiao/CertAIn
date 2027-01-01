import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Loader2, MessageSquareText, Trash2 } from 'lucide-react';
import clsx from 'clsx';
import { drawRows, leaveField, loadLineage, useFields, type Row, type Step } from '@/lib/agent/lineage';
import { openExternal } from '@/lib/openExternal';
import { tip } from '@/components/ui/tip';
import { useT } from '@/lib/i18n';
import { ICON } from '@/lib/iconSize';
import { Day, act, dim, head } from './parts';

/**
 * How a field came to be what it is, drawn as a history of branches, the newest
 * on top (docs/ai-agent.md 5.6). A line that reaches the top still stands; one
 * that stops short was replaced or forgotten, and what took its place goes on
 * from there.
 */
const LANE = 16;
const DOT = 18;
const paint = (faint: boolean) => (faint ? 'var(--color-border)' : 'color-mix(in srgb, var(--color-accent) 55%, var(--color-bg))');
const color = (s: Step) => (s.state === 'faded' ? 'var(--color-fg-dim)' : 'var(--color-accent)');

function Gutter({ row, lanes }: { row: Row; lanes: number }) {
  const x = (lane: number) => lane * LANE + LANE / 2;
  const line = (key: string, lane: number, from: string, to: string, dimmed: boolean) => (
    <span key={key} className="absolute w-0.5 -translate-x-1/2" style={{ left: x(lane), top: from, bottom: to, background: paint(dimmed) }} />
  );
  const gone = row.step.state === 'faded';
  return (
    <span aria-hidden className="relative shrink-0 self-stretch" style={{ width: lanes * LANE }}>
      {row.passing.map((l) => line(`p${l}`, l, '0', '0', row.faint.includes(l)))}
      {row.up && line('up', row.lane, '0', `calc(100% - ${DOT}px)`, row.faint.includes(row.lane))}
      {row.down && line('down', row.lane, `${DOT}px`, '0', gone)}
      {row.into.filter((l) => !row.passing.includes(l)).map((l) => <span key={`d${l}`} className="absolute bottom-0 -translate-x-1/2 border-l-2 border-dashed border-[var(--color-border)]" style={{ left: x(l), top: DOT * 2.4 }} />)}
      <svg className="absolute left-0 top-0 overflow-visible" width={lanes * LANE} height={DOT * 2.4} fill="none" strokeWidth={2}>
        {row.out.map((l) => <path key={`o${l}`} d={`M${x(row.lane)} ${DOT} C${x(row.lane)} ${DOT / 3} ${x(l)} ${DOT * 0.7} ${x(l)} 0`} stroke={paint(row.faint.includes(l))} />)}
        {row.into.map((l) => <path key={`i${l}`} d={`M${x(row.lane)} ${DOT} C${x(row.lane)} ${DOT * 1.8} ${x(l)} ${DOT * 1.5} ${x(l)} ${DOT * 2.4}`} stroke="var(--color-border)" strokeDasharray="3 3" />)}
        <circle cx={x(row.lane)} cy={DOT} r={gone ? 3.5 : 5} fill={row.step.state === 'stands' ? color(row.step) : 'var(--color-bg)'} stroke={color(row.step)} />
      </svg>
    </span>
  );
}

function Entry({ row, lanes, steps, onDiscuss }: { row: Row; lanes: number; steps: Step[]; onDiscuss: (quote: string) => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const { step } = row;
  const gone = step.state === 'faded';
  const Arrow = open ? ChevronDown : ChevronRight;
  return (
    <li data-step={step.id} data-state={step.state} className="flex items-start gap-3">
      <Gutter row={row} lanes={lanes} />
      <div className="min-w-0 flex-1 pb-4 pt-1.5 [overflow-wrap:anywhere]">
        <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="group flex w-full items-start gap-1.5 text-left">
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-baseline gap-x-2">
              <span className={clsx('text-body', gone ? 'text-[var(--color-fg-dim)]' : 'font-medium')}>{step.name}</span>
              <span className={clsx(dim, 'whitespace-nowrap tabular-nums')}>{step.since}</span>
              <span className={clsx('whitespace-nowrap text-label', gone ? 'text-[var(--color-fg-dim)]' : 'text-[var(--color-accent)]')}>{t(`lineage.${step.state}`)}</span>
            </span>
            <span className={clsx('mt-0.5 block', gone ? dim : 'text-label')}>{step.what}</span>
          </span>
          <Arrow size={ICON.md} className="mt-1 shrink-0 text-[var(--color-fg-dim)] transition-colors group-hover:text-[var(--color-fg)]" />
        </button>
        {open && (
          <div className="mt-2 space-y-1.5">
            <p className="text-body">{step.why}</p>
            {step.from.length > 0 && <p className={dim}>{step.from.map((f) => t(`lineage.from.${f.how}`, { x: steps.find((s) => s.id === f.id)?.name ?? '' })).join(t('lineage.sep'))}</p>}
            <div className={clsx(dim, 'flex flex-wrap items-center gap-x-3')}>
              {step.refs.length ? step.refs.map((r) => <button key={r.url} type="button" className="text-left text-[var(--color-accent)] hover:underline" onClick={() => void openExternal(r.url)} {...tip(r.url)}>{r.from}</button>) : <span>{t('lineage.unsourced')}</span>}
              <button type="button" className={act} onClick={() => onDiscuss(`${step.name}（${step.since}）：${step.what}`)} {...tip(t('assistant.news.discuss'))}><MessageSquareText size={ICON.md} /></button>
            </div>
          </div>
        )}
      </div>
    </li>
  );
}

export function Lineage({ onDiscuss }: { onDiscuss: (quote: string) => void }) {
  const t = useT();
  const fields = useFields();
  const [name, setName] = useState<string | null>(null);
  useEffect(() => void loadLineage(), []);
  const field = fields.find((f) => f.name === name) ?? fields.find((f) => f.steps.length) ?? fields[0];
  const { rows, lanes } = useMemo(() => drawRows(field?.steps ?? []), [field]);
  if (!field) return null;
  return (
    <section data-lineage className="mt-9">
      <h3 className={head}>{t('lineage.title')}</h3>
      <p className={clsx(dim, 'mt-1')}>{t('lineage.hint')}</p>
      {fields.length > 1 && (
        <div role="radiogroup" aria-label={t('lineage.title')} className="mt-3 flex flex-wrap gap-1.5">
          {fields.map((f) => (
            <button key={f.name} type="button" role="radio" aria-checked={f === field} onClick={() => setName(f.name)}
              className={clsx('min-h-8 max-w-full rounded-lg border px-3 py-1 text-left text-label transition-colors [overflow-wrap:anywhere]', f === field ? 'border-[var(--color-accent)] bg-[var(--color-accent)]/12' : 'border-[var(--color-border)] text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]')}>
              {f.name}
            </button>
          ))}
        </div>
      )}
      <div className="mt-4 flex items-start gap-1">
        <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
          <p className="text-prose font-medium">{field.name}{field.at > 0 && <span className={clsx(dim, 'ml-2 font-normal')}>{t('lineage.asOf')}<Day at={field.at} /></span>}</p>
          {field.now.split('\n\n').filter(Boolean).map((p, i) => <p key={i} className="mt-1 text-body">{p}</p>)}
          {field.changed && <p className={clsx(dim, 'mt-1')}>{t('lineage.changed', { x: field.changed })}</p>}
        </div>
        <button type="button" className={act} onClick={() => void leaveField(field.name)} {...tip(t('lineage.leave'))}><Trash2 size={ICON.md} /></button>
      </div>
      {rows.length ? (
        <ol className="mt-3">
          {rows.map((r) => <Entry key={r.step.id} row={r} lanes={lanes} steps={field.steps} onDiscuss={onDiscuss} />)}
        </ol>
      ) : <p className={clsx(dim, 'mt-3 flex items-center gap-2')}><Loader2 size={ICON.md} className="shrink-0 animate-spin" />{t('lineage.drawing')}</p>}
    </section>
  );
}
