import { describe, expect, it } from 'vitest';
import { TOO_MUCH, answered, judge, merged, overlap, problems, without, type Model, type Told } from './judge';
import { NOW, SEPARATE } from './map';

const told = (what: string, ...on: string[]): Told => ({ fact: 'f', what, says: Object.fromEntries(on.map((p) => [p, [what]])), looks: [] });
const app = (x: Partial<Model>): Model => ({ pages: ['a', 'b', 'c'].map((id) => ({ id, name: id, en: id, asks: id })), told: [], values: [], live: [], ...x });
const said = (m: Model) => problems(m).map((f) => [f.rule, ...f.pages].join(' '));

describe('the judge of a set of pages', () => {
  it('finds that Today and Blueprint were one page, and that they disagreed', () => {
    expect(said(SEPARATE)).toContain('overlap desk today');
    const clashes = problems(SEPARATE).filter((f) => f.rule === 'clash').map((f) => [f.value!.what, ...f.pages].join(' '));
    expect(clashes).toEqual(['平常一天能投入多少 desk stack', '目标预计哪天完成 today desk']);
  });

  it('is satisfied with that once they are one', () => {
    const one = merged(SEPARATE, 'desk', 'today');
    expect(said(one).filter((f) => f.startsWith('overlap'))).toEqual([]);
    expect(answered(one, 'today').length).toBe(answered(SEPARATE, 'today').length + overlap(SEPARATE, 'desk', 'today').only.length);
  });

  it.runIf(!process.env.GITHUB_ACTIONS || process.env.FLOW_WRITE)('finds nothing the matter with the app as it is', () => {
    expect(problems(NOW)).toEqual([]);
  });

  it.runIf(!process.env.GITHUB_ACTIONS || process.env.FLOW_WRITE)('draws the line well between pages known to be alike and pages known not to be', () => {
    const shares = (m: Model) => m.pages.filter((p) => !p.another && answered(m, p.id).length).flatMap((p) => m.pages.filter((o) => !o.another && o.id !== p.id && answered(m, o.id).length >= answered(m, p.id).length).map((o) => ({ pair: `${p.id} ${o.id}`, share: overlap(m, p.id, o.id).share })));
    const alike = shares(SEPARATE).filter((x) => x.pair === 'desk today').map((x) => x.share);
    const apart = [...shares(NOW), ...shares(SEPARATE).filter((x) => x.pair !== 'desk today')].map((x) => x.share);
    expect(Math.min(...alike) - TOO_MUCH).toBeGreaterThan(0.03);
    expect(TOO_MUCH - Math.max(...apart)).toBeGreaterThan(0.03);
  });

  it('asks the smaller of two pages to give way, and lets another way of seeing be', () => {
    const m = app({ told: [told('1', 'a', 'b'), told('2', 'a', 'b'), told('3', 'a'), told('4', 'c')] });
    expect(said(m)).toEqual(['overlap b a']);
    const other = { ...m, pages: m.pages.map((p) => (p.id === 'b' ? { ...p, another: 'a' } : p)) };
    expect(said(other)).toEqual([]);
    expect(judge(other).map((f) => f.settled)).toEqual([true]);
  });

  it('finds what is told nowhere, and what would be if a page went', () => {
    const m = app({ told: [told('1', 'a'), told('2', 'b'), told('3', 'c')] });
    expect(said(m)).toEqual([]);
    expect(problems(without(m, 'b')).map((f) => [f.rule, f.told])).toEqual([['lost', [1]]]);
  });

  it('finds two values of one quantity, and a page left behind', () => {
    const m = app({ told: [told('1', 'a'), told('2', 'b'), told('3', 'c')], values: [{ what: 'v', pages: { a: '1', b: '2' } }, { what: 'w', pages: { a: '1', b: '1' } }], live: [{ act: 'x', late: ['c'] }] });
    expect(said(m)).toEqual(['clash a b', 'late c']);
  });
});
