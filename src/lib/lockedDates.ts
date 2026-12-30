import type { Task, TaskTypeOption } from '@/types/domain';

/**
 * Types whose deadline the outside world set: an assignment, an exam. Nothing
 * in the app moves such a date, and the assistant may propose it only on the
 * user's own words (docs/ai-agent.md 2.14). Mission is one from the start;
 * the user decides for every type, in the table's type menu.
 *
 * Kept here rather than passed around: planning runs in the background, far
 * from the React state the types live in (hooks/useTaskTypes.tsx keeps this).
 */
export const locksDate = (o: TaskTypeOption): boolean => o.fixedDeadline ?? o.id === 'mission';

let types: ReadonlySet<string> = new Set(['mission']);
export const setLockingTypes = (options: TaskTypeOption[]): void => {
  types = new Set(options.filter(locksDate).map((o) => o.id));
};
export const typeLocks = (type: string | undefined): boolean => type !== undefined && types.has(type);
export const dateLocked = (t: Pick<Task, 'type'>): boolean => typeLocks(t.type);

/** Were these the user's words? Spaces, case and punctuation do not matter. */
export function saidByUser(quote: unknown, said: readonly string[]): boolean {
  if (typeof quote !== 'string') return false;
  const plain = (s: string) => s.toLowerCase().replace(/[\s\p{P}]/gu, '');
  const q = plain(quote);
  return q.length >= 4 && said.some((s) => plain(s).includes(q));
}
