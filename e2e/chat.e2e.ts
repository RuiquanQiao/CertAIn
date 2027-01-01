/** The assistant's page as a user meets it: writing, reading, going back,
 *  finding what was said, and nothing cut off at any width. */
import { misfits } from './fit';
import { expect, test, type Page } from '@playwright/test';
import { FIRST_REPLY, open, READY, toAgent, toFloat } from './fakeClaude';

const LONG = [
  '## 复习安排', '先做 **统计机器学习**，再做深度学习。', '',
  '```python', 'def f(x):', '    return x + 1  # ' + 'very_long_name_'.repeat(20), '```', '',
  '| 课程 | 时间 | 说明 | 负责人 | 备注 | 地点 |', '|---|---|---|---|---|---|', '| 统计机器学习 | 周一 09:00 | 第三章到第五章 | 本人 | 需要带讲义 | 图书馆二层 |', '',
  'https://example.com/' + 'a'.repeat(180), '',
  ...Array.from({ length: 14 }, (_, i) => `${i + 1}. 第 ${i + 1} 项：完成练习并记录用时。`),
].join('\n');

const input = (page: Page) => page.locator('[data-chat-input]');
async function say(page: Page, text: string) {
  await input(page).fill(text);
  await input(page).press('Enter');
}
const script = (page: Page, s: { text?: string; wait?: boolean; search?: string[] } = {}) =>
  page.evaluate((s) => {
    const w = window as any;
    w.asked = [];
    w.script = (asked: string) => (w.asked.push(asked), { text: s.text ?? `回复 ${w.asked.length}`, wait: s.wait, search: s.search });
  }, s);
const finish = (page: Page) => page.waitForFunction(() => ((window as any).finish ? ((window as any).finish(), true) : false), undefined, FIRST_REPLY);
/** A page of a PDF with one line on it. */
function pdf(line: string): Buffer {
  const text = `BT /F1 18 Tf 40 100 Td (${line}) Tj ET`;
  const parts = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>', `<< /Length ${text.length} >>\nstream\n${text}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let out = '%PDF-1.4\n';
  const at = parts.map((p, i) => { const o = out.length; out += `${i + 1} 0 obj\n${p}\nendobj\n`; return o; });
  const x = out.length;
  return Buffer.from(`${out}xref\n0 6\n0000000000 65535 f \n${at.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`, 'latin1');
}
async function start(page: Page, s?: Parameters<typeof script>[1]) {
  await open(page, READY);
  await toAgent(page, /AI/);
  await script(page, s);
}
/** Elements of the chat that stick out of it or of the window. */
const outside = (page: Page) =>
  page.evaluate(() => {
    const root = document.querySelector('[data-chat]')!;
    const box = root.getBoundingClientRect();
    const bad: string[] = [];
    if (root.scrollWidth > root.clientWidth + 1) bad.push('chat scrolls sideways');
    for (const el of root.querySelectorAll<HTMLElement>('*')) {
      const r = el.getBoundingClientRect();
      if (!r.width || el.closest('.chat-table, pre, .katex')) continue;
      if (r.right > box.right + 1 || r.left < box.left - 1) bad.push(`${el.tagName} ${el.className} ${el.textContent?.slice(0, 30)}`);
    }
    return bad;
  });

test('a long answer: everything fits, code and tables scroll inside, time is shown', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await start(page, { text: LONG, search: ['统计机器学习 复习方法'] });
  await page.screenshot({ path: '.cache/playwright/chat-empty.png' });
  await say(page, '请安排复习 ' + 'x'.repeat(160));
  await expect(page.getByRole('heading', { name: '复习安排' })).toBeVisible(FIRST_REPLY);
  // How it was done is there for whoever asks, and not in the way.
  await expect(page.getByText('统计机器学习 复习方法')).toHaveCount(0);
  await page.locator('[data-message=assistant]').hover();
  await page.locator('[data-steps]').click();
  await expect(page.getByText('统计机器学习 复习方法')).toBeVisible();
  for (const [width, height] of [[1400, 900], [900, 620], [700, 900]] as const) {
    await page.setViewportSize({ width, height });
    expect(await outside(page), `${width}`).toEqual([]);
    await page.screenshot({ path: `.cache/playwright/chat-long-${width}.png` });
  }
  for (const [k, v] of [['theme', 'light'], ['theme', 'sepia'], ['fontSize', 'lg']] as const) {
    await page.evaluate(([k, v]) => void (document.documentElement.dataset[k!] = v), [k, v]);
    await page.waitForTimeout(250); // colours fade over
    expect(await outside(page), v).toEqual([]);
    await page.screenshot({ path: `.cache/playwright/chat-long-${v}.png` });
  }
  await expect(page.locator('[data-message=assistant]').getByText(/^\d\d:\d\d$/)).toBeVisible();
  await expect(page.getByText('今天', { exact: true })).toBeVisible();
});

test('an answer comes as messages, one matter each, and not half written', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 760 });
  await start(page, { text: '报告的第三节最费时间。\n\n可以先写第二节，图表都已做好。\n\n- 图 1 放在开头\n- 图 2 放在结论前', wait: true });
  await say(page, '先写哪一节？');
  await expect(page.locator('[data-message=live] [data-typing]')).toBeVisible(FIRST_REPLY);
  await expect(page.locator('[data-chat-typing]')).toBeVisible();
  await expect(page.locator('[data-message=live] [data-bubble]')).toHaveCount(0);
  await page.screenshot({ path: '.cache/playwright/chat-typing.png' });
  const face = () => page.locator('[data-chat] [data-speaker]').last().boundingBox();
  const before = (await face())!;
  await finish(page);
  await expect(page.locator('[data-message=assistant] [data-bubble]')).toHaveCount(2);
  // Its place does not jump when the answer lands.
  expect(Math.abs((await face())!.y - before.y)).toBeLessThan(2);
  await expect(page.locator('[data-typing], [data-chat-typing]')).toHaveCount(0);
  expect(await outside(page)).toEqual([]);
  await page.screenshot({ path: '.cache/playwright/chat-bubbles.png' });
});

test('selected text can be quoted, and the model reads the quote', async ({ page }) => {
  await start(page, { text: '第一点是休息。第二点是计划。' });
  await say(page, '建议');
  const answer = page.locator('[data-message=assistant] p').first();
  await expect(answer).toHaveText('第一点是休息。第二点是计划。', FIRST_REPLY);
  await answer.selectText();
  await page.keyboard.press('Shift');
  await page.locator('[data-chat-selection]').getByText('引用').click();
  await expect(page.locator('[data-chat-composer]')).toContainText('第一点是休息。');
  await say(page, '展开说明');
  await expect.poll(() => page.evaluate(() => (window as any).asked.at(-1))).toContain('> 第一点是休息。第二点是计划。');
  await expect(page.locator('[data-message=user]').last()).toContainText('第一点是休息。');
});

test('a reply goes on while the conversation is hidden; its button says so', async ({ page }) => {
  await start(page, { text: '写完了', wait: true });
  await say(page, '开始');
  await expect(page.locator('[data-message=live]')).toBeVisible(FIRST_REPLY);
  await page.locator('[data-view=table]').click();
  await expect(page.locator('[data-chat-column]')).toHaveCount(0);
  await expect(page.locator('[data-chat-mark=running]')).toBeVisible();
  await finish(page);
  await expect(page.locator('[data-chat-news]')).toHaveText('1');
  await page.locator('[data-chat-toggle]').click();
  await expect(page.locator('[data-message=assistant]')).toContainText('写完了');
  await expect(page.locator('[data-chat-mark], [data-chat-news]')).toHaveCount(0);
});

test('messages queue behind a reply; Esc stops and hands them back', async ({ page }) => {
  await start(page, { text: '进行中', wait: true });
  await say(page, '一');
  await expect(page.locator('[data-message=live]')).toBeVisible(FIRST_REPLY);
  await say(page, '二');
  await expect(page.locator('[data-chat-queue]')).toContainText('二');
  await page.screenshot({ path: '.cache/playwright/chat-queue.png' });
  await finish(page);
  await expect(page.locator('[data-message=user]')).toHaveCount(2);
  await say(page, '三');
  await input(page).press('Escape');
  await expect(page.getByText('已停止生成')).toBeVisible();
  await expect(input(page)).toHaveValue('三');
});

test('editing an earlier message asks first, then answers from there', async ({ page }) => {
  await start(page);
  for (const [i, x] of ['一', '二'].entries()) {
    await say(page, x);
    await expect(page.locator('[data-message=assistant]')).toHaveCount(i + 1, FIRST_REPLY);
  }
  const first = page.locator('[data-message=user]').first();
  await first.hover();
  await first.getByRole('button', { name: '编辑并重新发送' }).click();
  await first.locator('textarea').fill('改');
  await first.locator('textarea').press('Enter');
  await expect(page.getByText('此后的 3 条消息将被删除')).toBeVisible();
  await page.getByRole('button', { name: '删除并重新发送' }).click();
  await expect(page.locator('[data-message=user]')).toHaveText([/^改/]);
  await expect(page.locator('[data-message=assistant]')).toHaveCount(1);
  await page.locator('[data-message=assistant]').getByRole('button', { name: '重新生成' }).click();
  await expect(page.locator('[data-message=assistant]')).toContainText('回复 4');
});

test('one conversation: those of before are joined in it, and what was said is found again', async ({ page }) => {
  await open(page, READY);
  await toAgent(page, /AI/);
  await page.evaluate(async () => {
    const { store } = (await import(/* @vite-ignore */ '/src/db/index.ts' as string)) as { store: { setKV: (k: string, v: unknown) => Promise<void> } };
    for (const { key } of await (store as any).listKV('certain.talk')) await store.setKV(key, undefined);
    const day = (n: number) => Date.now() - n * 86_400_000;
    const long = Array.from({ length: 40 }, (_, i) => [{ role: 'user', content: `第 ${i} 问`, at: day(20) + i * 1000 }, { role: 'assistant', content: `第 ${i} 答`, at: day(20) + i * 1000 + 1 }]).flat();
    await store.setKV('certain.agentChats.v1', { active: 'b', list: [{ id: 'b' }, { id: 'main' }] });
    await store.setKV('certain.agentChat.v1', [{ role: 'user', content: '准备统计学考试', at: day(30) }, { role: 'assistant', content: '先看第三章', at: day(30) + 5 }, ...long]);
    await store.setKV('certain.agentChat.v1:b', [{ role: 'user', content: '整理房间', at: day(1) }, { role: 'assistant', content: '从书桌开始', at: day(1) + 5 }]);
  });
  await page.reload();
  await toAgent(page, /AI/);
  await expect(page.locator('[data-message=user]').last()).toContainText('整理房间');
  await expect(page.locator('[data-chat] [data-speaker]').last()).toHaveAttribute('aria-label', '助手');
  await page.locator('[data-chat-search]').click();
  await page.keyboard.type('统计学');
  await expect(page.locator('[data-chat-found]')).toHaveCount(1);
  await page.screenshot({ path: '.cache/playwright/chat-search.png' });
  await page.keyboard.press('Enter');
  await expect(page.getByText('准备统计学考试')).toBeInViewport();
  await page.screenshot({ path: '.cache/playwright/chat-found.png' });
  // Cleared for good, after asking.
  await page.getByRole('button', { name: '更多' }).click();
  await page.getByRole('menuitem', { name: '清空对话' }).click();
  await page.getByRole('button', { name: '清空', exact: true }).click();
  await expect(page.locator('[data-message]')).toHaveCount(0);
  await page.reload();
  await toAgent(page, /AI/);
  await expect(page.locator('[data-chat-input]')).toBeVisible();
  await expect(page.locator('[data-message]')).toHaveCount(0);
});

test('"/" lists the commands, "@" the tasks', async ({ page }) => {
  await open(page, READY);
  await page.evaluate(async () => {
    const { store } = await import('/src/db/index.ts' as string);
    await store.createTask({ title: '写周报', status: 'todo' });
  });
  await page.reload();
  await toAgent(page, /AI/);
  await script(page);
  await input(page).pressSequentially('/全局');
  await expect(page.getByRole('option')).toHaveCount(1);
  await input(page).press('Enter');
  await expect(page.getByRole('button', { name: '取消全局估时' })).toBeVisible();
  await page.getByRole('button', { name: '取消全局估时' }).click();
  await input(page).fill('');
  await input(page).pressSequentially('看看 @周');
  await page.getByRole('option', { name: /写周报/ }).click();
  await expect(input(page)).toHaveValue('看看 @写周报 ');
  await input(page).press('Enter');
  await expect.poll(() => page.evaluate(() => (window as any).asked.at(-1)), FIRST_REPLY).toMatch(/提到的任务：「写周报」id=/);
  await page.locator('[data-message=user]').getByRole('button', { name: '@写周报' }).click();
  await expect(page.locator('textarea.note-title-input, .note-title-input').or(page.locator('aside dl')).first()).toBeVisible();
  // The task's panel stands beside the conversation, not on top of it.
  const panel = (await page.locator('aside dl').boundingBox())!;
  const composer = (await page.locator('[data-chat-composer]').boundingBox())!;
  expect(composer.x + composer.width).toBeLessThan(panel.x);
  await page.getByRole('button', { name: '快捷指令（/）' }).click();
  await expect(page.getByRole('option')).toHaveCount(14);
  await page.screenshot({ path: '.cache/playwright/chat-commands.png' });
});

test('reading further up is not interrupted by the answer', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 560 });
  await start(page, { text: LONG });
  await say(page, '一');
  await expect(page.locator('[data-message=assistant]')).toHaveCount(1, FIRST_REPLY);
  await script(page, { text: LONG, wait: true });
  await say(page, '二');
  await expect(page.locator('[data-message=live]')).toBeVisible();
  const box = page.locator('[data-chat] .overflow-y-auto').first();
  await box.hover();
  await page.mouse.wheel(0, -600);
  await expect(page.getByRole('button', { name: '回到底部' })).toBeVisible();
  const at = await box.evaluate((e) => e.scrollTop);
  await finish(page);
  await expect(page.locator('[data-message=assistant]')).toHaveCount(2);
  expect(Math.abs((await box.evaluate((e) => e.scrollTop)) - at)).toBeLessThan(3);
  await page.getByRole('button', { name: '回到底部' }).click();
  await expect.poll(() => box.evaluate((e) => e.scrollHeight - e.scrollTop - e.clientHeight)).toBeLessThan(3);
});

test('the model menu: model, effort, plan usage; and the floating window fits it all', async ({ page }) => {
  await start(page, { text: LONG });
  await say(page, '一');
  await expect(page.locator('[data-message=assistant]')).toHaveCount(1, FIRST_REPLY);
  await page.locator('[data-ai-menu=model]').click();
  await expect(page.getByText('已用 93%')).toBeVisible();
  await page.screenshot({ path: '.cache/playwright/chat-model.png' });
  // Every model with its version, the default marked rather than listed.
  const names = await page.getByRole('dialog').getByRole('radio').allTextContents();
  expect(names).toEqual(['Opus 5.6默认', 'Sonnet 5.6', 'Haiku 4.5', 'Opus 4.7', '低', '中默认', '高', '很高', '最高']);
  await page.getByRole('radio', { name: '很高' }).click();
  await page.getByRole('radio', { name: 'Sonnet 5.6' }).click();
  await expect(page.locator('[data-ai-menu=model]')).toHaveText('Sonnet 5.6很高');
  await say(page, '二');
  await expect.poll(() => page.evaluate(() => (window as any).startedWith)).toEqual({ model: 'sonnet', effort: 'xhigh', web: true });
  await toFloat(page);
  await expect(page.locator('[data-agent-dock] [data-chat]')).toBeVisible();
  expect(await outside(page)).toEqual([]);
  await page.screenshot({ path: '.cache/playwright/chat-dock.png' });
});

for (const lang of ['zh', 'en'] as const)
  test(`the model button and its menu read whole in a wide font and a narrow column · ${lang}`, async ({ page }) => {
    await page.addInitScript((language) => {
      if (!localStorage.getItem('certain.appPrefs.v1'))
        localStorage.setItem('certain.appPrefs.v1', JSON.stringify({ onboarded: true, language, typeface: 'mono', fontSize: 'lg', chat: { open: true, place: 'left', paged: true }, modules: { views: ['table', 'agent'] } }));
    }, lang);
    await open(page, READY, lang);
    const button = page.locator('[data-ai-menu=model]');
    await expect(button).toContainText('Opus 5.6');
    const cut = (sel: string) => page.locator(sel).evaluateAll((els) => els.flatMap((el) => [el, ...el.querySelectorAll<HTMLElement>('*')]).filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline').map((e) => e.textContent));
    expect(await cut('[data-ai-menu]')).toEqual([]);
    await button.click();
    await expect(page.getByRole('dialog').getByRole('radio').first()).toBeVisible();
    expect(await cut('[role=dialog] [role=radio]')).toEqual([]);
    await page.screenshot({ path: `.cache/playwright/chat-model-mono-${lang}.png` });
  });

for (const [typeface, fontSize] of [['look', 'md'], ['mono', 'lg']] as const)
  test(`the composer's bar is one line at every width · ${typeface} ${fontSize}`, async ({ page }) => {
    await page.addInitScript((p) => {
      if (!localStorage.getItem('certain.appPrefs.v1'))
        localStorage.setItem('certain.appPrefs.v1', JSON.stringify({ onboarded: true, language: 'en', look: 'notion', chat: { open: true, place: 'left', paged: true }, ...p, modules: { views: ['table', 'agent'] } }));
      if (p.typeface === 'mono') localStorage.setItem('certain.ai.claudeModel', 'sonnet'); // a longer name
    }, { typeface, fontSize });
    await open(page, READY, 'en');
    const model = typeface === 'mono' ? 'Sonnet 5.6' : 'Opus 5.6';
    await expect(page.locator('[data-ai-menu=model]')).toContainText(model);
    const column = page.locator('[data-chat-column]');
    const seen: string[] = [];
    for (const width of [320, 340, 360, 380, 420, 480, 560]) {
      await column.evaluate((el, w) => { el.style.width = `${w}px`; }, width);
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const got = await column.evaluate((el) => {
        const bar = el.querySelector('textarea')!.parentElement!.querySelector<HTMLElement>('[data-composer-bar]') ?? el.querySelector('[data-ai-menu]')!.parentElement!;
        const mids = [...el.querySelector('textarea')!.parentElement!.querySelectorAll('button')].map((b) => b.getBoundingClientRect()).filter((r) => r.width).map((r) => Math.round(r.top + r.height / 2));
        const name = bar.querySelector<HTMLElement>('[data-ai-menu=model] .truncate')!;
        return { lines: Math.max(...mids) - Math.min(...mids), cut: name.scrollWidth > name.clientWidth, over: bar.scrollWidth > bar.clientWidth, text: [...bar.querySelectorAll<HTMLElement>('[data-ai-menu]')].map((b) => b.innerText.replace(/\s+/g, ' ')).join(' | ') };
      });
      expect(got, `${width}px ${JSON.stringify(got)}`).toMatchObject({ lines: 0, cut: false, over: false });
      seen.push(`${width}: ${got.text}`);
      expect(await page.locator('[data-ai-menu=run] svg').first().boundingBox()).toMatchObject({ width: 16, height: 16 });
      if (width === (typeface === 'mono' ? 320 : 380)) await page.screenshot({ path: `.cache/playwright/bar-${typeface}.png` });
    }
    if (process.env.LAYOUT_DEBUG) console.log(seen.join('\n'));
    // Nothing is held back once there is room.
    expect(seen.at(-1)).toContain(`${model} Medium`);
  });

for (const lang of ['zh', 'en'] as const)
  test(`what can be asked stays in sight after the first message (${lang})`, async ({ page }) => {
    await open(page, READY, lang);
    await page.evaluate(async () => {
      const { store } = await import(/* @vite-ignore */ '/src/db/index.ts' as string);
      const at = Date.now() - 3 * 3_600_000;
      const d = new Date(at);
      await store.setKV('certain.talkState.v1', { summary: '', summarized: 0, seenAt: at + 1 });
      await store.setKV(`certain.talk.v1:${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, [
        { role: 'user', content: '你好', at }, { role: 'assistant', content: '在。', at: at + 1 },
      ]);
    });
    await page.reload();
    await toAgent(page);
    const offers = page.locator('[data-chat-offers]');
    await expect(offers.locator('[data-offer]')).toHaveCount(3);
    for (const width of [1280, 420]) {
      await page.setViewportSize({ width, height: 860 });
      await page.waitForTimeout(300);
      expect(await misfits(page)).toEqual([]);
      await page.screenshot({ path: `.cache/playwright/offers-${lang}-${width}.png` });
    }
    await page.setViewportSize({ width: 1280, height: 860 });
    await offers.locator('[data-offers-all]').click();
    const list = page.getByRole('listbox');
    await expect(list.getByRole('option')).toHaveCount(14);
    await page.waitForTimeout(200);
    await page.screenshot({ path: `.cache/playwright/offers-${lang}-all.png` });
    await list.getByRole('option').nth(1).click();
    await expect(page.locator('[data-chat-input]')).toHaveValue(lang === 'zh' ? '有件事我拿不定主意：' : 'I cannot decide on this: ');
    await expect(offers).toHaveCount(0);
    // Said just now: the exchange is going on, nothing else is offered.
    await page.locator('[data-chat-input]').press('Enter');
    await expect(page.locator('[data-message=user]')).toHaveCount(2);
    await expect(offers).toHaveCount(0);
  });

test('the words of an attached PDF reach the assistant', async ({ page }) => {
  await start(page);
  await page.locator('[data-composer-bar] input[type=file]').setInputFiles({ name: 'lease.pdf', mimeType: 'application/pdf', buffer: pdf('Rent is due on the fifth') });
  await expect(page.getByText('lease.pdf').first()).toBeVisible();
  await say(page, '读一下这份文件');
  await expect.poll(() => page.evaluate(() => (window as any).asked.join('\n'))).toContain('Rent is due on the fifth');
});
