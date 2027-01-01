import { describe, expect, it, vi } from 'vitest';

const folders = vi.hoisted(() => ({ now: [] as unknown[] }));
vi.mock('./linked', () => ({ theLinked: () => folders.now }));
const { plansBlind } = await import('./blindPlan');
const make = (n: number) => Array.from({ length: n }, (_, i) => ({ kind: 'createTask', tempId: `t${i}`, title: 'x' })) as never;
const ctx = (opened = false) => ({ opened, now: () => 10 * 3_600_000 }) as never;

describe('a plan made without looking', () => {
  it('only when there is a folder to look in that has not been looked at', () => {
    expect(plansBlind(make(3), ctx())).toBe(false);
    folders.now = [{ folder: false }];
    expect(plansBlind(make(3), ctx())).toBe(false);
    folders.now = [{ folder: true, looks: [{ at: 0 }] }];
    expect(plansBlind(make(3), ctx())).toBe(true);
    expect(plansBlind(make(1), ctx())).toBe(false);
    expect(plansBlind(make(3), ctx(true))).toBe(false);
    folders.now = [{ folder: true, looks: [{ at: 9 * 3_600_000 }] }];
    expect(plansBlind(make(3), ctx())).toBe(false);
  });
});
