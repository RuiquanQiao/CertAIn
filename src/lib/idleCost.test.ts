import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Guard rail for "an app sitting open costs nothing" (docs/ui-chrome.md U6).
 *
 * 2026-10-21: with a timer running and nobody touching the app, the installed
 * build drew ~32 frames a second and held the WebView2 GPU process at ~28% 3D.
 * The culprits were decorative: `animate-pulse` on running timers / mic
 * buttons / the streaming caret (an endless animation repaints every frame),
 * and a 500 ms `transition-[width]` on a 3 px bar that changed every second
 * (width is a layout property — each tick bought half a second of per-frame
 * layout + paint). The fix left the app at one frame per tick.
 *
 * Both are one class name away from coming back, so the ban is a test.
 * Loading spinners (`animate-spin`) stay allowed: they run only while
 * something is actually being waited on, and stop when it lands. So do the
 * dots of a message being written (`chat-typing`).
 */

const SRC = path.resolve(__dirname, '..');

function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:])\/\/[^\n]*/g, (m, p1: string) => p1 + ' '.repeat(m.length - p1.length));
}

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) sourceFiles(p, out);
    else if (/\.(tsx|css)$/.test(e.name)) out.push(p);
  }
  return out;
}

function hits(re: RegExp): string[] {
  const out: string[] = [];
  for (const file of sourceFiles(SRC)) {
    const src = stripComments(fs.readFileSync(file, 'utf8'));
    for (const m of src.matchAll(re)) {
      const line = src.slice(0, m.index).split('\n').length;
      out.push(`${path.relative(SRC, file)}:${line}  ${m[0]}`);
    }
  }
  return out;
}

describe('idle cost', () => {
  it('no endless decorative animations (pulse / ping / bounce / infinite)', () => {
    expect(hits(/\banimate-(pulse|ping|bounce)\b|animation[^;\n]*\binfinite\b/g).filter((h) => !h.includes('animation: chat-typing '))).toEqual([]);
  });

  it('no transitions on layout properties (width / height / top / left / margin / padding)', () => {
    // Allowed only where nothing on a clock drives the value: the Analytics rank /
    // pace bars move when data changes (at most once a minute, 150 ms each). A new
    // entry here needs the same argument.
    const allowed = [
      `components${path.sep}views${path.sep}TaskAnalyticsView.tsx`,
    ];
    expect(
      hits(/transition-\[(width|height|top|left|right|bottom|margin|padding)[^\]]*\]/g).filter(
        (h) => !allowed.some((a) => h.startsWith(a + ':')),
      ),
    ).toEqual([]);
  });
});
