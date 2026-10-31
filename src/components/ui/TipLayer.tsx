import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  TIP_CARD_BASE,
  TIP_SHOW_DELAY_MS,
  TIP_SWAP_DELAY_MS,
  placeTipCard,
} from './tipCard';

/**
 * ONE global hover-card layer for the whole app.
 *
 * Mounted once at the root. It listens on `document` and, for any element
 * carrying `data-tip` (emitted by `tip()` — see `tip.ts`), renders the app's
 * own tooltip card. This is what replaced ~140 native `title=` attributes: the
 * OS tooltip is grey Windows chrome in the system font with a ~1 s delay, and
 * it looked like a foreign object pasted onto a terminal-styled app.
 *
 * Why a delegated listener instead of wrapping every one of those elements in
 * `<Tooltip>`:
 *   - `<Tooltip>` clones its child to attach a ref + handlers. A large share of
 *     the anchors here already own a ref (dnd-kit draggables, resize handles,
 *     virtualised rows, SVG nodes) or are rendered inside tight render loops
 *     where an extra wrapper component per cell is a real cost.
 *   - swapping an attribute name is a change with no structural risk, so the
 *     conversion could be mechanical and complete rather than partial.
 *
 * Behaviour deliberately mirrors what `title` did, minus the ugliness:
 *   - hover dwell before showing; near-instant when swapping between anchors
 *   - pressing anywhere dismisses it (a click shouldn't leave a card floating)
 *   - Escape dismisses it
 *   - it never takes pointer events, so it can't block what's underneath
 *   - keyboard focus shows it too, but only for `:focus-visible` — otherwise
 *     every click would re-summon the card it just dismissed.
 *
 * While a card is open, a rAF loop re-reads the anchor's rect. That keeps the
 * card glued to anchors that MOVE under the pointer (graph panning, the
 * timeline's horizontal scroll, a live-resizing column) and retires the card
 * the moment its anchor leaves the DOM or collapses to zero size — the two ways
 * a delegated layer would otherwise be left pointing at nothing. The loop only
 * runs while something is visible.
 */
export function TipLayer() {
  const [text, setText] = useState<string | null>(null);
  const anchorRef = useRef<Element | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const timerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  // Placed via direct style writes (not state) so the follow loop below costs
  // no React render per frame.
  const placedRef = useRef(false);
  // Mirror of `text` for the event handlers, so registering them doesn't depend
  // on it — the listeners are attached once for the app's lifetime instead of
  // being torn down and rebuilt on every hover.
  const textRef = useRef<string | null>(null);
  textRef.current = text;

  const clearTimer = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  const hide = useCallback(() => {
    clearTimer();
    anchorRef.current = null;
    placedRef.current = false;
    setText((prev) => (prev === null ? prev : null));
  }, []);

  // ── Pointer / focus tracking ────────────────────────────────────────────
  useEffect(() => {
    const anchorFor = (target: EventTarget | null): Element | null => {
      const el = target as Element | null;
      // SVG elements implement `closest` too, so chart marks work unchanged.
      if (!el || typeof el.closest !== 'function') return null;
      const hit = el.closest('[data-tip]');
      return hit && hit.getAttribute('data-tip') ? hit : null;
    };

    const openFor = (el: Element) => {
      if (anchorRef.current === el) return;
      clearTimer();
      anchorRef.current = el;
      placedRef.current = false;
      const raw = el.getAttribute('data-tip-delay');
      const custom = raw === null ? NaN : Number(raw);
      const delay = Number.isFinite(custom)
        ? custom
        : textRef.current !== null
          ? TIP_SWAP_DELAY_MS
          : TIP_SHOW_DELAY_MS;
      timerRef.current = window.setTimeout(() => {
        // Re-read at fire time: the attribute may have changed during the dwell.
        setText(el.getAttribute('data-tip'));
      }, delay);
    };

    const onOver = (e: PointerEvent) => {
      const el = anchorFor(e.target);
      if (el) openFor(el);
      else if (anchorRef.current) hide();
    };
    // Pointer left the window entirely (relatedTarget null) — `pointerover`
    // never fires for "nothing", so this is the only signal.
    const onOut = (e: PointerEvent) => {
      if (e.relatedTarget === null && anchorRef.current) hide();
    };
    const onDown = () => hide();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') hide();
    };
    const onFocusIn = (e: FocusEvent) => {
      const el = e.target as Element | null;
      if (!el || typeof el.matches !== 'function' || !el.matches(':focus-visible')) return;
      const hit = anchorFor(el);
      if (hit) openFor(hit);
    };
    const onFocusOut = () => {
      if (anchorRef.current) hide();
    };

    document.addEventListener('pointerover', onOver, true);
    document.addEventListener('pointerout', onOut, true);
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('focusout', onFocusOut, true);
    return () => {
      document.removeEventListener('pointerover', onOver, true);
      document.removeEventListener('pointerout', onOut, true);
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('focusin', onFocusIn, true);
      document.removeEventListener('focusout', onFocusOut, true);
      clearTimer();
    };
  }, [hide]);

  // ── Follow loop: reposition, re-read live text, retire dead anchors ──────
  useLayoutEffect(() => {
    if (text === null) return;
    const step = () => {
      rafRef.current = window.requestAnimationFrame(step);
      const anchor = anchorRef.current;
      const card = cardRef.current;
      if (!anchor || !card) return;
      if (!anchor.isConnected) {
        hide();
        return;
      }
      const r = anchor.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) {
        hide(); // anchor collapsed / scrolled out of layout
        return;
      }
      const live = anchor.getAttribute('data-tip');
      if (!live) {
        hide();
        return;
      }
      if (live !== text) {
        setText(live); // e.g. a ticking duration in the tip
        return;
      }
      const { left, top } = placeTipCard(r, card.offsetWidth, card.offsetHeight);
      card.style.left = `${left}px`;
      card.style.top = `${top}px`;
      // Revealed only after the first real measurement, so it never flashes at
      // an unclamped position.
      if (!placedRef.current) {
        placedRef.current = true;
        card.style.visibility = 'visible';
      }
    };
    step();
    return () => {
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    };
  }, [text, hide]);

  if (text === null) return null;
  return createPortal(
    <div
      ref={cardRef}
      role="tooltip"
      className={`${TIP_CARD_BASE} pointer-events-none border-[var(--color-border)]`}
      style={{ left: 0, top: 0, visibility: 'hidden' }}
    >
      {text}
    </div>,
    document.body,
  );
}
