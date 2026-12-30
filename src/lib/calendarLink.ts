import type { Task } from '@/types/domain';

/**
 * Puts one task on the calendar the user already looks at (docs/ai-agent.md
 * 2.12). A link to that calendar's own new-event page with everything filled
 * in: nothing to export or import, no account to connect, and it reaches the
 * phone through the calendar itself. The user presses save there.
 */
export type CalendarService = 'outlook' | 'office' | 'google';
export const CALENDARS: CalendarService[] = ['outlook', 'office', 'google'];

const MIN = 60_000;
const p2 = (n: number) => String(n).padStart(2, '0');
const day = (d: Date) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const utc = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}/, '');

export function calendarUrl(to: CalendarService, task: Pick<Task, 'title' | 'deadline' | 'estimateMinutes' | 'doneWhen'>): string | undefined {
  if (task.deadline === undefined) return undefined;
  const end = new Date(task.deadline);
  // A date without a time is stored as the last minute of the day.
  const allDay = end.getHours() === 23 && end.getMinutes() === 59;
  const next = new Date(end.getFullYear(), end.getMonth(), end.getDate() + 1);
  const start = task.deadline - Math.min(12 * 60, Math.max(15, task.estimateMinutes ?? 30)) * MIN;
  const body = task.doneWhen ?? '';
  if (to === 'google') {
    const c = (s: string) => s.replace(/[-:]/g, '');
    const dates = allDay ? `${c(day(end))}/${c(day(next))}` : `${c(utc(start))}/${c(utc(task.deadline))}`;
    return `https://calendar.google.com/calendar/render?${new URLSearchParams({ action: 'TEMPLATE', text: task.title, dates, details: body })}`;
  }
  const q = {
    path: '/calendar/action/compose', rru: 'addevent', subject: task.title, body,
    ...(allDay ? { startdt: day(end), enddt: day(next), allday: 'true' } : { startdt: utc(start), enddt: utc(task.deadline) }),
  };
  // Outlook reads a plus sign as a plus sign.
  const query = new URLSearchParams(q).toString().replace(/\+/g, '%20');
  return `https://${to === 'office' ? 'outlook.office.com' : 'outlook.live.com'}/calendar/0/deeplink/compose?${query}`;
}
