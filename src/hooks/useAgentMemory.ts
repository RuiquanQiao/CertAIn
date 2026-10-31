import { useCallback, useEffect, useState } from 'react';
import { MEMORY_EVENT, getMemory, setMemory as writeMemory } from '@/lib/agent/memory';

/**
 * Reactive access to the long-term memory doc. Re-reads whenever any code
 * writes it (the `certain:memory` event), so the agent view and the profile
 * editor stay in sync — including after the agent applies a `remember` change.
 */
export function useAgentMemory(): {
  memory: string;
  setMemory: (text: string) => void;
} {
  const [memory, setMem] = useState(getMemory);

  useEffect(() => {
    const onChange = () => setMem(getMemory());
    window.addEventListener(MEMORY_EVENT, onChange);
    window.addEventListener('storage', onChange);
    return () => {
      window.removeEventListener(MEMORY_EVENT, onChange);
      window.removeEventListener('storage', onChange);
    };
  }, []);

  const setMemory = useCallback((text: string) => writeMemory(text), []);
  return { memory, setMemory };
}
