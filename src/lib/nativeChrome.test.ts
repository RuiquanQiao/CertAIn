import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Guard rail for "nothing in this app may be drawn by Windows".
 *
 * Every surface that shows information or asks a question has an in-app
 * equivalent (docs/ui-chrome.md):
 *
 *   native `title=`      -> `{...tip(text)}` + the global <TipLayer/>
 *   SVG `<title>`        -> same
 *   `window.confirm/alert/prompt` -> `useConfirm()` (<ConfirmProvider/>)
 *   native `<select>`    -> <Select/>
 *
 * These are easy to reintroduce by muscle memory — `title=` especially, since
 * it's what every tutorial reaches for — and the regression is invisible until
 * you happen to hover the one element that has it. So the ban is a test.
 */

const SRC = path.resolve(__dirname, '..');

/** Blank out comments (keeping offsets, so reported line numbers stay right).
 *  Without this the doc-comments that EXPLAIN the ban — "`<title>` hands the
 *  job back to the OS" — would themselves trip it. */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:])\/\/[^\n]*/g, (m, p1: string) => p1 + ' '.repeat(m.length - p1.length));
}

function tsxFiles(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) tsxFiles(p, out);
    else if (e.name.endsWith('.tsx')) out.push(p);
  }
  return out;
}

/** Name of the JSX tag whose attribute list contains `idx`, or null if `idx`
 *  isn't in an attribute position at all. Lowercase name = real DOM element;
 *  capitalised = a component prop that merely happens to be called `title`. */
function enclosingTag(src: string, idx: number): string | null {
  let braces = 0;
  for (let i = idx - 1; i >= 0; i--) {
    const c = src[i];
    if (c === '}') braces++;
    else if (c === '{') {
      if (braces === 0) return null;
      braces--;
    } else if (braces === 0 && c === '>') return null;
    else if (braces === 0 && c === '<') {
      const m = /^<\s*([A-Za-z_$][\w.$]*)/.exec(src.slice(i));
      return m?.[1] ?? null;
    }
  }
  return null;
}

const files = tsxFiles(SRC);

describe('no OS-drawn chrome', () => {
  it('finds source files to scan', () => {
    expect(files.length).toBeGreaterThan(20);
  });

  it('has no native title= tooltips on DOM elements', () => {
    const hits: string[] = [];
    for (const file of files) {
      const src = stripComments(fs.readFileSync(file, 'utf8'));
      const re = /\btitle=(\{|")/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(src))) {
        const tag = enclosingTag(src, m.index);
        if (!tag || !/^[a-z]/.test(tag)) continue; // component prop — fine
        const line = src.slice(0, m.index).split('\n').length;
        hits.push(`${path.relative(SRC, file)}:${line} <${tag} title=…>`);
      }
    }
    expect(hits, 'use {...tip(text)} instead of title=').toEqual([]);
  });

  it('has no SVG <title> children', () => {
    const hits = files.filter((f) => /<title>/.test(stripComments(fs.readFileSync(f, 'utf8'))));
    expect(
      hits.map((f) => path.relative(SRC, f)),
      'an SVG <title> renders the OS tooltip — use {...tip(text)}',
    ).toEqual([]);
  });

  it('has no window.confirm / alert / prompt', () => {
    const hits: string[] = [];
    for (const file of files) {
      const src = stripComments(fs.readFileSync(file, 'utf8'));
      const re = /\bwindow\.(confirm|alert|prompt)\s*\(/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(src))) {
        const line = src.slice(0, m.index).split('\n').length;
        hits.push(`${path.relative(SRC, file)}:${line} window.${m[1]}()`);
      }
    }
    expect(hits, 'use useConfirm() from components/ui/ConfirmProvider').toEqual([]);
  });

  it('has no native <select> dropdowns', () => {
    const hits = files.filter((f) => /<select[\s>]/.test(stripComments(fs.readFileSync(f, 'utf8'))));
    expect(
      hits.map((f) => path.relative(SRC, f)),
      'the popup list of a native <select> is drawn by the OS — use <Select/>',
    ).toEqual([]);
  });

  it('has none of them in the note editor either, which builds its own DOM', () => {
    const dir = path.join(SRC, 'blockmd');
    const hits = (fs.readdirSync(dir, { recursive: true }) as string[])
      .filter((f) => f.endsWith('.js'))
      .filter((f) => /\.title\s*=[^=]|\btitle="|<select[\s>]|createElement\('select'\)|\b(alert|confirm|prompt)\(/.test(stripComments(fs.readFileSync(path.join(dir, f), 'utf8'))));
    expect(hits, 'use tip(el, words) from blockmd/text.js').toEqual([]);
  });
});
