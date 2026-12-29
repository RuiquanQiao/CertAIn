import { useEffect, useState } from 'react';
import { RULES_EVENT, getRules } from '@/lib/agent/rules';

/** The user's own requirements for the assistant, wherever they are changed. */
export function useAgentRules(): string[] {
  const [rules, set] = useState(getRules);
  useEffect(() => {
    const read = () => set(getRules());
    window.addEventListener(RULES_EVENT, read);
    window.addEventListener('storage', read);
    return () => {
      window.removeEventListener(RULES_EVENT, read);
      window.removeEventListener('storage', read);
    };
  }, []);
  return rules;
}
