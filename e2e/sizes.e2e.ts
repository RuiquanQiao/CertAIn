/** Large enough to read and to hit (docs/ui-chrome.md U16): no words under 12px,
 *  no control under 24 x 24, and nothing in Analytics cut off in a narrow column. */
import { expect, test, type Page } from '@playwright/test';
import { seed } from './seed';

const VIEWS = ['today', 'checklist', 'table', 'calendar', 'kanban', 'graph', 'swimlane', 'stack', 'timeline', 'timeBlocks', 'schedule', 'diary', 'analytics'];
test.use({ trace: 'off', screenshot: 'off' });

async function start(page: Page, view: string, more: Record<string, unknown> = {}) {
  await page.addInitScript(([view, more]) => {
    localStorage.setItem('certain.appPrefs.v1', JSON.stringify({ onboarded: true, language: 'en', theme: 'light', look: 'notion', gamification: true, extras: ['timer', 'estimate', 'pace', 'journal', 'usage', 'game'], chat: { open: true, place: 'left', paged: true }, modules: { views: [view, 'agent'], extras: ['game'] } }));
    for (const [k, v] of Object.entries(more as object)) localStorage.setItem(k, JSON.stringify(v));
  }, [view, more] as const);
  await page.goto('/');
  await seed(page);
  await page.reload();
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(500);
}

const small = (page: Page) => page.evaluate(() => {
  const out = new Set<string>();
  const name = (e: Element) => `${e.tagName.toLowerCase()}.${String(e.getAttribute('class') ?? '').slice(0, 90)} "${(e.getAttribute('data-tip') ?? e.textContent ?? '').trim().slice(0, 30)}"`;
  for (const e of document.querySelectorAll('body *')) {
    const r = e.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    const c = getComputedStyle(e);
    if ([...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()) && parseFloat(c.fontSize) < 12 && !e.closest('.katex')) out.add(`${c.fontSize}: ${name(e)}`);
    if (e.tagName === 'BUTTON' && e.querySelector('svg') && !e.textContent!.trim() && !e.closest('[data-layout-viewport]')) {
      const a = getComputedStyle(e, '::after');
      const more = a.content !== 'none' && a.position === 'absolute' ? -2 * (parseFloat(a.top) || 0) : 0;
      if (Math.min(r.width, r.height) + more < 23.5) out.add(`${Math.round(r.width)}x${Math.round(r.height)}: ${name(e)}`);
    }
  }
  return [...out];
});

for (const view of VIEWS) {
  test(`${view}: words and buttons are large enough`, async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await start(page, view);
    expect(await small(page)).toEqual([]);
  });
}

test('analytics columns the user made narrow show every number, without a scrollbar', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await start(page, 'analytics', {
    'certain.analyticsBlocks.v3': [[['typeBreakdown', 0.4], ['goalBreakdown', 1], ['paceTrend', 2]].map(([kind, weight]) => ({ id: `c-${kind}`, weight, blocks: [{ id: kind, kind }] }))],
  });
  const bad = await page.evaluate(() => {
    const out: string[] = [];
    for (const e of document.querySelectorAll('.group\\/block *')) {
      const c = getComputedStyle(e);
      if ((c.overflowX === 'auto' || c.overflowX === 'scroll') && e.scrollWidth > e.clientWidth + 1) out.push(`scrolls sideways: ${e.className}`);
    }
    return out;
  });
  expect(bad).toEqual([]);
  const block = page.locator('.group\\/block').first();
  expect((await block.boundingBox())!.width).toBeGreaterThanOrEqual(239);
});
