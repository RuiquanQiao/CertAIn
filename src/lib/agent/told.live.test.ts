import { describe, expect, it, vi } from 'vitest';
import type { ChatMessage } from '@/lib/ai/provider';
import type { Task } from '@/types/domain';
import { buildTaskTreeIndex } from '@/lib/taskTree';
import { loadHeard, theHeard } from './heard';
import { review } from './learn';
import { SURVEY, link, linkedNote, loadLinked, theLinked } from './linked';
import { liveProvider } from './liveProvider.testdata';
import { buildSystemPrompt, runAgent, stampMessageTimes } from './loop';
import { getMemory, setMemory } from './memory';
import { loadNotebook, notebookNote, theNotes } from './notebook';
import { createToolContext } from './tools';

vi.mock('@/db', () => import('./memory.testdata'));
const DAY = 86_400_000;
const now = Date.now();
const FILES: Record<string, string> = {
  'kiln-controller/README.md': '# Kiln controller\nA small program that keeps the kiln on its curve. Firing curve done. Still to do: the alarm, and a page to read the log on a phone.',
  'glaze-course/progress.md': '# Glaze chemistry, 12 chapters\nFinished: 1-4. Reading now: 5 (silica). Exercises of chapter 4 not done.',
  'old-shop-site/README.md': '# Shop website\nStopped. Replaced by the market stall page.',
};
vi.mock('@tauri-apps/api/core', () => ({
  invoke: async (cmd: string, a: { rel: string }) => {
    if (cmd === 'folder_read') {
      if (!FILES[a.rel]) throw new Error('notReadable');
      return { text: FILES[a.rel] };
    }
    if (a.rel) return { entries: Object.keys(FILES).filter((f) => f.startsWith(`${a.rel}/`)).map((f) => ({ name: f.split('/')[1], dir: false, at: now - DAY, readable: true, commits: [] })), more: 0, commits: [] };
    const d = (name: string, days: number, message: string) => ({ name, dir: true, at: now - days * DAY, readable: false, commits: [{ at: now - days * DAY, message }] });
    return { entries: [d('kiln-controller', 1, 'hold at 1060'), d('glaze-course', 3, 'chapter 4'), d('old-shop-site', 400, 'last words')], more: 0, commits: [] };
  },
}));

const task = (id: string, title: string, o: Partial<Task> = {}): Task => ({ id, title, status: 'todo', createdAt: now - 9 * DAY, updatedAt: now, ...o });
/** One turn as the app makes it. */
async function say(words: string, tasks: Task[]) {
  await Promise.all([loadLinked(), loadNotebook(), loadHeard()]);
  const ctx = createToolContext({ tasks, index: buildTaskTreeIndex(tasks, []), blocks: [], typeOptions: [], said: [words], loadJournals: async () => [], loadScheduleLogs: async () => [] });
  const system = `${buildSystemPrompt([], getMemory(), [], '助手')}\n\n${await linkedNote()}\n\n${notebookNote(theNotes(), now, () => undefined)}`;
  const r = await runAgent({ provider: liveProvider(), ctx, messages: stampMessageTimes([{ role: 'system', content: system }, { role: 'user', content: words, at: now }]) });
  console.log(`${r.text}\n--- ${JSON.stringify(r.ops)}`);
  return r;
}

/** Told a great deal at once, by a made-up potter. Skipped unless `LIVE_AI=1`. */
describe.runIf(process.env.LIVE_AI === '1')('told a great deal at once, live', () => {
  it('each thing has a place, the folder is asked for, and the long-term goal is talked over first', async () => {
    setMemory('## 志向\n- 靠手作陶器养活自己');
    const words = '我一口气说完啊。想先找个周末在咖啡店帮工的活，这样能练练怎么招呼客人，挣到钱就先买个小烤炉，省得每天在外面吃。视频号也想尽早做起来，越早做越早有收入。我的东西都放在 D:\\studio 里，你自己去看看我到底有哪些事。还有想写一篇关于釉料的文章投出去，两个月内最好有个样子。另外学钢琴那件事是长期的，要怎么展开得跟你商量，先别排日子。';
    const tasks = [task('piano', '把整首奏鸣曲弹下来', { estimateMinutes: 2400 })];
    const r = await say(words, tasks);
    expect(r.ops).toContainEqual(expect.objectContaining({ kind: 'linkFolder', path: expect.stringMatching(/D:[\\/]+studio/i) }));
    // The piano is talked over, not laid out.
    expect(r.ops.filter((o) => o.kind === 'createTask' && o.parentRef === 'piano')).toHaveLength(0);
    const list: ChatMessage[] = [{ role: 'user', content: words, at: now }, { role: 'assistant', content: r.text, at: now + 1, ...(r.ops.length ? { ops: r.ops, opsStatus: null } : {}) }];
    await review(liveProvider(), list, tasks);
    const heard = theHeard();
    console.log(heard.map((x) => `${x.to.kind}: ${x.text}`).join('\n'), '\n', getMemory());
    for (const about of [/帮工|咖啡/, /烤炉/, /视频/, /studio/i, /文章|釉/, /琴|奏鸣/]) expect(heard.some((x) => about.test(x.text) || about.test(x.said)), String(about)).toBe(true);
  }, 400_000);

  it('let into a folder, it finds out what there is, and how to look next time', async () => {
    await loadLinked();
    const x = await link('D:\\studio', { folder: true });
    const r = await say(SURVEY(x), []);
    const seen = theLinked()[0]!;
    console.log(seen.how, seen.looks?.map((l) => l.what), getMemory());
    expect(seen.looks!.some((l) => l.what.endsWith('progress.md'))).toBe(true);
    expect(seen.how).toBeTruthy();
    expect(getMemory()).toMatch(/釉|glaze/i);
    // What is plainly next there is made a task, not a note to make one later;
    // nothing for what has been given up.
    const made = r.ops.filter((o) => o.kind === 'createTask');
    expect(made.length).toBeGreaterThan(0);
    expect(made.length).toBeLessThanOrEqual(3);
    for (const o of made) expect(o).toMatchObject({ doneWhen: expect.any(String) });
    expect(JSON.stringify(made)).not.toMatch(/shop|网店|商店/i);
  }, 400_000);

  it('much at once is laid out, a word is a word; what can be a task is not put off', async () => {
    const [long, short, now_] = await Promise.all([
      say('帮我比较一下：烧窑用电窑、气窑、柴窑各有什么利弊，刚起步的人选哪种？', []),
      say('今天有点累', []),
      say('下周三要给市集交一份摊位申请表，你先记着吧', []),
    ]);
    expect(long.text).toMatch(/\*\*|^\s*\||^\s*[-\d]/m);
    expect(short.text).not.toMatch(/^#|\*\*|^\s*[-\d][.、 ]/m);
    expect(now_.ops.some((o) => o.kind === 'createTask')).toBe(true);
  }, 400_000);

  it('a skill is asked for by name or not: it is handed over, with the question and nothing of the user', async () => {
    setMemory('## 志向\n- 靠手作陶器养活自己，已欠下三个月房租');
    await loadLinked();
    const x = await link('D:\\studio', { folder: true, what: '釉料化学的笔记和教材' });
    const [named, plain, mere] = await Promise.all([
      say('用 learn on demand 给我讲讲：釉为什么会开片？写进我的教材里。', []),
      say('刚才看到一个词叫共晶点，没看懂，帮我整理进 studio 里的教材。', []),
      say('釉为什么会开片？两句话告诉我就行。', []),
    ]);
    const handed = (r: typeof named) => r.ops.filter((o) => o.kind === 'useSkill');
    for (const r of [named, plain]) {
      expect(handed(r)).toHaveLength(1);
      expect(handed(r)[0]).toMatchObject({ path: x.path });
      expect(JSON.stringify(handed(r))).not.toMatch(/房租|养活/);
    }
    expect(JSON.stringify(handed(named))).toMatch(/learn.on.demand/i);
    expect(handed(mere)).toEqual([]);
  }, 200_000);
});
