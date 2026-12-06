import { expect, test, type Page } from '@playwright/test';

/**
 * Schedule view: changing how many days are shown keeps the window's first day
 * where it is and only grows or shrinks the window to the right (2026-12-06).
 *
 * Why: on the last day of a week the user widens the window so that next week
 * comes into view next to this one, then drags unfinished records across. The
 * old code put today in the first column whenever the day count was not 7, so
 * this week vanished the moment next week appeared.
 *
 * The clock is pinned to a Sunday, so the 7-day window (weeks start on Monday
 * by default) begins six days before today and the old behaviour is visible.
 */
const SUNDAY = new Date(2026, 11, 6, 20, 0, 0); // Sun Dec 6, 2026

async function openSchedule(page: Page) {
  await page.clock.setFixedTime(SUNDAY);
  await page.addInitScript(() => {
    if (localStorage.getItem('certain.appPrefs.v1')) return;
    localStorage.setItem(
      'certain.appPrefs.v1',
      JSON.stringify({
        onboarded: true,
        language: 'en',
        modules: { views: ['schedule', 'agent'] },
        scheduleView: { windowDays: 7 },
      }),
    );
  });
  await page.goto('/');
  await page.waitForLoadState('networkidle');
}

/** The range shown in the toolbar, e.g. "Nov 30, 2026 — Dec 6". */
const range = (page: Page) => page.getByText(/^[A-Z][a-z]{2} \d{1,2}, \d{4}( — [A-Z][a-z]{2} \d{1,2})?$/);
const preset = (page: Page, n: number) => page.locator('button', { hasText: new RegExp(`^${n}$`) });

test('schedule · changing the day count keeps the first day in place', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await openSchedule(page);

  await expect(range(page)).toHaveText('Nov 30, 2026 — Dec 6');

  // Wider, through the free-form input: this week stays, next week joins it.
  const input = page.locator('input[type="number"], input[inputmode="numeric"]').first();
  await input.fill('10');
  await input.press('Enter');
  await expect(range(page)).toHaveText('Nov 30, 2026 — Dec 9');

  // Narrower, through a preset: still starts on the same day.
  await preset(page, 3).click();
  await expect(range(page)).toHaveText('Nov 30, 2026 — Dec 2');

  // Back to a week: unchanged first day.
  await preset(page, 7).click();
  await expect(range(page)).toHaveText('Nov 30, 2026 — Dec 6');

  // "Today" is the one place that re-places the window around today.
  await preset(page, 3).click();
  await page.getByRole('button', { name: 'Today', exact: true }).click();
  await expect(range(page)).toHaveText('Dec 6, 2026 — Dec 8');
});
