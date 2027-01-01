import { useCallback, useEffect, useMemo, useState } from 'react';
import { store } from '@/db';
import { onRecords } from '@/lib/agent/records';
import type { SessionResult, SessionVerdictValue } from '@/types/domain';

/**
 * The user's win/loss/skip verdicts on past work sessions — the ranked ladder's
 * only persisted input (`lib/rank.ts`, Analytics `rankClimb` block).
 *
 * Loaded oldest-first, which is the order the ladder must replay them in. Also
 * exposes a by-session-id map so the block can tell "already judged" sessions
 * from the ones still queued for a verdict, in O(1) per session.
 *
 * `rate(sessionId, startedAt, verdict)` upserts; passing `null` un-judges the
 * session and puts it back in the queue (X3 — a call the user made is a call
 * the user can take back).
 */
export function useSessionResults(): {
  results: SessionResult[];
  byId: Map<string, SessionResult>;
  refresh: () => Promise<void>;
  rate: (
    sessionId: string,
    startedAt: number,
    verdict: SessionVerdictValue | null,
  ) => Promise<void>;
} {
  const [results, setResults] = useState<SessionResult[]>([]);

  const refresh = useCallback(async () => {
    setResults(await store.listSessionResults());
  }, []);

  useEffect(() => {
    void refresh();
    return onRecords(() => void refresh());
  }, [refresh]);

  const rate = useCallback(
    async (sessionId: string, startedAt: number, verdict: SessionVerdictValue | null) => {
      if (verdict === null) await store.deleteSessionResult(sessionId);
      else await store.putSessionResult({ sessionId, startedAt, verdict });
      await refresh();
    },
    [refresh],
  );

  const byId = useMemo(() => new Map(results.map((r) => [r.sessionId, r])), [results]);

  return { results, byId, refresh, rate };
}
