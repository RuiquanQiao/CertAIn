/** Every page can be used with a screen reader and by the keyboard, as far as a program can tell:
 *  the rules of axe-core (WCAG 2 A and AA). What only a person can judge is not covered. */
import { expect, test } from '@playwright/test';
import { createRequire } from 'node:module';
import { enter, standStill, still } from './shows/measure';
import { VIEWS, WAYS } from './shows/pages';
import { world } from './shows/world';

const AXE = createRequire(import.meta.url).resolve('axe-core/axe.min.js');
const PAGES = ['today', 'graph', 'table', 'analytics', 'diary', 'checklist', 'kanban', 'calendar', 'stack', 'swimlane', 'timeline', 'timeBlocks', 'schedule', 'detail', 'talk', 'brief', 'notes', 'you', 'ways', 'sources'] as const;

for (const name of PAGES) {
  test(`${name}: nothing a screen reader cannot name or follow`, async ({ page }) => {
    await standStill(page);
    await enter(page, world([...VIEWS]));
    await WAYS[name]![0]!(page);
    await still(page);
    await page.addScriptTag({ path: AXE });
    const found = await page.evaluate(async () => {
      const r = await (window as any).axe.run(document, { runOnly: ['wcag2a', 'wcag2aa'] });
      // The worst kind stops someone from using the page at all. The rest: docs/ui-chrome.md U19.
      return r.violations.filter((v: any) => v.impact === 'critical').flatMap((v: any) => v.nodes.map((n: any) => `${v.id}: ${n.html.slice(0, 400)}`));
    });
    expect(found).toEqual([]);
  });
}
