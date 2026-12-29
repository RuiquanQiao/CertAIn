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
/** Tell the screens that show the AI in use to look again. */
export const notifyAi = () => changed();
export const readSetting = (key: string): string => {
  try {
    return window.localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
};
export const writeSetting = (key: string, value: string) => {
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
export const claudeModel = () => readSetting(MODEL_KEY);
export const setClaudeModel = (m: string) => writeSetting(MODEL_KEY, m);
const EFFORT_KEY = 'certain.ai.claudeEffort';
export const claudeEffort = () => readSetting(EFFORT_KEY);
export const setClaudeEffort = (e: string) => writeSetting(EFFORT_KEY, e);
export const CLAUDE_MODELS = ['', 'opus', 'sonnet', 'haiku'] as const;
export const CLAUDE_EFFORTS = ['', 'low', 'medium', 'high', 'xhigh', 'max'] as const;

/** How much of the plan is used up, as Claude last reported it. */
export interface PlanWindow {
  id: string;
  /** 0–1. */
  used: number;
  resetsAt?: number;
}
let usage: PlanWindow[] = [];
export const claudeUsage = () => usage;
export function setClaudeUsage(windows: Record<string, { utilization?: number; resetsAt?: number }> | undefined): void {
  if (!windows) return;
  usage = Object.entries(windows).flatMap(([id, w]) =>
    typeof w.utilization === 'number' ? [{ id, used: w.utilization, ...(w.resetsAt ? { resetsAt: w.resetsAt * 1000 } : {}) }] : [],
  );
  changed();
}
export const setAiSource = (s: AiSource) => writeSetting(SOURCE_KEY, s);

export function aiSource(): AiSource {
  if (!canUseClaude()) return 'api';
  const picked = readSetting(SOURCE_KEY);
  if (picked === 'claude' || picked === 'api') return picked;
  return state === 'ready' || state === 'unknown' ? 'claude' : 'api';
}

/** Claude Code refused to answer for want of a sign-in. Its own status only
 *  says whether a sign-in is stored, not whether it still works. */
let refused = false;
export function claudeRefused(): void {
  refused = true;
  state = 'loggedOut';
  changed();
}

/** Signing in, which happens in the browser. `error` is set when it did not work. */
export interface SignIn {
  id: string | null;
  error: string | null;
}
let signIn: SignIn = { id: null, error: null };
export const claudeSignIn = () => signIn;
const setSignIn = (id: string | null, error: string | null = null) => {
  signIn = { id, error };
  changed();
};

/** Open the sign-in page; again, when it is already waiting, to open it once more. */
export async function signInClaude(): Promise<void> {
  cancelSignIn();
  const id = crypto.randomUUID();
  setSignIn(id);
  let error: string | null = null;
  try {
    await invoke('claude_login', { id });
  } catch (e) {
    error = String(e);
  }
  if (signIn.id !== id) return; // called off, or started afresh
  if (error === null) {
    refused = false;
    await checking; // one begun before the sign-in would report the old state
    await checkClaude();
    if (signIn.id !== id) return;
    // Whoever signs in means to use it, whatever was chosen before.
    if (state === 'ready') writeSetting(SOURCE_KEY, 'claude');
    else error = '';
  }
  setSignIn(null, error);
}
export function cancelSignIn(): void {
  if (!signIn.id) return;
  void invoke('claude_stop', { id: signIn.id });
  setSignIn(null);
}

let checking: Promise<void> | null = null;
/** Ask the computer whether Claude Code is there and signed in. */
export function checkClaude(): Promise<void> {
  if (!canUseClaude()) return Promise.resolve();
  checking ??= invoke<{ installed: boolean; loggedIn: boolean; plan: string | null }>('claude_status')
    .then(
      (s) => {
        state = !s.installed ? 'missing' : s.loggedIn && !refused ? 'ready' : 'loggedOut';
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
