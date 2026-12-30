import { scryptAsync } from '@noble/hashes/scrypt.js';

/**
 * The diary's lock: AES-256-GCM, with the key kept under the password through
 * scrypt at the same cost Lifelint uses (N = 2^16, r = 8, p = 1).
 *
 * Entries are sealed with a random key; the password only seals that key, so
 * changing it touches one row. Each sealed text is tied to the row it belongs
 * to: moved to another row, or altered by one bit, it does not open.
 */
const COST = { N: 2 ** 16, r: 8, p: 1 };

export interface Sealed {
  iv: string;
  data: string;
}
export interface Lock {
  v: 1;
  salt: string;
  N: number;
  r: number;
  p: number;
  key: Sealed;
  /** Sealed with the diary's own key: tells whether a key is the right one. */
  check?: Sealed;
}

export const toB64 = (b: Uint8Array): string => {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};
export const fromB64 = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const utf8 = (s: string) => new TextEncoder().encode(s);

export const importKey = (raw: Uint8Array<ArrayBuffer>): Promise<CryptoKey> =>
  crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);

export async function sealBytes(key: CryptoKey, bytes: Uint8Array<ArrayBuffer>, row: string): Promise<Sealed> {
  const iv = randomBytes(12);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8(row) }, key, bytes);
  return { iv: toB64(iv), data: toB64(new Uint8Array(data)) };
}
export const openBytes = async (key: CryptoKey, s: Sealed, row: string): Promise<Uint8Array<ArrayBuffer>> =>
  new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(s.iv), additionalData: utf8(row) }, key, fromB64(s.data)));

export const seal = (key: CryptoKey, value: unknown, row: string): Promise<Sealed> => sealBytes(key, utf8(JSON.stringify(value)), row);
export const unseal = async <T>(key: CryptoKey, s: Sealed, row: string): Promise<T> =>
  JSON.parse(new TextDecoder().decode(await openBytes(key, s, row))) as T;

/** A key out of any secret long enough not to be guessed. */
export const keyFrom = async (secret: Uint8Array<ArrayBuffer>): Promise<CryptoKey> =>
  importKey(new Uint8Array(await crypto.subtle.digest('SHA-256', secret)));
export const randomBytes = (n: number): Uint8Array<ArrayBuffer> => crypto.getRandomValues(new Uint8Array(n));

const LOCK_ROW = 'lock';
export const isKeyOf = async (lock: Lock, raw: Uint8Array<ArrayBuffer>): Promise<boolean> =>
  !lock.check || (await unseal(await importKey(raw), lock.check, 'check').catch(() => null)) === 'ok';
const fromPassword = async (password: string, salt: Uint8Array, c: { N: number; r: number; p: number }) =>
  importKey(new Uint8Array(await scryptAsync(utf8(password.normalize('NFKC')), salt, { N: c.N, r: c.r, p: c.p, dkLen: 32 })));

/** `raw`: the key the entries are sealed with; a new one when absent. */
export async function makeLock(password: string, raw: Uint8Array<ArrayBuffer> = randomBytes(32), cost = COST): Promise<{ lock: Lock; raw: Uint8Array<ArrayBuffer> }> {
  const salt = randomBytes(16);
  const key = await sealBytes(await fromPassword(password, salt, cost), raw, LOCK_ROW);
  return { lock: { v: 1, salt: toB64(salt), ...cost, key, check: await seal(await importKey(raw), 'ok', 'check') }, raw };
}
/** `null`: not the password. */
export async function openLock(lock: Lock, password: string): Promise<Uint8Array<ArrayBuffer> | null> {
  const key = await fromPassword(password, fromB64(lock.salt), lock);
  return openBytes(key, lock.key, LOCK_ROW).catch(() => null);
}
