import { useCallback, useEffect, useState } from 'react';
import { store } from '@/db';
import { onRecords } from '@/lib/agent/records';
import type { ManualGame } from '@/types/domain';

/**
 * The games the user added by hand to the ranked record (`ManualGame`) — the
 * ones played away from the desk, with no timer behind them.
 *
 * Loaded oldest-first like every other ladder input. Each writer re-reads the
 * table afterwards: these are clicks on a short list, not a stream worth
 * keeping optimistic state for.
 */
export function useManualGames(): {
  games: ManualGame[];
  add: (input: Omit<ManualGame, 'id' | 'createdAt' | 'updatedAt'>) => Promise<ManualGame>;
  update: (
    id: string,
    patch: Partial<Pick<ManualGame, 'title' | 'mode' | 'playedAt'>>,
  ) => Promise<void>;
  remove: (id: string) => Promise<void>;
} {
  const [games, setGames] = useState<ManualGame[]>([]);

  const refresh = useCallback(async () => {
    setGames(await store.listManualGames());
  }, []);

  useEffect(() => {
    void refresh();
    return onRecords(() => void refresh());
  }, [refresh]);

  const add = useCallback(
    async (input: Omit<ManualGame, 'id' | 'createdAt' | 'updatedAt'>) => {
      const game = await store.createManualGame(input);
      await refresh();
      return game;
    },
    [refresh],
  );

  const update = useCallback(
    async (id: string, patch: Partial<Pick<ManualGame, 'title' | 'mode' | 'playedAt'>>) => {
      await store.updateManualGame(id, patch);
      await refresh();
    },
    [refresh],
  );

  const remove = useCallback(
    async (id: string) => {
      await store.deleteManualGame(id);
      await refresh();
    },
    [refresh],
  );

  return { games, add, update, remove };
}
