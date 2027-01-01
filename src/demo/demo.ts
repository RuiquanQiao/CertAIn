/**
 * Website demo mode (`npm run build:demo`, published at /CertAIn/demo/ by
 * .github/workflows/pages.yml).
 *
 * The real app, running in a visitor's browser tab on the website's origin, so
 * its IndexedDB is the visitor's own and has nothing to do with any installed
 * copy (the desktop app's database lives under http://tauri.localhost). On the
 * first visit, and after "Reset demo", the database is wiped and filled with the
 * same made-up library the README screenshots use (.cache/readme-shots/shoot.mjs).
 *
 * Everything here runs BEFORE the first render and before anything opens the
 * database (main.tsx), so deleting the database is never blocked by an open
 * connection.
 */
import type { Language } from '@/types/prefs';
import { store } from '@/db';
import { EVERYDAY_VIEWS } from '@/lib/modules';
import { chainLayout } from './layout';

/** True only in the demo build (vite.config.ts defines it for `--mode demo`). */
export const DEMO = import.meta.env.VITE_DEMO === '1';

const DB_NAME = 'certain';
const SEEDED_KEY = 'certain.demo.seeded.v1';
const RESET_KEY = 'certain.demo.reset';
const PREFS_KEY = 'certain.appPrefs.v1';
const TYPES_KEY = 'certain.taskTypes.v1';

/** What the app shows by itself, and the goals on a time axis. The rest is under +. */
const DEMO_VIEWS = [...EVERYDAY_VIEWS, 'swimlane'];

/** `?lang=zh|en` from the website wins; otherwise the browser's language. */
export function demoLanguage(): Language {
  const q = new URLSearchParams(location.search).get('lang');
  if (q === 'zh' || q === 'en') return q;
  return navigator.language.toLowerCase().startsWith('zh') ? 'zh' : 'en';
}

function deleteDatabase(): Promise<void> {
  return new Promise((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
}

function clearAppStorage() {
  for (const k of Object.keys(localStorage)) if (k.startsWith('certain.')) localStorage.removeItem(k);
}

/** Wipe and re-seed on the next load. */
export function resetDemo() {
  localStorage.setItem(RESET_KEY, '1');
  location.reload();
}

/** Call once at startup in demo mode, before rendering. */
export async function prepareDemo(): Promise<void> {
  const lang = demoLanguage();
  // Re-seed on first visit, after "Reset demo", and when the website's language
  // differs from the one the sample data was written in (its task titles would
  // otherwise stay in the other language).
  const fresh = localStorage.getItem(SEEDED_KEY) !== lang || localStorage.getItem(RESET_KEY) === '1';
  if (fresh) {
    await deleteDatabase();
    clearAppStorage();
    seedPrefs(lang);
    await seedLibrary(lang);
    localStorage.setItem(SEEDED_KEY, lang);
    return;
  }
  // Returning visitor in the same language: their edits are kept as they are.
}

function seedPrefs(lang: Language) {
  const zh = lang === 'zh';
  localStorage.setItem(
    TYPES_KEY,
    JSON.stringify([
      { id: 'study', label: zh ? '学习' : 'Study', color: '#6366f1' },
      { id: 'build', label: zh ? '开发' : 'Build', color: '#0ea5e9' },
      { id: 'health', label: zh ? '健康' : 'Health', color: '#10b981' },
      { id: 'life', label: zh ? '生活' : 'Life', color: '#f59e0b' },
    ]),
  );
  localStorage.setItem(
    PREFS_KEY,
    JSON.stringify({
      language: lang,
      theme: 'light',
      look: 'pi',
      onboarded: true,
      gamification: false,
      modules: { views: DEMO_VIEWS },
      // The calm palette the README screenshots use.
      graph: { titleColor: 'mono', blockColor: 'status', blockDepth: 'off' },
    }),
  );
}

type Sub = [en: string, zh: string, status: 'todo' | 'doing' | 'done', estimateMin: number];
type Goal = [en: string, zh: string, type: string, deadlineInDays: number, subs: Sub[]];

const LIBRARY: Goal[] = [
  ['Launch my portfolio site', '上线个人作品集网站', 'build', 12, [
    ['Pick a design direction', '确定设计方向', 'done', 90],
    ['Write the About page', '撰写「关于我」页面', 'done', 60],
    ['Build the project cards', '制作项目卡片', 'doing', 180],
    ['Deploy to Vercel', '部署到 Vercel', 'todo', 45],
    ['Get feedback from 3 friends', '请 3 位朋友提意见', 'todo', 30],
  ]],
  ['Pass the Machine Learning final', '通过机器学习期末考试', 'study', 19, [
    ['Review lectures 1–6', '复习第 1–6 讲', 'done', 240],
    ['Redo assignment 2', '重做作业 2', 'doing', 180],
    ['Past exam 2024', '2024 年真题', 'todo', 150],
    ['Past exam 2025', '2025 年真题', 'todo', 150],
    ['One-page cheat sheet', '一页纸速查表', 'todo', 60],
  ]],
  ['Run a half marathon', '完成半程马拉松', 'health', 58, [
    ['Buy running shoes', '购买跑鞋', 'done', 40],
    ['Base runs, weeks 1–4', '第 1–4 周基础跑', 'doing', 600],
    ['10 km time trial', '10 公里计时跑', 'todo', 70],
  ]],
];

/** [goal index, sub index] → [goal index, sub index]: "must finish before". */
const PRECEDES: [number, number, number, number][] = [
  [0, 0, 0, 2], [0, 1, 0, 3], [0, 2, 0, 3], [0, 3, 0, 4],
  [1, 0, 1, 1], [1, 1, 1, 2], [1, 2, 1, 3], [1, 3, 1, 4],
  [2, 0, 2, 1], [2, 1, 2, 2],
];

/** Past work sessions: [days ago, goal, sub, start hour, minutes]. */
const SESSIONS: [number, number, number, number, number][] = [
  [6, 0, 0, 9, 60], [6, 1, 0, 14, 120], [5, 0, 0, 10, 30], [5, 1, 0, 15, 90], [5, 2, 0, 18, 40],
  [4, 0, 1, 9.5, 60], [4, 1, 0, 13, 30], [3, 0, 2, 10, 75], [3, 1, 1, 14, 100], [3, 2, 1, 7, 45],
  [2, 0, 2, 9, 50], [2, 1, 1, 16, 60], [1, 2, 1, 7, 50], [1, 1, 1, 10, 40], [1, 0, 2, 15, 55],
  [0, 1, 1, 9, 45], [0, 0, 2, 11, 30],
];

async function seedLibrary(lang: Language) {
  const zh = lang === 'zh';
  const DAY = 86_400_000;
  const now = Date.now();
  const midnight = new Date();
  // Before five in the morning the app is still on the day before.
  midnight.setTime(midnight.getTime() - 5 * 3_600_000);
  midnight.setHours(0, 0, 0, 0);
  const T0 = midnight.getTime();

  const subs: string[][] = [];
  for (const [en, zhTitle, type, dl, children] of LIBRARY) {
    const goal = await store.createTask({
      title: zh ? zhTitle : en,
      type,
      status: 'doing',
      deadline: T0 + dl * DAY + 18 * 3_600_000,
      planStartAt: T0 - 6 * DAY,
    });
    const ids: string[] = [];
    for (const [sEn, sZh, status, est] of children) {
      const k = await store.createTask({
        title: zh ? sZh : sEn,
        type,
        status,
        estimateMinutes: est,
      });
      await store.createRelation({ fromTaskId: goal.id, toTaskId: k.id, type: 'contains' });
      ids.push(k.id);
    }
    subs.push(ids);
  }
  const id = (g: number, s: number): string => {
    const v = subs[g]?.[s];
    if (!v) throw new Error(`demo seed: no task at ${g}/${s}`);
    return v;
  };
  for (const [ga, sa, gb, sb] of PRECEDES) {
    await store.createRelation({ fromTaskId: id(ga, sa), toTaskId: id(gb, sb), type: 'precedes' });
  }
  // Sub-tasks sit in a tidy grid inside their goal (layout.ts); coordinates are
  // relative to the goal's content origin (Task.graphX/graphY). Goals themselves
  // are left to the graph's time axis.
  const COL = 240;
  const ROW = 92;
  for (let g = 0; g < subs.length; g++) {
    const edges = PRECEDES.filter(([ga, , gb]) => ga === g && gb === g).map(([, sa, , sb]) => [sa, sb] as const);
    const cells = chainLayout(subs[g]?.length ?? 0, edges);
    for (let s = 0; s < cells.length; s++) {
      const c = cells[s];
      if (c) await store.updateTask(id(g, s), { graphX: c.col * COL, graphY: c.row * ROW });
    }
  }
  for (const [ago, g, s, hour, min] of SESSIONS) {
    const startedAt = T0 - ago * DAY + hour * 3_600_000;
    if (startedAt >= now - 120_000) continue; // later today: hasn't happened yet
    const blk = await store.startTimeBlock(id(g, s));
    await store.updateTimeBlock(blk.id, { startedAt, endedAt: Math.min(startedAt + min * 60_000, now - 60_000) });
  }
}
