import { beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { LIBRARY_PREF_KEYS } from '@/lib/library/prefs';
import { KEYED, extract, reach, type Extract } from './extract';
import { DERIVED, FACTS, PAGES, PLUMBING, SAID, STEPS, type Fact, type FactId, type PageId } from './spec';
import { ELSEWHERE, SHOWN } from './shown';
import { document } from './document';
import { problems } from './judge';
import { NOW, map } from './map';

/** On GitHub the record is made anew for every push, and what rests on it is asked once it is
 *  (the job `map` of tests.yml); before that it may be that of the version before. */
const measured = it.runIf(!process.env.GITHUB_ACTIONS || process.env.FLOW_WRITE);

/** The proof of spec.ts: what it claims, against what the source does. */
const ROOT = path.resolve(__dirname, '../../..');
const DOC = path.join(ROOT, 'docs/information-flow.md');
const facts = Object.entries(FACTS) as [FactId, Fact][];
const pages = Object.entries(PAGES) as [PageId, (typeof PAGES)[PageId]][];
const STORE = 'src/db/index.ts#store';
/** A page or a step may have the assistant at hand, and an answer may touch anything: what a
 *  page shows is what it reaches without going through one. */
const aside = (id: string) => id === STORE || /^src\/lib\/agent\/(chats\.ts#(run|send|wake|passOn|answer|start|reply)$|changeset\.ts#|tools\.ts#executeTool$)/.test(id) || /i18n/.test(id);
const holds = (f: Fact, x: string) => f.holds.some((h) => (h.endsWith('*') ? x.startsWith(h.slice(0, -1)) : h === x));
const factsOf = (xs: Iterable<string>) => new Set([...xs].filter((x) => !PLUMBING.test(x)).flatMap((x) => facts.filter(([, f]) => holds(f, x)).map(([id]) => id)));
/** What runs by itself is set going from these. */
const ENGINES = ['src/hooks/useTasks.ts#useTasks', 'src/hooks/useStandingBy.ts#useStandingBy', 'src/hooks/useTaskCare.ts#useTaskCare', 'src/hooks/useToday.ts#useToday', 'src/hooks/useGraphAutoSettle.ts#useGraphAutoSettle'];

describe('the flow of information', () => {
  let x: Extract;
  let all: string[];
  beforeAll(() => {
    x = extract(ROOT);
    all = [...x.keys, ...x.fields].filter((k) => !PLUMBING.test(k));
  }, 120_000);

  it('everything stored is one fact, and every fact is stored', () => {
    expect(all.flatMap((k) => { const n = facts.filter(([, f]) => holds(f, k)).map(([id]) => id); return n.length === 1 ? [] : [`${k}: ${n.join(', ') || 'no fact'}`]; })).toEqual([]);
    expect(facts.flatMap(([id, f]) => f.holds.filter((h) => !all.some((k) => holds({ ...f, holds: [h] }, k))).map((h) => `${id}: ${h}`))).toEqual([]);
  });

  it('every key is of a kind that is looked for', () => {
    const strange = [...x.files].flatMap(([file, text]) => [...text.matchAll(/\b(?:[gs]etKV(?:<[^(]*>)?|(?:get|set)Item)\(\s*(?:'([^']+)'|([A-Z][A-Z0-9_]*)\b)/g)].flatMap((m) => {
      const key = m[1] ?? new RegExp(`const ${m[2]} = ['\`]([^'\`$]*)`).exec(text)?.[1];
      return key === undefined || KEYED.test(key) || key.startsWith('prefs:') ? [] : [`${file}: ${key}`];
    }));
    expect(strange).toEqual([]);
  });

  it('each key is written in one place', () => {
    const wrong = facts.flatMap(([id, f]) => {
      if (!f.owner) return [];
      const at = new Set([...x.nodes.values()].filter((n) => !n.id.startsWith('src/demo/') && [...n.writes].some((w) => KEYED.test(w) && holds(f, w))).map((n) => n.id.split('#')[0]!));
      return [...at].filter((a) => a !== f.owner).map((a) => `${id} is also written by ${a}`);
    });
    expect(wrong).toEqual([]);
  });

  it('what is about the user goes with the library; what is about the computer stays', () => {
    const travels = (k: string) => LIBRARY_PREF_KEYS.includes(k) || (x.kept.library.has(k) && !x.kept.browser.has(k));
    const wrong = facts.flatMap(([id, f]) => all.filter((k) => k.startsWith('certain') && holds(f, k) && (x.kept.library.has(k) || x.kept.browser.has(k))).flatMap((k) =>
      f.layer === 'computer' ? (travels(k) ? [`${id}: ${k} goes with the library`] : []) : travels(k) || LIBRARY_PREF_KEYS.some((p) => p.replace(/\d+$/, '') === k.replace(/\d+$/, '')) ? [] : [`${id}: ${k} stays behind`]));
    expect(wrong).toEqual([]);
  });

  it('what the screen is not asked about, the code of the page reads', () => {
    const measured = new Set(SHOWN.map((s) => s.fact));
    const shows = new Map(pages.map(([id, p]) => {
      expect(p.from.filter((f) => !x.nodes.has(f))).toEqual([]);
      return [id, factsOf(reach(x, p.from, aside).reads)] as const;
    }));
    expect(facts.flatMap(([id, f]) => (Array.isArray(f.seen) && !measured.has(id) ? f.seen.filter((p) => !shows.get(p)!.has(id)).map((p) => `${id} is not on ${p}`) : []))).toEqual([]);
  });

  // What follows is about the screen: measured.json is held against it by e2e/shows.
  measured('a fact shows wherever it has to', () => {
    const onScreen = (id: FactId) => new Set(SHOWN.filter((s) => s.fact === id).flatMap((s) => [...s.says, ...(s.looks ?? [])]));
    const wrong = facts.flatMap(([id, f]) => {
      const on = onScreen(id);
      if (!on.size) return f.layer === 'person' && Array.isArray(f.seen) && !f.seen.includes('diary') && !ELSEWHERE[id] ? [`${id}: never changed to see where it shows`] : [];
      return (Array.isArray(f.seen) ? f.seen : []).filter((p) => !on.has(p)).map((p) => `${id} does not show on ${p}`);
    });
    expect(wrong).toEqual([]);
  });

  measured('nothing is lost: each fact can be read on a page that is there from the start', () => {
    const own = new Set(['阶段的名称', '在不在任务栈中', '课表记录', '泳道中的排列']);
    expect(SHOWN.filter((s) => ![...s.says, ...(s.looks ?? [])].some((p) => !PAGES[p].another)).map((s) => s.what).filter((w) => !own.has(w))).toEqual([]);
  });

  measured('the pages neither overlap without need, nor contradict, nor leave anything out', () => {
    expect(problems(NOW)).toEqual([]);
  });

  it('one question, one page; another way of seeing it is marked as such', () => {
    const main = pages.filter(([, p]) => !p.another);
    const on = main.map(([, p]) => p.on.join('/'));
    expect(on.filter((q, i) => on.indexOf(q) !== i)).toEqual([]);
    expect(new Set(pages.map(([, p]) => p.asks)).size).toBe(pages.length);
    for (const [, p] of pages) if (p.another) expect([p.another, PAGES[p.another].on]).toEqual([p.another, p.on]);
    // Nothing is to be seen only where most never look, but for what belongs to that page alone.
    const only = facts.filter(([, f]) => Array.isArray(f.seen) && f.seen.every((s) => PAGES[s].another && s !== 'table')).map(([id]) => id);
    expect(only.sort()).toEqual(['lane', 'schedule']);
  });

  it('what the user can set, the assistant can set too', () => {
    const can = factsOf(reach(x, ['src/lib/agent/tools.ts#executeTool', 'src/lib/agent/changeset.ts#applyChangeSetWithUndo', 'src/hooks/useAppPrefs.tsx#AppPrefsProvider', STORE], (id) => /i18n/.test(id)).writes);
    expect(facts.filter(([id, f]) => f.by.includes('user') && !f.userOnly && !can.has(id)).map(([id]) => id)).toEqual([]);
  });

  it('what is known of the user reaches the conversation', () => {
    const r = reach(x, ['src/lib/agent/chats.ts#reply', 'src/lib/agent/tools.ts#executeTool'], (id) => /i18n/.test(id)).reads;
    const heard = factsOf(r);
    const quiet = facts.filter(([id, f]) => f.layer === 'person' && f.holds.some((h) => h.startsWith('certain')) && !heard.has(id) && !f.unheard && !f.userOnly).map(([id]) => id);
    expect(quiet).toEqual([]);
  });

  it('whatever runs by itself is declared, with everything it writes', () => {
    const declared = new Map(STEPS.flatMap((s) => s.run.map((r) => [r, s] as const)));
    const wrong: string[] = [];
    const ran = new Set<string>();
    for (const e of ENGINES) for (const r of [e, ...x.nodes.get(e)!.refs]) {
      if (ENGINES.includes(r) && r !== e) continue;
      const own = r === e;
      const q = own ? { writes: x.nodes.get(e)!.writes } : reach(x, [r], aside);
      // Counting tokens is not what a step is for.
      const writes = [...factsOf(q.writes)].filter((f) => !['usage', 'connection'].includes(f));
      if (!writes.length || r === STORE) continue;
      const s = declared.get(r);
      if (!s) wrong.push(`${r} writes ${writes.join(', ')} and is not declared`);
      else {
        ran.add(r);
        // The folder is put together from every table to be committed: read, not changed.
        for (const f of writes) if (!s.writes.includes(f) && !r.endsWith('#commitDaily')) wrong.push(`${r} writes ${f}`);
      }
    }
    for (const r of declared.keys()) if (!ran.has(r)) wrong.push(`${r} is declared and does not run`);
    expect(wrong).toEqual([]);
  });

  it('whatever is written by itself is seen, or says why not', () => {
    for (const s of STEPS) for (const w of s.writes) {
      const f: Fact = FACTS[w];
      expect([w, Array.isArray(f.seen) ? f.seen.length > 0 : !!f.seen.nowhere]).toEqual([w, true]);
    }
  });

  it('what the user says goes to one place for its kind, where the assistant can write', () => {
    const to = SAID.map((s) => s.to);
    expect(new Set(to).size).toBe(to.length);
    for (const s of SAID) {
      const f: Fact = FACTS[s.to];
      expect([s.to, f.by.includes('assistant'), Array.isArray(f.seen), f.layer]).toEqual([s.to, true, true, 'person']);
    }
  });

  it('a number shown on several pages comes from one function', () => {
    const wrong = DERIVED.flatMap((d) => (x.nodes.has(d.fn) ? d.on.filter((p) => !reach(x, PAGES[p].from, aside).ids.has(d.fn)).map((p) => `${p} does not use ${d.fn}`) : [`${d.fn} is gone`]));
    expect(wrong).toEqual([]);
  });

  measured('the document and the graph say the same', () => {
    const writes = Object.fromEntries(pages.map(([id, p]) => [id, [...factsOf(reach(x, p.from, aside).writes)]]));
    const reads = Object.fromEntries(DERIVED.map((d) => [d.fn, [...factsOf(reach(x, [d.fn], aside).reads)]]));
    for (const [file, now] of [[DOC, document()], [DOC.replace('.md', '.html'), map(writes, reads)]] as const) {
      if (process.env.FLOW_WRITE) fs.writeFileSync(file, now);
      // Not toBe: a page of scripts compared line by line is no help to anyone.
      expect([file, fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n') === now]).toEqual([file, true]);
    }
  });
});
