import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { ArrowRight, FileText, ListTree, Pencil, Trash2, Undo2 } from 'lucide-react';
import { format, isSameDay } from 'date-fns';
import clsx from 'clsx';
import type { ChatMessage } from '@/lib/ai/provider';
import { DEMO } from '@/demo/demo';
import { contents, dropTopic, loadTopics, readingAt, renameTopic, takeUpTopic, useTopics, type Point, type Topic } from '@/lib/agent/topics';
import type { Shown } from './Matters';
import { ContextMenu } from '@/components/ui/ContextMenu';
import { Popover } from '@/components/ui/Popover';
import { tip } from '@/components/ui/tip';
import { useDateFmt, useT } from '@/lib/i18n';
import { ICON } from '@/lib/iconSize';

/** In rem: the conversation, the least the contents need beside it, the most they take. */
const TALK = 46;
const LEAST = 13;
const MOST = 17;
const YEAR = 330 * 86_400_000;
/** Up to this many points, all are shown; beyond it, those of the matter being read. */
const ALL = 30;

export interface Outline {
  list: Topic[];
  /** Where the points being read were said. */
  reading?: number;
  /** The one selected here, until the reader moves on. */
  picked: Point | null;
  /** There is room beside the conversation, and they are wanted there. */
  beside: boolean;
  room: boolean;
  /** Moves the conversation over by what the contents need; none when it stays in the middle. */
  inset?: CSSProperties;
  column: CSSProperties;
  /** The matter laid open in full (Matters.tsx), if any. */
  shown: Shown | null;
  show: (x: Shown | null) => void;
  onScroll: () => void;
  /** Gone to from here: it is the one being read for as long as it is in sight. */
  go: (p: Point) => void;
}

/** The contents of the conversation, and where in them the reader is. */
export function useOutline({ root, scroller, content, messages, on, onPick, onLeave }: {
  root: RefObject<HTMLElement | null>; scroller: RefObject<HTMLElement | null>; content: RefObject<HTMLElement | null>; messages: ChatMessage[]; on: boolean;
  onPick: (p: Point) => void;
  /** The reader has moved on from the one selected. */
  onLeave: () => void;
}): Outline {
  useEffect(() => void loadTopics().catch(() => {}), []);
  const topics = useTopics();
  const list = useMemo(() => contents(topics, messages), [topics, messages]);
  const [width, setWidth] = useState(0);
  const [shown, show] = useState<Shown | null>(null);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const rem = () => parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const put = () => setWidth(el.clientWidth / rem());
    put();
    const watch = new ResizeObserver(put);
    watch.observe(el);
    return () => watch.disconnect();
  }, [root]);
  const room = width >= TALK + LEAST + 1;
  const beside = on && room && list.length > 0;
  const side = Math.max(LEAST, (width - TALK) / 2);
  const wide = Math.min(MOST, side - 1.25);

  const [at, setAt] = useState<number>();
  const frame = useRef(0);
  const gone = useRef<Point | null>(null);
  const [picked, setPicked] = useState<Point | null>(null);
  const leave = useCallback(() => {
    if (!gone.current) return;
    gone.current = null;
    setPicked(null);
    onLeave();
  }, [onLeave]);
  const look = useCallback(() => {
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      const box = scroller.current?.getBoundingClientRect();
      if (!box || !content.current) return;
      const went = gone.current && content.current.querySelector(`[data-at="${gone.current.at}"]`)?.getBoundingClientRect();
      if (went && went.top < box.bottom && went.bottom > box.top) return setAt(gone.current!.at);
      leave();
      const atEnd = scroller.current!.scrollHeight - scroller.current!.scrollTop - box.height < 4;
      const line = atEnd ? box.bottom : box.top + box.height * 0.35;
      const all = content.current.querySelectorAll<HTMLElement>('[data-at]');
      let now: number | undefined;
      // From the end: that is where it is read.
      for (let i = all.length - 1; i >= 0; i--) if (all[i]!.getBoundingClientRect().top <= line) {
        now = Number(all[i]!.dataset.at);
        break;
      }
      setAt(now);
    });
  }, [scroller, content, leave]);
  useEffect(() => () => {
    cancelAnimationFrame(frame.current);
    frame.current = 0;
  }, []);
  useEffect(look, [look, messages, list, width]);
  // Let go of by a click in the conversation, or Escape.
  useEffect(() => {
    if (!picked) return;
    const el = content.current;
    const key = (e: KeyboardEvent) => e.key === 'Escape' && leave();
    el?.addEventListener('pointerdown', leave);
    window.addEventListener('keydown', key);
    return () => {
      el?.removeEventListener('pointerdown', leave);
      window.removeEventListener('keydown', key);
    };
  }, [picked, content, leave]);
  return {
    list, room, beside, shown, show, onScroll: look,
    picked,
    go: (p) => {
      gone.current = null;
      setPicked(p);
      onPick(p);
      // Once it is there: the jump itself passes others by.
      setTimeout(() => ((gone.current = p), look()), 60);
    },
    reading: useMemo(() => (at === undefined ? undefined : readingAt(list, at)), [list, at]),
    inset: beside ? { marginLeft: `${side}rem` } : undefined,
    column: { left: `${side - wide - 0.5}rem`, width: `${wide}rem` },
  };
}

function Topics({ outline: { list, reading, picked, go, show }, onPicked }: { outline: Outline; onPicked?: () => void }) {
  const t = useT();
  const { locale } = useDateFmt();
  const box = useRef<HTMLOListElement | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const [naming, setNaming] = useState<string | null>(null);
  useEffect(() => {
    box.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' });
  }, [reading, picked, list.length]);
  // The year only where the day alone could be taken for another.
  const pick = (p: Point) => (onPicked?.(), go(p));
  const open = (x: Shown) => (onPicked?.(), show(x));
  // The one selected, or whatever is said where the reader is.
  const isOn = (p: Point) => (picked ? p === picked : p.at === reading);
  const where = new Map(list.map((x) => [x.id, x]));
  const day = (at: number) => format(at, t(Date.now() - at < YEAR ? 'chat.fmt.day' : 'chat.fmt.year'), { locale });
  const all = list.reduce((n, x) => n + x.points.length, 0) <= ALL;
  return (
    <ol ref={box} data-outline className={all ? 'space-y-4' : 'space-y-1'}>
      {list.map((x) => {
        const here = x.points.some(isOn);
        const instead = x.over?.by ? where.get(x.over.by) : undefined;
        const before = list.filter((y) => y.over?.by === x.id);
        return (
          <li key={x.id} data-topic={x.id} onContextMenu={(e) => (e.preventDefault(), setMenu({ x: e.clientX, y: e.clientY, id: x.id }))}>
            {naming === x.id ? (
              <input
                autoFocus
                aria-label={t('chat.outline.rename')}
                defaultValue={x.title}
                onFocus={(e) => e.currentTarget.select()}
                onBlur={(e) => {
                  if (e.target.value.trim() !== x.title) void renameTopic(x.id, e.target.value);
                  setNaming(null);
                }}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === 'Escape') e.currentTarget.value = x.title;
                  if (e.key === 'Enter' || e.key === 'Escape') (e.stopPropagation(), e.preventDefault(), e.currentTarget.blur());
                }}
                className="w-full rounded-md border border-[var(--color-accent)] bg-[var(--color-bg)] px-2 py-1 text-label font-medium outline-none"
              />
            ) : (
              <div className="group/topic flex items-start gap-0.5">
              <button
                type="button"
                onClick={() => pick(x.points.at(-1)!)}
                className={clsx('block min-w-0 flex-1 rounded-md px-2 py-1 text-left text-label font-medium transition-colors [overflow-wrap:anywhere] hover:bg-[var(--color-bg-hover)]', !here && 'text-[var(--color-fg-dim)]')}
              >
                {x.title}
                {x.over && !instead && <span className="ml-1.5 font-normal text-[var(--color-fg-dim)]">{t('chat.outline.over')}</span>}
              </button>
              <button
                type="button"
                data-open-matter={x.id}
                onClick={() => open(x.id)}
                className={clsx('flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--color-fg-dim)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)] focus-visible:opacity-100 group-hover/topic:opacity-100', !here && 'opacity-0')}
                {...tip(t('chat.outline.details'))}
              >
                <FileText size={ICON.md} />
              </button>
              </div>
            )}
            {instead && (
              <button type="button" data-instead={instead.id} onClick={() => pick(instead.points.at(-1)!)} className="flex w-full items-baseline gap-1.5 rounded-md px-2 pb-1 text-left text-caption hover:underline">
                <ArrowRight size={ICON.sm} className="shrink-0 self-center text-[var(--color-accent)]" /><span className="min-w-0 [overflow-wrap:anywhere]">{t('chat.outline.turned', { x: instead.title })}</span>
              </button>
            )}
            {before.length > 0 && <p className="px-2 pb-1 text-caption text-[var(--color-fg-dim)] [overflow-wrap:anywhere]">{t('heard.before', { x: before.map((y) => y.title).join(t('desk.comma')) })}</p>}
            {(all || here) && <ol className="ml-2 border-l border-[var(--color-border)]">
              {x.points.map((p, i) => (
                <li key={`${p.at}-${i}`}>
                  <button
                    type="button"
                    data-point={p.at}
                    aria-current={isOn(p) ? 'true' : undefined}
                    data-picked={p === picked || undefined}
                    onClick={() => pick(p)}
                    className={clsx(
                      '-ml-px flex w-full items-baseline gap-2 rounded-r-md border-l py-1 pl-3 pr-2 text-left text-caption transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]',
                      p === picked ? 'border-[var(--color-accent)] bg-[var(--color-accent)]/14 font-medium text-[var(--color-fg)]' : isOn(p) ? 'border-[var(--color-accent)] text-[var(--color-fg)]' : 'border-transparent text-[var(--color-fg-dim)]',
                    )}
                  >
                    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{p.text}</span>
                    {!(i && isSameDay(p.at, x.points[i - 1]!.at)) && <span className="shrink-0 whitespace-nowrap tabular-nums">{day(p.at)}</span>}
                  </button>
                </li>
              ))}
            </ol>}
          </li>
        );
      })}
      <li>
        <button type="button" data-open-matters onClick={() => open('all')} className="mt-2 w-full rounded-md px-2 py-1 text-left text-label text-[var(--color-fg-dim)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-fg)]">{t('chat.outline.all')}</button>
      </li>
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          entries={[
            { key: 'details', label: t('chat.outline.details'), icon: FileText, onSelect: () => open(menu.id) },
            { key: 'rename', label: t('chat.outline.rename'), icon: Pencil, onSelect: () => setNaming(menu.id) },
            ...(where.get(menu.id)?.over ? [{ key: 'again', label: t('chat.outline.again'), icon: Undo2, onSelect: () => void takeUpTopic(menu.id) }] : []),
            { key: 'drop', label: t('chat.outline.drop'), icon: Trash2, onSelect: () => void dropTopic(menu.id) },
          ]}
        />
      )}
    </ol>
  );
}

/** In the space to the left of the conversation. */
export function ChatOutline({ outline }: { outline: Outline }) {
  const t = useT();
  return (
    <nav aria-label={t('chat.outline')} data-outline-beside className="absolute top-0 z-10 max-h-full overflow-y-auto pb-6 pt-6" style={outline.column}>
      <Topics outline={outline} />
    </nav>
  );
}

/** Where there is room it shows or hides them; otherwise it opens them over the conversation. */
export function OutlineButton({ outline, shown, onShown, className }: {
  outline: Outline; shown: boolean; onShown: (v: boolean) => void; className: string;
}) {
  const t = useT();
  const btn = useRef<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const beside = outline.room && outline.list.length > 0;
  // Nobody writes them in the demo.
  if (DEMO && !outline.list.length) return null;
  return (
    <>
      <button
        ref={btn}
        type="button"
        data-outline-button
        aria-expanded={beside ? shown : open}
        className={clsx(className, outline.beside && 'text-[var(--color-fg)]')}
        {...tip(t(!beside ? 'chat.outline' : shown ? 'chat.outline.hide' : 'chat.outline.show'))}
        onClick={() => (beside ? onShown(!shown) : setOpen((v) => !v))}
      >
        <ListTree size={ICON.lg} />
      </button>
      {open && !beside && (
        <Popover anchor={btn.current} align="end" onClose={() => setOpen(false)} role="dialog" aria-label={t('chat.outline')} className="max-h-[min(34rem,80vh)] w-[min(22rem,calc(100vw-16px))] overflow-y-auto p-3">
          {outline.list.length ? <Topics outline={outline} onPicked={() => setOpen(false)} /> : <p className="text-label text-[var(--color-fg-dim)]">{t('chat.outline.none')}</p>}
        </Popover>
      )}
    </>
  );
}
