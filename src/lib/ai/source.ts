import { useSyncExternalStore } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';

/**
 * Which AI the app uses: the user's own Claude Code, or an API.
 *
 * Kept on this machine rather than in the library: whether Claude Code is
 * installed and signed in is a fact about the machine. Until the user picks
 * one, it is Claude Code where that is ready to use and the API otherwise.
 */
export type AiSource = 'claude' | 'api';
export type ClaudeState = 'unknown' | 'ready' | 'loggedOut' | 'missing';

const SOURCE_KEY = 'certain.ai.source';
const MODEL_KEY = 'certain.ai.claudeModel';

let state: ClaudeState = 'unknown';
let plan: string | null = null;
let version = 0;
const listeners = new Set<() => void>();
const changed = () => {
  version++;
  listeners.forEach((l) => l());
};
const read = (key: string): string => {
  try {
    return window.localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
};
const write = (key: string, value: string) => {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* the choice then lasts until the app closes */
  }
  changed();
};

/** Claude Code is a program on the computer: only the desktop app can run it. */
export const canUseClaude = (): boolean => isTauri();
export const claudeState = (): ClaudeState => (canUseClaude() ? state : 'missing');
export const claudePlan = () => plan;
export const claudeModel = () => read(MODEL_KEY);
export const setClaudeModel = (m: string) => write(MODEL_KEY, m);
export const setAiSource = (s: AiSource) => write(SOURCE_KEY, s);

export function aiSource(): AiSource {
  if (!canUseClaude()) return 'api';
  const picked = read(SOURCE_KEY);
  if (picked === 'claude' || picked === 'api') return picked;
  return state === 'ready' || state === 'unknown' ? 'claude' : 'api';
}

let checking: Promise<void> | null = null;
/** Ask the computer whether Claude Code is there and signed in. */
export function checkClaude(): Promise<void> {
  if (!canUseClaude()) return Promise.resolve();
  checking ??= invoke<{ installed: boolean; loggedIn: boolean; plan: string | null }>('claude_status')
    .then(
      (s) => {
        state = !s.installed ? 'missing' : s.loggedIn ? 'ready' : 'loggedOut';
        plan = s.plan;
      },
      () => {
        state = 'missing';
      },
    )
    .finally(() => {
      checking = null;
      changed();
    });
  return checking;
}

/** Re-render when the source, its state or the model changes. */
export function useAiSource(): AiSource {
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => version,
  );
  return aiSource();
}
