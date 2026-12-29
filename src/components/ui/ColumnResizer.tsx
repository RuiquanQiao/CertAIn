import { cursor } from '@/lib/cursors';
import { useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import { useT } from '@/lib/i18n';
import { tip } from './tip';

/**
 * Drag-handle for resizing a table column. Place inside a relatively-positioned
 * `<th>`; it absolutely pins itself to the right edge. Double-click resets to
 * the supplied default width.
 */
export function ColumnResizer({
  width,
  onResize,
  defaultWidth,
  min = 60,
  max = 800,
}: {
  width: number;
  onResize: (next: number) => void;
  defaultWidth?: number;
  min?: number;
  max?: number;
}) {
  const t = useT();
  const [dragging, setDragging] = useState(false);
  const startRef = useRef<{ x: number; w: number }>({ x: 0, w: 0 });

  useEffect(() => {
    if (!dragging) return;

    const onMove = (e: PointerEvent) => {
      const dx = e.clientX - startRef.current.x;
      const next = Math.max(min, Math.min(max, startRef.current.w + dx));
      onResize(next);
    };
    const onUp = () => setDragging(false);

    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerup', onUp);
    const prevCursor = document.body.style.cursor;
    const prevSelect = document.body.style.userSelect;
    document.body.style.cursor = cursor('col-resize');
    document.body.style.userSelect = 'none';

    return () => {
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerup', onUp);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevSelect;
    };
  }, [dragging, min, max, onResize]);

  return (
    <div
      onPointerDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
        startRef.current = { x: e.clientX, w: width };
        setDragging(true);
      }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        if (defaultWidth !== undefined) onResize(defaultWidth);
      }}
      className={clsx(
        'absolute top-0 bottom-0 right-0 w-1.5 -mr-px',
        'cursor-col-resize select-none touch-none',
        'after:absolute after:inset-y-0 after:left-1/2 after:-translate-x-1/2 after:w-px after:transition-colors',
        dragging
          ? 'after:bg-[var(--color-accent)] after:w-0.5'
          : 'after:bg-transparent hover:after:bg-[var(--color-accent)] hover:after:w-0.5',
      )}
      {...tip(t('table.resizerTitle'))}
    />
  );
}
