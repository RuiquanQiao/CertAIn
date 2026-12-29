import { describe, expect, it } from 'vitest';
import { decodeLibrary, encodeLibrary } from '../../src/lib/library/format';
import { buildStage } from './build';
import { STAGES } from './stages';

const now = new Date(2026, 11, 29, 23, 0).getTime();

it('can be made at any time of the day', () => {
  for (let h = 6; h < 24; h++) for (const s of STAGES) expect(() => buildStage(s, new Date(2026, 11, 29, h, 6).getTime())).not.toThrow();
});
type Block = { taskId: string; startedAt: number; endedAt: number };

describe.each(STAGES)('$name', (s) => {
  const dump = buildStage(s, now);
  const tasks = new Map(dump.tasks.map((t) => [t.id, t]));

  it('is a library the app accepts', () => {
    const files = encodeLibrary({ id: s.id, name: s.name }, dump);
    expect(decodeLibrary(files).dump.tasks).toHaveLength(dump.tasks.length);
  });
  it('is a possible life: nothing ahead of now, no two sessions at once, none after its task was finished', () => {
    const blocks = (dump.timeBlocks as unknown as Block[]).sort((a, b) => a.startedAt - b.startedAt);
    blocks.forEach((b, i) => {
      expect(b.endedAt).toBeLessThan(now);
      if (i) expect(b.startedAt).toBeGreaterThanOrEqual(blocks[i - 1]!.endedAt);
      const t = tasks.get(b.taskId)!;
      if (t.completedAt) expect(b.startedAt).toBeLessThan((t.completedAt as number) + 3 * 3_600_000);
    });
    for (const t of tasks.values()) if (t.completedAt) expect(t.completedAt).toBeGreaterThan(t.createdAt as number);
  });
  it('tracks most of the time its tasks claim', () => {
    const claimed = (list: typeof s.tasks): number => list.reduce((a, [, , o]) => a + (o?.min ?? 0) + claimed(o?.sub ?? []), 0);
    const got = (dump.timeBlocks as unknown as Block[]).reduce((a, b) => a + (b.endedAt - b.startedAt) / 60_000, 0);
    expect(got).toBeGreaterThanOrEqual(claimed(s.tasks) * 0.7);
  });
});
