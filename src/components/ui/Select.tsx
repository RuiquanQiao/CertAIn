import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';
import clsx from 'clsx';
import { ICON } from '@/lib/iconSize';

/**
 * Drop-in replacement for a native `<select>`.
 *
 * A native select's POPUP is drawn by the operating system, not by the page:
 * on Windows it's a grey Win32 list in the system font that ignores the app's
 * theme, font size and border radius entirely — you can style the closed box
 * all you like and the open list still looks like Notepad. This renders the
 * list itself, in the app's palette.
 *
 * Keyboard behaviour is kept at native parity, since that's the part people
 * actually rely on: ↑/↓ move the highlight, Home/End jump, Enter/Space commit,
 * Escape closes without changing anything, Tab closes. The list is portalled to
 * `document.body` and positioned against the trigger so an `overflow: hidden`
 * ancestor (or a modal's clipped body) can't cut it off, and it flips above the
 * trigger when there isn't room below.
 */
export interface SelectOption<T extends string | number> {
  value: T;
  label: string;
  /** Optional dim second line (e.g. an example, a count). */
  hint?: string;
}

const MARGIN = 8;

export function Select<T extends string | number>({
  value,
  options,
  onChange,
  className,
  placeholder,
  disabled,
  compact = false,
  fit = false,
}: {
  value: T;
  options: SelectOption<T>[];
  onChange: (next: T) => void;
  className?: string;
  placeholder?: string;
  disabled?: boolean;
  /** Tighter padding + smaller type, for dense rows (the timer's timeline
   *  editor). A prop rather than a className override because the two would
   *  otherwise be competing width/padding utilities of equal specificity. */
  compact?: boolean;
  /** As wide as its longest option instead of filling the row: for a control
   *  beside its label. The width stays put whichever option is chosen. */
  fit?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const [box, setBox] = useState<{ left: number; top: number; width: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const selectedIdx = options.findIndex((o) => o.value === value);
  const selected = selectedIdx >= 0 ? options[selectedIdx] : undefined;

  // Open with the highlight already on the current value, exactly like the
  // native list does.
  const openList = () => {
    if (disabled) return;
    setActiveIdx(selectedIdx >= 0 ? selectedIdx : 0);
    setOpen(true);
  };

  const commit = (idx: number) => {
    const opt = options[idx];
    setOpen(false);
    if (opt && opt.value !== value) onChange(opt.value);
  };

  // Position (and re-position on scroll/resize) against the trigger.
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const trigger = triggerRef.current;
      const list = listRef.current;
      if (!trigger) return;
      const r = trigger.getBoundingClientRect();
      const h = list?.offsetHeight ?? 0;
      const below = window.innerHeight - r.bottom - MARGIN;
      const flip = h > below && r.top - MARGIN > below;
      const top = flip ? Math.max(MARGIN, r.top - 4 - h) : r.bottom + 4;
      setBox({ left: r.left, top, width: r.width });
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [open, options.length]);

  // Close on an outside press. Capture phase so it settles before whatever was
  // clicked reacts.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target)) return;
      if (listRef.current?.contains(target)) return;
      setOpen(false);
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, [open]);

  // Keep the highlighted row in view while arrowing through a long list.
  useEffect(() => {
    if (!open) return;
    listRef.current
      ?.querySelector<HTMLElement>(`[data-idx="${activeIdx}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIdx]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;
    if (!open) {
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        openList();
      }
      return;
    }
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        setActiveIdx((i) => Math.min(options.length - 1, i + 1));
        break;
      case 'ArrowUp':
        e.preventDefault();
        setActiveIdx((i) => Math.max(0, i - 1));
        break;
      case 'Home':
        e.preventDefault();
        setActiveIdx(0);
        break;
      case 'End':
        e.preventDefault();
        setActiveIdx(options.length - 1);
        break;
      case 'Enter':
      case ' ':
        e.preventDefault();
        commit(activeIdx);
        break;
      case 'Escape':
        e.preventDefault();
        setOpen(false);
        break;
      case 'Tab':
        setOpen(false);
        break;
    }
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-label={selected?.label ?? placeholder}
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : openList())}
        onKeyDown={onKeyDown}
        className={clsx(
          'flex items-center rounded-md border bg-[var(--color-bg)] text-left',
          fit ? 'w-max min-w-24 max-w-full' : 'w-full',
          compact ? 'gap-1 px-1 py-0.5 text-micro' : 'gap-2 px-3 py-2 text-body',
          'outline-none transition-colors',
          disabled
            ? 'opacity-50 cursor-not-allowed border-[var(--color-border)]'
            : open
              ? 'border-[var(--color-accent)]'
              : 'border-[var(--color-border)] hover:border-[var(--color-fg-dim)]',
          className,
        )}
      >
        <span className="grid min-w-0 flex-1">
          <span className={clsx('truncate', !selected && 'text-[var(--color-fg-dim)]')}>{selected?.label ?? placeholder ?? ''}</span>
          {fit &&
            options.map((o) => (
              <span key={String(o.value)} aria-hidden data-layout-skip className="invisible h-0 overflow-hidden whitespace-nowrap">
                {o.label}
              </span>
            ))}
        </span>
        <ChevronDown
          size={compact ? ICON.xs : ICON.md}
          className={clsx(
            'shrink-0 text-[var(--color-fg-dim)] transition-transform',
            open && 'rotate-180',
          )}
        />
      </button>
      {open &&
        createPortal(
          <div
            ref={listRef}
            role="listbox"
            className="fixed z-[90] max-h-64 overflow-auto rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-elev)] p-1 shadow-2xl"
            style={{
              left: box?.left ?? 0,
              top: box?.top ?? 0,
              minWidth: box?.width ?? 0,
              visibility: box ? 'visible' : 'hidden',
            }}
          >
            {options.map((o, i) => {
              const isCurrent = o.value === value;
              return (
                <button
                  key={String(o.value)}
                  data-idx={i}
                  role="option"
                  aria-selected={isCurrent}
                  onPointerEnter={() => setActiveIdx(i)}
                  onClick={() => commit(i)}
                  className={clsx(
                    'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-body text-left transition-colors',
                    i === activeIdx && 'bg-[var(--color-bg-hover)]',
                  )}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{o.label}</span>
                    {o.hint && (
                      <span className="block truncate text-caption text-[var(--color-fg-dim)]">
                        {o.hint}
                      </span>
                    )}
                  </span>
                  {isCurrent && (
                    <Check size={ICON.md} className="shrink-0 text-[var(--color-accent)]" />
                  )}
                </button>
              );
            })}
          </div>,
          document.body,
        )}
    </>
  );
}
