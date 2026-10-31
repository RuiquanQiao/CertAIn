import { useCallback, useEffect, useState } from 'react';
import { store } from '@/db';
import type { JournalEntry } from '@/types/domain';

/**
 * Loads daily reflection journal entries (newest first). Re-reads on mount —
 * which covers the realistic flow, since writing a reflection happens in the
 * Agent view and viewing it happens after switching to Analytics (a remount).
 * `refresh` is exposed for in-place updates (e.g. after deleting an entry).
 */
export function useJournals(): {
  journals: JournalEntry[];
  refresh: () => Promise<void>;
  remove: (id: string) => Promise<void>;
} {
  const [journals, setJournals] = useState<JournalEntry[]>([]);

  const refresh = useCallback(async () => {
    const all = await store.listJournals();
    setJournals(all);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const remove = useCallback(
    async (id: string) => {
      await store.deleteJournal(id);
      await refresh();
    },
    [refresh],
  );

  return { journals, refresh, remove };
}
