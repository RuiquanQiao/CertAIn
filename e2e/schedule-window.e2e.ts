import { expect, test, type Page } from '@playwright/test';

/**
 * Schedule view: the window starts on the first weekday (Settings → week
 * starts on, Monday by default) and the day count only grows or shrinks it to
 * the right (2026-12-06).
 *
 * Why: on the last day of a week the user widens the window so next week
 * comes into view next to this one, then drags unfinished records across.
 * Two bugs broke that the same day:
 *  1. changing the day count put today in the first column;
 *  2. after fixing (1), opening the view at any count other than 7 still put
 *     today first, and switching to 7 kept it there (Sun–Sat).
 * Each case below opens the view fresh at a given day count, because bug 2
 * only showed on open.
 *
 * The clock is pinned to a Sunday, the day the bugs were reported.
 */
const SUNDAY = new Date(2026, 11, 6, 20, 0, 0); // Sun Dec 6, 2026

async function openSchedule(page: Page, windowDays: number, dayAlign: 'week' | 'today' = 'week', at?: Date) {
  await page.setViewportSize({ width: 1600, height: 1000 });
  if (at) await page.clock.install({ time: at });
  else await page.clock.setFixedTime(SUNDAY);
  await page.addInitScript(({ windowDays, dayAlign }) => {
    if (localStorage.getItem('certain.appPrefs.v1')) return;
    localStorage.setItem(
      'certain.appPrefs.v1',
      JSON.stringify({
        onboarded: true,
        language: 'en',
        modules: { views: ['schedule', 'agent'] },
        scheduleView: { windowDays, dayAlign },
      }),
    );
  }, { windowDays, dayAlign });
  await page.goto('/');
  await page.waitForLoadState('networkidle');
}

/** The range shown in the toolbar, e.g. "Nov 30, 2026 — Dec 6". */
const range = (page: Page) => page.getByText(/^[A-Z][a-z]{2} \d{1,2}, \d{4}( — [A-Z][a-z]{2} \d{1,2})?$/);
const preset = (page: Page, n: number) => page.locator('button', { hasText: new RegExp(`^${n}$`) });
const setDays = async (page: Page, n: number) => {
  const input = page.locator('input[type="number"]').first();
  await input.fill(String(n));
  await input.press('Enter');
};

test('schedule · opened at 10 days: starts Monday, then 7 keeps Monday', async ({ page }) => {
  await openSchedule(page, 10);
  await expect(range(page)).toHaveText('Nov 30, 2026 — Dec 9');
  await preset(page, 7).click();
  await expect(range(page)).toHaveText('Nov 30, 2026 — Dec 6');
});

test('schedule · opened at 7 days: widening keeps this week and adds next week', async ({ page }) => {
  await openSchedule(page, 7);
  await expect(range(page)).toHaveText('Nov 30, 2026 — Dec 6');
  await setDays(page, 10);
  await expect(range(page)).toHaveText('Nov 30, 2026 — Dec 9');
  await setDays(page, 14);
  await expect(range(page)).toHaveText('Nov 30, 2026 — Dec 13');
});

test('schedule · too few days to reach today: today is the last column', async ({ page }) => {
  await openSchedule(page, 3);
  await expect(range(page)).toHaveText('Dec 4, 2026 — Dec 6');
  await preset(page, 1).click();
  await expect(range(page)).toHaveText('Dec 6, 2026');
  await preset(page, 7).click();
  await expect(range(page)).toHaveText('Nov 30, 2026 — Dec 6');
});

test('schedule · paged away from today: changing the count keeps the first day', async ({ page }) => {
  await openSchedule(page, 7);
  await page.getByRole('button', { name: 'Today', exact: true }).locator('xpath=following-sibling::button[1]').click();
  await expect(range(page)).toHaveText('Dec 7, 2026 — Dec 13');
  await setDays(page, 10);
  await expect(range(page)).toHaveText('Dec 7, 2026 — Dec 16');
  // "Today" brings it back to this week.
  await page.getByRole('button', { name: 'Today', exact: true }).click();
  await expect(range(page)).toHaveText('Nov 30, 2026 — Dec 9');
});

// "Today centered" (2026-12-06): the detail panel opens on the right, so
// today sits in the middle column instead of at the right edge of the week.
const alignBtn = (page: Page, name: 'Week order' | 'Today centered') =>
  // The accessible name is the tooltip, which starts with the label.
  page.getByRole('button', { name: new RegExp(`^${name}:`) });

test('schedule · today centered: today sits just left of the middle at every count', async ({ page }) => {
  await openSchedule(page, 7, 'today');
  await expect(range(page)).toHaveText('Dec 4, 2026 — Dec 10');
  await preset(page, 4).click();
  await expect(range(page)).toHaveText('Dec 5, 2026 — Dec 8');
  await preset(page, 3).click();
  await expect(range(page)).toHaveText('Dec 6, 2026 — Dec 8');
  await preset(page, 1).click();
  await expect(range(page)).toHaveText('Dec 6, 2026');
  await setDays(page, 10);
  await expect(range(page)).toHaveText('Dec 2, 2026 — Dec 11');
});

test('schedule · switching between week order and today centered', async ({ page }) => {
  await openSchedule(page, 7);
  await expect(alignBtn(page, 'Week order')).toHaveAttribute('aria-pressed', 'true');
  await alignBtn(page, 'Today centered').click();
  await expect(range(page)).toHaveText('Dec 4, 2026 — Dec 10');
  // Paged away, switching still brings today back: the toggle is about today.
  await page.getByRole('button', { name: 'Today', exact: true }).locator('xpath=following-sibling::button[1]').click();
  await expect(range(page)).toHaveText('Dec 11, 2026 — Dec 17');
  await alignBtn(page, 'Week order').click();
  await expect(range(page)).toHaveText('Nov 30, 2026 — Dec 6');
  // The choice is remembered.
  await page.reload();
  await expect(range(page)).toHaveText('Nov 30, 2026 — Dec 6');
  await expect(alignBtn(page, 'Week order')).toHaveAttribute('aria-pressed', 'true');
});

test('schedule · today centered follows today past midnight', async ({ page }) => {
  await openSchedule(page, 7, 'today', new Date(2026, 11, 6, 23, 59, 40));
  await expect(range(page)).toHaveText('Dec 4, 2026 — Dec 10');
  await page.clock.runFor(60_000);
  await expect(range(page)).toHaveText('Dec 5, 2026 — Dec 11');
});

test('schedule · today centered in a narrow window: today is just left of the middle of what is visible', async ({ page }) => {
  await openSchedule(page, 7, 'today');
  await page.setViewportSize({ width: 1100, height: 900 });
  await page.getByRole('button', { name: 'Today', exact: true }).click();
  const m = await page.evaluate(() => {
    const sc = [...document.querySelectorAll<HTMLElement>('.overflow-auto')].find((e) => e.scrollWidth > e.clientWidth)!;
    const today = [...sc.querySelectorAll<HTMLElement>('*')].find(
      (e) => e.children.length === 0 && e.textContent === 'Sun' && e.className.includes('color-accent'),
    )!;
    const s = sc.getBoundingClientRect();
    const t = today.getBoundingClientRect();
    const slotW = 132; // SLOT_COL_W, the sticky period column
    const visibleLeft = s.left + slotW;
    const visibleCols = Math.floor((s.width - slotW) / t.width);
    // Which visible column today is in (0-based), by its left edge.
    return { col: Math.round((t.left - visibleLeft) / t.width), visibleCols, scrolled: sc.scrollLeft };
  });
  expect(m.scrolled).toBeGreaterThan(0);
  expect(m.col).toBe(Math.max(0, Math.floor((m.visibleCols - 2) / 2)));
});
