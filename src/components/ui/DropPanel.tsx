import { useLayoutEffect, useRef, type HTMLAttributes, type Ref } from 'react';
import clsx from 'clsx';

const GAP = 4;
const MARGIN = 8;

/**
 * The panel that drops from a button, for a `relative` wrapper holding both.
 * It stays that wrapper's child, so "a press outside the wrapper closes it"
 * keeps working, but it is placed against the window: never past an edge, above
 * the button when there is no room below, scrolling inside when it is taller
 * than what is left. (`absolute top-full`, which it replaces, was cut off by
 * the page around it in a small window.)
 */
export function DropPanel({
  align = 'start',
  className,
  panelRef,
  children,
  ...rest
}: {
  align?: 'start' | 'end';
  panelRef?: Ref<HTMLDivElement>;
} & HTMLAttributes<HTMLDivElement>) {
  const ref = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const anchor = el?.parentElement;
    if (!el || !anchor) return;
    const put = () => {
      const scrolled = el.scrollTop;
      Object.assign(el.style, { left: '0px', top: '0px', maxHeight: 'none' });
      // Where (0, 0) really is: a transformed ancestor moves it.
      const zero = el.getBoundingClientRect();
      const a = anchor.getBoundingClientRect();
      const above = a.top - GAP - MARGIN;
      const below = window.innerHeight - a.bottom - GAP - MARGIN;
      const up = below < zero.height && above > below;
      const height = Math.min(zero.height, up ? above : below);
      const x = align === 'start' ? a.left : a.right - zero.width;
      // Over its own page rather than the conversation beside it, if it fits there.
      const page = anchor.closest('main')?.getBoundingClientRect();
      const roomy = page && page.width >= zero.width + 2 * MARGIN;
      const from = roomy ? Math.max(0, page.left) : 0;
      const to = roomy ? Math.min(window.innerWidth, page.right) : window.innerWidth;
      const left = Math.max(from + MARGIN, Math.min(x, to - zero.width - MARGIN));
      Object.assign(el.style, {
        left: `${left - zero.left}px`,
        top: `${(up ? a.top - GAP - height : a.bottom + GAP) - zero.top}px`,
        maxHeight: `${height}px`,
      });
      el.scrollTop = scrolled;
    };
    put();
    const onScroll = (e: Event) => {
      if (!el.contains(e.target as Node)) put();
    };
    // The contents, not the panel: its own height is what `put` sets.
    const watch = new ResizeObserver(put);
    for (const child of el.children) watch.observe(child);
    window.addEventListener('resize', put);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      watch.disconnect();
      window.removeEventListener('resize', put);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [align]);
  return (
    <div
      ref={(el) => {
        ref.current = el;
        if (typeof panelRef === 'function') panelRef(el);
        else if (panelRef) panelRef.current = el;
      }}
      className={clsx('fixed z-50 max-w-[calc(100vw-1rem)] overflow-y-auto whitespace-normal', className)}
      {...rest}
    >
      {children}
    </div>
  );
}
