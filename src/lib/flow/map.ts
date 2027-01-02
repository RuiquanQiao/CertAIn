import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import type { Measured, Model } from './judge';
import { MEASURED as JUST_NOW, SHOWN } from './shown';
import { DERIVED, FACTS, PAGES, STEPS, type Fact, type FactId, type Page, type PageId } from './spec';
import { translate } from '@/lib/i18n';
import separate from './separate.json' with { type: 'json' };

/**
 * docs/information-flow.html: the same measurements and the same rules as the
 * tests, as a node graph to look at and to try things on. One file, opened by a
 * double click. Its wires are all from what was measured or read out of the source.
 */
const EN: Record<PageId, string> = {
  ...(Object.fromEntries((['today', 'graph', 'table', 'analytics', 'diary', 'checklist', 'kanban', 'calendar', 'stack', 'swimlane', 'timeline', 'timeBlocks', 'schedule'] as const).map((id) => [id, translate(`view.${id}`, 'en')])) as Record<PageId, string>),
  ...(Object.fromEntries((['talk', 'brief', 'notes', 'you', 'ways', 'sources'] as const).map((id) => [id, translate(`assistant.tab.${id}`, 'en')])) as Record<PageId, string>),
  detail: 'Task details', contents: 'Contents', settings: 'Settings',
};
const pages = (Object.entries(PAGES) as [PageId, Page][]).map(([id, p]) => ({ id, name: p.name, en: EN[id], asks: p.asks, ...(p.another ? { another: p.another } : {}) }));
/** Facts there used to be, and what holds them now: an older measurement names them. */
const GONE: Record<string, FactId> = { project: 'order', aims: 'task' };
const renamed = (m: Measured): Measured => ({ ...m, told: m.told.map((t) => (GONE[t.fact] ? { ...t, fact: GONE[t.fact]! } : t)) });
const MEASURED = renamed(JUST_NOW);
/** The app as it is. */
export const NOW: Model = { ...MEASURED, pages };
/** The app while it had a page for today and another for what becomes of the
 *  goals, measured in the same way: the rules have to find that out by themselves. */
const BEFORE = renamed(separate as unknown as Measured);
const there = new Set(BEFORE.told.flatMap((t) => [...Object.keys(t.says), ...t.looks]));
export const SEPARATE: Model = {
  ...BEFORE,
  pages: [
    { id: 'today', name: '今天', en: 'Today', asks: '今天做什么' },
    { id: 'desk', name: '蓝图', en: 'Blueprint', asks: '照此各目标哪天完成' },
    ...pages.filter((p) => p.id !== 'today' && there.has(p.id)),
  ],
};

const GROUPS: { name: string; color: string; facts: FactId[] }[] = [
  { name: '任务', color: 'var(--c-task)', facts: ['task', 'time', 'filled', 'archive'] },
  { name: '结构', color: 'var(--c-task)', facts: ['order', 'place', 'lane'] },
  { name: '安排', color: 'var(--c-task)', facts: ['picks', 'agenda', 'attention', 'stack'] },
  { name: '做过的记录', color: 'var(--c-record)', facts: ['blocks', 'results', 'schedule', 'journal', 'guesses', 'delays'] },
  { name: '对话', color: 'var(--c-talk)', facts: ['talk', 'topics', 'heard'] },
  { name: '对用户的认识', color: 'var(--c-you)', facts: ['profile', 'ways', 'habits', 'learned'] },
  { name: '助手自己的', color: 'var(--c-own)', facts: ['notebook', 'self', 'noticed', 'folders'] },
  { name: '外界', color: 'var(--c-world)', facts: ['sources', 'lineage'] },
  { name: '设置', color: 'var(--c-made)', facts: ['choices'] },
];
const BY = { user: '用户', assistant: '助手', app: '应用' };

/** @param writes what can be changed on each page. @param reads what each shared number is worked out from. */
export function map(writes: Record<string, FactId[]>, reads: Record<string, FactId[]>): string {
  const here = path.resolve(__dirname);
  const file = (f: string) => fs.readFileSync(path.join(here, f), 'utf8').replace(/\r\n/g, '\n');
  const told = new Set([...NOW.told, ...SEPARATE.told].map((t) => t.fact as FactId));
  const loose = [...told].filter((f) => !GROUPS.some((g) => g.facts.includes(f)));
  if (loose.length) throw new Error(`in no group of the graph: ${loose.join(', ')}`);
  const data = {
    versions: [
      { name: '现在', model: NOW, note: '当前版本。每次提交代码后，GitHub 自动重新实测并更新此图。' },
      { name: '合并前（Today 与 Blueprint 并存）', model: SEPARATE, note: '今天（Today）与蓝图（Blueprint）还是两个页面时的版本，以同样的改动实测；当时与任务无关的页面未计入，「各页同步」未测。' },
    ],
    groups: GROUPS.map((g) => ({ ...g, by: (['user', 'assistant', 'app'] as const).filter((b) => g.facts.some((f) => (FACTS[f] as Fact).by.includes(b))) })),
    facts: Object.fromEntries([...told].map((f) => [f, { what: FACTS[f].what, by: (FACTS[f] as Fact).by.map((b) => BY[b]).join('、') }])),
    sums: DERIVED.map((d) => ({ what: d.what, on: d.on, reads: reads[d.fn] ?? [] })),
    order: SHOWN.map((s) => s.what),
    steps: STEPS.length,
    unmeasured: { diary: '这一页没有参与实测：日记可以加密，由 e2e/diary.e2e.ts 单独检查。', settings: '这一页没有参与实测：设置改变的是其他页面的样子，不是它们传达的内容。' },
    writes,
  };
  const judge = ts.transpileModule(file('judge.ts'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText.replace(/^export /gm, '');
  const parts: Record<string, string> = { '/*JUDGE*/': judge, '/*DATA*/null': JSON.stringify(data).replace(/</g, '\\u003c'), '/*CLIENT*/': file('map.client.js') };
  return Object.entries(parts).reduce((html, [mark, text]) => html.replace(mark, () => text), file('map.html'));
}
