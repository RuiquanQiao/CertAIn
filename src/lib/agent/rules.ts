import { mirrorPref } from '@/lib/prefsVault';

/**
 * What the user asks of the assistant itself (docs/ai-agent.md 2.11), one entry
 * each. CertAIn's own rules in the system prompt are defaults; these win over
 * them. Kept with the open library, never in the AI service's own memory or
 * configuration, so they hold whichever service answers.
 */
export const RULES_KEY = 'certain.agentRules.v1';
export const RULES_EVENT = 'certain:agent-rules';

const tidy = (list: unknown): string[] => {
  const seen = new Set<string>();
  return (Array.isArray(list) ? list : []).flatMap((x) => {
    const s = typeof x === 'string' ? x.replace(/\s+/g, ' ').trim() : '';
    if (!s || seen.has(s)) return [];
    seen.add(s);
    return [s];
  });
};

export function getRules(): string[] {
  try {
    return tidy(JSON.parse(window.localStorage.getItem(RULES_KEY) ?? '[]'));
  } catch {
    return [];
  }
}

export function setRules(list: string[]): void {
  const raw = JSON.stringify(tidy(list));
  try {
    window.localStorage.setItem(RULES_KEY, raw);
    mirrorPref(RULES_KEY, raw);
  } catch {
    /* no storage: nothing to keep it in */
  }
  window.dispatchEvent(new Event(RULES_EVENT));
}

/** Add `text`, or put it in place of `old`; without `text`, take `old` away.
 *  `old` is found by its words: the list may have changed since it was shown. */
export function changeRule(list: string[], o: { text?: string; old?: string }): string[] {
  const at = o.old === undefined ? -1 : list.indexOf(o.old);
  if (!o.text) return list.filter((_, i) => i !== at);
  return tidy(at < 0 ? [...list, o.text] : list.map((r, i) => (i === at ? o.text! : r)));
}

/** For the end of any prompt that proposes or writes something. */
export function rulesNote(rules: string[]): string {
  if (!rules.length) return '';
  return [
    '=== 用户的要求（优先于以上全部默认做法，与之冲突时照这里做） ===',
    ...rules.map((r, i) => `${i + 1}. ${r}`),
  ].join('\n');
}
