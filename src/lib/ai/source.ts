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
export const setClaudeModel = (m: string) => writeSetting(MODEL_KEY, m);
const EFFORT_KEY = 'certain.ai.claudeEffort';
export const setClaudeEffort = (e: string) => writeSetting(EFFORT_KEY, e);

/** A model as Claude Code offers it. */
export interface ClaudeModel {
  /** What Claude Code takes for it: `opus`, `claude-opus-4-8`, … */
  value: string;
  /** With its version: `Opus 5.5`. */
  name: string;
  efforts: string[];
  /** Used when nothing is chosen. */
  isDefault: boolean;
  defaultEffort?: string;
}
interface WireModel {
  value?: string;
  resolvedModel?: string;
  displayName?: string;
  supportedEffortLevels?: string[];
}
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

/** `claude-opus-4-8-20260101[1m]` → `Opus 4.8`. */
export function claudeName(id: string): string {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?![\d])/.exec(id);
  return m ? `${m[1]![0]!.toUpperCase()}${m[1]!.slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ''}` : id;
}
/** Claude Code does not report this; the rule is from its documentation
 *  (code.claude.com/docs/en/model-config). What is shown is also what is sent. */
function effortOf(id: string): string {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?!\d)/.exec(id);
  if (!m) return 'high';
  const v = Number(m[2]) + Number(m[3] ?? 0) / 100;
  if (m[1] === 'opus' && v === 4.07) return 'xhigh';
  return v >= (m[1] === 'fable' ? 5.02 : 5.05) ? 'medium' : 'high';
}
/** Claude Code's list, in which "default" is an entry of its own, as a list of
 *  models of which one is the default. */
export function readClaudeModels(wire: WireModel[]): ClaudeModel[] {
  const preset = wire.find((m) => m.value === 'default');
  const rest = wire.filter((m) => m.value && m !== preset);
  const same = rest.find((m) => m.resolvedModel && m.resolvedModel === preset?.resolvedModel);
  return [...(preset?.resolvedModel && !same ? [{ ...preset, value: preset.resolvedModel, displayName: '' }] : []), ...rest].map((m) => {
    const id = m.resolvedModel ?? m.value!;
    const efforts = (m.supportedEffortLevels ?? []).filter((e) => EFFORTS.includes(e));
    const effort = effortOf(id);
    return {
      value: m.value!,
      name: /\d/.test(m.displayName ?? '') ? m.displayName! : claudeName(id),
      efforts,
      isDefault: m === same || id === preset?.resolvedModel && !same,
      ...(efforts.includes(effort) ? { defaultEffort: effort } : {}),
    };
  });
}

// Kept from the last time, so that the name is there as soon as the app opens.
const LIST_KEY = 'certain.ai.claudeModels';
let models: ClaudeModel[] | null = null;
export function claudeModels(): ClaudeModel[] {
  if (!models) {
    try {
      models = JSON.parse(readSetting(LIST_KEY) || '[]') as ClaudeModel[];
    } catch {
      models = [];
    }
  }
  return models;
}
export function setClaudeModels(wire: WireModel[] | undefined): void {
  const got = readClaudeModels(wire ?? []);
  if (!got.length || JSON.stringify(got) === JSON.stringify(claudeModels())) return;
  models = got;
  writeSetting(LIST_KEY, JSON.stringify(got));
}
/** The model in use: the one chosen, else the default; none until the list is known. */
export function claudeModel(): ClaudeModel | undefined {
  const value = readSetting(MODEL_KEY);
  const list = claudeModels();
  return list.find((m) => m.value === value) ?? list.find((m) => m.isDefault) ?? list[0];
}
/** The effort in use, '' where the model has none to choose. */
export function claudeEffort(): string {
  const m = claudeModel();
  const e = readSetting(EFFORT_KEY);
  return m?.efforts.includes(e) ? e : m?.defaultEffort ?? '';
}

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
