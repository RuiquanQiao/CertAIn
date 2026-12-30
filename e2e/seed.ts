/** Sample data for the layout tests, written through the app's own store inside
 *  the page, so it has the exact shape the app writes. */
import type { Page } from '@playwright/test';
import type { TaskStore } from '../src/db/store';

export async function seed(page: Page) {
  await page.evaluate(async () => {
    // A URL the dev server resolves, not a Node path — hence the variable
    // (TypeScript would try to resolve a literal) and the explicit type.
    const url = '/src/db/index.ts';
    const { store } = (await import(/* @vite-ignore */ url)) as { store: TaskStore };
    const DAY = 86_400_000;
    const now = Date.now();
    const today0 = new Date(new Date().setHours(0, 0, 0, 0)).getTime();

    const goal = await store.createTask({
      title: 'ABCD1234/ABCD5678 Advanced Topics in Numerical Methods',
      status: 'doing',
      type: 'Job',
      isGoal: true,
      deadline: now + 21 * DAY,
      estimateMinutes: 3000,
    });
    const goal2 = await store.createTask({
      title: '期末复习计划 · 作业与考试',
      status: 'todo',
      type: 'Forge',
      isGoal: true,
      deadline: now + 60 * DAY,
    });
    const children = [];
    for (let i = 0; i < 8; i++) {
      const c = await store.createTask({
        title:
          i % 3 === 0
            ? `Assignment ${i + 1}: a deliberately long task title that should truncate gracefully`
            : `Lab ${i + 1}`,
        status: i < 2 ? 'done' : i < 4 ? 'doing' : 'todo',
        type: i % 2 ? 'Job' : 'Grind',
        deadline: now + (i * 4 - 6) * DAY,
        estimateMinutes: 45 + i * 30,
        ...(i < 2 ? { completedAt: now - (i + 1) * DAY } : {}),
      });
      await store.createRelation({
        fromTaskId: i < 5 ? goal.id : goal2.id,
        toTaskId: c.id,
        type: 'contains',
      });
      children.push(c);
    }
    for (let i = 0; i < children.length - 1; i += 2) {
      await store.createRelation({
        fromTaskId: children[i]!.id,
        toTaskId: children[i + 1]!.id,
        type: 'precedes',
      });
    }

    // Sparse weeks — one small task alone in each. These are the NARROW
    // columns on the graph's week axis, where labels piled up when zoomed
    // out (2026-11-10); a week full of tasks stays wide enough to hide that.
    for (let w = 1; w <= 4; w++) {
      const lone = await store.createTask({
        title: `Lone ${w}`,
        status: 'todo',
        type: 'Errands',
        deadline: now + (28 + w * 7) * DAY,
        estimateMinutes: 30,
      });
      const b = await store.startTimeBlock(lone.id);
      await store.updateTimeBlock(b.id, { startedAt: now - (20 + w * 7) * DAY, endedAt: now - (20 + w * 7) * DAY + 1_800_000 });
    }

    // Time blocks: today (sessions in Today's record) and the past 10 days.
    const block = async (taskId: string, start: number, minutes: number) => {
      const b = await store.startTimeBlock(taskId);
      await store.updateTimeBlock(b.id, { startedAt: start, endedAt: start + minutes * 60_000 });
    };
    for (let d = 0; d < 10; d++) {
      const day0 = today0 - d * DAY;
      for (let k = 0; k < 4; k++) {
        const start = day0 + (8 + k * 3) * 3_600_000 + k * 7 * 60_000;
        if (start + 50 * 60_000 > now) continue;
        await block(children[(d + k) % children.length]!.id, start, 25 + k * 20);
      }
    }

    // Hand-added games — the row whose time was clipped on 2026-11-13.
    // 11/13-style two-digit month/day plus late hours are the widest labels.
    const late = new Date(new Date().setHours(23, 59, 0, 0)).getTime();
    for (const [title, playedAt] of [
      ['', Math.min(now - 60_000, late)],
      ['Untitled game', now - 3 * 3_600_000],
      ['A very long manual game title that must truncate, not the time', now - 5 * 3_600_000],
    ] as const) {
      await store.createManualGame({ title, mode: 'ranked', playedAt });
    }

    // One of them sealed, by a password nobody here has.
    await store.setKV('diary:lock', { v: 1, salt: '', N: 2, r: 1, p: 1, key: { iv: '', data: '' }, all: false });
    await store.setKV('diary:e:0', { c: { iv: '', data: '' }, at: now });
    for (const [n, text] of [['1', 'Got stuck on signing in again.'], ['2', '今天整理了三份资料，第四份需要登录网站，就停下来了。'.repeat(6)], ['3', 'https://example.com/' + 'a-very-long-address/'.repeat(12)]] as const) {
      await store.setKV(`diary:e:${n}`, { p: { id: n, at: now - Number(n) * 0.6 * DAY, text, ...(n === '2' ? { editedAt: now } : {}) } });
    }
  });
}
