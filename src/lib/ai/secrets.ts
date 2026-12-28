import { invoke, isTauri } from '@tauri-apps/api/core';

/**
 * API keys. The desktop app keeps them in the system's credential store
 * (src-tauri/src/secrets.rs), never in a file, a library or an export. A
 * browser has no such place, so there they last until the tab closes.
 */
const KEY = 'certain.secret.';

export async function getSecret(id: string): Promise<string> {
  if (isTauri()) return (await invoke<string | null>('secret_get', { id })) ?? '';
  return window.sessionStorage.getItem(KEY + id) ?? '';
}
export async function setSecret(id: string, value: string): Promise<void> {
  if (isTauri()) await invoke('secret_set', { id, value });
  else window.sessionStorage.setItem(KEY + id, value);
}
export async function deleteSecret(id: string): Promise<void> {
  if (isTauri()) await invoke('secret_delete', { id });
  else window.sessionStorage.removeItem(KEY + id);
}
