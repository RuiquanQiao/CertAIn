import { describe, expect, it } from 'vitest';
import type { DelayRecord, Task, TaskRelation, TimeBlock } from '../../src/types/domain';
import { NO_CHANGE, changeProgress, endChange, findHabits, habitNote, habitsReady, mayRaise, startChange, type HabitInput } from '../../src/lib/habits';
import { buildTaskTreeIndex } from '../../src/lib/taskTree';
import { buildStage } from './build';
import { STAGES } from './stages';

const now = new Date(2026, 11, 29, 23, 0).getTime();
export const inputOf = (id: string): HabitInput => {
  const s = STAGES.find((x) => x.id === id)!;
  const d = buildStage(s, now);
  const tasks = d.tasks as unknown as Task[];
  return {
    tasks, index: buildTaskTreeIndex(tasks, d.relations as unknown as TaskRelation[]), blocks: d.timeBlocks as unknown as TimeBlock[],
    delays: d.delays as unknown as DelayRecord[], features: s.views.length + 1 + (s.extras?.length ?? 0), now, startHour: 5,
  };
};
const keys = (id: string) => findHabits(inputOf(id)).map((h) => h.key);

describe('habits, read off the made-up users', () => {
  it('those who have not changed are recognised', () => {
    expect(keys('grad-3b')).toEqual(expect.arrayContaining(['delay', 'tooBig', 'tooMany']));
    expect(keys('late-2')).toContain('delay');
    expect(keys('hours-2b')).toEqual(expect.arrayContaining(['hours', 'tinkering', 'tooMany']));
    expect(keys('work-2')).toContain('tooMany');
    expect(keys('long-2')).toContain('tooBig');
    expect(keys('power-2')).toContain('tinkering');
  });
  it.each(['grad-2', 'grad-3a', 'late-3', 'adhd-3', 'hours-2a', 'work-3', 'long-3', 'care-3', 'power-3', 'exam-3'])('%s: nothing is made up about someone doing fine', (id) => {
    expect(keys(id)).toEqual([]);
  });
  it.each(['grad-1', 'exam-2', 'late-1', 'adhd-1', 'hours-1', 'work-1', 'low-1', 'low-2', 'power-1'])('%s: too early to say anything', (id) => {
    expect(habitsReady(inputOf(id))).toBe('new');
    expect(habitNote(inputOf(id), NO_CHANGE)).toBe('');
  });
  it('someone who has just come back hears nothing about it', () => {
    expect(habitsReady(inputOf('adhd-2'))).toBe('back');
    expect(habitNote(inputOf('adhd-2'), NO_CHANGE)).toContain('不提断了多久');
  });
  it('one change at a time, reviewed when its days are up, and not raised again once turned down', () => {
    const o = inputOf('late-2');
    const c = { habit: 'delay' as const, action: '只定下第一步', startedAt: now, days: 7 };
    const running = startChange(NO_CHANGE, c);
    expect(habitNote(o, running)).toContain('第 1 天，共 7 天');
    const later = { ...o, now: now + 7 * 86_400_000 };
    expect(changeProgress(c, o.tasks, o.index, later.now, 5)).toMatchObject({ day: 8, over: true });
    expect(habitNote(later, running)).toContain('期限已到');
    expect(endChange(running, 'keep', later.now)).toMatchObject({ current: undefined, past: [{ outcome: 'keep' }] });
    expect(mayRaise({ ...NO_CHANGE, declined: { delay: now } }, 'delay', now + 86_400_000)).toBe(false);
    expect(habitNote(o, { ...NO_CHANGE, declined: { delay: now } })).not.toContain('一再后挪');
  });
});
