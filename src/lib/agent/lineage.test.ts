import { describe, expect, it } from 'vitest';
import type { AIProvider } from '@/lib/ai/provider';
import { drawRows, fieldDue, readSteps, traceField, type Step } from './lineage';

const step = (id: string, since: string, state: Step['state'], ...from: string[]): Step => ({ id, name: id, since, state, what: '', why: '', from: from.map((x) => ({ id: x, how: 'builds' })), refs: [] });
describe('the lineage of a field', () => {
  it('keeps what holds together', () => {
    const raw = [
      { ...step('b', '2023-05', 'stands', 'a', 'c', 'nowhere'), refs: ['https://a.example/x', 'https://made.up/y', 'http://127.0.0.1/z'] },
      step('a', '2021', 'faded'), step('c', '2024-01', 'rising'), step('d', 'soon', 'rising'), { ...step('e', '2024', 'stands'), state: 'dead' },
    ];
    const got = readSteps(raw, (u) => u.includes('a.example'));
    expect(got.map((s) => s.id)).toEqual(['a', 'b', 'c']);
    expect(got[1]!.from.map((f) => f.id)).toEqual(['a']); // not from a later one
    expect(got[1]!.refs).toEqual([{ url: 'https://a.example/x', from: 'a.example' }]);
  });
  it('a line reaches the top only while it stands; no two share a place', () => {
    const steps = [step('a', '2019', 'stands'), step('b', '2020', 'faded', 'a'), step('c', '2021', 'faded', 'b'), step('d', '2022', 'stands', 'b'), step('e', '2023', 'rising', 'd', 'c')];
    const { rows, lanes } = drawRows(steps);
    expect(rows.map((r) => r.step.id)).toEqual(['e', 'd', 'c', 'b', 'a']);
    const of = (id: string) => rows.find((r) => r.step.id === id)!;
    expect(rows[0]!.passing).toEqual(expect.arrayContaining([of('a').lane, of('d').lane]));
    expect(of('e').into).toEqual([of('c').lane]);
    expect(of('b').lane).not.toBe(of('a').lane); // a still stands beside it
    // One colour all along: what stands is never drawn as gone.
    for (const r of rows) for (const id of ['a', 'd', 'e']) if (r.step.id !== 'a') expect(r.faint).not.toContain(of(id).lane === r.lane && r.step.state === 'faded' ? -1 : of(id).lane);
    expect(of('b').faint).toContain(of('c').lane);
    for (const r of rows) {
      expect(r.passing).not.toContain(r.lane);
      expect(Math.max(r.lane, ...r.passing, ...r.out, ...r.into)).toBeLessThan(lanes);
    }
  });
  it('what follows something gone takes its place', () => {
    const { lanes } = drawRows([step('a', '2019', 'faded'), step('b', '2020', 'faded', 'a'), step('c', '2021', 'stands', 'b')]);
    expect(lanes).toBe(1);
  });
  it('goes over the undrawn first, then the longest unseen', () => {
    const day = 86_400_000;
    const f = (name: string, at: number) => ({ name, at, now: '', steps: [] });
    expect(fieldDue(100 * day, [f('x', 85 * day), f('y', 0)])?.name).toBe('y');
    expect(fieldDue(100 * day, [f('x', 95 * day)])).toBeUndefined();
  });
  it('with no source to be had, nothing is drawn from memory', async () => {
    let calls = 0;
    const from = (notes: string, refs: string[]) => ({ chat: async () => ({ toolCalls: [], content: calls++ ? JSON.stringify({ now: 'x', steps: [{ ...step('a', '2021', 'faded'), refs }, step('b', '2023', 'stands', 'a')] }) : notes }) }) as unknown as AIProvider;
    const trace = (provider: AIProvider) => ((calls = 0), traceField({ provider, field: { name: 'x', at: 0, now: '', steps: [] }, language: 'zh', now: 0 }));
    await expect(trace(from('所有搜索都没有响应', []))).rejects.toThrow('nothing was found');
    expect(calls).toBe(1);
    await expect(trace(from('依据 https://a.example/x', ['https://made.up/y']))).rejects.toThrow('without a single source');
    expect((await trace(from('依据 https://a.example/x', ['https://a.example/x']))).steps[0]!.refs).toHaveLength(1);
  });
});
