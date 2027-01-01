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

for (const [name, width, timer] of [['wide', 1280, true], ['narrow', 560, true], ['plain', 1280, false]] as const)
  test(`engagements are steps of tasks, timed like any other (${name})`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1250 });
    await prefs(page, { extras: ['preside', ...(timer ? ['timer'] : [])] });
    await open(page, READY);
    const put = (ago: number) =>
      page.evaluate(async (ago) => {
        const load = (p: string) => import(/* @vite-ignore */ p as string);
        const { store } = await load('/src/db/index.ts');
        const { planDayOf } = await load('/src/lib/today.ts');
        const day = planDayOf(Date.now(), 5);
        const at = (title: string) => async (more: object) => (await store.listTasks()).find((t: { title: string }) => t.title === title) ?? store.createTask({ title, status: 'todo', ...more });
        const goal = await at('认识海洋建模领域的同行')({});
        const site = await at('完成作品集首页')({ estimateMinutes: 180, doneWhen: '首页在手机和电脑上都能正常打开', plannedFor: [{ day, at: 1 }] });
        const talk = await at('听完三场领域访谈')({ estimateMinutes: 120, doneWhen: '每场写下一条能用上的结论' });
        const old = await at('整理数据处理脚本')({ estimateMinutes: 90 });
        if (!(await store.listTimeBlocks()).length)
          for (const [id, h, min] of [[site.id, 30, 65], [old.id, 27, 40]] as const)
await store.updateTimeBlock((await store.startTimeBlock(id)).id, { startedAt: Date.now() - h * 3_600_000, endedAt: Date.now() - h * 3_600_000 + min * 60_000 });
        const stage = { title: '认识示例研究所的知名研究员', doneWhen: '能说出八位研究员各自的代表工作与近况', minutes: 240, under: goal.id };
        await store.setKV('certain.agenda.v1', { day: day - ago * 86_400_000, items: [
          { id: 'a', kind: 'visit', title: '走访示例研究所的人员主页', question: '哪三位的工作与自己的课题最接近？', minutes: 15, url: 'https://example.org/', from: '示例研究所', stage },
          { id: 'b', kind: 'report', title: '听取一位研究员关于数据同化的近作汇报', question: '他采用的方法能否用到现有的脚本中？', minutes: 15, url: 'https://example.org/', from: '示例研究所', stage },
          { id: 'c', kind: 'inspect', title: '视察作品集首页的完成情况', question: '首页还缺哪一块，今天能否定下来？', minutes: 10, task: site.id },
          { id: 'd', kind: 'meeting', title: '听一期关于气候数据的访谈', question: '访谈中的哪个观点值得写进作品集？', minutes: 20, task: talk.id, url: 'https://example.org/', from: '示例播客' },
        ] });
        return { goal: goal.id, old: old.id };
      }, ago);
    const ids = await put(0);
    await page.reload();
    const show = () => page.locator('nav[data-views]').getByRole('button', { name: '今天', exact: true }).click();
    await show();
    // On the row of the task it belongs to; a task not on today's list comes up for it.
    await expect(page.locator('[data-today-pick]').filter({ hasText: '完成作品集首页' }).locator('[data-engagement=inspect]')).toBeVisible();
    await expect(page.locator('[data-visiting]').filter({ hasText: '听完三场领域访谈' }).locator('[data-engagement=meeting]')).toBeVisible();
    const proposed = page.locator('[data-proposed]');
    await expect(proposed).toHaveCount(1);
    await expect(proposed.locator('[data-engagement]')).toHaveCount(2);
    await shot(page, `today-${name}`);
    expect(await misfits(page)).toEqual([]);
    // Starting on it makes the task, under its goal, with the time recorded on it.
    await proposed.getByRole('button', { name: timer ? '开始' : '建立任务', exact: true }).click();
    const made = page.locator('[data-visiting]').filter({ hasText: '认识示例研究所的知名研究员' });
    await expect(made.locator('[data-engagement]')).toHaveCount(2);
    await expect(proposed).toHaveCount(0);
    const kept = await page.evaluate(async (goal) => {
      const { store } = await import(/* @vite-ignore */ '/src/db/index.ts' as string);
      const t = (await store.listTasks()).filter((x: { title: string }) => x.title === '认识示例研究所的知名研究员');
      const under = (await store.listRelations()).some((r: { fromTaskId: string; toTaskId: string }) => r.fromTaskId === goal && r.toTaskId === t[0].id);
      return { n: t.length, under, open: (await store.listTimeBlocks()).filter((b: { taskId: string; endedAt?: number }) => b.taskId === t[0].id && b.endedAt === undefined).length };
    }, ids.goal);
    expect(kept).toEqual({ n: 1, under: true, open: timer ? 1 : 0 });
    if (timer) {
      await expect(made.locator('[data-start=running]')).toBeVisible();
      await shot(page, `today-${name}-running`);
      expect(await misfits(page)).toEqual([]);
      await made.locator('[data-start=running]').click();
      await expect(page.locator('[data-start=running]')).toHaveCount(0);
      // What one was last at can be gone on with from here.
      await page.locator(`[data-recent-task="${ids.old}"] [data-start]`).click();
      await expect(page.locator(`[data-recent-task="${ids.old}"] [data-start=running]`)).toBeVisible();
    } else await expect(page.locator('[data-start], [data-recent]')).toHaveCount(0);
    await made.locator('[data-engagement=visit]').getByRole('checkbox').click();
    await expect(made.locator('[data-engagement=visit]').getByRole('checkbox')).toBeChecked();
    await made.locator('[data-engagement=report]').getByRole('button', { name: '取消此项' }).click();
    await expect(made.locator('[data-engagement]')).toHaveCount(1);
    await made.getByRole('button', { name: '告知助手结论' }).click();
    await expect(page.locator('[data-chat-composer] textarea')).toHaveValue(/走访示例研究所的人员主页/);
    // The engagements go with the day; the tasks stay.
    await put(1);
    await page.reload();
    await expect(page.locator('[data-today-state]')).toBeVisible();
    await expect(page.locator('[data-engagement]')).toHaveCount(0);
  });

test('a longer answer is laid out to be taken in at a glance', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 1000 });
  await prefs(page, {});
  await open(page, READY);
  await talk(page, [
    { role: 'user', content: '这周的事帮我理一下，顺便比较两个方案' },
    { content: '三件事已经归好：\n\n1. **作品集首页**：周三前完成，已排在今天\n2. **数据脚本**：剩约 50 分钟，接在首页之后\n3. **领域访谈**：三场，做完即止\n\n### 两个方案\n\n| 方案 | 用时 | 适合 |\n|---|---|---|\n| 静态页面 | **3 小时** | 内容不常变 |\n| 内容系统 | 2 天 | 每周更新 |\n\n建议先用静态页面，`build` 一次即可发布。' },
    { role: 'user', content: '好' },
    { content: '那就这样定。' },
  ]);
  await page.reload();
  await toAgent(page);
  const first = page.locator('[data-message=assistant]').first().locator('[data-bubble]');
  await expect(first).toHaveCount(1);
  await expect(first.locator('ol > li')).toHaveCount(3);
  await expect(first.locator('table')).toBeVisible();
  await shot(page, 'markdown');
  expect(await misfits(page)).toEqual([]);
});
