/** The blueprint (docs/ai-agent.md 3.4) with a made-up user: when each goal is
 *  likely to be done, what changed with what came of it, and the brief of the
 *  day; and the tabs above it, which keep their icons at any width. */
import { expect, test, type Page } from '@playwright/test';
import type { TaskStore } from '../src/db/store';
import { misaligned } from './align';
import { misfits } from './fit';
import { open, READY } from './fakeClaude';

const DAY = 86_400_000;
const shot = (page: Page, name: string) => page.screenshot({ path: `.cache/playwright/blueprint-${name}.png` });
const at = (page: Page) => page.locator('main [data-today-view]');
const own = (page: Page) => page.locator('[data-assistant-page]');
async function brief(page: Page) {
  await page.locator('[data-chat-toggle]').click();
  await page.locator('[data-assistant-tab=brief]').click();
}
const ALL = ['today', 'checklist', 'table', 'calendar', 'kanban', 'graph', 'stack', 'swimlane', 'timeline', 'timeBlocks', 'schedule', 'diary', 'analytics', 'agent'];
const prefs = (page: Page, p: object) => page.addInitScript((p) => localStorage.getItem('certain.appPrefs.v1') || localStorage.setItem('certain.appPrefs.v1', JSON.stringify(p)), { onboarded: true, language: 'zh', theme: 'light', autoFill: false, chat: { open: false }, ...p });

/** Three goals, one of them late; two hours a day on record; yesterday the
 *  course project was still expected in time. */
async function seed(page: Page, lang: 'zh' | 'en', long = false) {
  await page.evaluate(async ({ DAY, en, long }) => {
    const load = (p: string) => import(/* @vite-ignore */ p as string);
    const { store } = (await load('/src/db/index.ts')) as { store: TaskStore };
    const now = Date.now();
    const x = (zh: string, e: string) => (en ? e : zh) + (long ? (en ? ' with a rather long name that goes on and on'.repeat(2) : '名称很长用于检查是否撑破容器'.repeat(4)) : '');
    const make = async (title: string, o: Record<string, unknown> = {}, parent?: string) => {
      const t = await store.createTask({ title, status: 'todo', auto: { at: 1, title }, ...o });
      if (parent) await store.createRelation({ fromTaskId: parent, toTaskId: t.id, type: 'contains' });
      return t.id;
    };
    const course = await make(x('课程项目：图像分类', 'Course project: image classifier'), { deadline: now + 8 * DAY });
    const old = await make(x('上学期的课程', 'Last term'), { status: 'done', completedAt: now - 40 * DAY });
    const report = await make(x('写报告', 'Write the report'), { estimateMinutes: 900 }, course);
    await make(x('训练模型', 'Train the model'), { estimateMinutes: 480 }, course);
    const site = await make(x('个人网站改版', 'Redo my website'), { deadline: now + 25 * DAY });
    await make(x('首页', 'Home page'), { estimateMinutes: 360 }, site);
    await make(x('作品页', 'Work page'), {}, site);
    await make(x('英语精读十篇', 'Read ten articles'), { estimateMinutes: 600 });
    await make(x('缴纳水电费', 'Pay the bills'), { estimateMinutes: 15 });
    await make(x('学会游泳', 'Learn to swim'));
    await make(x('整理毕业照片', 'Sort the photos'), { estimateMinutes: 180, status: 'done', completedAt: now - 2 * DAY });
    for (let d = 1; d <= 20; d++) {
      const b = await store.startTimeBlock(d % 3 ? old : course);
      await store.stopTimeBlock(b.id, b.startedAt + 1);
      await store.updateTimeBlock(b.id, { startedAt: now - d * DAY, endedAt: now - d * DAY + (d % 3 ? 160 : 60) * 60_000 });
    }
    const { publish, receive, loadSources, lookedAtNews } = await load('/src/lib/agent/sources.ts');
    const { planDayOf } = await load('/src/lib/today.ts');
    await loadSources();
    await receive(Array.from({ length: 16 }, (_, i) => ({ id: `n${i}`, title: `Example item ${i}`, url: `https://example.org/${i}`, from: 'Example Blog', at: now - i * 3_600_000, foundAt: now - 1000 })));
    const day = planDayOf(now, 0);
    const ref = (n: number, from = 'Example Blog') => ({ url: `https://example.org/${n}`, from, title: `Example item ${n}`, minutes: 6 });
    await publish({ day: day - DAY, at: now - DAY, weight: 'quiet', headline: '', overview: x('昨天没有影响目标的消息。', 'Nothing yesterday bears on the goals.'), stories: [], total: 7 });
    await lookedAtNews(now - DAY + 1);
    await publish({
      day, at: now, total: 16, weight: 'big', headline: x('小数据集只需微调最后两层，训练由三小时降至二十分钟', 'Tuning only the last two layers cuts training from three hours to twenty minutes'),
      overview: x('这一方法可直接用于正在进行的课程项目；其余与目标无关。', 'The method fits the course project under way. Nothing else bears on the goals.'),
      stories: [
        {
          size: 'lead', kind: 'method', title: x('四十个数据集的对照试验：准确率相差不到 1%', 'Across forty data sets, accuracy differs by less than 1%'), refs: [ref(0), ref(3, 'Another Blog')], task: course,
          text: [
            x('研究者在四十个小型图像数据集上比较了两种做法：微调整个网络，以及只微调最后两层。后者的准确率平均低 0.7 个百分点，训练时间却由 3 小时降至 20 分钟。', 'The authors compared two ways of adapting a network to forty small image sets: tuning all of it, and tuning only the last two layers. The second was 0.7 points less accurate on average, and took 20 minutes in place of 3 hours.'),
            x('差距只在图像风格与预训练数据相去甚远时才明显，例如医学影像。普通照片一类的数据，两种做法几乎没有区别。', 'The gap only shows when the pictures look nothing like the ones the network first learned from, such as medical scans. On ordinary photographs the two are nearly the same.'),
            x('课程项目使用的正是普通照片，按这一结果，训练可以在当天完成多次对照，而不必等上一夜。', 'The course project uses ordinary photographs, so by this result several comparisons fit into one day instead of one a night.'),
          ].join('\n\n'),
        },
        { size: 'story', kind: 'rule', title: x('报告中应写明数据的划分方式', 'Reports should state how the data was split'), text: x('一份课程指南指出，缺少划分说明是最常见的扣分原因。', 'A course guide names a missing description of the split as the most common reason for lost marks.'), refs: [ref(1)] },
        { size: 'line', title: '', topic: x('开发工具', 'Developer tools'), text: x('Node.js 26 成为长期支持版本。', 'Node.js 26 is now the long-term support release.'), refs: [ref(5), ref(6, 'Another Blog')] },
      ],
    });
    // Yesterday's picture, from which today differs.
    const [tasks, relations, blocks] = await Promise.all([store.listTasks(), store.listRelations(), store.listTimeBlocks()]);
    const { outlook, snapshot } = await load('/src/lib/blueprint.ts');
    const { buildTaskTreeIndex } = await load('/src/lib/taskTree.ts');
    const o = outlook({ tasks: tasks.map((t) => (t.id === report ? { ...t, estimateMinutes: 700 } : t)), index: buildTaskTreeIndex(tasks, relations), blocks, now: now - DAY, startHour: 0, dailyHours: 0, unsizedMin: 60 });
    // It has moved before: twice later, the second time by more.
    const end = o.goals.find((g: any) => g.id === course)!.end;
    const past = [[2, end - 3 * DAY, end], [9, end - 5 * DAY, end - 3 * DAY]].map(([ago, from, to]) => ({ day: day - ago! * DAY, causes: [], effects: [{ goalId: course, title: '', from, to }] }));
    await store.setKV('certain.blueprint.v1', { base: snapshot(o), now: snapshot(o), past });
  }, { DAY, en: lang === 'en', long });
}
async function start(page: Page, lang: 'zh' | 'en', more: object = {}, long = false) {
  await prefs(page, { language: lang, modules: { views: ['today', 'table', 'graph', 'agent'] }, ...more });
  await open(page, READY, lang);
  await seed(page, lang, long);
  await page.reload();
  await page.locator('[data-view=today]').click();
  await expect(at(page).locator('[data-goal]')).toHaveCount(3);
}

test('which goals will be late, what caused it, and what to read first', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 1300 });
  await start(page, 'zh');
  await expect(at(page).locator('[data-to-goals]')).toHaveText('3 个目标中，1 个预计晚于期限完成');
  await expect(at(page).locator('[data-late]')).toHaveCount(1);
  await expect(at(page).locator('[data-unknown]')).toContainText('学会游泳');
  await expect(at(page).locator('[data-today-week]')).toContainText('整理毕业照片');
  // The record of changes is brought up to date by the first round.
  const change = at(page).locator('[data-change-day]');
  await expect(change).toHaveCount(3, { timeout: 30_000 });
  // Every place its end has stood at is drawn, and where that leaves it is written.
  await expect(at(page).locator('[data-drift]')).toHaveCount(3);
  await expect(at(page).locator('[data-goal]').first().locator('[data-drift]')).toHaveText(/^较 .+ 推迟 \d+ 天$/);
  await expect(at(page).locator('[data-goal]').first().locator('[data-was]')).toHaveCount(3);
  await expect(change.first()).toContainText('「写报告」的预估由 11 小时 40 分钟 改为 15 小时');
  await expect(change.first().locator('[data-effect]').first()).toContainText('课程项目：图像分类');
  await expect(change.first()).toContainText('晚于期限');
  // A plan that moves is not a message.
  await expect(page.locator('[data-message]')).toHaveCount(0);
  await shot(page, 'zh');
  await page.locator('[data-to-goals]').click();
  await page.waitForTimeout(700);
  await shot(page, 'zh-goals');
  expect(await misfits(page)).toEqual([]);
  expect(await misaligned(page)).toEqual([]);
  // The brief of the day before, and back.
  await brief(page);
  await own(page).getByRole('button', { name: '前一份' }).click();
  await expect(own(page).locator('[data-overview]')).toHaveText('昨天没有影响目标的消息。');
  await own(page).getByRole('button', { name: '后一份' }).click();
  await expect(own(page).locator('[data-story]')).toHaveCount(2);
  // What sort of thing it is stands before every title; one that says nothing of it goes by its source.
  await expect(own(page).locator('[data-headline] [data-kind=method], [data-story=lead] [data-kind=method]')).toHaveCount(2);
  await expect(own(page).locator('[data-story=story] [data-kind=rule]')).toBeVisible();
  await expect(own(page).locator('[data-know] [data-kind=news]')).toBeVisible();
  await expect(own(page).locator('[data-brief] img')).toHaveCount(0);
  await expect(own(page).locator('[data-story=lead] p')).toHaveCount(3);
  // Less of a kind: on record with the sources, where it is taken back.
  await own(page).locator('[data-less]').click();
  await own(page).locator('[data-assistant-tab=sources]').click();
  await expect(own(page).locator('[data-less-list]')).toContainText('开发工具');
  await own(page).getByRole('button', { name: '恢复显示' }).click();
  await expect(own(page).locator('[data-less-list]')).toHaveCount(0);
  // A goal leads to its task; one without an estimate, to the conversation.
  await page.locator('[data-view=today]').click();
  await at(page).getByRole('button', { name: '与助手一同理清' }).click();
  await expect(page.locator('[data-chat-composer]')).toContainText('学会游泳');
});

for (const [lang, look, theme] of [['zh', 'notion', 'dark'], ['en', 'notion', 'light'], ['en', 'classic', 'dark']] as const)
  test(`fits at any width, also with long names (${lang}, ${look}, ${theme})`, async ({ page }) => {
    await start(page, lang, { look, theme }, look === 'classic');
    for (const width of [1400, 1000, 760, 560]) {
      await page.setViewportSize({ width, height: 1200 });
      await page.waitForTimeout(250);
      await shot(page, `${lang}-${look}-${theme}-${width}`);
      expect(await misfits(page), `${width}`).toEqual([]);
      expect(await misaligned(page), `${width}`).toEqual([]);
    }
    await brief(page);
    for (const width of [1400, 1000, 760, 560]) {
      await page.setViewportSize({ width, height: 1200 });
      await page.waitForTimeout(250);
      await shot(page, `brief-${lang}-${look}-${theme}-${width}`);
      expect(await misfits(page), `brief ${width}`).toEqual([]);
    }
  });

test('a brief left unread gives way to one of today; topics let go are listed with a way back', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 1100 });
  await start(page, 'zh');
  await brief(page);
  await expect(own(page).locator('[data-headline]')).toBeVisible();
  // Each one counts as seen once it has been on the screen.
  await expect.poll(() => page.evaluate(async () => {
    const { store } = await import(/* @vite-ignore */ '/src/db/index.ts' as string);
    return JSON.stringify(await store.getKV('certain.sources.v1')).split('seenAt').length > 3;
  }), { timeout: 15_000 }).toBe(true);
  await page.evaluate(async () => {
    const load = (p: string) => import(/* @vite-ignore */ p as string);
    const { publish } = await load('/src/lib/agent/sources.ts');
    const { letGo, tryTopics } = await load('/src/lib/agent/self.ts');
    const { planDayOf } = await load('/src/lib/today.ts');
    // Tomorrow and the day after, neither looked at.
    (document as any).hasFocus = () => false;
    for (const n of [1, 2]) await publish({ day: planDayOf(Date.now(), 0) + n * 86_400_000, at: Date.now() + n * 1000, weight: 'usual', headline: `第 ${n} 份`, overview: '内容', stories: [{ size: 'story', title: '要点', text: '内容', refs: [{ url: 'https://example.org/9', from: 'Example Blog' }] }], total: 1 });
    await tryTopics({ fresh: [{ topic: '共用协议', what: '多家产品以此互通' }], checked: [], stands: [] }, Date.now() - 40 * 86_400_000);
    await tryTopics({ fresh: [{ topic: '蜂群框架二代', what: '发布一周，讨论很多' }], checked: [], stands: [{ topic: '共用协议', what: '已是同类产品共用的基础' }] }, Date.now());
    await letGo([{ topic: '蜂群框架', why: '周下载量较峰值下降九成，多数团队已改用厂商自带的工具。', back: '成为多数同类产品共用的基础设施。', at: Date.now() }]);
  });
  await expect(own(page).locator('[data-headline]')).toHaveText('第 2 份');
  // Not a row of them: the one before is the last that was looked at.
  await own(page).getByRole('button', { name: '前一份' }).click();
  await expect(own(page).locator('[data-headline]')).toContainText('小数据集只需微调最后两层');
  // What time has settled stands apart from the news; the rest is only watched.
  await expect(own(page).locator('[data-stood] li')).toHaveCount(1);
  await expect(own(page).locator('[data-stood]')).toContainText('已是同类产品共用的基础');
  await own(page).locator('[data-assistant-tab=notes]').click();
  await expect(own(page).locator('[data-trials]')).toContainText('蜂群框架二代');
  await expect(own(page).locator('[data-passed]')).toContainText('成为多数同类产品共用的基础设施');
  await shot(page, 'passed');
  expect(await misfits(page)).toEqual([]);
  expect(await misaligned(page)).toEqual([]);
  await own(page).getByRole('button', { name: '恢复关注' }).click();
  await expect(own(page).locator('[data-passed]')).toHaveCount(0);
});

test('every tab keeps its icon and name; more than fit are scrolled, by the wheel too', async ({ page }) => {
  await prefs(page, { modules: { views: ALL } });
  await open(page, READY);
  await page.locator('[data-view=diary]').click();
  const bar = page.locator('nav[data-views]');
  for (const width of [1600, 1100, 800, 560]) {
    await page.setViewportSize({ width, height: 800 });
    await page.waitForTimeout(250);
    const bare = await bar.locator('[data-view]').evaluateAll((l) => l.filter((b) => !b.querySelector('svg')?.getBoundingClientRect().width || !(b as HTMLElement).innerText.trim()).map((b) => b.getAttribute('data-view')));
    expect(bare, `${width}`).toEqual([]);
    // The open one is seen whole, clear of the fading ends.
    expect(await bar.evaluate((n) => {
      const [b, o] = [n.getBoundingClientRect(), n.querySelector('[data-on]')!.getBoundingClientRect()];
      const cut = (n as HTMLElement).dataset.cut ?? '';
      return o.left >= b.left + (cut.includes('left') ? 30 : -1) && o.right <= b.right - (cut.includes('right') ? 30 : -1);
    }), `${width}`).toBe(true);
    await shot(page, `bar-${width}`);
  }
  await expect(page.locator('[data-add-feature]')).toBeVisible();
  await bar.hover();
  for (let i = 0; i < 12; i++) await page.mouse.wheel(0, -200);
  await expect(bar).toHaveAttribute('data-cut', 'right');
  for (let i = 0; i < 12; i++) await page.mouse.wheel(0, 200);
  await expect(bar).toHaveAttribute('data-cut', 'left');
  await bar.locator('[data-view]').last().click();
  await expect(bar.locator('[data-view]').last()).toHaveAttribute('data-on', 'true');
});
