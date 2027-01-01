// The buttons the page draws reach the real window: minimise, then close. `throw` and `script` make something go wrong.
import { chromium } from '@playwright/test';
const [port, what] = process.argv.slice(2);
const b = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
const p = b.contexts()[0].pages()[0];
if (what === 'throw') await p.evaluate(() => void setTimeout(() => { throw new Error('made to fail'); }));
else if (what === 'script') await p.evaluate(() => void document.head.append(Object.assign(document.createElement('script'), { src: 'https://example.org/x.js' })));
else await p.locator('[data-window-controls] button').nth(what === 'minimise' ? 0 : 2).evaluate((e) => e.click());
process.exit(0);
