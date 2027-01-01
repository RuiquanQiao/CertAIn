import { useCallback, useEffect, useRef, useState } from 'react';
import { store } from '@/db';
import { onRecords } from '@/lib/agent/records';
import type { SessionKda } from '@/types/domain';

/** The three counters, in the order they're written and read. */
export interface KdaCounts {
  kills: number;
  deaths: number;
  assists: number;
}

export type KdaField = keyof KdaCounts;

const ZERO: KdaCounts = { kills: 0, deaths: 0, assists: 0 };

/**
 * One sitting's K/D/A, loaded by session id and bumped a point at a time.
 *
 * The counters are the user's own scoring of how a session is going, and they
 * are deliberately **not** attached to any lap (`SessionKda` in
 * `types/domain.ts`): a kill is a subjective call about the sitting, not about
 * whichever task the clock was on when you decided it.
 *
 * State is optimistic — the number moves the instant you click, the write
 * follows. A counter you have to wait for is a counter you stop using, and
 * there is nothing here worth a spinner.
 *
 * @param sessionId  the session's first block id, or undefined when no session
 *                   is running (then this hook holds zeros and ignores bumps).
 * @param startedAt  the session's start, denormalised into the row so a list
 *                   can order sittings without re-deriving them from blocks.
 */
export function useSessionKda(
  sessionId: string | undefined,
  startedAt: number | undefined,
): { kda: KdaCounts; bump: (field: KdaField, delta: number) => void } {
  const [kda, setKda] = useState<KdaCounts>(ZERO);
  // The live values, so a burst of clicks writes what the user actually sees
  // rather than what React state had settled on when each handler was created.
  const latest = useRef<KdaCounts>(ZERO);

  useEffect(() => {
    let alive = true;
    if (!sessionId) {
      latest.current = ZERO;
      setKda(ZERO);
      return;
    }
    void store.getSessionKda(sessionId).then((row?: SessionKda) => {
      if (!alive) return;
      const next = row
        ? { kills: row.kills, deaths: row.deaths, assists: row.assists }
        : ZERO;
      latest.current = next;
      setKda(next);
    });
    return () => {
      alive = false;
    };
  }, [sessionId]);

  const bump = useCallback(
    (field: KdaField, delta: number) => {
      if (!sessionId || startedAt === undefined) return;
      // Never below zero: these are counts of things that happened, and "minus
      // one death" is a correction, not a debt.
      const next = { ...latest.current, [field]: Math.max(0, latest.current[field] + delta) };
      if (next[field] === latest.current[field]) return;
      latest.current = next;
      setKda(next);
      void store.putSessionKda({ sessionId, startedAt, ...next });
    },
    [sessionId, startedAt],
  );

  return { kda, bump };
}

/**
 * Every sitting the user has scored, keyed by session id.
 *
 * Read-only and loaded once: the Analytics rating queue shows a session's K/D/A
 * beside it while you decide win or loss. The numbers are **evidence you wrote
 * for yourself**, never an input to the verdict — nothing here computes a
 * result from them (`SessionKda`, rule 2).
 */
export function useAllSessionKda(): {
  byId: Map<string, KdaCounts>;
  bump: (sessionId: string, startedAt: number, field: KdaField, delta: number) => void;
} {
  const [byId, setById] = useState<Map<string, KdaCounts>>(() => new Map());
  const latest = useRef<Map<string, KdaCounts>>(new Map());
  useEffect(() => {
    let alive = true;
    const read = () => void store.listSessionKda().then((rows) => {
      if (!alive) return;
      const m = new Map(
        rows.map((r) => [r.sessionId, { kills: r.kills, deaths: r.deaths, assists: r.assists }]),
      );
      latest.current = m;
      setById(m);
    });
    read();
    const off = onRecords(read);
    return () => {
      alive = false;
      off();
    };
  }, []);

  const bump = useCallback(
    (sessionId: string, startedAt: number, field: KdaField, delta: number) => {
      const cur = latest.current.get(sessionId) ?? ZERO;
      const next = { ...cur, [field]: Math.max(0, cur[field] + delta) };
      if (next[field] === cur[field]) return;
      const m = new Map(latest.current);
      m.set(sessionId, next);
      latest.current = m;
      setById(m);
      void store.putSessionKda({ sessionId, startedAt, ...next });
    },
    [],
  );

  return { byId, bump };
}
