import { describe, expect, it } from 'vitest';

/** The right control for the job (docs/ui-chrome.md U18). */
const files = import.meta.glob('/src/components/**/*.tsx', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

describe('controls', () => {
  it('on or off is a <Switch>, never two buttons', () => {
    const bad = Object.entries(files).filter(([, s]) => /<Segment(s|ed)<'on' \| 'off'>|\['on', 'off'\]|t\('common\.(on|off)'\)/.test(s)).map(([f]) => f);
    expect(bad).toEqual([]);
  });
  it('a field for a number is sized by its digits, not by hand', () => {
    const bad: string[] = [];
    for (const [f, s] of Object.entries(files))
      for (const m of s.matchAll(/<input\b(?:(?!\/>)[\s\S])*?type="number"(?:(?!\n\s*\/>)[\s\S])*/g))
        // The table's own cell: as wide as its column.
        if (!m[0].includes('num-field') && !m[0].includes('w-full')) bad.push(f);
    expect(bad).toEqual([]);
  });
  it('no field drawn by the system for a time or a date', () => {
    expect(Object.entries(files).filter(([, s]) => /type="(time|date|datetime-local|month|week|color)"/.test(s)).map(([f]) => f)).toEqual([]);
  });
});
