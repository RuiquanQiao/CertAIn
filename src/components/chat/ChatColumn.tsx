import { useEffect, useRef, useState } from 'react';
import { useT } from '@/lib/i18n';
import { CHAT_WIDTH_MIN, DEFAULT_CHAT_PANEL } from '@/types/prefs';

/** What the workspace keeps, whatever width the conversation was dragged to. */
const WORKSPACE_MIN = 460;
/** Below this there is no room for two columns: the conversation covers the
 *  workspace while it is open. */
export const NARROW = 720;
const STEP = 24;

export function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => window.innerWidth < NARROW);
  useEffect(() => {
    const check = () => setNarrow(window.innerWidth < NARROW);
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, []);
  return narrow;
}

/**
 * The conversation beside the workspace. Its inner edge is dragged to size
 * (double-click: the default width). `fill` = the whole window.
 */
export function ChatColumn({
  side, width, fill, narrow, onWidth, children,
}: {
  side: 'left' | 'right';
  width: number;
  fill: boolean;
  narrow: boolean;
  onWidth: (px: number) => void;
  children: React.ReactNode;
}) {
  const t = useT();
  const root = useRef<HTMLElement | null>(null);
  // The width under the pointer; the preference is written once, on release.
  const [dragged, setDragged] = useState<number | null>(null);
  const start = useRef<{ x: number; w: number } | null>(null);
  const clamp = (w: number) => Math.round(Math.max(CHAT_WIDTH_MIN, Math.min(window.innerWidth - WORKSPACE_MIN, w)));
  const now = dragged ?? width;
  const finish = () => {
    start.current = null;
    if (dragged !== null) onWidth(dragged);
    setDragged(null);
  };
  return (
    <aside
      ref={root}
      data-chat-column={fill ? 'full' : side}
      className={
        fill ? 'relative min-w-0 flex-1 bg-[var(--color-bg)]'
        : narrow ? 'absolute inset-0 z-40 bg-[var(--color-bg)]'
        : `chat-column relative shrink-0 border-[var(--color-border)] ${side === 'left' ? 'border-r' : 'border-l'}`
      }
      style={fill || narrow ? undefined : { width: `max(${CHAT_WIDTH_MIN}px, min(${now}px, 100vw - ${WORKSPACE_MIN}px))` }}
    >
      {children}
      {!fill && !narrow && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={t('chat.panel.resize')}
          aria-valuenow={now}
          tabIndex={0}
          className={`absolute inset-y-0 z-20 w-1.5 cursor-col-resize outline-none transition-colors hover:bg-[var(--color-accent)]/30 focus-visible:bg-[var(--color-accent)]/50 ${side === 'left' ? '-right-[3px]' : '-left-[3px]'}`}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            e.currentTarget.setPointerCapture(e.pointerId);
            start.current = { x: e.clientX, w: root.current!.offsetWidth };
          }}
          onPointerMove={(e) => {
            const s = start.current;
            if (s) setDragged(clamp(s.w + (side === 'left' ? 1 : -1) * (e.clientX - s.x)));
          }}
          onPointerUp={finish}
          onPointerCancel={finish}
          onDoubleClick={() => onWidth(DEFAULT_CHAT_PANEL.width)}
          onKeyDown={(e) => {
            const dir = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
            if (!dir) return;
            e.preventDefault();
            onWidth(clamp(root.current!.offsetWidth + dir * STEP * (side === 'left' ? 1 : -1)));
          }}
        />
      )}
    </aside>
  );
}
