import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import clsx from 'clsx';
import { ICON } from '@/lib/iconSize';
import { placeContextMenu, type MenuPlacement } from '@/lib/menuPlacement';

/**
 * The app's right-click menu — one component for every view.
 *
 * It replaces two hand-rolled copies (the table's and the graph's) that each
 * had the same two faults:
 *
 *  - **Fixed width.** They were pinned at a `min-w` with no upper bound and no
 *    `nowrap`, so a short label left a slab of empty space and a long one wrapped
 *    onto a second line. Here the menu is `w-max`: it takes exactly the width of
 *    its longest row, between a floor and a ceiling, and each label stays on one
 *    line (`truncate` only for a genuinely absurd title).
 *  - **No idea where the window ended.** They rendered at the raw click point,
 *    so a right-click near the bottom or right edge pushed the menu outside the
 *    app. Placement now measures the REAL menu and flips/clamps it inside the
 *    viewport (`lib/menuPlacement.ts`, with tests).
 *
 * It also portals to `document.body`, so no `overflow:hidden` ancestor can clip
 * it — the graph's canvas used to do exactly that — and each row can carry an
 * icon, which is what makes a long menu scannable instead of a wall of text.
 *
 * Chrome rule U0 (`docs/ui-chrome.md`): every box that shows information is
 * drawn by the app. A context menu is such a box, so it lives here rather than
 * being left to the platform.
 */

export interface ContextMenuAction {
  /** Stable key; also the value passed back if the caller wants to switch. */
  key: string;
  label: string;
  /** Lucide icon component. Optional, but a menu is far easier to scan with
   *  them — and the whole menu aligns to one icon column when ANY row has one. */
  icon?: React.ComponentType<{ size?: number; className?: string }>;
  onSelect: () => void;
  /** Red text + red hover, for destructive rows. */
  danger?: boolean;
  disabled?: boolean;
  /** Dim right-aligned text (a shortcut, a count, a state). */
  hint?: string;
}

export interface ContextMenuSeparator {
  key: string;
  separator: true;
}

export type ContextMenuEntry = ContextMenuAction | ContextMenuSeparator;

const isAction = (e: ContextMenuEntry): e is ContextMenuAction => !('separator' in e);

export function ContextMenu({
  x,
  y,
  entries,
  onClose,
}: {
  /** Viewport coordinates of the click (`e.clientX` / `e.clientY`). */
  x: number;
  y: number;
  entries: ContextMenuEntry[];
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [place, setPlace] = useState<MenuPlacement | null>(null);
  const actions = entries.filter(isAction);
  const [activeKey, setActiveKey] = useState<string | null>(null);

  // Measure, then place. Rendered hidden for that one frame so the menu is
  // never briefly visible in the wrong spot.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      setPlace(
        placeContextMenu(x, y, r.width, r.height, window.innerWidth, window.innerHeight),
      );
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [x, y, entries.length]);

  // Dismiss: outside press, Escape, or the ground moving under it (a scroll
  // elsewhere would leave the menu pointing at nothing).
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (ref.current?.contains(e.target as Node)) return;
      onClose();
    };
    const onScroll = (e: Event) => {
      if (ref.current?.contains(e.target as Node)) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // Only the menu: a dialog underneath stays open.
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (actions.length === 0) return;
      const idx = actions.findIndex((a) => a.key === activeKey);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const step = e.key === 'ArrowDown' ? 1 : -1;
        const n = actions.length;
        // From "nothing highlighted", Down lands on the first row and Up on the
        // last — the native behaviour.
        const from = idx >= 0 ? idx : step === 1 ? -1 : 0;
        // Skip disabled rows; wrap at both ends like a native menu.
        for (let i = 1; i <= n; i++) {
          const next = actions[(((from + step * i) % n) + n) % n];
          if (next && !next.disabled) {
            setActiveKey(next.key);
            break;
          }
        }
      } else if (e.key === 'Enter' && idx >= 0) {
        e.preventDefault();
        const a = actions[idx];
        if (a && !a.disabled) {
          onClose();
          a.onSelect();
        }
      }
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [onClose, actions, activeKey]);

  const anyIcon = actions.some((a) => a.icon);

  return createPortal(
    <div
      ref={ref}
      role="menu"
      data-app-menu
      className={clsx(
        // w-max = exactly as wide as the longest row, between a readable floor
        // and a ceiling that stops a pathological title from spanning the screen.
        'fixed z-[85] w-max min-w-[176px] max-w-[min(22rem,90vw)] overflow-y-auto',
        'rounded-md border border-[var(--color-border)] bg-[var(--color-bg-elev)] py-1 shadow-xl',
      )}
      style={{
        left: place?.left ?? 0,
        top: place?.top ?? 0,
        maxHeight: place?.maxHeight,
        visibility: place ? 'visible' : 'hidden',
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
    >
      {entries.map((entry) =>
        isAction(entry) ? (
          <button
            key={entry.key}
            role="menuitem"
            disabled={entry.disabled}
            onPointerEnter={() => setActiveKey(entry.key)}
            onClick={() => {
              onClose();
              entry.onSelect();
            }}
            className={clsx(
              'flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-body transition-colors',
              entry.disabled
                ? 'cursor-not-allowed text-[var(--color-fg-dim)] opacity-50'
                : entry.danger
                  ? 'text-[var(--color-blocked-text)] hover:bg-[var(--color-bg-hover)]'
                  : 'text-[var(--color-fg)] hover:bg-[var(--color-bg-hover)]',
              !entry.disabled && activeKey === entry.key && 'bg-[var(--color-bg-hover)]',
            )}
          >
            {anyIcon &&
              (entry.icon ? (
                <entry.icon size={ICON.sm} className="shrink-0 opacity-80" />
              ) : (
                // Keeps labels on one column even in a mixed menu.
                <span className="w-[14px] shrink-0" />
              ))}
            <span className="flex-1 truncate whitespace-nowrap">{entry.label}</span>
            {entry.hint && (
              <span className="shrink-0 whitespace-nowrap text-caption text-[var(--color-fg-dim)]">
                {entry.hint}
              </span>
            )}
          </button>
        ) : (
          <div key={entry.key} className="my-1 h-px bg-[var(--color-border)]" />
        ),
      )}
    </div>,
    document.body,
  );
}
