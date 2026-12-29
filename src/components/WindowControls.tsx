import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import clsx from 'clsx';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { ContextMenu } from '@/components/ui/ContextMenu';
import { OWN_TITLE_BAR } from '@/lib/titleBar';
import { useT } from '@/lib/i18n';

/** Ten-pixel hairline glyphs, crisp at 100 %: the size Windows draws its own. */
const Glyph = ({ d }: { d: string }) => (
  <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1" aria-hidden>
    <path d={d} />
  </svg>
);
const MINIMISE = 'M0 5.5H10';
const MAXIMISE = 'M.5 .5H9.5V9.5H.5Z';
const RESTORE = 'M.5 2.5H7.5V9.5H.5Z M2.5 2.5V.5H9.5V7.5H7.5';
const CLOSE = 'M.5 .5L9.5 9.5 M9.5 .5L.5 9.5';

/**
 * Minimise, maximise and close, drawn by the app: the window has no system
 * title bar on Windows (docs/ui-chrome.md U12). They sit above every dialog, so
 * the window can always be moved out of the way or closed, and outside the
 * app's own error boundary, so a crash leaves them working.
 *
 * Moving the window, and maximising it by double click, is Tauri's
 * `data-tauri-drag-region`; this adds the strip behind the workspace bar for
 * the times that bar is not there, and the window's menu on a right click.
 */
export function WindowControls() {
  return OWN_TITLE_BAR ? <Controls /> : null;
}

function Controls() {
  const t = useT();
  const win = useRef(getCurrentWindow()).current;
  const [maximised, setMaximised] = useState(false);
  const [focused, setFocused] = useState(true);
  // The maximise button lies under a native, invisible window (src-tauri/src/
  // titlebar.rs), which is what makes Windows 11 offer its snap layouts; what
  // the pointer does there comes back as an event.
  const [over, setOver] = useState<'out' | 'over' | 'down'>('out');
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const maxRef = useRef<HTMLButtonElement | null>(null);

  useLayoutEffect(() => {
    const place = () => {
      const r = maxRef.current?.getBoundingClientRect();
      if (r) void invoke('titlebar_max_button', { x: r.left, y: r.top, width: r.width, height: r.height }).catch(() => undefined);
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, []);

  useEffect(() => {
    const read = () => void win.isMaximized().then(setMaximised, () => undefined);
    read();
    const offs = [
      win.onResized(read),
      win.onFocusChanged(({ payload }) => setFocused(payload)),
      win.listen<'out' | 'over' | 'down'>('titlebar-max', ({ payload }) => setOver(payload)),
    ];
    return () => offs.forEach((off) => void off.then((stop) => stop(), () => undefined));
  }, [win]);

  useEffect(() => {
    const onMenu = (e: MouseEvent) => {
      const at = e.target as HTMLElement;
      if (!at.closest('[data-tauri-drag-region]') || at.closest('button')) return;
      e.preventDefault();
      setMenu({ x: e.clientX, y: e.clientY });
    };
    window.addEventListener('contextmenu', onMenu);
    return () => window.removeEventListener('contextmenu', onMenu);
  }, []);

  const minimise = useCallback(() => void win.minimize(), [win]);
  const toggle = useCallback(() => void win.toggleMaximize(), [win]);
  const close = useCallback(() => void win.close(), [win]);
  const button = 'wc-button';
  const name = t(maximised ? 'window.restore' : 'window.maximise');

  return createPortal(
    <>
      <div data-tauri-drag-region className="fixed inset-x-0 top-0 z-0 h-11" />
      <div data-window-controls data-focused={focused || undefined} className="wc fixed right-0 top-0 z-[100] flex h-11">
        <button type="button" tabIndex={-1} className={button} aria-label={t('window.minimise')} onClick={minimise}>
          <Glyph d={MINIMISE} />
        </button>
        <button
          ref={maxRef}
          type="button"
          tabIndex={-1}
          className={clsx(button, over !== 'out' && 'wc-over', over === 'down' && 'wc-down')}
          aria-label={name}
          onClick={toggle}
        >
          <Glyph d={maximised ? RESTORE : MAXIMISE} />
        </button>
        <button type="button" tabIndex={-1} className={clsx(button, 'wc-close')} aria-label={t('window.close')} onClick={close}>
          <Glyph d={CLOSE} />
        </button>
      </div>
      {menu && (
        <ContextMenu
          {...menu}
          onClose={() => setMenu(null)}
          entries={[
            { key: 'max', label: name, onSelect: toggle },
            { key: 'min', label: t('window.minimise'), onSelect: minimise },
            { key: 'line', separator: true },
            { key: 'close', label: t('window.close'), hint: 'Alt+F4', onSelect: close },
          ]}
        />
      )}
    </>,
    document.body,
  );
}
