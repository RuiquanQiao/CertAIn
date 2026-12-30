import { useSyncExternalStore } from 'react';
import { store } from '@/db';
import type { TimeBlock } from '@/types/domain';
import { diff, snapshot, startOfDay, type Change, type Outlook, type Snapshot } from './blueprint';

/**
 * What became of the blueprint, day by day (docs/ai-agent.md 2.16). A day is
 * compared with how things stood when the day before ended, so a plan being
 * typed in, or an estimate changed three times, leaves one entry and not many.
 */
const KEY = 'certain.blueprint.v1';
const DAYS = 90;
interface Ledger {
  base?: Snapshot;
  now?: Snapshot;
  /** How today differs so far. */
  today?: Change;
  past: Change[];
}
let state: Ledger | null = null;
const listeners = new Set<() => void>();
const set = (s: Ledger) => {
  state = s;
  for (const l of listeners) l();
};
export const theLedger = () => state;
export const useLedger = () => useSyncExternalStore((l) => (listeners.add(l), () => void listeners.delete(l)), theLedger);
export async function loadLedger(): Promise<void> {
  const s = await store.getKV<Partial<Ledger>>(KEY);
  set({ ...s, past: Array.isArray(s?.past) ? s.past : [] });
}

const worked = (blocks: TimeBlock[], from: number, to: number, now: number): number =>
  blocks.reduce((n, b) => n + Math.max(0, Math.min(b.endedAt ?? now, to) - Math.max(b.startedAt, from)), 0) / 60_000;

/** Bring it up to date. Returns today's change, if there is one. */
export async function keepLedger(o: Outlook, blocks: TimeBlock[], startHour: number, now: number): Promise<Change | null> {
  if (!state) await loadLedger();
  const cur = snapshot(o);
  let s = state!;
  if (!s.base || !s.now) s = { ...s, base: cur, now: cur };
  if (cur.day > s.now!.day) s = { base: s.now, now: cur, past: [...(s.today ? [s.today] : []), ...s.past].slice(0, DAYS) };
  const today = diff(s.base!, cur, worked(blocks, startOfDay(s.base!.day, startHour), startOfDay(cur.day, startHour), now));
  const next: Ledger = { base: s.base, now: cur, past: s.past, ...(today ? { today } : {}) };
  if (JSON.stringify(next) !== JSON.stringify(state)) {
    set(next);
    await store.setKV(KEY, next);
  }
  return today;
}
export const resetLedgerForTest = () => void (state = null);
