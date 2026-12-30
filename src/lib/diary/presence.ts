import { invoke, isTauri } from '@tauri-apps/api/core';
import { deleteSecret, getSecret, setSecret } from '@/lib/ai/secrets';
import { activeLibrary } from '@/lib/library/registry';
import { persistDisposable } from '@/lib/persistedPrefs';
import { fromB64, keyFrom, openBytes, randomBytes, sealBytes, toB64, type Sealed } from './crypto';

/**
 * How this computer opens the diary. Nothing of it is in the library:
 *
 *   password   typed each time
 *   system     Windows Hello or Touch ID (src-tauri/src/presence.rs); what is
 *              kept is the diary's key, sealed with a secret only they give out
 *   auto       without asking; the key is in the system's credential store
 */
export type Method = 'password' | 'system' | 'auto';
export type PresenceKind = 'hello' | 'touchid';
export class PresenceError extends Error {
  constructor(readonly code: 'cancelled' | 'failed') {
    super(code);
  }
}
interface Kept {
  challenge: string;
  key: Sealed;
}
const hex = (s: string) => [...new TextEncoder().encode(s)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 48);
const id = () => `diary-${hex(activeLibrary().id)}`;
const at = () => `certain.diaryUnlock.${activeLibrary().id}`;
const kept = (): Kept | null => {
  try {
    return JSON.parse(window.localStorage.getItem(at()) ?? 'null') as Kept | null;
  } catch {
    return null;
  }
};

export const presenceKind = async (): Promise<PresenceKind | null> => (isTauri() ? ((await invoke<PresenceKind | null>('presence_kind').catch(() => null)) ?? null) : null);

async function secretFrom(challenge: string, reason: string, create: boolean): Promise<CryptoKey> {
  try {
    return await keyFrom(new Uint8Array(await invoke<number[]>('presence_key', { id: id(), challenge: [...fromB64(challenge)], reason, create })));
  } catch (e) {
    throw new PresenceError(e === 'cancelled' ? 'cancelled' : 'failed');
  }
}

export const methodHere = async (): Promise<Method> => (kept() ? 'system' : (await getSecret(id()).catch(() => '')) ? 'auto' : 'password');
export async function keepKey(method: Method, raw: Uint8Array<ArrayBuffer>, reason: string): Promise<void> {
  // The new way first: when it is called off, the old one still works.
  if (method === 'system') {
    const challenge = toB64(randomBytes(32));
    const key = await sealBytes(await secretFrom(challenge, reason, true), raw, 'presence');
    // Lost, it only means typing the password and choosing this again.
    persistDisposable(at(), { challenge, key } satisfies Kept);
  } else window.localStorage.removeItem(at());
  if (method === 'auto') await setSecret(id(), toB64(raw));
  else await deleteSecret(id());
}
export async function keyByPresence(reason: string): Promise<Uint8Array<ArrayBuffer>> {
  const k = kept();
  if (!k) throw new PresenceError('failed');
  const secret = await secretFrom(k.challenge, reason, false);
  return openBytes(secret, k.key, 'presence').catch(() => {
    throw new PresenceError('failed');
  });
}
export const keyWithoutAsking = async (): Promise<Uint8Array<ArrayBuffer> | null> => {
  const s = await getSecret(id()).catch(() => '');
  return s ? fromB64(s) : null;
};
