import { mirrorPref } from '@/lib/prefsVault';
import { localDateString } from '@/lib/calendarDays';

/**
 * What the user asks of the assistant itself (docs/ai-agent.md 2.11), one entry
 * each. CertAIn's own rules in the system prompt are defaults; these win over
 * them. Kept with the open library, never in the AI service's own memory or
 * configuration, so they hold whichever service answers.
 */
export const RULES_KEY = 'certain.agentRules.v1';
export const RULES_EVENT = 'certain:agent-rules';

/** The defaults worth arguing for: what CertAIn believes about getting things
 *  done. The value is what the model is told; the page has its own words. */
export const PRINCIPLES = {
  finish: '每个任务有明确的完成标准',
  dates: '要做的任务有结束日期',
  results: '按做得完的成果拆分，不照搬目录',
  three: '一天最多选定三件事',
  count: '只看完成了哪些事，不以时长衡量',
} as const;
export type Principle = keyof typeof PRINCIPLES;
const isPrinciple = (x: unknown): x is Principle => typeof x === 'string' && Object.hasOwn(PRINCIPLES, x);

export interface Rule {
  text: string;
  /** The principle it sets aside, against advice. Kept so that the assistant can
   *  bring it up when it turns out to cost the user, and so that the way back is short. */
  over?: Principle;
  /** When it was set aside. */
  since?: number;
}

const tidy = (list: unknown): Rule[] => {
  const seen = new Set<string>();
  return (Array.isArray(list) ? list : []).flatMap((x: Partial<Rule> | null) => {
    const text = typeof x?.text === 'string' ? x.text.replace(/\s+/g, ' ').trim() : '';
    if (!text || seen.has(text)) return [];
    seen.add(text);
    return [{ text, ...(isPrinciple(x!.over) ? { over: x!.over, ...(typeof x!.since === 'number' ? { since: x!.since } : {}) } : {}) }];
  });
};

export function getRules(): Rule[] {
  try {
    return tidy(JSON.parse(window.localStorage.getItem(RULES_KEY) ?? '[]'));
  } catch {
    return [];
  }
}

export function setRules(list: Rule[]): void {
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
export function changeRule(list: Rule[], o: { text?: string; old?: string; over?: Principle }, now: number): Rule[] {
  const at = o.old === undefined ? -1 : list.findIndex((r) => r.text === o.old);
  if (!o.text) return list.filter((_, i) => i !== at);
  const was = list[at];
  const next: Rule = { text: o.text, ...(o.over ? { over: o.over, since: was?.over === o.over ? was.since : now } : {}) };
  return tidy(at < 0 ? [...list, next] : list.map((r, i) => (i === at ? next : r)));
}

/** For the end of any prompt that proposes or writes something. */
export function rulesNote(rules: Rule[]): string {
  if (!rules.length) return '';
  return [
    '=== 用户的要求（优先于以上全部默认做法，与之冲突时照这里做） ===',
    ...rules.map((r, i) =>
      `${i + 1}. ${r.text}${r.over ? `（放弃了默认做法「${PRINCIPLES[r.over]}」${r.since ? `，${localDateString(r.since)} 起` : ''}；劝过，他坚持）` : ''}`),
  ].join('\n');
}
