/**
 * Long-term memory — a single human-readable markdown document about the user
 * (goals, courses/projects, rhythm, preferences). Modelled on the CLAUDE.md /
 * MEMORY.md pattern: injected into the agent's system prompt every turn, the
 * agent appends durable facts to it (as a reviewable change), and the user can
 * edit it freely in the profile modal.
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

/**
 * Append a single fact as a bullet, under `## section` when given (creating the
 * heading if absent) — append-only so the agent never clobbers existing memory.
 * Wholesale edits / consolidation are the user's job (or a future cleanup pass).
 */
export function appendMemoryFact(text: string, section?: string): void {
  const fact = text.trim();
  if (!fact) return;
  const bullet = `- ${fact}`;
  let mem = getMemory();
  const heading = section?.trim() ? `## ${section.trim()}` : null;

  if (heading) {
    const idx = mem.indexOf(heading);
    if (idx >= 0) {
      // Insert at the end of that section (before the next `## ` or EOF).
      const after = idx + heading.length;
      const next = mem.indexOf('\n## ', after);
      const insertAt = next === -1 ? mem.length : next;
      mem = `${mem.slice(0, insertAt).replace(/\s+$/, '')}\n${bullet}\n${mem.slice(insertAt)}`;
    } else {
      mem = `${mem.replace(/\s+$/, '')}\n\n${heading}\n${bullet}`;
    }
  } else {
    mem = `${mem.replace(/\s+$/, '')}\n${bullet}`;
  }
  setMemory(mem.replace(/^\n+/, ''));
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
