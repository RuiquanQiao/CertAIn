import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CURSORS, installCursors } from './cursors';

const SRC = path.resolve(__dirname, '..');
const files = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? files(p) : /\.(tsx?|css)$/.test(e.name) && !/\.test\./.test(e.name) ? [p] : [];
  });
const NAMES = Object.keys(CURSORS).join('|');

describe('pointers', () => {
  it('are drawn by the app on Windows, and left to the system elsewhere', () => {
    const set = new Map<string, string>();
    const el = { style: { setProperty: (k: string, v: string) => set.set(k, v), removeProperty: (k: string) => set.delete(k) } } as unknown as HTMLElement;
    installCursors(true, el, 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)');
    expect(set.size).toBe(0);
    const windows = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)';
    installCursors(true, el, windows);
    for (const [name, value] of Object.entries(CURSORS)) {
      expect(set.get(`--cursor-${name}`)).toBe(value);
      expect(value).toMatch(new RegExp(`^url\\("data:image/svg\\+xml,[^"]+"\\) \\d+ \\d+, ${name}$`));
    }
    installCursors(false, el, windows);
    expect(set.size).toBe(0);
  });

  it('are asked for by name, never the system one directly', () => {
    const bad = files(SRC).flatMap((f) =>
      [...fs.readFileSync(f, 'utf8').matchAll(new RegExp(`(?:\\bcursor: ['"]?|\\.cursor = ['"])(?:${NAMES})\\b`, 'g'))].map((m) => `${path.relative(SRC, f)}: ${m[0]}`),
    );
    expect(bad).toEqual([]);
  });

  it('have a class and a fallback for every name', () => {
    const css = fs.readFileSync(path.join(SRC, 'styles.css'), 'utf8');
    for (const name of Object.keys(CURSORS)) {
      expect(css).toContain(`--cursor-${name}: ${name};`);
      expect(css).toContain(`@utility cursor-${name} {`);
    }
  });
});
