import { expect, it } from 'vitest';
import { namesItsTests } from '../../scripts/besideOtherWork';

it('tells a run that names its tests from the whole suite', () => {
  for (const a of [['test', 'e2e/graph.e2e.ts'], ['test', 'graph.e2e'], ['test', 'e2e/shows'], ['test', '-g', 'title'], ['test', '--last-failed'], ['test', '--list']]) expect(namesItsTests(a), a.join(' ')).toBe(true);
  for (const a of [['test'], ['test', '--workers=2'], ['test', '--config', 'playwright.perf.config.ts']]) expect(namesItsTests(a), a.join(' ')).toBe(false);
});
