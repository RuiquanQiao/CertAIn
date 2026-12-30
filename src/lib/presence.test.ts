import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { hereToday, watchPresence } from './presence';

const HOUR = 3_600_000;
const NOW = new Date(2026, 5, 10, 21, 0).getTime();
let focus = true;
const win = new EventTarget();
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  vi.stubGlobal('window', win);
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible', hasFocus: () => focus }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('knows a day nobody came, though the app is open, and the moment they are back', () => {
  focus = false;
  const back = vi.fn();
  const stop = watchPresence(back);
  expect(hereToday(Date.now(), 0)).toBe(false); // started, not looked at
  win.dispatchEvent(new Event('pointerdown'));
  expect(hereToday(Date.now(), 0)).toBe(true);
  vi.setSystemTime(NOW + 6 * HOUR);
  expect(hereToday(Date.now(), 0)).toBe(false);
  expect(hereToday(Date.now(), 4)).toBe(true); // 3 am, the day turns at 4
  expect(back).not.toHaveBeenCalled();
  vi.setSystemTime(NOW + 240 * HOUR);
  focus = true;
  win.dispatchEvent(new Event('focus'));
  expect(back).toHaveBeenCalledTimes(1);
  win.dispatchEvent(new Event('keydown'));
  expect(back).toHaveBeenCalledTimes(1);
  expect(hereToday(Date.now(), 0)).toBe(true);
  stop();
});
