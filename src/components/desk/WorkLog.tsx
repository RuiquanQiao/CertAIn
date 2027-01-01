import { useEffect, useState } from 'react';
import { ArrowRight, ChevronRight, Search } from 'lucide-react';
import { format } from 'date-fns';
import clsx from 'clsx';
import { readable, useSelf, type WorkDay } from '@/lib/agent/self';
import { loadNoticed, useNoticed, type Noticed } from '@/lib/agent/noticed';
import { useDateFmt, useT } from '@/lib/i18n';
import { statusInLanguage, useTaskStatuses } from '@/hooks/useTaskStatuses';
import { ICON } from '@/lib/iconSize';
import { Day, button, dim, head } from './parts';

const PAGE = 5;
/** What it did each day, told as what came of it: the day in a sentence, then
 *  what was found. The last day is open, the earlier ones a line each. */
export function WorkLog() {
  const t = useT();
  const { log } = useSelf();
  const [shown, setShown] = useState(PAGE);
  if (!log.length) return null;
  return (
    <section data-work-log>
      <h3 className={head}>{t('self.log')}</h3>
      <p className={clsx(dim, 'mt-1')}>{t('self.log.hint')}</p>
      <ol className="mt-3 divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
        {log.slice(0, shown).map((w, i) => <Entry key={w.day} w={w} first={i === 0} />)}
      </ol>
      {log.length > shown && <button type="button" className={clsx(button, 'mt-3')} onClick={() => setShown((n) => n + 10)}>{t('self.log.more')}</button>}
    </section>
  );
}
function Entry({ w, first }: { w: WorkDay; first: boolean }) {
  const t = useT();
  const { locale } = useDateFmt();
  const [open, setOpen] = useState(first);
  const { headline, found } = readable(w);
  const more = found.length + w.looked.length > 0 || !!w.next;
  const top = (
    <>
      {/* Read by its days: the day is what one looks for. */}
      <span className="w-[6.5rem] shrink-0 pt-px text-body">
        <span className="block whitespace-nowrap font-medium tabular-nums"><Day at={w.at} /></span>
        <span className="block whitespace-nowrap text-label text-[var(--color-fg-dim)]">{format(w.at, 'EEE', { locale })}</span>
      </span>
      <span className="min-w-0 flex-1 text-prose font-medium">{headline}</span>
      {more && <ChevronRight size={ICON.lg} className={clsx('mt-1 shrink-0 text-[var(--color-fg-dim)] transition-transform', open && 'rotate-90')} />}
    </>
  );
  return (
    <li data-work-day className="py-4 [overflow-wrap:anywhere]">
      {more ? <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="flex w-full items-start gap-4 text-left">{top}</button> : <div className="flex items-start gap-4">{top}</div>}
      {open && more && (
        <div className="mt-2.5 space-y-4 @lg:pl-[7.5rem]">
          {found.length > 0 && <ul data-found className="list-disc space-y-1.5 pl-5 text-body leading-relaxed marker:text-[var(--color-fg-dim)]">{found.map((x) => <li key={x}>{x}</li>)}</ul>}
          {w.looked.length > 0 && (
            <div>
              <h4 className="text-body font-medium">{t('self.log.looked')}</h4>
              <ul className="mt-1.5 space-y-1.5 text-body leading-relaxed">{w.looked.map((x) => <li key={x} className="flex gap-1.5"><Search size={ICON.sm} className="mt-1.5 shrink-0 text-[var(--color-fg-dim)]" /><span className="min-w-0">{x}</span></li>)}</ul>
            </div>
          )}
          {w.next && <p className="flex gap-1.5 text-body leading-relaxed"><ArrowRight size={ICON.sm} className="mt-1.5 shrink-0 text-[var(--color-fg-dim)]" /><span className="min-w-0">{t('self.log.next', { x: w.next })}</span></p>}
        </div>
      )}
    </li>
  );
}

const RECENT = 4;
/** What the user changed by hand, as the assistant has it (docs/ai-agent.md 4.9):
 *  the way to check that the two are of one mind. */
export function TakenIn({ onSelectTask, has }: { onSelectTask?: (id: string) => void; has: (id: string) => boolean }) {
  const t = useT();
  const { locale } = useDateFmt();
  const log = useNoticed();
  const { options } = useTaskStatuses();
  const [shown, setShown] = useState(RECENT);
  useEffect(() => void loadNoticed().catch(() => {}), []);
  const statusName = (id: string) => {
    const o = options.find((x) => x.id === id);
    return o ? statusInLanguage(o, t).label : id;
  };
  const value = (f: string, v: string | number | undefined) =>
    v === undefined ? t('noticed.none') : f === 'deadline' ? format(Number(v), t('chat.fmt.day'), { locale }) : f === 'estimate' ? t('desk.minutes', { n: v }) : f === 'status' ? statusName(String(v)) : String(v);
  const what = (c: Noticed) =>
    c.what === 'gone' ? t('noticed.gone') : c.what === 'new' ? t('noticed.new')
      : c.fields!.map((x) => (x.f === 'notes' ? t('noticed.notes') : x.f === 'archived' ? t(x.to ? 'noticed.archived' : 'noticed.unarchived') : t('noticed.set', { f: t(`noticed.f.${x.f}`), from: value(x.f, x.from), to: value(x.f, x.to) }))).join(t('noticed.and'));
  return (
    <section data-taken-in>
      <h3 className={head}>{t('noticed.title')}</h3>
      <p className={clsx(dim, 'mt-1')}>{t(log.length ? 'noticed.hint' : 'noticed.empty')}</p>
      {log.length > 0 && (
        <ol className="mt-3 divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
          {log.slice(0, shown).map((b) => (
            <li key={b.at} className="flex flex-col gap-x-4 gap-y-1 py-3 @lg:flex-row">
              <span className="w-28 shrink-0 text-body tabular-nums text-[var(--color-fg-dim)]"><Day at={b.at} time /></span>
              <ul className="min-w-0 flex-1 space-y-1 text-body [overflow-wrap:anywhere]">
                {b.changes.slice(0, 8).map((c) => (
                  <li key={c.id}>
                    {has(c.id) && onSelectTask ? <button type="button" className="text-left font-medium hover:underline" onClick={() => onSelectTask(c.id)}>{c.title}</button> : <span className="font-medium">{c.title}</span>}
                    <span className="text-[var(--color-fg-dim)]">{t('noticed.colon')}{what(c)}</span>
                  </li>
                ))}
                {b.changes.length > 8 && <li className="text-[var(--color-fg-dim)]">{t('blueprint.andMore', { n: b.changes.length - 8 })}</li>}
              </ul>
            </li>
          ))}
        </ol>
      )}
      {log.length > shown && <button type="button" className={clsx(button, 'mt-3')} onClick={() => setShown((n) => n + 10)}>{t('heard.more', { n: log.length - shown })}</button>}
    </section>
  );
}
