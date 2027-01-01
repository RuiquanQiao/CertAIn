import { invoke } from '@tauri-apps/api/core';
import { hasFolders, joinPath } from '@/lib/library/native';
import { activeLibrary } from '@/lib/library/registry';

/**
 * Words passed on by another tool (docs/ai-agent.md 6.2): a coding agent the
 * user has been talking to, a dictation program, a shortcut. Each is a text
 * file put into `inbox/` in the library's folder; here it becomes a message in
 * the one conversation, marked with who passed it on, and the file goes.
 */
export interface Passed {
  name: string;
  text: string;
  /** Who passed it on. */
  via: string;
}
export const inboxPath = (): string | null => {
  const { dir } = activeLibrary();
  return hasFolders() && dir ? joinPath(dir, 'inbox') : null;
};
/** `via: …` on the first line says who it is from. */
export function readPassed(name: string, raw: string): Passed | null {
  const text = raw.replace(/^\uFEFF/, '').trim();
  const m = /^via:\s*(.+?)\s*(?:\r?\n|$)/i.exec(text);
  const body = (m ? text.slice(m[0].length) : text).trim();
  return body ? { name, text: body, via: (m?.[1] ?? '').slice(0, 40) } : null;
}
/** The oldest that is waiting. */
export async function nextPassed(): Promise<Passed | null> {
  const { dir } = activeLibrary();
  if (!hasFolders() || !dir) return null;
  for (const { name, text } of await invoke<{ name: string; text: string }[]>('inbox_list', { dir })) {
    const p = readPassed(name, text);
    if (p) return p;
  }
  return null;
}
export const passedOn = (name: string) => invoke<void>('inbox_done', { dir: activeLibrary().dir, name });
