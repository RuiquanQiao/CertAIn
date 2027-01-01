import { useSyncExternalStore } from 'react';
import { store } from '@/db';
import type { ChatMessage } from '@/lib/ai/provider';

/**
 * What the user has said that is to be acted on, and where each of it went
 * (docs/ai-agent.md 4.6). Told of ten things at once, someone has to be able to
 * see that the tenth was written down too. Filled in by the same reading that
 * keeps the memory true (learn.ts); what that finds nowhere goes into the
 * notebook, so nothing said is left without a place.
 */
export type Landed =
  | { kind: 'task'; id: string }
  | { kind: 'note'; id: string }
  /** Among the proposals of the message written at `at`. */
  | { kind: 'proposal'; at: number }
  /** Part of what is known of the user. */
  | { kind: 'known' }
  /** Part of how he wants to be worked with (rules.ts). */
  | { kind: 'way' }
  /** Dealt with in the reply itself. */
  | { kind: 'said' };
export interface Heard {
  id: string;
  /** When it was said. */
  at: number;
  text: string;
  /** The user's own words. */
  said: string;
  to: Landed;
  /** The matter it belongs to (topics.ts). Empty: to none of them; absent: not
   *  sorted yet. */
  topic?: string;
}
const KEY = 'certain.heard.v1';
const KEEP = 400;
let data: Heard[] = [];
let ready = false;
const listeners = new Set<() => void>();
export const theHeard = () => data;
export const useHeard = () => useSyncExternalStore((l) => (listeners.add(l), () => void listeners.delete(l)), theHeard);
let loading: Promise<void> | null = null;
export function loadHeard(): Promise<void> {
  loading ??= store.getKV<Heard[]>(KEY).then((raw) => {
    data = (Array.isArray(raw) ? raw : []).filter((x) => x && typeof x.id === 'string' && typeof x.at === 'number' && typeof x.text === 'string' && typeof x.to?.kind === 'string');
    ready = true;
    for (const l of listeners) l();
  });
  loading.catch(() => (loading = null));
  return loading;
}
async function save(next: Heard[]): Promise<void> {
  if (!ready) throw new Error('what was heard has not been read');
  data = next.slice(0, KEEP);
  for (const l of listeners) l();
  await store.setKV(KEY, data);
}
/** Said again, it is one matter, and where it went last counts. */
export async function hear(list: Omit<Heard, 'id'>[]): Promise<void> {
  await loadHeard();
  if (!list.length) return;
  const fresh = list.map((x) => {
    const before = data.find((y) => y.text === x.text)?.topic;
    return { ...x, id: crypto.randomUUID().slice(0, 8), ...(before ? { topic: before } : {}) };
  });
  const again = (x: Heard) => fresh.some((f) => f.text === x.text);
  await save([...fresh.reverse(), ...data.filter((x) => !again(x))]);
}
/** Which matter each belongs to, as the contents were written. */
export async function sortHeard(to: ReadonlyMap<string, string>): Promise<void> {
  await loadHeard();
  if (to.size) await save(data.map((x) => (to.has(x.id) ? { ...x, topic: to.get(x.id)! } : x)));
}
export async function unhear(id: string): Promise<void> {
  await loadHeard();
  await save(data.filter((x) => x.id !== id));
}

/** Where it stands now: a proposal has been answered since, a task finished. */
export type Standing = { kind: 'task'; id: string } | { kind: 'note'; id: string } | { kind: 'waiting' | 'declined' | 'gone' | 'known' | 'way' | 'said' };
export function standingOf(x: Heard, o: { tasks: ReadonlySet<string>; notes: ReadonlySet<string>; messages: readonly ChatMessage[] }): Standing {
  const { to } = x;
  if (to.kind === 'task') return o.tasks.has(to.id) ? to : { kind: 'gone' };
  if (to.kind === 'note') return o.notes.has(to.id) ? to : { kind: 'gone' };
  if (to.kind !== 'proposal') return to;
  const m = o.messages.find((y) => y.at === to.at);
  if (!m?.ops) return { kind: 'gone' };
  if (!m.opsStatus) return { kind: 'waiting' };
  if (m.opsStatus !== 'accepted') return { kind: 'declined' };
  const made = m.createdIds?.find((id) => o.tasks.has(id));
  return made ? { kind: 'task', id: made } : { kind: 'said' };
}

/** Only for tests. */
export const resetHeardForTest = () => {
  data = [];
  ready = false;
  loading = null;
};
