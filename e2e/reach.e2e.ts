/** What the assistant may do by itself, how it puts it on the graph, and what it
 *  keeps for the user: the lineage of a field and the day's engagements. */
import { expect, test, type Page } from '@playwright/test';
import { misfits } from './fit';
import { open, READY, toAgent } from './fakeClaude';

const shot = (page: Page, name: string) => page.screenshot({ path: `.cache/playwright/reach-${name}.png` });
const prefs = (page: Page, more: object) =>
  page.addInitScript((more) => void (localStorage.getItem('certain.appPrefs.v1') ?? localStorage.setItem('certain.appPrefs.v1', JSON.stringify({ onboarded: true, language: 'zh', theme: 'dark', modules: { views: ['today', 'table', 'graph', 'agent'] }, autoFill: false, ...more }))), more);
/** One month of the conversation, as it is kept. */
const talk = (page: Page, messages: object[]) =>
  page.evaluate(async (messages) => {
    const { store } = await import(/* @vite-ignore */ '/src/db/index.ts' as string);
    const now = new Date();
    await store.setKV('certain.talkState.v1', { summary: '', summarized: 0, seenAt: Date.now() });
    await store.setKV(`certain.talk.v1:${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`, messages.map((m, i) => ({ role: 'assistant', content: '', at: Date.now() - 60_000 + i, ...m })));
  }, messages);
const make = (tempId: string, title: string, parentRef?: string) => ({ kind: 'createTask', tempId, title, estimateMinutes: 120, ...(parentRef ? { parentRef } : {}) });

for (const [lang, size] of [['zh', 'm'], ['en', 'l']] as const)
  test(`a proposal on the graph is written out on one line (${lang}, ${size})`, async ({ page }) => {
    await page.setViewportSize({ width: 1500, height: 900 });
    await prefs(page, { language: lang, fontSize: size === 'l' ? 'large' : 'medium' });
    await open(page, READY, lang);
    const titles = lang === 'zh' ? ['赶上第一周的进度', '补完落下的三次习题', '交掉操作系统的第二份报告'] : ['Catch up with week one', 'Finish the three late problem sheets', 'Hand in the second systems report'];
    await talk(page, [{ ops: [make('g', lang === 'zh' ? '通过操作系统课程' : 'Pass the operating systems course'), ...titles.map((x, i) => make(`t${i}`, x, 'g'))], opsStatus: null }]);
    await page.evaluate(async () => {
      const { store } = await import(/* @vite-ignore */ '/src/db/index.ts' as string);
      await store.createTask({ title: '寄出包裹', status: 'todo' });
    });
    await page.reload();
    await page.locator('nav[data-views]').getByRole('button', { name: lang === 'zh' ? '关系图' : 'Graph', exact: true }).click();
    for (const title of titles) {
      const word = page.getByText(title, { exact: true }).first();
      await expect(word).toBeVisible();
      const lines = await word.evaluate((e) => {
        const r = document.createRange();
        r.selectNodeContents(e);
        return new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size;
      });
      expect(lines, title).toBe(1);
    }
    await shot(page, `ghosts-${lang}`);
    expect(await page.evaluate(() => {
      const g = [...document.querySelectorAll('[data-graph-node]')].map((e) => e.getBoundingClientRect()).filter((r) => r.width);
      return g.length;
    })).toBeGreaterThan(3);
  });

test('what may go ahead by itself is the user\'s to choose, and seen where it is chosen', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 850 });
  await prefs(page, {});
  await open(page, READY);
  await talk(page, [
    ...Array.from({ length: 7 }, (_, i) => ({ ops: [make('a', `第 ${i + 1} 件`)], opsStatus: 'accepted' })),
    { content: '已列出。', ops: [make('a', '寄出作品集')], opsStatus: null },
  ]);
  await page.reload();
  await toAgent(page);
  await expect(page.locator('[data-trust-offer]')).toHaveCount(0);
  await page.getByRole('button', { name: /^采纳/ }).last().click();
  const offer = page.locator('[data-trust-offer]');
  await expect(offer).toBeVisible();
  await shot(page, 'trust');
  expect(await misfits(page)).toEqual([]);
  await offer.getByRole('button', { name: '改为自动执行' }).click();
  await expect(offer).toHaveCount(0);
  const menu = page.getByRole('button', { name: /执行权限/ });
  await menu.click();
  await expect(page.getByRole('radio', { name: /自动执行/ })).toBeChecked();
  await expect(page.locator('[data-approval-record]')).toContainText('原样同意 8 次');
  await shot(page, 'permission');
  expect(await misfits(page)).toEqual([]);
  await page.getByRole('radio', { name: /逐项审批/ }).click();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('certain.appPrefs.v1')!).approval)).toBe('ask');
});

const LONG = '一种在长时间运行的自主程序之间共享与压缩上下文的做法'.repeat(3);
const seedField = (page: Page, long: string) =>
  page.evaluate(async (long) => {
    const { store } = await import(/* @vite-ignore */ '/src/db/index.ts' as string);
    const s = (id: string, name: string, since: string, state: string, from: [string, string][], refs = ['https://example.org/a']) => ({
      id, name, since, state, what: `${name}：把任务拆给多个程序处理。`, why: '同样的效果，费用约为前者的三分之一。', from: from.map(([id, how]) => ({ id, how })), refs: refs.map((url) => ({ url, from: 'example.org' })),
    });
    await store.setKV('certain.lineage.v1', {
      dropped: [],
      fields: [
        { name: '自主程序的编排', at: Date.now(), now: '工具调用与代码执行已经立足，多程序协作仍无定论。', steps: [
          s('chain', '提示词串联', '2022-10', 'faded', []), s('react', '边想边做', '2022-11', 'stands', [['chain', 'builds']]), s('auto', '完全自主循环', '2023-04', 'faded', [['react', 'builds']]),
          s('graph', '流程图编排', '2024-01', 'faded', [['chain', 'replaces']]), s('proto', '通用工具协议', '2024-11', 'stands', [['react', 'builds'], ['graph', 'rivals']]), s('team', long, '2026-08', 'rising', [['react', 'builds'], ['auto', 'replaces']], []),
        ] },
        { name: '检索增强', at: 0, now: '', steps: [] },
      ],
    });
  }, long);

for (const [name, width, theme] of [['wide', 1300, 'dark'], ['narrow', 900, 'light']] as const)
  test(`the lineage of a field reads at a glance and opens step by step (${name})`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    await prefs(page, { theme, worldWatch: 0 });
    await open(page, READY);
    await seedField(page, LONG);
    await page.reload();
    await toAgent(page);
    await page.locator('[data-assistant-tab=brief]').click();
    const view = page.locator('[data-lineage]');
    await expect(view.locator('[data-step]')).toHaveCount(6);
    await expect(view.locator('[data-step]').first()).toHaveAttribute('data-step', 'team');
    await view.scrollIntoViewIfNeeded();
    await shot(page, `lineage-${name}`);
    await view.locator('[data-step=proto] button').first().click();
    await expect(view.locator('[data-step=proto]')).toContainText('建立在 边想边做 之上；与 流程图编排 解决同一问题');
    await view.locator('[data-step=proto]').scrollIntoViewIfNeeded();
    await shot(page, `lineage-${name}-open`);
    expect(await misfits(page)).toEqual([]);
    await view.getByRole('radio', { name: '检索增强' }).click();
    await expect(view).toContainText('正在查证并整理');
  });

test('a day to preside over: shown when wanted, gone with the day', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 1000 });
  await prefs(page, { extras: ['preside'] });
  await open(page, READY);
  const put = (day: number, long: string) =>
    page.evaluate(async ({ ago, long }) => {
      const load = (p: string) => import(/* @vite-ignore */ p as string);
      const { store } = await load('/src/db/index.ts');
      const { planDayOf } = await load('/src/lib/today.ts');
      const t = (await store.listTasks())[0] ?? (await store.createTask({ title: '完成作品集网站', status: 'doing' }));
      await store.setKV('certain.agenda.v1', { day: planDayOf(Date.now(), 5) - ago * 86_400_000, items: [
        { id: 'a', kind: 'visit', title: '走访示例公司的产品主页', question: '他们把哪一项能力放在最前面？与作品集的首页是否一致？', minutes: 15, url: 'https://example.org/', from: '示例公司' },
        { id: 'b', kind: 'inspect', title: long, question: '首页还缺哪一块，今天能否定下来？', minutes: 10, task: t.id },
      ] });
    }, { ago: day, long });
  await put(0, '视察作品集网站的首页与项目介绍页的完成情况'.repeat(2));
  await page.reload();
  await page.locator('nav[data-views]').getByRole('button', { name: '今天', exact: true }).click();
  const list = page.locator('[data-engagement]');
  await expect(list).toHaveCount(2);
  await list.first().getByRole('checkbox').click();
  await expect(list.first().getByRole('checkbox')).toBeChecked();
  await shot(page, 'engagements');
  expect(await misfits(page)).toEqual([]);
  await list.first().getByRole('button', { name: '告知助手结论' }).click();
  await expect(page.locator('[data-chat-composer] textarea')).toHaveValue(/走访示例公司的产品主页/);
  await list.nth(1).getByRole('button', { name: '取消此项' }).click();
  await expect(list).toHaveCount(1);
  await put(1, '昨天的');
  await page.reload();
  await expect(page.locator('[data-today-state]')).toBeVisible();
  await expect(page.locator('[data-engagements]')).toHaveCount(0);
});
