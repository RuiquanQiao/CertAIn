import { useSyncExternalStore } from 'react';

/** Reading replies aloud with the system's own voices. */
const KEY = 'certain.agentSpeak.v1';
export const canSpeak = () => typeof window !== 'undefined' && 'speechSynthesis' in window;

const listeners = new Set<() => void>();
let on: boolean | null = null;
export function speaksReplies(): boolean {
  if (on === null) {
    try {
      on = window.localStorage.getItem(KEY) === '1';
    } catch {
      on = false;
    }
  }
  return on && canSpeak();
}
export function setSpeaksReplies(next: boolean): void {
  on = next;
  if (!next && canSpeak()) window.speechSynthesis.cancel();
  try {
    window.localStorage.setItem(KEY, next ? '1' : '0');
  } catch {
    /* lasts until the app closes */
  }
  for (const l of listeners) l();
}
export const useSpeaksReplies = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    speaksReplies,
  );

/** The words of a Markdown text, without its marks. */
export const spokenText = (md: string) =>
  md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s*(?:#{1,6}|>|[-*+]|\d+\.)\s+/gm, '')
    .replace(/[*_`|]/g, '')
    .trim();

/** Read `md` aloud; if something is being read already, that stops. */
export function speak(md: string): void {
  const text = spokenText(md);
  if (!canSpeak() || !text) return;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = /[\u4e00-\u9fff]/.test(text) ? 'zh-CN' : 'en-US';
  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(u);
}
export function toggleSpeak(md: string): void {
  if (canSpeak() && window.speechSynthesis.speaking) window.speechSynthesis.cancel();
  else speak(md);
}
