// The buttons the page draws reach the real window: minimise, then close.
import { chromium } from '@playwright/test';
const [port, what] = process.argv.slice(2);
const b = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
const p = b.contexts()[0].pages()[0];
await p.locator('[data-window-controls] button').nth(what === 'minimise' ? 0 : 2).evaluate((e) => e.click());
process.exit(0);
