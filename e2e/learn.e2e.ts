/** What the assistant knows of the user follows what they say (lib/agent/learn.ts):
 *  read again once the conversation has come to rest, shown with the words it
 *  rests on, and taken back with one click. */
import { expect, test, type Page } from '@playwright/test';
import { misfits } from './fit';
import { open, READY } from './fakeClaude';

const MEM = '## 志向\n- 让自己的陶器有人记住\n\n## 目标\n- 拿到面包店的长期合同';
const LONG = '打算在春季市集之后开设面向初学者的小班课程并逐步减少在面包店的工作时间'.repeat(3);
const memory = (page: Page) => page.evaluate(() => localStorage.getItem('certain.agentMemory.v1'));

async function start(page: Page, lang: 'zh' | 'en') {
  await page.addInitScript(({ mem, long }) => {
    localStorage.getItem('certain.agentMemory.v1') ?? localStorage.setItem('certain.agentMemory.v1', mem);
    (window as any).script = (asked: string) => {
      const mine = asked.includes('你现在对他的认识');
      if (mine) (window as any).reviews = ((window as any).reviews ?? 0) + 1;
      return { text: mine ? JSON.stringify({ changes: [{ n: 2, text: long, section: '目标', said: '合同我不签了' }, { text: '讨厌客套', section: '脾性与相处方式', said: '说话别客气' }, { text: '他很焦虑', said: '我很焦虑' }] }) : '{"tasks":[]}' };
    };
  }, { mem: MEM, long: LONG });
  await page.addInitScript((language) => {
    localStorage.getItem('certain.appPrefs.v1') ?? localStorage.setItem('certain.appPrefs.v1', JSON.stringify({ onboarded: true, language, modules: { views: ['today', 'table', 'agent'] } }));
  }, lang);
  await open(page, READY, lang);
  await page.evaluate(async () => {
    const { store } = await import(/* @vite-ignore */ '/src/db/index.ts' as string);
    const at = Date.now() - 10 * 60_000;
    await store.setKV('certain.talkState.v1', { summary: '', summarized: 0, seenAt: at + 1 });
    const month = new Date(at);
    await store.setKV(`certain.talk.v1:${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, '0')}`, [
      { role: 'user', content: '合同我不签了，以后想教人做陶。说话别客气。', at },
      { role: 'assistant', content: '好。', at: at + 1 },
    ]);
  });
  await page.reload();
  await page.locator('nav[data-views]').waitFor();
}

for (const lang of ['zh', 'en'] as const)
  test(`said in the conversation, known from then on, and it can be taken back (${lang})`, async ({ page }) => {
    await page.setViewportSize({ width: 1200, height: 900 });
    await start(page, lang);
    await expect.poll(() => memory(page), { timeout: 60_000 }).toContain('讨厌客套');
    expect(await memory(page)).toBe(`## 志向\n- 让自己的陶器有人记住\n\n## 目标\n- ${LONG}\n\n## 脾性与相处方式\n- 讨厌客套`);
    // On the assistant's own page, by a name that says whose it is, and nowhere else.
    await expect(page.getByRole('button', { name: /^(用户画像|Profile|User profile)$/ })).toHaveCount(0);
    await page.locator('[data-view=agent], [data-chat-toggle]').first().click();
    await expect(page.locator('[data-assistant-tab=you]')).toHaveText(lang === 'zh' ? '用户画像' : 'User profile');
    await page.locator('[data-assistant-tab=you]').click();
    await expect(page.locator('[data-assistant-tab=you]')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('[data-user-profile]')).toBeVisible();
    const list = page.locator('[data-learned]');
    await expect(list.locator('li')).toHaveCount(2);
    await expect(list).toContainText('合同我不签了');
    await list.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `.cache/playwright/learn-${lang}.png` });
    expect(await misfits(page)).toEqual([]);
    await list.locator('li').filter({ hasText: '长期合同' }).getByRole('button').click();
    await expect(list.locator('li')).toHaveCount(1);
    expect(await memory(page)).toContain('- 拿到面包店的长期合同');
    // Read once: started again, the same words are not read a second time.
    await page.reload();
    await page.locator('nav[data-views]').waitFor();
    await page.waitForTimeout(3000);
    expect(await page.evaluate(() => (window as any).reviews ?? 0)).toBe(0);
    expect(await memory(page)).toContain('- 拿到面包店的长期合同');
  });
