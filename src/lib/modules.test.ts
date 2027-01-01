import { describe, expect, it } from 'vitest';
import { DEFAULT_APP_PREFS } from '@/types/prefs';
import { migrateAppPrefs } from '@/hooks/useAppPrefs';
import { setupFeatures } from './agent/changeset';
import {
  ALL_EXTRAS, ALL_VIEWS, EVERYDAY_VIEWS, FEATURE_GROUPS, FEATURE_KEYS, MODULES, describeModules, featureInfo, featuresOf, modulePitch, moveInOrder,
  normaliseOrder, normaliseViews, orderViews, switchFeatures,
} from './modules';

/**
 * Features (docs/ai-agent.md §1 C0): a fresh install starts with the basics
 * beside the conversation; anyone who used the app before keeps everything.
 */
describe('modules', () => {
  it('a fresh install has the basics, nothing extra, and has not been set up', () => {
    expect(DEFAULT_APP_PREFS.modules.views).toEqual(['today', 'table', 'graph', 'agent']);
    expect(DEFAULT_APP_PREFS.extras).toEqual([]);
    expect(DEFAULT_APP_PREFS.gamification).toBe(false);
    expect(DEFAULT_APP_PREFS.onboarded).toBe(false);
  });

  it('whoever never chose among the pages gets the everyday ones, once', () => {
    const migrated = migrateAppPrefs({ theme: 'dark', language: 'zh' });
    expect([...migrated.modules.views].sort()).toEqual([...EVERYDAY_VIEWS].sort());
    const all = { onboarded: true, modules: { views: ALL_VIEWS }, sidebarOrder: ALL_VIEWS };
    const once = migrateAppPrefs(all);
    expect([...once.modules.views].sort()).toEqual([...EVERYDAY_VIEWS].sort());
    // Every page switched on again afterwards is a choice, and stays.
    expect(migrateAppPrefs({ ...once, modules: { views: ALL_VIEWS } }).modules.views).toEqual(ALL_VIEWS);
    // One page off already: a choice as well.
    const some = ALL_VIEWS.filter((v) => v !== 'kanban');
    expect(migrateAppPrefs({ ...all, modules: { views: some } }).modules.views).toEqual(some);
    expect(migrated.onboarded).toBe(true);
  });

  it('keeps what the user chose, in sidebar order, assistant always included', () => {
    // The blueprint had a page of its own once; whoever had it on finds it on Today.
    const before = { modules: { views: ['graph', 'desk', 'agent'] as never }, onboarded: true, sidebarOrder: ['today', 'graph', 'desk', 'agent'] as never };
    const moved = migrateAppPrefs(before);
    expect(moved.modules.views).toEqual(['today', 'graph', 'agent']);
    expect(migrateAppPrefs({ ...moved, modules: { views: ['graph', 'agent'] } }).modules.views).toEqual(['graph', 'agent']);
    const migrated = migrateAppPrefs({ modules: { views: ['graph', 'checklist', 'nope'] }, onboarded: true });
    expect(migrated.modules.views).toEqual(['checklist', 'graph', 'agent']);
  });

  it('switches Today on once for someone set up before it existed, and lets them switch it off', () => {
    const old = { onboarded: true, modules: { views: ['graph', 'agent'] }, sidebarOrder: ['graph', 'agent', 'table'] };
    const first = migrateAppPrefs(old);
    expect(first.modules.views).toContain('today');
    expect(first.sidebarOrder.slice(0, 3)).toEqual(['today', 'graph', 'agent']);
    const off = migrateAppPrefs({ ...first, modules: { views: ['graph', 'agent'] } });
    expect(off.modules.views).not.toContain('today');
    expect(migrateAppPrefs({ ...old, onboarded: false }).modules.views).not.toContain('today');
  });

  it('someone from before features existed keeps every one, and the look they know', () => {
    const p = migrateAppPrefs({ theme: 'dark', onboarded: true, modules: { views: ['graph', 'agent'] } });
    // What is only for some stays off until it is asked for.
    expect(p.extras).toEqual(ALL_EXTRAS.filter((k) => k !== 'game' && k !== 'preside'));
    expect(p.look).toBe('certain');
    expect(p.theme).toBe('dark');
  });

  it('switching on brings what it needs; switching off takes what needs it', () => {
    const dep = FEATURE_KEYS.filter((k) => featureInfo(k).needs);
    expect(dep.length).toBeGreaterThan(0);
    for (const k of dep) {
      const need = featureInfo(k).needs!;
      const on = { ...DEFAULT_APP_PREFS, ...switchFeatures(DEFAULT_APP_PREFS, [k]) };
      expect(featuresOf(on).has(need), k).toBe(true);
      const off = { ...on, ...switchFeatures(on, [], [need]) };
      expect(featuresOf(off).has(k), k).toBe(false);
    }
  });

  it('every feature is in exactly one group, so Settings lists them all once', () => {
    const listed = FEATURE_GROUPS.flatMap((g) => g.keys);
    expect([...listed].sort()).toEqual(FEATURE_KEYS.filter((k) => k !== 'agent').sort());
  });

  it('accepting a setup and taking it back restores exactly what was on', () => {
    const { next, undo } = setupFeatures(DEFAULT_APP_PREFS, { kind: 'setModules', add: ['pace', 'today'], remove: ['graph'], reasons: [] });
    const after = { ...DEFAULT_APP_PREFS, ...next };
    expect(featuresOf(after).has('pace')).toBe(true);
    expect(featuresOf(after).has('graph')).toBe(false);
    const back = { ...after, ...setupFeatures(after, { kind: 'setModules', reasons: [], ...undo }).next };
    expect([...featuresOf(back)].sort()).toEqual([...featuresOf(DEFAULT_APP_PREFS)].sort());
  });

  it('normalises unknown keys away', () => {
    expect(normaliseViews(['table', 42, 'table', 'x'])).toEqual(['table', 'agent']);
  });

  it('describes the catalog for the agent, marking what is on', () => {
    const text = describeModules(['checklist', 'agent'], (k) => k);
    expect(text).toContain('checklist（view.checklist）【已开启】');
    expect(text).not.toContain('graph（view.graph）【已开启】');
  });

  it('sidebar order: stored prefs without one get the catalog order', () => {
    expect(migrateAppPrefs({ theme: 'dark' }).sidebarOrder).toEqual(ALL_VIEWS);
  });

  it('sidebar order: keeps the user order, drops junk, appends modules added later', () => {
    const order = normaliseOrder(['agent', 'graph', 'graph', 'nope', 7]);
    expect(order.slice(0, 2)).toEqual(['agent', 'graph']);
    expect([...order].sort()).toEqual([...ALL_VIEWS].sort());
  });

  it('sidebar lists only enabled views, in the user order', () => {
    const order = normaliseOrder(['agent', 'graph', 'checklist']);
    expect(orderViews(['checklist', 'graph', 'agent'], order)).toEqual(['agent', 'graph', 'checklist']);
  });

  it('dragging a view onto another takes its slot; hidden views keep theirs', () => {
    const order = normaliseOrder(['checklist', 'table', 'calendar', 'graph']);
    const moved = moveInOrder(order, 'graph', 'checklist');
    expect(moved.slice(0, 4)).toEqual(['graph', 'checklist', 'table', 'calendar']);
    // table hidden: dragging checklist down onto calendar leaves table in front of it
    expect(orderViews(['checklist', 'calendar', 'agent'], moveInOrder(order, 'checklist', 'calendar')).slice(0, 2))
      .toEqual(['calendar', 'checklist']);
    expect(moveInOrder(order, 'graph', 'graph')).toEqual(order);
  });

  it('a fresh install starts in catalog order', () => {
    expect(DEFAULT_APP_PREFS.sidebarOrder).toEqual(ALL_VIEWS);
  });

  it('every module pitch reads in the interface language; the agent reads the Chinese', () => {
    const cjk = /[　-〿一-鿿＀-￯]/;
    for (const m of MODULES) {
      expect(modulePitch(m, 'en'), m.key).toMatch(/^[A-Z].*\.$/);
      expect(modulePitch(m, 'en'), m.key).not.toMatch(cjk);
      expect(modulePitch(m, 'zh'), m.key).toMatch(cjk);
    }
    const graph = MODULES.find((m) => m.key === 'graph')!;
    expect(describeModules([], (k) => k)).toContain(graph.pitch.zh);
  });
});
