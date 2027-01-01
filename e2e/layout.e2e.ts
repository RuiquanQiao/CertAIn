/**
 * Layout rules, measured in a real browser (see playwright.config.ts for why).
 *
 * One generic rule, applied to every view listed below at several window sizes
 * and in both interface languages:
 *
 *   A SHORT LABEL THAT CARRIES A TIME, DATE, DURATION OR PERCENTAGE
 *   ("11/13 15:30", "06:00 – 07:30", "38h38m · 11%") must be read whole:
 *     1. never clipped (no ellipsis, no cut by an overflow-hidden parent),
 *     2. never wrapped onto a second line,
 *     3. never overlapping another such label;
 *   and the page itself never scrolls sideways.
 *
 * Each rule is here because the user once found it broken by hand:
 *   - 2026-11-13  Today's record: hand-added game time clipped to "11/13 15:…"
 *   - 2026-11-10  Graph: week-header labels overlapping / wrapping at low zoom
 *
 * Adding a case: every UI bug of this kind gets a scenario here, and the test
 * must FAIL on the code before the fix — otherwise it guards nothing.
 *
 * Long prose (> MAX_LABEL chars) may wrap and is skipped. Rule 1 stops at a
 * scrolling container (overflow auto/scroll: past its edge is one scroll
 * away) and at an element marked `data-layout-viewport` (a pannable canvas
 * whose overflow is hidden on purpose, e.g. the graph camera).
 *
 *   - 2026-11-13  Schedule: break rows clipped "13:20–13:30" to "13:2…"
 *                 (found by this test on its first run)
 */
import { expect, test, type Page } from '@playwright/test';
import { seed } from './seed';

type ViewKey = 'analytics' | 'schedule' | 'graph' | 'today' | 'swimlane';
type Lang = 'zh' | 'en';

const VIEWS: ViewKey[] = ['analytics', 'schedule', 'graph', 'today', 'swimlane'];
const LANGS: Lang[] = ['zh', 'en'];
/** Per view, a label that MUST be among the measured ones (see the guard). */
const MUST_MEASURE: Record<ViewKey, RegExp> = {
  analytics: /^\d{1,2}\/\d{1,2} \d{2}:\d{2}$/, // a game's start, "11/13 15:30"
  schedule: /^\d{2}:\d{2}–\d{2}:\d{2}$/, // a row's range, "07:40–07:50"
  graph: /\d{1,2}\/\d{1,2}/, // a week-header date
  today: /(估时|预估|[Ee]stimate) \d+ ?(小时|分钟|h|min)/, // an estimate, in words on this page
  swimlane: /\d+(h|m)|%/, // a bar's time or progress
};
/** Narrow = half of a laptop screen; wide = the user's usual maximised window. */
const SIZES = [
  { name: 'narrow', width: 1100, height: 760 },
  { name: 'wide', width: 1600, height: 1000 },
];

// ---------------------------------------------------------------------------
// Seeding — through the app's own store, inside the page, so the data has the
// exact shape the app writes. Each test gets a fresh browser profile, i.e. an
// empty IndexedDB of its own.
// ---------------------------------------------------------------------------

/** Settings → font. Monospace digits are ~50% wider than Segoe UI's; the
 *  2026-11-13 clipping only happened in mono, so the default font alone
 *  would have passed. */
interface Typo { typeface: 'sans' | 'mono'; fontSize: 'md' | 'lg' }
const DEFAULT_TYPO: Typo = { typeface: 'sans', fontSize: 'md' };
const TYPOS: Typo[] = [DEFAULT_TYPO, { typeface: 'mono', fontSize: 'md' }, { typeface: 'mono', fontSize: 'lg' }];

async function openView(page: Page, view: ViewKey, lang: Lang, typo: Typo = DEFAULT_TYPO) {
  await page.addInitScript(
    ({ view, lang, typo }) => {
      // Only on the very first load of this profile: the seed step reloads,
      // and must not wipe what it just wrote.
      if (localStorage.getItem('certain.appPrefs.v1')) return;
      localStorage.setItem(
        'certain.appPrefs.v1',
        JSON.stringify({
          onboarded: true,
          language: lang,
          // The app opens on the first non-agent module, so this IS navigation.
          modules: { views: [view, 'agent'] },
          // Turns on the game record (Today's record) in Analytics.
          gamification: true,
          typeface: typo.typeface,
          fontSize: typo.fontSize,
        }),
      );
    },
    { view, lang, typo },
  );
  await page.goto('/');
  await seed(page);
  await page.reload();
  await page.waitForLoadState('networkidle');
  // Charts and the graph settle over a few frames.
  await page.waitForTimeout(1500);
}

// ---------------------------------------------------------------------------
// The measurement — runs in the page, returns plain violations.
// ---------------------------------------------------------------------------

interface Violation {
  rule: 'clipped' | 'wrapped' | 'overlap' | 'page-scrolls-sideways';
  text: string;
  detail: string;
}

async function measure(page: Page): Promise<{ violations: Violation[]; labels: string[] }> {
  return page.evaluate(() => {
    const MAX_LABEL = 40;
    // A time "15:30", a date "11/13", a duration "38h38m" / "45m" or in words
    // "1 小时 30 分钟" / "1 h 30 min", a percentage.
    const TOKEN = /\d{1,2}:\d{2}|\d{1,2}\/\d{1,2}|\d+h(\d+m)?|\b\d+m\b|\d+ ?(?:小时|分钟|hours?\b|minutes?\b|h\b|min\b)|\d+(\.\d+)?%/;
    const out: { rule: string; text: string; detail: string }[] = [];

    const se = document.scrollingElement!;
    if (se.scrollWidth > se.clientWidth + 1) {
      out.push({
        rule: 'page-scrolls-sideways',
        text: '',
        detail: `document ${se.scrollWidth}px > window ${se.clientWidth}px`,
      });
    }

    const labels: { text: string; rect: DOMRect; el: Element }[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const seen = new Set<Node>();
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement!;
      // The unit is the LABEL, not the text node: React renders
      // `{start} – {end}` as three text nodes, each of which fits on a line
      // even when the label as a whole wraps (the 2026-11-10 week header).
      // So a leaf element is measured whole; mixed content node by node.
      const unit: Node = el.childElementCount === 0 ? el : n;
      if (seen.has(unit)) continue;
      seen.add(unit);
      const text = (unit.textContent ?? '').replace(/\s+/g, ' ').trim();
      if (!text || text.length > MAX_LABEL || !TOKEN.test(text)) continue;
      if (el.closest('script, style, title, [aria-hidden="true"], svg, [data-layout-ok]')) continue;
      const style = getComputedStyle(el);
      if (style.visibility === 'hidden' || Number(style.opacity) === 0) continue;

      const range = document.createRange();
      range.selectNodeContents(unit);
      const rects = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
      if (!rects.length) continue; // display:none (a hidden view, a closed popover)
      // Off-screen labels are measured too (layout exists below the fold);
      // horizontal edges of scroll areas / viewports are handled in rule 1.
      const rect = range.getBoundingClientRect();

      // Rule 2 — wrapped: its boxes sit on more than one line. Runs on one
      // line can differ in `top` by a pixel or two (mixed fonts), so a new
      // line starts only when a box begins below half a line's height.
      const tops = rects.map((r) => r.top).sort((a, b) => a - b);
      const lineH = Math.min(...rects.map((r) => r.height));
      let lines = 1;
      for (let i = 1; i < tops.length; i++) if (tops[i]! - tops[i - 1]! > lineH / 2) lines++;
      // A sentence may take a second line; a label may not.
      if (lines > 1 && !/[，。；]|, /.test(text)) {
        out.push({ rule: 'wrapped', text, detail: `${lines} lines, ${Math.round(rect.width)}px wide` });
      }

      // Rule 1 — clipped: its own box, or any ancestor that hides overflow,
      // is narrower than the text.
      let clippedBy = '';
      for (let a: Element | null = el; a && a !== document.body; a = a.parentElement) {
        const cs = getComputedStyle(a);
        if (cs.overflowX === 'visible') continue;
        // Content past a scrolling container's edge is one scroll away, not
        // cut off; a marked viewport (pannable canvas) is the same idea.
        if (cs.overflowX === 'auto' || cs.overflowX === 'scroll') break;
        if (a.hasAttribute('data-layout-viewport')) break;
        const ar = a.getBoundingClientRect();
        if (rect.left < ar.left - 1 || rect.right > ar.right + 1) {
          clippedBy = `${a.tagName.toLowerCase()}.${String(a.className).split(' ').slice(0, 4).join('.')} is ${Math.round(ar.width)}px, text needs ${Math.round(rect.width)}px`;
          break;
        }
      }
      if (clippedBy) out.push({ rule: 'clipped', text, detail: clippedBy });

      // For rule 3, only the part of the label that can actually be seen:
      // cut by every ancestor that doesn't show overflow (scroll areas, the
      // graph camera). A node off camera can't collide with the week header.
      let vis = { l: rect.left, t: rect.top, r: rect.right, b: rect.bottom };
      for (let a: Element | null = el.parentElement; a && a !== document.body; a = a.parentElement) {
        const cs = getComputedStyle(a);
        if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
        const ar = a.getBoundingClientRect();
        vis = { l: Math.max(vis.l, ar.left), t: Math.max(vis.t, ar.top), r: Math.min(vis.r, ar.right), b: Math.min(vis.b, ar.bottom) };
      }
      // A card scrolled up under the pinned week bar is hidden by it, the same
      // as one scrolled past the edge; the bar's own labels sit on top.
      const bar = el.closest('.sticky') ? null : el.closest('[data-layout-viewport]')?.querySelector('[data-layout-bar]');
      if (bar) vis.t = Math.max(vis.t, bar.getBoundingClientRect().bottom);
      if (vis.r - vis.l > 1 && vis.b - vis.t > 1) {
        labels.push({ text, rect: new DOMRect(vis.l, vis.t, vis.r - vis.l, vis.b - vis.t), el });
      } else {
        labels.push({ text, rect: new DOMRect(0, 0, 0, 0), el }); // measured, but out of sight
      }
    }

    // Rule 3 — overlap between two labels (not one nested in the other).
    for (let i = 0; i < labels.length; i++) {
      for (let j = i + 1; j < labels.length; j++) {
        const a = labels[i]!;
        const b = labels[j]!;
        if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
        const w = Math.min(a.rect.right, b.rect.right) - Math.max(a.rect.left, b.rect.left);
        const h = Math.min(a.rect.bottom, b.rect.bottom) - Math.max(a.rect.top, b.rect.top);
        if (w > 2 && h > 2) {
          out.push({ rule: 'overlap', text: `${a.text} ⨯ ${b.text}`, detail: `${Math.round(w)}×${Math.round(h)}px` });
        }
      }
    }
    return { violations: out as Violation[], labels: labels.map((l) => l.text) };
  });
}

function report(vs: Violation[]): string {
  return vs.map((v) => `  [${v.rule}] "${v.text}" — ${v.detail}`).join('\n');
}

// ---------------------------------------------------------------------------
async function expectReadable(page: Page, view: ViewKey) {
  const { violations, labels } = await measure(page);
  // `LAYOUT_DEBUG=1 npm run test:layout` prints what was measured.
  if (process.env.LAYOUT_DEBUG) console.log(`[measured ${view}] ${labels.join(' | ')}`);
  // Guard against a vacuous pass (a panel that never rendered measures
  // nothing and "passes"): the labels this view exists to show must have
  // actually been found and measured.
  expect(
    labels.some((l) => MUST_MEASURE[view].test(l)),
    `no label matching ${MUST_MEASURE[view]} was measured; saw: ${labels.slice(0, 40).join(' | ')}`,
  ).toBe(true);
  expect(violations, `\n${report(violations)}\n`).toEqual([]);
}

for (const view of VIEWS) {
  for (const lang of LANGS) {
    // Every window size in the default font; every font at the narrow size
    // (the tightest) — the full cross product would triple the run for
    // combinations that add nothing.
    const cases = [
      ...SIZES.map((size) => ({ size, typo: DEFAULT_TYPO })),
      ...TYPOS.filter((t) => t !== DEFAULT_TYPO).map((typo) => ({ size: SIZES[0]!, typo })),
    ];
    for (const { size, typo } of cases) {
      const typoName = typo === DEFAULT_TYPO ? '' : ` · ${typo.typeface} ${typo.fontSize}`;
      test(`${view} · ${lang} · ${size.name} ${size.width}px${typoName}: time labels read whole`, async ({ page }) => {
        await page.setViewportSize({ width: size.width, height: size.height });
        await openView(page, view, lang, typo);
        await expectReadable(page, view);
      });
    }
  }
}

// The graph's week header only got into trouble when zoomed out (2026-11-10).
for (const lang of LANGS) {
  test(`graph · ${lang} · zoomed out: week labels never overlap or wrap`, async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 1000 });
    await openView(page, 'graph', lang);
    // A synthetic ctrl+wheel inside the page — the user's real mouse is never touched.
    for (let i = 0; i < 6; i++) {
      await page.evaluate(() => {
        const main = document.querySelector('main')!.getBoundingClientRect();
        const x = main.left + main.width / 2;
        const y = main.top + main.height / 2;
        document
          .elementFromPoint(x, y)!
          .dispatchEvent(
            new WheelEvent('wheel', { deltaY: 400, ctrlKey: true, clientX: x, clientY: y, bubbles: true, cancelable: true }),
          );
      });
      await page.waitForTimeout(150);
    }
    await page.waitForTimeout(800);
    await expectReadable(page, 'graph');
  });
}
