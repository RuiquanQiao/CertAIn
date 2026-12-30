/**
 * Long-term memory — a single human-readable markdown document about the user
 * (goals, courses/projects, rhythm, preferences). Modelled on the CLAUDE.md /
 * MEMORY.md pattern: injected into the agent's system prompt every turn, kept up
 * to date by the agent itself (`learn.ts`, each change on record), and the user
 * can edit it freely in the profile modal.
 *
 * Belongs to the open library: localStorage is the fast copy, the library's
 * key-value table the lasting one (lib/library/prefs.ts). Writes fire
 * a `certain:memory` event so every `useAgentMemory` instance stays in sync
 * within the tab; `storage` covers other tabs.
 */
import type { AIProvider } from '@/lib/ai/provider';
import { mirrorPref } from '@/lib/prefsVault';

export const MEMORY_KEY = 'certain.agentMemory.v1';
export const MEMORY_EVENT = 'certain:memory';

/** The headings the assistant files facts under: what is needed to treat this
 *  one person well, not a questionnaire. 志向 comes first: what all of it is for,
 *  in his own words, of which the goals are only the means. Others the user wrote stay as they are. */
export const MEMORY_SECTIONS = ['志向', '处境', '目标', '能力与基础', '作息与节奏', '脾性与相处方式', '在办的事', '其他应用里管理的事'] as const;

export function getMemory(): string {
  if (typeof window === 'undefined') return '';
  try {
    return window.localStorage.getItem(MEMORY_KEY) ?? '';
  } catch {
    return '';
  }
}

export function setMemory(text: string): void {
  try {
    window.localStorage.setItem(MEMORY_KEY, text);
    mirrorPref(MEMORY_KEY, text);
  } catch {
    /* swallow */
  }
  window.dispatchEvent(new Event(MEMORY_EVENT));
}

export interface Fact {
  text: string;
  section?: string;
}
const BULLET = /^\s*[-*•]\s+/;
const HEADING = /^#{1,6}\s+/;
const same = (a: string, b: string) => a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim();
/** The lines that say something, each with the heading it stands under. The
 *  user may write as they like: a line without a bullet counts too. */
export function factsOf(memory: string): Fact[] {
  let section: string | undefined;
  return memory.split('\n').flatMap((l): Fact[] => {
    if (HEADING.test(l)) return (section = l.replace(HEADING, '').trim()), [];
    const text = l.replace(BULLET, '').trim();
    return text ? [{ text, ...(section ? { section } : {}) }] : [];
  });
}

/** `memory` with one fact added (`now`), rewritten (`was` and `now`) or taken
 *  away (`was`). Every other line stays as the user left it. Null when `was` is
 *  no longer there. */
export function withFact(memory: string, c: { was?: string; now?: string; section?: string }): string | null {
  const now = c.now?.replace(/\s+/g, ' ').trim();
  const lines = memory.split('\n');
  if (c.was) {
    let under: string | undefined;
    const at = lines.findIndex((l) => {
      if (HEADING.test(l)) return (under = l.replace(HEADING, '').trim()), false;
      return same(l.replace(BULLET, ''), c.was!);
    });
    if (at < 0) return null;
    if (now && (!c.section || c.section === under)) {
      lines[at] = `${BULLET.exec(lines[at]!)?.[0] ?? ''}${now}`;
      return lines.join('\n');
    }
    lines.splice(at, 1);
    // A heading with nothing left under it goes too.
    let h = at - 1;
    while (h >= 0 && !lines[h]!.trim()) h--;
    let n = at;
    while (n < lines.length && !lines[n]!.trim()) n++;
    if (h >= 0 && HEADING.test(lines[h]!) && (n >= lines.length || HEADING.test(lines[n]!))) lines.splice(h, n - h);
    const rest = lines.join('\n').replace(/\s+$/, '');
    return now ? withFact(rest, { now, section: c.section }) : rest;
  }
  if (!now || factsOf(memory).some((f) => same(f.text, now))) return memory;
  const bullet = `- ${now}`;
  const section = c.section?.trim();
  if (!section) {
    // Above the first heading: below it, it would belong to that section.
    const h = lines.findIndex((l) => HEADING.test(l));
    if (h < 0) return `${memory.replace(/\s+$/, '')}\n${bullet}`.replace(/^\n+/, '');
    const top = lines.slice(0, h).join('\n').trim();
    return `${top ? `${top}\n` : ''}${bullet}\n\n${lines.slice(h).join('\n')}`;
  }
  const h = lines.findIndex((l) => HEADING.test(l) && l.replace(HEADING, '').trim() === section);
  if (h >= 0) {
    let end = lines.findIndex((l, i) => i > h && HEADING.test(l));
    if (end < 0) end = lines.length;
    while (end > h + 1 && !lines[end - 1]!.trim()) end--;
    lines.splice(end, 0, bullet);
    return lines.join('\n');
  }
  // What all of it is for comes first.
  if (section === MEMORY_SECTIONS[0]) return `## ${section}\n${bullet}${memory.trim() ? `\n\n${memory.replace(/^\s+/, '')}` : ''}`;
  return `${memory.replace(/\s+$/, '')}\n\n## ${section}\n${bullet}`.replace(/^\n+/, '');
}

/** For proposals of earlier versions, still waiting for an answer. */
export function appendMemoryFact(text: string, section?: string): void {
  const next = withFact(getMemory(), { now: text, section });
  if (next !== null) setMemory(next);
}

/**
 * Ask the model to tidy the whole memory doc — merge duplicates, resolve
 * contradictions (keep the more recent/specific), drop stale or one-off
 * trivia, group under `## ` headings, keep it tight. Returns the cleaned
 * markdown for the user to review before replacing (never auto-applied).
 */
export async function consolidateMemory(provider: AIProvider, memory: string): Promise<string> {
  const res = await provider.chat({
    messages: [
      {
        role: 'system',
        content: [
          '你在整理一份「关于用户的长期记忆」（markdown）。',
          `要求：合并重复条目；消解矛盾（保留更近/更具体的说法）；删掉过时或一次性的琐碎信息；按「## 小标题」归类，优先用这几节：${MEMORY_SECTIONS.join(' / ')}；保持简洁。「志向」写的是他最终想得到什么、为什么想要，保留他的原意，不并进「目标」（眼前要做成的具体事）。`,
          '不要臆造记忆里没有的信息。只输出整理后的 markdown 本身，不要任何解释、前后缀或代码块围栏。',
        ].join('\n'),
      },
      { role: 'user', content: memory },
    ],
  });
  return stripFences(res.content).trim();
}

/** Drop a leading/trailing ```markdown fence if the model wrapped its output. */
function stripFences(s: string): string {
  const m = s.match(/```(?:markdown|md)?\s*([\s\S]*?)```/);
  return (m ? m[1]! : s).trim();
}
