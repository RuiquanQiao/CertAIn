import { describe, expect, it } from 'vitest';
import type { TaskRelation } from '../../src/types/domain';
import { buildScale, SIZE } from './scale';

describe('the made-up heavy library', () => {
  const d = buildScale(new Date(2026, 11, 30, 14).getTime());
  it('has as many rows as a heavy user has', () => {
    const rel = d.relations as unknown as TaskRelation[];
    expect({
      tasks: d.tasks.length, contains: rel.filter((r) => r.type === 'contains').length, precedes: rel.filter((r) => r.type === 'precedes').length,
      timeBlocks: d.timeBlocks.length, estimates: d.estimates.length, delays: d.delays.length, sessionResults: d.sessionResults.length,
      sessionKda: d.sessionKda.length, stackEvents: d.stackEvents.length, scheduleLogs: d.scheduleLogs.length, tokenUsage: d.tokenUsage.length, days: SIZE.days,
    }).toEqual(SIZE);
  });
  it('gives every child one parent, and every id once', () => {
    const kids = (d.relations as unknown as TaskRelation[]).filter((r) => r.type === 'contains').map((r) => r.toTaskId);
    expect(new Set(kids).size).toBe(kids.length);
    expect(new Set(d.tasks.map((t) => t.id)).size).toBe(d.tasks.length);
  });
});
