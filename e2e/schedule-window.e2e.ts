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

async function openSchedule(page: Page, windowDays: number) {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.clock.setFixedTime(SUNDAY);
  await page.addInitScript((windowDays) => {
    if (localStorage.getItem('certain.appPrefs.v1')) return;
    localStorage.setItem(
      'certain.appPrefs.v1',
      JSON.stringify({
        onboarded: true,
        language: 'en',
        modules: { views: ['schedule', 'agent'] },
        scheduleView: { windowDays },
      }),
    );
  }, windowDays);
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
