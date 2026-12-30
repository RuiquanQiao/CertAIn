import { describe, expect, it } from 'vitest';
import { calendarUrl } from './calendarLink';

const at = (h: number, m: number) => new Date(2027, 0, 5, h, m).getTime();
const q = (u: string | undefined) => new URL(u!).searchParams;

describe('a task on the user\'s own calendar', () => {
  it('a date without a time is an all-day event', () => {
    const t = { title: '交材料 A+B & C', deadline: at(23, 59) };
    const o = calendarUrl('outlook', t)!;
    expect(o).not.toMatch(/\+/);
    expect(Object.fromEntries(q(o))).toMatchObject({ subject: '交材料 A+B & C', startdt: '2027-01-05', enddt: '2027-01-06', allday: 'true' });
    expect(q(calendarUrl('google', t)).get('dates')).toBe('20270105/20270106');
  });
  it('a time ends the event there, as long as the estimate', () => {
    const t = { title: 'x', deadline: at(15, 0), estimateMinutes: 45, doneWhen: '带上护照' };
    const o = q(calendarUrl('office', t));
    expect([Date.parse(o.get('startdt')!), Date.parse(o.get('enddt')!)]).toEqual([at(14, 15), at(15, 0)]);
    expect(o.get('body')).toBe('带上护照');
    expect(o.get('allday')).toBeNull();
    expect(q(calendarUrl('google', t)).get('dates')).toMatch(/^\d{8}T\d{6}Z\/\d{8}T\d{6}Z$/);
  });
  it('without a date there is nothing to put there', () => expect(calendarUrl('google', { title: 'x' })).toBeUndefined());
});
