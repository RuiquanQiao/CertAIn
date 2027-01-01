/** The contents of the one conversation: beside it where there is room, behind
 *  a button where there is not, and every line leads to where it was said. */
import { expect, test, type Page } from '@playwright/test';
import { misfits } from './fit';
import { open, READY, toAgent } from './fakeClaude';

const shot = (page: Page, name: string) => page.screenshot({ path: `.cache/playwright/outline-${name}.png` });
const TITLES = {
  zh: ['秋季陶器展', '面包店改上半天', '产品照片的拍法与灯光布置', '陶艺课招生'],
  en: ['Autumn pottery exhibition', 'Half days at the bakery', 'Photographing the pieces at home with daylight only', 'Filling the pottery class'],
};
const POINTS = { zh: ['场地定在社区活动中心，九月第二周免费使用三天', '先定二十件'], en: ['The community centre gives three days in September for free', 'Twenty pieces to begin with'] };
/** Sixty messages over ten days; every fifth one is in the contents. */
async function seed(page: Page, lang: 'zh' | 'en', every = 5) {
  await page.addInitScript((language) => void (localStorage.getItem('certain.appPrefs.v1') ?? localStorage.setItem('certain.appPrefs.v1', JSON.stringify({ onboarded: true, language, theme: 'dark', modules: { views: ['today', 'agent'] }, autoFill: false }))), lang);
  await open(page, READY, lang);
  const at = await page.evaluate(async ({ titles, points, every }) => {
    const { store } = await import(/* @vite-ignore */ '/src/db/index.ts' as string);
    const now = new Date();
    const t0 = now.getTime() - 10 * 86_400_000;
    const messages = Array.from({ length: 60 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `${i} ${'对话内容 words '.repeat(12)}`, at: t0 + i * 4 * 3_600_000 }));
    const key = (ms: number) => `certain.talk.v1:${new Date(ms).getFullYear()}-${String(new Date(ms).getMonth() + 1).padStart(2, '0')}`;
    for (const k of new Set(messages.map((m) => key(m.at)))) await store.setKV(k, messages.filter((m) => key(m.at) === k));
    await store.setKV('certain.talkState.v1', { summary: '', summarized: 0, seenAt: Date.now() });
    const marks = messages.filter((_, i) => i % every === 0);
    await store.setKV('certain.topics.v1', { v: 3, readTo: Date.now(), topics: titles.map((title, n) => ({ id: `t${n}`, title, points: marks.filter((_, i) => i % titles.length === n).map((m, i) => ({ at: m.at, text: points[i % 2] })) })) });
    return marks.map((m) => m.at);
  }, { titles: TITLES[lang], points: POINTS[lang], every });
  await page.reload();
  await toAgent(page, /AI|Assistant/);
  return at;
}
const beside = (page: Page) => page.locator('[data-outline-beside]');
const inView = (page: Page, at: number) =>
  page.locator(`[data-chat] [data-at="${at}"]`).evaluate((e) => {
    const [r, b] = [e.getBoundingClientRect(), document.querySelector('[data-chat]')!.getBoundingClientRect()];
    return r.top >= b.top && r.top < b.bottom - 100;
  });

for (const lang of ['zh', 'en'] as const)
  test(`beside the conversation, and never over it (${lang})`, async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    const at = await seed(page, lang);
    await expect(beside(page)).toBeVisible();
    for (const width of [1600, 1280, 1100, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(150);
      await shot(page, `${lang}-${width}`);
      if (await beside(page).count()) {
        const gap = await page.evaluate(() => {
          const c = document.querySelector('[data-outline-beside]')!.getBoundingClientRect();
          const root = document.querySelector('[data-chat]')!.getBoundingClientRect();
          const text = Math.min(...[...document.querySelectorAll('[data-chat] [data-at]')].map((e) => e.getBoundingClientRect().left));
          return [text - c.right, c.left - root.left];
        });
        expect(Math.min(...gap), `${width}`).toBeGreaterThanOrEqual(0);
      }
      expect(await misfits(page), `${width}`).toEqual([]);
    }
    await page.setViewportSize({ width: 1600, height: 900 });
    // The end is being read, so the last point is marked; an old one is gone to, past what was loaded.
    await expect(page.locator('[data-outline] [aria-current]')).toHaveAttribute('data-point', String(at.at(-1)));
    for (const x of [at[0]!, at[6]!]) {
      await page.locator(`[data-point="${x}"]`).click();
      await expect.poll(() => inView(page, x)).toBe(true);
      await expect(page.locator('[data-outline] [aria-current]')).toHaveAttribute('data-point', String(x));
    }
    await shot(page, `${lang}-old`);
  });

const marked = (page: Page) => page.evaluate(() => [...((CSS as any).highlights.get('chat-passage') ?? [])].map(String).join('|'));
test('an entry marks the very words it stands for, for as long as it is selected; what a matter turned into is said', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  const at = await seed(page, 'zh');
  await page.evaluate(async (at) => {
    const { store } = await import(/* @vite-ignore */ '/src/db/index.ts' as string);
    const d = new Date(at);
    const key = `certain.talk.v1:${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const list = await store.getKV(key);
    const long = '这一段与目录无关，只是说明当时的情形。'.repeat(30);
    await store.setKV(key, list.map((m: any) => (m.at === at ? { ...m, content: `${long}\n\n想在咖啡馆找一份兼职，每周三天。\n\n${long}\n\n兼职不找了，改为招收陶艺学员。` } : m)));
    await store.setKV('certain.topics.v1', { v: 3, readTo: Date.now(), topics: [
      { id: 'job', title: '咖啡馆兼职', over: { at, by: 'class', why: '改为招收学员' }, points: [{ at, text: '每周三天', said: '想在咖啡馆找一份兼职，每周三天' }] },
      { id: 'class', title: '陶艺课招生', points: [{ at, text: '取代兼职', said: '兼职不找了，改为招收陶艺学员' }, { at, text: '原文已改动', said: '对不上的原话' }] },
    ] });
  }, at[6]!);
  await page.reload();
  await toAgent(page, /AI/);
  const entry = (text: string) => beside(page).locator('[data-point]').filter({ hasText: text });
  const seen = () => page.evaluate(() => {
    const r = [...(CSS as any).highlights.get('chat-passage')][0].getBoundingClientRect();
    const b = document.querySelector('[data-chat]')!.getBoundingClientRect();
    return r.top > b.top && r.bottom < b.bottom;
  });
  await entry('每周三天').click();
  await expect.poll(() => marked(page)).toBe('想在咖啡馆找一份兼职，每周三天');
  expect(await seen()).toBe(true);
  await expect(beside(page).locator('[data-picked]')).toHaveCount(1);
  await shot(page, 'passage');
  // Another part of the same message: those words, and that entry alone.
  await entry('取代兼职').click();
  await expect.poll(() => marked(page)).toBe('兼职不找了，改为招收陶艺学员');
  expect(await seen()).toBe(true);
  await expect(beside(page).locator('[aria-current]')).toHaveCount(1);
  await page.waitForTimeout(2600);
  expect(await marked(page)).not.toBe('');
  // The words are not to be found: the message as a whole.
  await entry('原文已改动').click();
  await expect(page.locator('[data-chat] .chat-meant')).toHaveCount(1);
  expect(await marked(page)).toBe('');
  await page.keyboard.press('Escape');
  await expect(page.locator('.chat-meant')).toHaveCount(0);
  await expect(beside(page).locator('[data-picked]')).toHaveCount(0);
  await beside(page).locator('[data-instead=class]').click();
  await expect(beside(page).locator('[data-picked]')).toContainText('原文已改动');
  expect(await misfits(page)).toEqual([]);
});

test('quoted words are found across the layout they were given, and only where they are', async ({ page }) => {
  await open(page, READY, 'zh');
  const found = await page.evaluate(async () => {
    const { findPassage } = await import(/* @vite-ignore */ '/src/lib/passage.ts' as string);
    const box = (html: string) => Object.assign(document.createElement('div'), { innerHTML: html });
    const find = (html: string, said: string) => findPassage(box(html), said)?.toString() ?? null;
    return [
      find('<p>先说<strong>场地</strong>：定在社区活动中心。</p><ul><li>九月第二周，免费三天</li></ul>', '**场地**：定在社区活动中心。\n- 九月第二周'),
      find('Half days at the Bakery, from May', 'half days at the bakery'), find('a 𝒳 İx b', 'x b'), find('一段话', '另一段'), find('一段话', '……'),
    ];
  });
  expect(found).toEqual(['场地：定在社区活动中心。九月第二周', 'Half days at the Bakery', 'x b', null, null]);
});

test('named and taken out by the user; hidden for good', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await seed(page, 'zh');
  await page.locator('[data-topic=t1]').getByRole('button').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: '重命名' }).click();
  await shot(page, 'rename');
  await page.getByRole('textbox', { name: '重命名' }).fill('改上半天班');
  await page.keyboard.press('Enter');
  await expect(beside(page).getByRole('button', { name: '改上半天班' })).toBeVisible();
  await page.locator('[data-topic=t2]').getByRole('button').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: '从目录中移除' }).click();
  await expect(page.locator('[data-topic]')).toHaveCount(3);
  await page.locator('[data-outline-button]').click();
  await expect(beside(page)).toHaveCount(0);
  await page.waitForTimeout(600); // settings are written a moment later
  await page.reload();
  await toAgent(page, /AI/);
  await expect(page.locator('[data-outline-button]')).toBeVisible();
  await expect(beside(page)).toHaveCount(0);
  await page.locator('[data-outline-button]').click();
  await expect(beside(page).getByRole('button', { name: '改上半天班' })).toBeVisible();
});

test('where there is no room, the button opens them', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 700 });
  const at = await seed(page, 'zh');
  await expect(beside(page)).toHaveCount(0);
  await page.locator('[data-outline-button]').click();
  const dialog = page.getByRole('dialog', { name: '话题目录' });
  await expect(dialog).toBeVisible();
  await page.waitForTimeout(200);
  await shot(page, 'narrow');
  expect(await misfits(page)).toEqual([]);
  await dialog.locator(`[data-point="${at[4]}"]`).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => inView(page, at[4]!)).toBe(true);
});

test('once there are many, only the matter being read is open', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await seed(page, 'zh', 1);
  await expect(page.locator('[data-topic]')).toHaveCount(4);
  await expect(page.locator('[data-topic]:has([data-point])')).toHaveCount(1);
  await page.locator('[data-topic=t0]').getByRole('button').first().click();
  await expect(page.locator('[data-topic=t0] [aria-current]')).toBeVisible();
  await expect(page.locator('[data-topic]:has([data-point])')).toHaveCount(1);
  await shot(page, 'many');
  expect(await misfits(page)).toEqual([]);
});
