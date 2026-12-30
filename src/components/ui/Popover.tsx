import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import clsx from 'clsx';

const GAP = 6;
const MARGIN = 8;

/**
 * A panel that opens beside a button and holds more than a menu can (a search
 * field, meters, groups). Drawn over everything so no container clips it, kept
 * inside the window, and closed by Esc or a press outside.
 */
export function Popover({
  anchor,
  side = 'bottom',
  align = 'start',
  onClose,
  className,
  children,
  ...rest
}: {
  anchor: HTMLElement | null;
  side?: 'top' | 'bottom';
  align?: 'start' | 'end';
  onClose: () => void;
  className?: string;
  children: React.ReactNode;
} & React.HTMLAttributes<HTMLDivElement>) {
  const ref = useRef<HTMLDivElement | null>(null);
  // Unseen until it has its place, but not `hidden`: a field in it could not
  // take the focus then, and what is typed would go elsewhere.
  const [place, setPlace] = useState<React.CSSProperties>({ opacity: 0, left: 0, top: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !anchor) return;
    const put = () => {
      const a = anchor.getBoundingClientRect();
      const { innerWidth: vw, innerHeight: vh } = window;
      const above = a.top - GAP - MARGIN;
      const below = vh - a.bottom - GAP - MARGIN;
      const h = el.scrollHeight + 2;
      const up = side === 'top' ? above >= h || above >= below : below < h && above > below;
      const x = align === 'start' ? a.left : a.right - el.offsetWidth;
      setPlace({
        left: Math.max(MARGIN, Math.min(x, vw - el.offsetWidth - MARGIN)),
        maxHeight: up ? above : below,
        ...(up ? { bottom: vh - a.top + GAP } : { top: a.bottom + GAP }),
      });
    };
    put();
    const watch = new ResizeObserver(put);
    watch.observe(el);
    window.addEventListener('resize', put);
    return () => {
      watch.disconnect();
      window.removeEventListener('resize', put);
    };
  }, [anchor, side, align]);

  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const at = e.target as Node;
      if (!ref.current?.contains(at) && !anchor?.contains(at)) close.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      e.stopPropagation();
      close.current();
      anchor?.focus();
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [anchor]);

  return createPortal(
    <div
      ref={ref}
      {...rest}
      style={place}
      className={clsx(
        'fixed z-[65] flex flex-col overflow-y-auto rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-elev)] text-[var(--color-fg)] shadow-xl',
        className,
      )}
    >
      {children}
    </div>,
    document.body,
  );
}
