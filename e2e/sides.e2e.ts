import { expect, test } from '@playwright/test';
import { misfits } from './fit';
import { misaligned } from './align';
import { open, READY } from './fakeClaude';

/** What the assistant's side shows and what the settings do (docs/ai-agent.md 4.5, docs/ai-runtime.md 1). */
for (const lang of ['zh', 'en'] as const)
  test(`only the chosen way of running is set up, and its use is counted there (${lang})`, async ({ page }) => {
    await page.setViewportSize({ width: 1200, height: 1000 });
    await open(page, READY, lang);
    await page.evaluate(async () => {
      const { openSettings } = await import(/* @vite-ignore */ '/src/lib/openSettings.ts' as string);
      openSettings('ai');
    });
    const ai = page.locator('[data-ai-section]');
    await expect(ai).toBeVisible();
    await expect(ai.locator('[data-api-providers]')).toHaveCount(0);
    await expect(ai.locator('[data-token-usage]')).toHaveCount(1);
    await page.screenshot({ path: `.cache/playwright/settings-ai-${lang}.png` });
    expect(await misfits(page)).toEqual([]);
    await ai.getByRole('radio', { name: 'API' }).click();
    await expect(ai.locator('[data-api-providers]')).toHaveCount(1);
    await ai.getByRole('radio', { name: 'Claude Code' }).click();
    await expect(ai.locator('[data-api-providers]')).toHaveCount(0);
  });

test('a file of another program is linked by hand, read as it is, and let go', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 1000 });
  await open(page, READY, 'en');
  await page.evaluate(() => {
    const w = window as any;
    const was = w.__TAURI_INTERNALS__.invoke;
    w.__TAURI_INTERNALS__.invoke = async (cmd: string, a: any) => {
      if (cmd === 'library_browse') return { path: 'D:\\Docs', parent: null, library: false, empty: false, folders: [], files: [{ name: 'work-history.md', path: 'D:\\Docs\\work-history.md' }] };
      if (cmd === 'linked_read') return { text: 'Baker, 2019 to 2024' };
      return was(cmd, a);
    };
  });
  await page.locator('[data-chat-toggle], [data-view=agent]').first().click();
  await page.locator('[data-assistant-tab=you]').click();
  const linked = page.locator('[data-linked]');
  await linked.scrollIntoViewIfNeeded();
  await linked.getByRole('button').last().click();
  await page.getByText('work-history.md').click();
  await page.screenshot({ path: '.cache/playwright/linked-pick.png' });
  await page.getByRole('button', { name: 'Link a file' }).last().click();
  await expect(linked.locator('li')).toContainText('work-history.md');
  expect(await page.evaluate(async () => (await import(/* @vite-ignore */ '/src/lib/agent/linked.ts' as string)).readLinkedByName('work-history'))).toContain('Baker, 2019 to 2024');
  await page.screenshot({ path: '.cache/playwright/linked.png' });
  expect(await misfits(page)).toEqual([]);
  expect(await misaligned(page)).toEqual([]);
  await linked.locator('li').getByRole('button').click();
  await expect(linked.locator('li')).toHaveCount(0);
});
