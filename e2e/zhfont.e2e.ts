/** Chinese is drawn in Source Han Sans (Noto Sans SC) or its serif, in every look
 *  and typeface, whatever language the interface is in. What the browser really
 *  drew with is asked over CDP: a font list alone does not tell. */
import { expect, test } from '@playwright/test';
import { seed } from './seed';

for (const look of ['certain', 'pi', 'notion', 'linear', 'things'])
  test(`Chinese in ${look}: never the system's font`, async ({ page }) => {
    await page.addInitScript((look) => {
      if (!localStorage.getItem('certain.appPrefs.v1')) localStorage.setItem('certain.appPrefs.v1', JSON.stringify({ onboarded: true, language: 'en', look, modules: { views: ['table', 'agent'] } }));
    }, look);
    // Offline: what is installed has to do (a machine without it, CI, has no YaHei either).
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    await page.goto('/');
    await seed(page);
    await page.reload();
    await page.getByText('期末复习计划').first().waitFor();
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('DOM.enable');
    await cdp.send('CSS.enable');
    await page.evaluate(() => Promise.all([400, 500, 700].map((w) => document.fonts.load(`${w} 16px 'Zh Installed'`, '资').then((f) => f.map((x) => x.status).join(), (e) => String(e)))));
    for (const typeface of ['look', 'sans', 'serif', 'mono']) {
      await page.evaluate((f) => {
        document.documentElement.dataset.typeface = f;
        document.querySelectorAll('[data-zh]').forEach((e) => e.removeAttribute('data-zh'));
        for (const e of document.querySelectorAll('body *')) if ([...e.childNodes].some((n) => n.nodeType === 3 && /[\u4e00-\u9fff]/.test(n.textContent!))) e.setAttribute('data-zh', '');
      }, typeface);
      const { root } = await cdp.send('DOM.getDocument', { depth: 0 });
      const { nodeIds } = await cdp.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: '[data-zh]' });
      expect(nodeIds.length).toBeGreaterThan(0);
      const drawn = new Set<string>();
      for (const nodeId of nodeIds) for (const f of (await cdp.send('CSS.getPlatformFontsForNode', { nodeId })).fonts) drawn.add(f.familyName);
      expect([...drawn].filter((f) => /YaHei|SimSun|SimHei|DengXian|宋体|黑体|雅黑/i.test(f)), `${typeface}: ${[...drawn].join(', ')}`).toEqual([]);
    }
  });
