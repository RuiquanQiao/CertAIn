import { describe, expect, it } from 'vitest';
import { DEFAULT_APP_PREFS } from '@/types/prefs';
import { migrateAppPrefs } from '@/hooks/useAppPrefs';
import { ALL_VIEWS, MODULES, describeModules, modulePitch, moveInOrder, normaliseOrder, normaliseViews, orderViews } from './modules';

/**
 * Modules (docs/ai-agent.md §1 C0): a fresh install starts with the assistant
 * alone; anyone who used the app before modules existed keeps every view.
 */
describe('modules', () => {
  it('a fresh install has only the assistant and has not been set up', () => {
    expect(DEFAULT_APP_PREFS.modules.views).toEqual(['agent']);
    expect(DEFAULT_APP_PREFS.onboarded).toBe(false);
  });

  it('prefs stored before modules existed keep every view and skip the setup chat', () => {
    const migrated = migrateAppPrefs({ theme: 'dark', language: 'zh' });
    expect(migrated.modules.views).toEqual(ALL_VIEWS);
    expect(migrated.onboarded).toBe(true);
  });

  it('keeps what the user chose, in sidebar order, assistant always included', () => {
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
