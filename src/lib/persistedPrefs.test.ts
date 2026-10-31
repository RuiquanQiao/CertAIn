import { beforeEach, describe, expect, it, vi } from 'vitest';
import { backupKeyFor, loadPersisted, persistPersisted } from './persistedPrefs';

/**
 * These tests exist because of a real incident (see persistedPrefs.ts): a
 * failed read became a write and destroyed a user's settings. The assertions
 * below are the contract that makes that impossible, so they are worth more
 * than their line count — if one of them ever goes red, someone has re-armed
 * the shredder.
 */

const KEY = 'certain.test.v1';

function fakeStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
    snapshot: () => Object.fromEntries(map),
  };
}

let store: ReturnType<typeof fakeStorage>;

beforeEach(() => {
  store = fakeStorage();
  vi.stubGlobal('window', { localStorage: store });
});

describe('loadPersisted', () => {
  it('reports success for a value it could read and migrate', () => {
    store.setItem(KEY, JSON.stringify({ theme: 'sepia' }));
    const r = loadPersisted(KEY, { theme: 'dark' }, (raw) => raw as { theme: string });
    expect(r).toEqual({ value: { theme: 'sepia' }, ok: true });
  });

  it('treats a missing key as success — a first run has nothing to lose', () => {
    const r = loadPersisted(KEY, { theme: 'dark' }, (raw) => raw as { theme: string });
    expect(r.ok).toBe(true);
    expect(r.value).toEqual({ theme: 'dark' });
  });

  it('reports FAILURE when the stored JSON is corrupt', () => {
    store.setItem(KEY, '{not json');
    const r = loadPersisted(KEY, { theme: 'dark' }, (raw) => raw as { theme: string });
    expect(r.ok).toBe(false);
    expect(r.value).toEqual({ theme: 'dark' });
  });

  it('reports FAILURE when the migration throws', () => {
    // Exactly the incident: a migration step calling something undefined.
    store.setItem(KEY, JSON.stringify({ theme: 'sepia' }));
    const r = loadPersisted(KEY, { theme: 'dark' }, () => {
      throw new TypeError('normaliseBounds is not a function');
    });
    expect(r.ok).toBe(false);
    expect(r.value).toEqual({ theme: 'dark' });
  });
});

describe('persistPersisted', () => {
  it('REFUSES to write when the load failed — this is the whole point', () => {
    store.setItem(KEY, JSON.stringify({ theme: 'sepia', graph: { titleColor: 'status' } }));
    const before = store.getItem(KEY);

    const r = loadPersisted(KEY, { theme: 'dark' }, () => {
      throw new Error('boom');
    });
    persistPersisted(KEY, r.value, r.ok);

    expect(store.getItem(KEY)).toBe(before); // untouched, byte for byte
  });

  it('writes when the load succeeded', () => {
    const r = loadPersisted(KEY, { theme: 'dark' }, (raw) => raw as { theme: string });
    persistPersisted(KEY, { theme: 'mint' }, r.ok);
    expect(JSON.parse(store.getItem(KEY)!)).toEqual({ theme: 'mint' });
  });

  it('keeps one generation of the previous value', () => {
    persistPersisted(KEY, { theme: 'sepia' }, true);
    persistPersisted(KEY, { theme: 'mint' }, true);
    expect(JSON.parse(store.getItem(KEY)!)).toEqual({ theme: 'mint' });
    expect(JSON.parse(store.getItem(backupKeyFor(KEY))!)).toEqual({ theme: 'sepia' });
  });

  it('does not churn the backup when nothing actually changed', () => {
    persistPersisted(KEY, { theme: 'sepia' }, true);
    persistPersisted(KEY, { theme: 'mint' }, true);
    persistPersisted(KEY, { theme: 'mint' }, true); // no-op
    expect(JSON.parse(store.getItem(backupKeyFor(KEY))!)).toEqual({ theme: 'sepia' });
  });

  it('survives a full round trip after a failed session', () => {
    // Session 1: good data on disk.
    persistPersisted(KEY, { theme: 'sepia' }, true);
    // Session 2: load throws, app runs on defaults, writes are refused.
    const bad = loadPersisted(KEY, { theme: 'dark' }, () => {
      throw new Error('transient');
    });
    persistPersisted(KEY, bad.value, bad.ok);
    // Session 3: the fault is gone — the original data is still there.
    const good = loadPersisted(KEY, { theme: 'dark' }, (raw) => raw as { theme: string });
    expect(good).toEqual({ value: { theme: 'sepia' }, ok: true });
  });
});
