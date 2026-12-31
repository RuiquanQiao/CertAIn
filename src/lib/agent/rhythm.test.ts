import { afterEach, expect, it, vi } from 'vitest';
import { DEFAULT_PACE_SEGMENTS } from '@/lib/dailySchedule';
import { registerRhythm, rhythmNote, setRhythm } from './rhythm';

let off = () => {};
afterEach(() => off());
const t = (k: string) => k;

it('what the user says of their day is written down whole, in order', () => {
  const set = vi.fn();
  off = registerRhythm(set);
  expect(setRhythm([{ from: '14:00', to: '20:00', name: '店里', work: false }, { from: '9:30', to: '12:00', name: '写作', work: true }])).toBe('已更新作息：09:30–12:00 写作；14:00–20:00 店里');
  const next = set.mock.calls[0]![0];
  expect(next).toMatchObject([{ startMin: 570, endMin: 720, kind: 'desk' }, { startMin: 840, endMin: 1200, kind: 'away' }]);
  expect(rhythmNote(next, t)).toContain('14:00–20:00 店里（不工作）');
});
it('nothing is changed by a day that cannot be', () => {
  const set = vi.fn();
  off = registerRhythm(set);
  const row = (from: string, to: string) => ({ from, to, name: 'x', work: true });
  for (const bad of [[], 'x', [row('9', '10:00')], [row('22:00', '02:00')], [row('25:00', '26:00')], [row('09:00', '11:00'), row('10:00', '12:00')]]) expect(setRhythm(bad)).toContain('错误');
  expect(set).not.toHaveBeenCalled();
});
it('the seed nobody chose is not taken for the user’s day', () => {
  expect(rhythmNote(DEFAULT_PACE_SEGMENTS, t)).toContain('尚未得知');
});
