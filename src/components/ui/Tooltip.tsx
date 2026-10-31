import {
  cloneElement,
  isValidElement,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { TIP_CARD_BASE, TIP_SHOW_DELAY_MS, placeTipCard } from './tipCard';

const SHOW_DELAY_MS = TIP_SHOW_DELAY_MS;

/**
 * Lightweight tooltip that wraps a single child element and registers
 * mouse/focus handlers on it. Renders the floating content via a portal
 * into document.body so it never gets clipped by an `overflow: hidden`
 * ancestor.
 *
 * Positioning is collision-aware: it measures the rendered card and picks the
 * side (above / below) with room for its real height, then clamps left/top so
 * the card never spills past a viewport edge — a tall goal→task breakdown near
 * the top of the grid no longer gets cut off.
 *
 * Why custom instead of the native `title=` attribute: native tooltips have a
 * long initial delay (~500–1000ms), can't be styled, and on Windows are grey
 * system chrome in the system font — a foreign object in this UI. `title` is
 * therefore banned app-wide; plain-text hints use `{...tip(text)}` + the global
 * <TipLayer/>, and this component covers the rich / pinnable cases. Both draw
 * the same card from tipCard.ts.
 *
 * `pinnable` turns the card into a press-to-open PANEL, and in that mode hover
 * stops opening it at all — the two triggers are mutually exclusive, not
 * additive. Hover-open plus press-to-close is a contradiction: your pointer is
 * still sitting on the anchor at the moment you press to close, so hover
 * immediately re-opens the card and the close appears to do nothing. So:
 * pinnable ⇒ press to open, press again (or press outside, or Escape) to
 * close, and nothing happens on hover.
 *
 * It fires on POINTER DOWN so it feels immediate — see the handler for why.
 * A pinned card takes pointer events, so its contents can be read, selected
 * and clicked — that's what lets the Time Blocks session card become a real
 * menu of the session's tasks instead of a thing that vanishes the moment you
 * move toward it.
 */
export function Tooltip({
  content,
  children,
  delayMs = SHOW_DELAY_MS,
  pinnable = false,
}: {
  content: React.ReactNode;
  /** Single React element. We attach mouse handlers to it via cloneElement. */
  children: React.ReactElement;
  delayMs?: number;
  /** Press-to-open panel instead of a hover tooltip. Hover does nothing in this
   *  mode — see the note above for why the two can't coexist. Default: hover. */
  pinnable?: boolean;
}) {
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  // Pinnable anchors are press-only: `hovered` is never set for them, so the
  // press-to-close can't be undone by the pointer that is still sitting there.
  const visible = pinnable ? pinned : hovered;
  const setVisible = setHovered;
  // null until the card has been measured and positioned (kept invisible until
  // then to avoid a first-frame flash at an unclamped spot).
  const [coords, setCoords] = useState<{ left: number; top: number } | null>(null);
  const timerRef = useRef<number | null>(null);
  const anchorRef = useRef<HTMLElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);

  const clear = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  // Measure the anchor + the (already rendered) card and place the card on the
  // side with the most room, clamped to the viewport. The geometry itself lives
  // in tipCard.ts so this and the global <TipLayer/> place cards identically.
  const place = () => {
    const el = anchorRef.current;
    const card = cardRef.current;
    if (!el || !card) return;
    setCoords(
      placeTipCard(el.getBoundingClientRect(), card.offsetWidth, card.offsetHeight),
    );
  };

  const show = () => {
    clear();
    timerRef.current = window.setTimeout(() => {
      setCoords(null); // re-measure fresh on each show
      setVisible(true);
    }, delayMs);
  };

  const hide = () => {
    clear();
    setVisible(false);
  };

  useEffect(() => () => clear(), []);

  // While pinned: close on Escape, or on a pointer press that lands outside
  // BOTH the anchor and the card. Capture phase so a click on some other
  // interactive element closes this card before that element acts on it.
  useEffect(() => {
    if (!pinned) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (anchorRef.current?.contains(target)) return; // the anchor toggles itself
      if (cardRef.current?.contains(target)) return; // clicking inside the card
      setPinned(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPinned(false);
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [pinned]);
  // Measure once the card is in the DOM (layout effect → before paint, no flash).
  useLayoutEffect(() => {
    if (!visible) return;
    place();
    const onReflow = () => place();
    window.addEventListener('scroll', onReflow, true);
    window.addEventListener('resize', onReflow);
    return () => {
      window.removeEventListener('scroll', onReflow, true);
      window.removeEventListener('resize', onReflow);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, content]);

  if (!isValidElement(children)) return children;

  type Anchor = HTMLElement;
  const childProps = children.props as {
    onMouseEnter?: (e: React.MouseEvent<Anchor>) => void;
    onMouseLeave?: (e: React.MouseEvent<Anchor>) => void;
    onFocus?: (e: React.FocusEvent<Anchor>) => void;
    onBlur?: (e: React.FocusEvent<Anchor>) => void;
    onPointerDown?: (e: React.PointerEvent<Anchor>) => void;
  };

  const cloned = cloneElement(children as React.ReactElement<Record<string, unknown>>, {
    ref: (el: Anchor | null) => {
      anchorRef.current = el;
    },
    onMouseEnter: (e: React.MouseEvent<Anchor>) => {
      childProps.onMouseEnter?.(e);
      if (!pinnable) show();
    },
    onMouseLeave: (e: React.MouseEvent<Anchor>) => {
      childProps.onMouseLeave?.(e);
      if (!pinnable) hide();
    },
    // Pin on POINTER DOWN, not on click. A `click` only fires on the mouse-UP,
    // so the card used to wait out the user's whole press — ~100–200ms of dead
    // time that reads as lag — and a press that drifted a couple of pixels
    // produced no click at all, so nothing happened. Pointerdown fires the
    // instant the button goes down.
    //
    // Ordering with the outside-close listener below is safe: that one runs on
    // window in the CAPTURE phase, so it sees this press first and bails out
    // because the target is inside the anchor; this bubble-phase handler then
    // does the toggle.
    ...(pinnable
      ? {
          onPointerDown: (e: React.PointerEvent<Anchor>) => {
            childProps.onPointerDown?.(e);
            setPinned((p) => !p);
          },
        }
      : {}),
    onFocus: (e: React.FocusEvent<Anchor>) => {
      childProps.onFocus?.(e);
      if (!pinnable) show();
    },
    onBlur: (e: React.FocusEvent<Anchor>) => {
      childProps.onBlur?.(e);
      if (!pinnable) hide();
    },
  });

  return (
    <>
      {cloned}
      {visible &&
        createPortal(
          <div
            ref={cardRef}
            role="tooltip"
            className={
              // A pinned card is a panel you can reach: it takes pointer
              // events and gets a brighter ring so "this one is stuck open" is
              // visible. Hover cards stay click-through as before.
              TIP_CARD_BASE +
              ' ' +
              (pinned
                ? 'pointer-events-auto border-[var(--color-accent)]'
                : 'pointer-events-none border-[var(--color-border)]')
            }
            style={{
              left: coords?.left ?? 0,
              top: coords?.top ?? 0,
              // Hidden until measured so it never flashes at an unclamped spot.
              visibility: coords ? 'visible' : 'hidden',
            }}
          >
            {content}
          </div>,
          document.body,
        )}
    </>
  );
}
