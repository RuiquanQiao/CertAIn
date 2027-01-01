/** Speaking into a field: the recogniser fetched first, then recorded, written
 *  down, tidied, and the original a click away. The sound is the browser's own
 *  test tone; the desktop's part is stood in for. */
import { expect, test, type Page } from '@playwright/test';
import { misfits } from './fit';
import { open, READY, toAgent } from './fakeClaude';
import base from '../playwright.config';

const was = (base.use as { launchOptions?: { args?: string[] } }).launchOptions ?? {};
test.use({ launchOptions: { ...was, args: [...(was.args ?? []), '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] }, permissions: ['microphone'] });

const HEARD = '那个那个我想把桃艺展的海报今天做完对今天做完';
const TIDY = '我想把陶艺展的海报今天做完。';
async function start(page: Page, ready: boolean, views = ['table']) {
  await page.addInitScript(({ ready, heard, tidy, views }) => {
    localStorage.getItem('certain.appPrefs.v1') ?? localStorage.setItem('certain.appPrefs.v1', JSON.stringify({ onboarded: true, language: 'zh', theme: 'dark', modules: { views: [...views, 'agent'] }, autoFill: false }));
    const w = window as any;
    w.voice = { ready, sent: [] as string[][] };
    w.script = (asked: string) => ({ text: asked.includes('识别结果') ? JSON.stringify({ text: tidy }) : '{}' });
    let given: any;
    Object.defineProperty(w, '__TAURI_INTERNALS__', {
      configurable: true,
      get: () => given,
      set: (v) => {
        const was = v.invoke;
        v.invoke = async (cmd: string, a: any) => {
          if (cmd === 'voice_status') return { possible: true, ready: w.voice.ready, bytes: 195_000_000 };
          if (cmd === 'voice_install') return new Promise<void>((ok, no) => ((w.voice.progress = (n: number) => a.onProgress.onmessage(n)), (w.voice.done = () => ((w.voice.ready = true), ok())), (w.voice.fail = no)));
          if (cmd === 'voice_install_stop') return w.voice.fail('stopped');
          if (cmd === 'voice_remove') return void (w.voice.ready = false);
          if (cmd === 'voice_text') return (w.voice.sent.push(a.wavs), a.wavs.map((_: string, i: number) => (i ? '' : heard)));
          return was(cmd, a);
        };
        given = v;
      },
    });
  }, { ready, heard: HEARD, tidy: TIDY, views });
  await open(page, READY);
}
const mic = (page: Page) => page.locator('[data-mic]');

test('the recogniser is fetched only when asked for, and can be stopped', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 800 });
  await start(page, false);
  await toAgent(page);
  await mic(page).click();
  const box = page.locator('[data-voice-setup]');
  await expect(box).toContainText('约 195 MB');
  await page.screenshot({ path: '.cache/playwright/voice-setup.png' });
  await box.getByRole('button', { name: '下载', exact: true }).click();
  await page.waitForFunction(() => !!(window as any).voice.progress);
  await page.evaluate(() => (window as any).voice.progress(60_000_000));
  await expect(box).toContainText('已下载 60 / 195 MB');
  expect(await misfits(page)).toEqual([]);
  await box.getByRole('button', { name: '停止下载' }).click();
  await expect(box.getByRole('progressbar')).toHaveCount(0);
  await expect(box.getByRole('alert')).toHaveCount(0);
  await box.getByRole('button', { name: '下载', exact: true }).click();
  await page.waitForTimeout(200);
  await page.evaluate(() => (window as any).voice.done());
  await expect(box).toHaveCount(0);
  await mic(page).click();
  await expect(page.locator('[data-voice-line]')).toContainText('正在录音');
});

test('spoken, written down, tidied; the original comes back; nothing typed is lost', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 800 });
  await start(page, true);
  await toAgent(page);
  const field = page.locator('[data-chat-composer] textarea');
  await field.fill('先说一件事：');
  await mic(page).click();
  await expect(page.locator('[data-voice-line]')).toContainText('正在录音');
  await page.waitForTimeout(1200);
  await page.screenshot({ path: '.cache/playwright/voice-recording.png' });
  // Pressing Enter ends the recording; it does not send half of it.
  await field.press('Enter');
  await expect(field).toHaveValue(`先说一件事：${TIDY}`, { timeout: 30_000 });
  const wavs: string[][] = await page.evaluate(() => (window as any).voice.sent);
  expect(wavs).toHaveLength(1);
  const head = Buffer.from(wavs[0]![0]!, 'base64');
  expect([head.toString('latin1', 0, 4), head.readUInt32LE(24), head.readUInt16LE(22)]).toEqual(['RIFF', 16_000, 1]);
  expect(head.length).toBeGreaterThan(16_000);
  await page.getByRole('button', { name: '恢复识别原文' }).click();
  await expect(field).toHaveValue(`先说一件事：${HEARD}`);
  expect(await misfits(page)).toEqual([]);
});

test('the diary is written as heard: no model is sent it', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 800 });
  await start(page, true, ['diary']);
  await page.locator('nav[data-views]').getByRole('button', { name: '日记', exact: true }).click();
  await mic(page).first().click();
  await expect(page.locator('[data-voice-line]')).toContainText('正在录音');
  await page.waitForTimeout(800);
  const before = await page.evaluate(() => (window as any).sent.length);
  await mic(page).first().click();
  await expect(page.getByRole('textbox').first()).toHaveValue(HEARD, { timeout: 20_000 });
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => (window as any).sent.slice().map((m: unknown) => JSON.stringify(m)).filter((s: string) => s.includes('桃艺展')).length)).toBe(0);
  expect(before).toBeGreaterThanOrEqual(0);
});

test('in the settings: tidying is switched off, the recogniser removed; what it learned is listed', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 1100 });
  await start(page, true);
  await page.evaluate(async () => {
    const { store } = await import(/* @vite-ignore */ '/src/db/index.ts' as string);
    await store.setKV('certain.craft.v1', { struck: [], readTo: 0, habits: [
      { id: 'a', text: '一周的内容合成一件任务，标题写到哪里为止。', from: '12 月 30 日去掉了按小节拆分的五件任务，保留合并后的一件', at: Date.now() },
      { id: 'b', text: '英文名称保留原文，不译成中文。'.repeat(6), from: '', at: Date.now() },
    ] });
  });
  await page.reload();
  await toAgent(page);
  await page.locator('[data-assistant-tab=notes]').click();
  const habits = page.locator('[data-habits]');
  await expect(habits.locator('li')).toHaveCount(2);
  await habits.scrollIntoViewIfNeeded();
  await page.screenshot({ path: '.cache/playwright/voice-habits.png' });
  expect(await misfits(page)).toEqual([]);
  await habits.locator('li').first().getByRole('button').click();
  await expect(habits.locator('li')).toHaveCount(1);
  await page.evaluate(async () => (await import(/* @vite-ignore */ '/src/lib/openSettings.ts' as string)).openSettings('assistant'));
  const tidying = page.getByRole('switch', { name: '整理语音文字' });
  await tidying.scrollIntoViewIfNeeded();
  await page.screenshot({ path: '.cache/playwright/voice-settings.png' });
  expect(await misfits(page)).toEqual([]);
  await tidying.click();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('certain.appPrefs.v1')!).voiceTidy)).toBe(false);
});
