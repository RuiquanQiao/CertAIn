import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Font sizes live in one table (`@theme` in styles.css), named by what the
 * text is for. This fails on a size written anywhere else.
 */
const SRC = path.resolve(__dirname, '..');
const files = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? files(p) : /\.tsx?$/.test(e.name) && !/\.test\./.test(e.name) ? [p] : [];
  });
const BANNED: Array<[RegExp, string]> = [
  [/(?<![\w-])text-(?:\[[\d.]+(?:px|r?em)\]|xs|sm|base|lg|\d?xl)(?![\w-])/g, 'a Tailwind or literal size: use a role (text-label, text-body, …)'],
  [/fontSize\s*[:=]\s*\{?\s*['"`]?[\d.]+/g, 'a literal fontSize: use a role class or var(--text-…)'],
  [/['"`][^'"`\n]*\b\d+(?:\.\d+)?px \$\{[^}]*[fF]amily/g, 'a literal canvas font size: use textPx(role)'],
];

describe('fonts', () => {
  it('are named only in the two style sheets, and the Chinese ones only once', () => {
    const FACE = /Noto S|Source Han|YaHei|PingFang|SimSun|SimHei|Segoe UI|BlinkMac/;
    expect(files(SRC).filter((f) => FACE.test(fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '')))).toEqual([]);
    const css = ['styles.css', 'looks.css', 'blockmd/blockmd.css'].map((f) => fs.readFileSync(path.join(SRC, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')).join('\n');
    expect(css).not.toMatch(/YaHei|SimSun|SimHei|PingFang|BlinkMac/);
    const stacks = css.replace(/@font-face\s*\{[^}]*\}/g, '');
    expect(stacks.match(/Noto Sans SC/g)).toHaveLength(1);
    expect(stacks.match(/Noto Serif SC/g)).toHaveLength(1);
  });
});

describe('type scale', () => {
  it('is the only place font sizes are written', () => {
    const hits: string[] = [];
    for (const f of files(SRC)) {
      const code = fs.readFileSync(f, 'utf8');
      for (const [re, why] of BANNED)
        for (const m of code.matchAll(re))
          hits.push(`${path.relative(SRC, f)}:${code.slice(0, m.index).split('\n').length} ${m[0]} (${why})`);
    }
    expect(hits).toEqual([]);
  });

  it.each(['styles.css', 'looks.css', 'blockmd/blockmd.css'])('is the only place with absolute sizes: %s', (file) => {
    const css = fs.readFileSync(path.join(SRC, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const bad = [...css.matchAll(/font-size:\s*([^;]+);/g)].map((m) => m[1]!).filter((v) => /\d(px|rem)/.test(v));
    expect(bad).toEqual([]);
  });
});
