/**
 * The app's own pointers. Windows and Chromium ship the hands, the crosshair
 * and the resize arrows as AND/XOR bitmaps with no transparency. On AMD
 * graphics the display hardware blends those wrongly while the page is on an
 * overlay plane: the black edge turns white and the pointer is lost on a
 * light page (Chromium issue 40239916). An image given to CSS becomes a
 * pointer with an alpha channel, which is not affected.
 *
 * Only on Windows, the only place it happens, and all of them, so that the
 * pointer does not change style from one spot to the next. Someone who has
 * enlarged or recoloured the system's can keep it (Settings, Pointer).
 * Everything takes its pointer from `--cursor-*` (docs/ui-chrome.md U15).
 */
import { invoke } from '@tauri-apps/api/core';
import { OWN_TITLE_BAR } from '@/lib/titleBar';

// Hands: the outlines of Lucide's pointer, hand and hand-grab (ISC), on its 24px grid.
const TAIL = 'a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82';
const hand = (outline: string, creases: string) => ({ outline, creases });

const HANDS = {
  pointer: hand(
    `M8 15V4a2 2 0 0 1 4 0v5a2 2 0 0 1 4 0v1a2 2 0 0 1 4 0v4${TAIL}z`,
    'M12 9v2M16 10v1.5',
  ),
  grab: hand(
    `M6 14V6a2 2 0 0 1 4 0V4a2 2 0 0 1 4 0v2a2 2 0 0 1 4 0v2a2 2 0 0 1 4 0v6${TAIL}z`,
    'M10 6v4.5M14 6v4M18 8v3',
  ),
  grabbing: hand(
    'M6 12V9a2 2 0 0 1 4 0V8a2 2 0 0 1 4 0v1a2 2 0 0 1 4 0v2a2 2 0 0 1 4 0v3a8 8 0 0 1-8 8h-4a8 8 0 0 1-8-8a2 2 0 0 1 4-2z',
    'M6 12v2M10 9v1.5M14 9v1.5M18 10.5v1',
  ),
};

const svg = (body: string) =>
  `url("data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32" fill="none" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`,
  )}")`;

/** White with a black edge, and a thin white rim outside it for dark pages. */
const drawHand = ({ outline, creases }: { outline: string; creases: string }) =>
  svg(
    `<g transform="translate(4 4)"><path d="${outline}" stroke="#fff" stroke-width="3.6"/>` +
      `<path d="${outline}" fill="#fff" stroke="#000" stroke-width="1.8"/><path d="${creases}" stroke="#000" stroke-width="1.5"/></g>`,
  );

/** Black lines with a white rim, turned about the middle. */
const drawLines = (d: string, turn = 0, width = 2) =>
  svg(`<g transform="rotate(${turn} 16 16)"><path d="${d}" stroke="#fff" stroke-width="${width + 2.5}"/><path d="${d}" stroke="#000" stroke-width="${width}"/></g>`);

const RESIZE = 'M6 16h20M10 12l-4 4 4 4M22 12l4 4-4 4';
const COLUMN = 'M14 8v16M18 8v16M10 16H5M8 13l-3 3 3 3M22 16h5M24 13l3 3-3 3';

const BEAM = 'M16 8.5v15M12.5 6.5c2 0 3.5.6 3.5 2 0-1.4 1.5-2 3.5-2M12.5 25.5c2 0 3.5-.6 3.5-2 0 1.4 1.5 2 3.5 2';
const NO = 'M10.3 10.3a8 8 0 1 0 11.4 11.4 8 8 0 1 0-11.4-11.4l11.4 11.4';

/** The arrow: black in a white rim, its tip at 9 6. */
const ARROW = 'M9 6v17.2l4.3-4 2.8 6.3 2.7-1.2-2.8-6.2 5.8-.4z';
const drawArrow = (more = '') =>
  svg(`<path d="${ARROW}" stroke="#fff" stroke-width="3"/><path d="${ARROW}" fill="#000" stroke="#000" stroke-width=".6"/>${more}`);
const QUESTION = 'M21.6 9a2.4 2.4 0 1 1 3.5 2.1c-.8.4-1.1.9-1.1 1.7M24 16v.1';
const ASK = `<path d="${QUESTION}" stroke="#fff" stroke-width="4"/><path d="${QUESTION}" stroke="#000" stroke-width="1.8"/>`;

/** `x y` is the point of the picture that points. The name after it is what shows if the picture cannot. */
export const CURSORS = {
  default: `${drawArrow()} 9 6, default`,
  text: `${drawLines(BEAM, 0, 1.6)} 16 16, text`,
  'not-allowed': `${drawLines(NO)} 16 16, not-allowed`,
  help: `${drawArrow(ASK)} 9 6, help`,
  pointer: `${drawHand(HANDS.pointer)} 14 6, pointer`,
  grab: `${drawHand(HANDS.grab)} 16 16, grab`,
  grabbing: `${drawHand(HANDS.grabbing)} 16 16, grabbing`,
  crosshair: `${drawLines('M16 6v20M6 16h20')} 16 16, crosshair`,
  'col-resize': `${drawLines(COLUMN)} 16 16, col-resize`,
  'ew-resize': `${drawLines(RESIZE)} 16 16, ew-resize`,
  'ns-resize': `${drawLines(RESIZE, 90)} 16 16, ns-resize`,
  'nwse-resize': `${drawLines(RESIZE, 45)} 16 16, nwse-resize`,
  'nesw-resize': `${drawLines(RESIZE, -45)} 16 16, nesw-resize`,
} as const;

export type CursorName = keyof typeof CURSORS;

/** For the few pointers set from code. */
export const cursor = (name: CursorName) => `var(--cursor-${name})`;

/** Puts the app's pointers in place, or gives the system's back. */
export function installCursors(own: boolean, root = document.documentElement, ua = navigator.userAgent): void {
  const on = own && CAN_DRAW(ua);
  for (const [name, value] of Object.entries(CURSORS)) {
    if (on) root.style.setProperty(`--cursor-${name}`, value);
    else root.style.removeProperty(`--cursor-${name}`);
  }
  if (on) root.style.setProperty('--cursor-base', CURSORS.default);
  else root.style.removeProperty('--cursor-base');
  if (OWN_TITLE_BAR) void tellWindow(on);
}

/** True where the app draws its pointers, and so where there is a choice. */
export const CAN_DRAW = (ua = navigator.userAgent) => /Windows/.test(ua);

/**
 * The window's edges and its maximise button belong to Windows, not to the
 * page, so their pointers are handed to the shell (src-tauri/src/pointers.rs)
 * as pixels, at the size of the screen the window is on.
 */
const EDGES = ['default', 'ew-resize', 'ns-resize', 'nwse-resize', 'nesw-resize'] as const;
let asked = 0;
let stopWatching: (() => void) | undefined;

async function tellWindow(on: boolean): Promise<void> {
  const turn = ++asked;
  stopWatching?.();
  stopWatching = undefined;
  if (on) {
    const scale = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    const again = () => void tellWindow(true);
    scale.addEventListener('change', again);
    stopWatching = () => scale.removeEventListener('change', again);
  }
  try {
    const pictures = on ? await Promise.all(EDGES.map((name) => pixels(name, window.devicePixelRatio))) : [];
    if (turn === asked) await invoke('window_pointers', { pictures });
  } catch (e) {
    console.warn('The window keeps the system pointers at its edges', e);
  }
}

async function pixels(name: CursorName, scale: number) {
  const [, url, x, y] = CURSORS[name].match(/^url\("(.+)"\) (\d+) (\d+)/)!;
  const image = new Image();
  image.src = url!;
  await image.decode();
  const size = Math.round(32 * scale);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const at = canvas.getContext('2d')!;
  at.drawImage(image, 0, 0, size, size);
  return { name, size, x: Math.round(+x! * scale), y: Math.round(+y! * scale), rgba: [...at.getImageData(0, 0, size, size).data] };
}
