import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { LISTED } from '@/components/desk/AssistantPage';
import { ALL_VIEWS } from '@/lib/modules';
import { CHANGES, world } from '../../../e2e/shows/world';
import { WAYS } from '../../../e2e/shows/pages';
import { extract } from './extract';
import { CHANGED, ELSEWHERE, NOT_CHANGED } from './shown';
import { FACTS, PAGES, PLUMBING, type Fact } from './spec';

/** Nothing is left out of the measuring, whoever adds it and forgets: what there is
 *  to measure is read out of the app, not out of a list kept by hand. */
const TYPE: Record<string, string> = { tasks: 'Task', relations: 'TaskRelation', estimates: 'EstimateRecord', delays: 'DelayRecord', timeBlocks: 'TimeBlock', journals: 'JournalEntry', scheduleLogs: 'ScheduleLog', sessionResults: 'SessionResult', sessionKda: 'SessionKda', manualGames: 'ManualGame', stackEvents: 'StackEvent' };
type Row = Record<string, unknown>;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const name = (r: Row) => (r.id ?? r.sessionId ?? r.key) as string;

/** Every stored field that some change changes. */
function touched(): Set<string> {
  const out = new Set<string>();
  for (const c of CHANGES) {
    const [a, b] = [world([]), world([])];
    c.do(b);
    for (const t of Object.keys(a)) for (const id of new Set([...a[t]!, ...b[t]!].map(name))) {
      const [p, q] = [a, b].map((w) => w[t]!.find((r) => name(r) === id) ?? {}) as [Row, Row];
      if (same(p, q)) continue;
      if (t === 'kv') out.add(id.replace('prefs:', ''));
      else for (const k of new Set([...Object.keys(p), ...Object.keys(q)])) if (!same(p[k], q[k])) out.add(`${TYPE[t]}.${k}`);
    }
  }
  return out;
}

describe('the measuring leaves nothing out', () => {
  it('every page of the app is one of the pages measured', () => {
    // `agent` is the assistant's own page, whose sections are pages here; `how` is a fixed text.
    const there = [...ALL_VIEWS.filter((v) => v !== 'agent'), ...LISTED.filter((s) => s !== 'how')];
    expect(there.filter((p) => !(p in PAGES))).toEqual([]);
    expect(Object.keys(PAGES).filter((p) => !(p in WAYS) && p !== 'settings')).toEqual([]);
  });

  it('every stored field the user may see is changed once to see where it shows', () => {
    const x = extract(path.resolve(__dirname, '../../..'));
    const on = touched();
    const missing = (Object.entries(FACTS) as [string, Fact][]).filter(([id, f]) => f.layer === 'person' && Array.isArray(f.seen) && !(id in ELSEWHERE) && id !== 'diary')
      .flatMap(([id, f]) => [...x.keys, ...x.fields].filter((k) => !PLUMBING.test(k) && !on.has(k) && !(k in NOT_CHANGED) && f.holds.some((h) => (h.endsWith('*') ? k.startsWith(h.slice(0, -1)) : h === k))).map((k) => `${id}: ${k} is never changed`));
    expect(missing).toEqual([]);
    expect(Object.keys(NOT_CHANGED).filter((k) => on.has(k) || ![...x.keys, ...x.fields].includes(k))).toEqual([]);
  }, 60_000);

  it('every change belongs to a fact', () => {
    const known = Object.values(CHANGED).flat();
    expect(CHANGES.map((c) => c.what).filter((w) => !known.includes(w))).toEqual([]);
  });
});
