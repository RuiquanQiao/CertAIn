/**
 * The app's own pointers. Windows and Chromium ship the hands, the crosshair
 * and the resize arrows as AND/XOR bitmaps with no transparency. On AMD
 * graphics the display hardware blends those wrongly while the page is on an
 * overlay plane: the black edge turns white and the pointer is lost on a
 * light page (Chromium issue 40239916). An image given to CSS becomes a
 * pointer with an alpha channel, which is not affected.
 *
 * Only on Windows, the only place it happens. The arrow and the text pointer
 * stay the system's: they are the ones people enlarge or recolour there.
 * Everything else takes its pointer from `--cursor-*` (docs/ui-chrome.md U15).
 */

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
const drawLines = (d: string, turn = 0) =>
  svg(`<g transform="rotate(${turn} 16 16)"><path d="${d}" stroke="#fff" stroke-width="4.5"/><path d="${d}" stroke="#000" stroke-width="2"/></g>`);

const RESIZE = 'M6 16h20M10 12l-4 4 4 4M22 12l4 4-4 4';
const COLUMN = 'M14 8v16M18 8v16M10 16H5M8 13l-3 3 3 3M22 16h5M24 13l3 3-3 3';

/** `x y` is the point of the picture that points. The name after it is what shows if the picture cannot. */
export const CURSORS = {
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

export function installCursors(root = document.documentElement, ua = navigator.userAgent): void {
  if (!/Windows/.test(ua)) return;
  for (const [name, value] of Object.entries(CURSORS)) root.style.setProperty(`--cursor-${name}`, value);
}
